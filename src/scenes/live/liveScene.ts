import * as THREE from "three";
import { mixRgb, type Rgb } from "../../scene/palette";
import { BurstPool, type BurstKind } from "./bursts";
import { FigureLights, addSelfGlow, disposeObject, loadFigureModel, studioEnvironment } from "./figure3d";
import { coverScale } from "./layout";
import type { LivePose, LiveSceneDef } from "./types";

const FOV = 35;
const REST_DISTANCE = 12;
const DOLLY_TRAVEL = 1.25;
const MAX_YAW = 12;
const MAX_PITCH = 4;
const MAX_ROLL = 4;
const MIN_BURST_GAP_MS = 340;
const MODEL_FILL = 0.8;
const REST_POSE: LivePose = { yawDeg: 0, pitchDeg: 0, dolly: 0, rollDeg: 0 };

const CARD_VERTEX = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const TINT_FRAGMENT = `
uniform sampler2D uMap;
uniform vec3 uTint;
uniform float uGain;
uniform float uOpacity;
uniform float uHaze;
uniform bool uVideo;
varying vec2 vUv;

void main() {
  vec4 sampleColor = texture2D(uMap, vUv);
  if (uVideo) sampleColor = sRGBTransferEOTF(sampleColor);
  float luma = dot(sampleColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 colour = luma * uTint * uGain;
  float alpha = uOpacity * mix(1.0, sqrt(luma), uHaze);
  gl_FragColor = vec4(colour, alpha);
  #include <colorspace_fragment>
}`;

const RAYS_FRAGMENT = `
uniform float uTime;
uniform float uEnergy;
uniform vec3 uTint;
varying vec2 vUv;

vec2 hash(vec2 cell) {
  vec2 point = vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)));
  return fract(sin(point) * 43758.5453);
}

void main() {
  vec2 beam = vUv - vec2(0.38, 1.12);
  float angle = atan(beam.x, -beam.y);
  float bands = 0.5 + 0.5 * sin(angle * 23.0 + uTime * 0.08 + sin(angle * 11.0));
  float rays = pow(bands, 4.0) * exp(-length(beam) * 2.0);

  vec2 grid = vUv * vec2(68.0, 42.0) - uTime * vec2(0.14, 0.22);
  vec2 seed = hash(floor(grid));
  vec2 dustCentre = mix(vec2(0.2), vec2(0.8), seed);
  float distanceToDust = length(fract(grid) - dustCentre);
  float dust = (1.0 - smoothstep(0.018, 0.09, distanceToDust)) * seed.x;

  float light = (rays * 0.22 + dust * 0.27) * (0.6 + 0.4 * uEnergy);
  gl_FragColor = vec4(mix(uTint, vec3(0.7), 0.25), light);
  #include <colorspace_fragment>
}`;

type TintUniforms = {
  uMap: { value: THREE.Texture };
  uTint: { value: THREE.Color };
  uGain: { value: number };
  uOpacity: { value: number };
  uHaze: { value: number };
  uVideo: { value: boolean };
};

type Card<M extends THREE.Material = THREE.Material> = {
  mesh: THREE.Mesh<THREE.PlaneGeometry, M>;
  aspect: number;
};

type Haze = {
  card: Card<THREE.ShaderMaterial>;
  uniforms: TintUniforms;
  video: HTMLVideoElement;
  texture: THREE.VideoTexture | null;
  playbackFailed: boolean;
};

type Burst = {
  card: Card<THREE.MeshBasicMaterial>;
  texture: THREE.VideoTexture | null;
  url: string;
};

function makeRenderer(layer: "back" | "front"): THREE.WebGLRenderer {
  // The front canvas holds the 3D figure: its edges need MSAA, the soft back layers do not.
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: layer === "front" });
  if (layer === "front") {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.className = `scene-layer scene-${layer}`;
  renderer.domElement.setAttribute("aria-hidden", "true");
  return renderer;
}

function videoTexture(video: HTMLVideoElement): THREE.VideoTexture {
  const texture = new THREE.VideoTexture(video);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Layer the reflection copy lives on: rendered on its own into an offscreen image. */
const MIRROR_LAYER = 1;
/** How far above the model's base the waterline sits, as a share of its height. */
const MIRROR_TUCK = 0.045;

/** A darker copy of `model` sharing its geometry and textures, for the water reflection. */
function mirrorOf(model: THREE.Group): THREE.Group {
  const mirror = model.clone(true);
  mirror.traverse((node) => {
    node.layers.set(MIRROR_LAYER);
    if (!(node instanceof THREE.Mesh)) return;
    const materials = ([node.material].flat() as THREE.Material[]).map((material) => {
      const copy = material.clone();
      if (copy instanceof THREE.MeshStandardMaterial) {
        copy.color.multiplyScalar(0.75);
        copy.emissiveIntensity *= 0.6;
      }
      return copy;
    });
    node.material = Array.isArray(node.material) ? materials : materials[0];
  });
  return mirror;
}

/**
 * Lays the offscreen reflection on the water: it fades out with depth below the waterline
 * and wavers a little, like still water. Coordinates are screen UVs (0 at the bottom).
 */
const WATER_FRAGMENT = `
uniform sampler2D uMap;
uniform float uWaterY;
uniform float uFade;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;

void main() {
  float depth = uWaterY - vUv.y;
  if (depth < 0.0) discard;
  vec2 uv = vUv;
  uv.x += sin(vUv.y * 170.0 + uTime * 1.4) * 0.0007 * smoothstep(0.0, 0.04, depth);
  vec2 dy = vec2(0.0, 0.0025 + depth * 0.01);
  vec4 c = texture2D(uMap, uv) * 0.4 + texture2D(uMap, uv + dy) * 0.3 + texture2D(uMap, uv - dy) * 0.3;
  float fade = uOpacity * (1.0 - smoothstep(0.0, uFade, depth));
  gl_FragColor = vec4(c.rgb * fade, c.a * fade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const SCREEN_VERTEX = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy * 2.0, 0.0, 1.0);
}`;

type Water = {
  target: THREE.WebGLRenderTarget;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  uniforms: {
    uMap: { value: THREE.Texture };
    uWaterY: { value: number };
    uFade: { value: number };
    uOpacity: { value: number };
    uTime: { value: number };
  };
};

const HALO_FRAGMENT = `
uniform vec3 uTint;
uniform float uStrength;
varying vec2 vUv;

void main() {
  float r = length(vUv - 0.5) * 2.0;
  // Gaussian falloff: a soft aura that never shows a disc edge.
  float glow = exp(-r * r * 3.0) * (1.0 - smoothstep(0.85, 1.0, r)) * uStrength;
  gl_FragColor = vec4(mix(vec3(1.0), uTint * 2.0, 0.25) * glow, glow);
  #include <colorspace_fragment>
}`;

export class LiveScene {
  readonly back: { element: HTMLCanvasElement };
  readonly front: { element: HTMLCanvasElement };
  private readonly backRenderer: THREE.WebGLRenderer;
  private readonly frontRenderer: THREE.WebGLRenderer;
  private readonly backScene = new THREE.Scene();
  private readonly frontScene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  private readonly geometry = new THREE.PlaneGeometry();
  private readonly materials: THREE.Material[] = [];
  private readonly images: THREE.Texture[] = [];
  private readonly placeholder = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  private readonly coverCards: Card[] = [];
  private readonly figure: Card<THREE.MeshBasicMaterial>;
  /** The 3D figure, when the scene has a model; replaces the cutout card once loaded. */
  private model: THREE.Group | null = null;
  /** Faint upside-down copy of the model, as if reflected in water (def.reflection). */
  private mirror: THREE.Group | null = null;
  /** Offscreen reflection and the quad that lays it on the water (def.reflection). */
  private water: Water | null = null;
  private readonly probe = new THREE.Vector3();
  /** Soft light behind the model (moonlit scenes). */
  private halo: Card<THREE.ShaderMaterial> | null = null;
  private lights: FigureLights | null = null;
  private environment: THREE.Texture | null = null;
  private readonly haze: Haze[];
  private readonly pool: BurstPool;
  private readonly bursts = new Map<HTMLVideoElement, Burst>();
  private readonly warnedAssets = new Set<string>();
  private readonly listeners = new AbortController();
  private readonly motion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly resizeObserver: ResizeObserver;
  private readonly tint = { value: new THREE.Color() };
  private readonly rays = { uTint: this.tint, uTime: { value: 0 }, uEnergy: { value: 0 } };
  private shownColour: Rgb;
  private fade: { from: Rgb; to: Rgb; elapsed: number; duration: number } | null = null;
  /** Latest pose from the director (audio frames, ~30 Hz). */
  private pose = REST_POSE;
  /** What the camera shows: eased toward `pose` every display frame, so 30 Hz audio
   *  updates never show up as steps on a 144 Hz screen. */
  private shownPose: LivePose = { ...REST_POSE };
  private energy = 0;
  private smoothedEnergy = 0;
  private lastBurstAt = -Infinity;
  private resizePending = true;
  private frame: number | null = null;
  private lastFrame: number | null = null;
  private paused = true;
  private disposed = false;

  constructor(private readonly root: HTMLElement, private readonly def: LiveSceneDef) {
    this.backRenderer = makeRenderer("back");
    try {
      this.frontRenderer = makeRenderer("front");
    } catch (error) {
      this.backRenderer.dispose();
      this.backRenderer.forceContextLoss();
      throw error;
    }
    this.back = { element: this.backRenderer.domElement };
    this.front = { element: this.frontRenderer.domElement };

    this.shownColour = [...def.defaultColour];
    this.updateTint();
    this.placeholder.colorSpace = THREE.SRGBColorSpace;
    this.placeholder.needsUpdate = true;

    const backdrop = this.makeTint(false, 1.35);
    const backdropCard = this.addCover(this.backScene, -30, backdrop.material);
    this.loadImage("backdrop", def.backdrop, (texture, aspect) => {
      backdrop.uniforms.uMap.value = texture;
      backdropCard.aspect = aspect;
      this.sizeCover(backdropCard);
    });

    this.haze = [
      this.addHaze(this.backScene, -18, def.haze.back, "back haze", 2.2),
      this.addHaze(this.frontScene, 4, def.haze.front, "front haze", 1.7),
    ];
    this.addCover(this.backScene, -12, new THREE.ShaderMaterial({
      uniforms: this.rays,
      vertexShader: CARD_VERTEX,
      fragmentShader: RAYS_FRAGMENT,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }));

    this.figure = this.addCard(this.frontScene, 0, new THREE.MeshBasicMaterial({
      map: this.placeholder,
      transparent: true,
      depthWrite: false,
    }));
    this.loadImage("figure", def.figure, (texture, aspect) => {
      this.figure.mesh.material.map = texture;
      this.figure.aspect = aspect;
      this.sizeFigure();
    });

    if (def.figureGlb) this.loadModel(def.figureGlb);

    this.pool = new BurstPool(def.bursts);
    this.resizeObserver = new ResizeObserver(() => { this.resizePending = true; });
    this.resizeObserver.observe(root);
    this.motion.addEventListener("change", this.onMotionChange, { signal: this.listeners.signal });
    this.applyPose();
    root.append(this.back.element, this.front.element);
    this.resume();
  }

  setColour(rgb: Rgb | null, seconds = 1.5): void {
    const to: Rgb = [...(rgb ?? this.def.defaultColour)];
    this.fade = seconds > 0 ? { from: this.shownColour, to, elapsed: 0, duration: seconds } : null;
    if (!this.fade) {
      this.shownColour = to;
      this.updateTint();
    }
  }

  setPose(p: LivePose): void {
    this.pose = { ...p };
  }

  setEnergy(e: number): void {
    this.energy = THREE.MathUtils.clamp(e, 0, 1);
  }

  fire(kind: BurstKind): void {
    if (this.paused || this.disposed || this.motion.matches) return;
    const url = this.def.bursts[kind];
    if (!url) {
      this.warnAsset(kind, url);
      return;
    }
    const now = performance.now();
    if (now - this.lastBurstAt < MIN_BURST_GAP_MS) return;
    const video = this.pool.fire(kind);
    if (!video) return;
    this.lastBurstAt = now;

    let burst = this.bursts.get(video);
    if (!burst) {
      const card = this.addCover(this.backScene, -10, new THREE.MeshBasicMaterial({
        map: this.placeholder,
        blending: THREE.AdditiveBlending,
        opacity: 0.65,
        transparent: true,
        depthWrite: false,
      }));
      card.mesh.visible = false;
      const slot: Burst = { card, texture: null, url };
      this.bursts.set(video, slot);
      video.addEventListener("error", () => {
        slot.texture?.dispose();
        slot.texture = null;
        this.setBurstMap(slot, this.placeholder);
        this.warnAsset("burst", slot.url);
      }, { signal: this.listeners.signal });
      burst = slot;
    }
    if (burst.url !== url) {
      burst.texture?.dispose();
      burst.texture = null;
      burst.url = url;
      this.setBurstMap(burst, this.placeholder);
    }
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.lastFrame = null;
    this.pool.pause();
    for (const { video } of this.haze) video.pause();
  }

  resume(): void {
    if (!this.paused || this.disposed) return;
    this.paused = false;
    this.onMotionChange();
    this.frame = requestAnimationFrame(this.render);
  }

  dispose(): void {
    if (this.disposed) return;
    this.pause();
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.listeners.abort();

    for (const { texture } of this.bursts.values()) texture?.dispose();
    this.bursts.clear();
    this.pool.dispose();
    for (const { texture, video } of this.haze) {
      texture?.dispose();
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    }
    if (this.model) disposeObject(this.model);
    // The mirror shares geometry and textures with the model; only its materials are its own.
    this.mirror?.traverse((node) => {
      if (node instanceof THREE.Mesh) for (const m of [node.material].flat() as THREE.Material[]) m.dispose();
    });
    this.lights?.dispose();
    this.water?.target.dispose();
    this.environment?.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.images) texture.dispose();
    this.placeholder.dispose();
    this.geometry.dispose();
    for (const renderer of [this.backRenderer, this.frontRenderer]) {
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    }
  }

  private readonly render = (now: number): void => {
    if (this.paused || this.disposed) return;
    const dt = this.lastFrame === null ? 0 : (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    if (this.resizePending) this.resize();

    if (this.fade) {
      this.fade.elapsed += dt;
      const t = Math.min(1, this.fade.elapsed / this.fade.duration);
      this.shownColour = mixRgb(this.fade.from, this.fade.to, t);
      this.updateTint();
      if (t === 1) this.fade = null;
    }
    if (!this.motion.matches) this.rays.uTime.value += Math.min(dt, 0.05);
    this.smoothedEnergy = THREE.MathUtils.damp(this.smoothedEnergy, this.energy, 5, dt);
    this.rays.uEnergy.value = this.smoothedEnergy;
    this.spinFigure(dt);
    this.easePose(dt);
    this.updateHaze();
    this.updateBursts();
    this.backRenderer.render(this.backScene, this.camera);
    this.renderFront();
    this.frame = requestAnimationFrame(this.render);
  };

  /** The front layer, with the water reflection under the model when the scene has one. */
  private renderFront(): void {
    const renderer = this.frontRenderer;
    const { water, model } = this;
    if (!water || !model) {
      renderer.render(this.frontScene, this.camera);
      return;
    }
    // 1. The mirrored copy alone, into the offscreen image.
    this.camera.layers.set(MIRROR_LAYER);
    renderer.setRenderTarget(water.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.frontScene, this.camera);
    renderer.setRenderTarget(null);
    this.camera.layers.set(0);
    // 2. Where the waterline and the fade end fall on screen this frame.
    const tuck = model.scale.y * MIRROR_TUCK;
    const base = this.probe.copy(model.position);
    base.y += tuck;
    base.project(this.camera);
    const waterY = base.y * 0.5 + 0.5;
    const below = this.probe.copy(model.position);
    below.y += tuck - model.scale.y * 1.05;
    below.project(this.camera);
    water.uniforms.uWaterY.value = waterY;
    water.uniforms.uFade.value = Math.max(0.01, waterY - (below.y * 0.5 + 0.5));
    water.uniforms.uTime.value = this.rays.uTime.value;
    // 3. Reflection first, then the scene over it.
    renderer.autoClear = false;
    renderer.clear();
    renderer.render(water.scene, water.camera);
    renderer.render(this.frontScene, this.camera);
    renderer.autoClear = true;
  }

  private makeWater(opacity: number): Water {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const uniforms = {
      uMap: { value: target.texture as THREE.Texture },
      uWaterY: { value: 0 },
      uFade: { value: 0.2 },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SCREEN_VERTEX,
      fragmentShader: WATER_FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      premultipliedAlpha: true,
    });
    this.materials.push(material);
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(this.geometry, material));
    this.resizePending = true;
    return { target, scene, camera: new THREE.OrthographicCamera(), uniforms };
  }

  private readonly onMotionChange = (): void => {
    this.applyPose();
    if (this.paused) return;
    if (this.motion.matches) {
      this.pool.pause();
      for (const { video } of this.haze) video.pause();
      return;
    }
    this.pool.resume();
    for (const layer of this.haze) {
      const { video } = layer;
      if (!video.hasAttribute("src")) continue;
      layer.playbackFailed = false;
      void video.play().catch((error: unknown) => {
        if (this.disposed || (error instanceof DOMException && error.name === "AbortError")) return;
        layer.playbackFailed = true;
        this.warnAsset("haze video", video.getAttribute("src"));
      });
    }
  };

  /** A flat figure turns slowly on its own axis; the tilt stays on the outer group. */
  private spinFigure(dt: number): void {
    const flat = this.def.figureFlat;
    const unit = this.model?.children[0];
    if (!flat || !unit || this.motion.matches) return;
    // A long gap (the wallpaper was paused) must not make the coil jump.
    unit.rotation.y += THREE.MathUtils.degToRad(flat.spinDegPerSec) * Math.min(dt, 0.1);
  }

  private easePose(dt: number): void {
    const { damp } = THREE.MathUtils;
    const shown = this.shownPose;
    const target = this.motion.matches ? REST_POSE : this.pose;
    // Angles glide; the kick push-in follows fast so it still lands as a punch.
    shown.yawDeg = damp(shown.yawDeg, target.yawDeg, 6, dt);
    shown.pitchDeg = damp(shown.pitchDeg, target.pitchDeg, 6, dt);
    shown.rollDeg = damp(shown.rollDeg, target.rollDeg, 6, dt);
    shown.dolly = damp(shown.dolly, target.dolly, 18, dt);
    this.applyPose();
  }

  private applyPose(): void {
    const { degToRad, clamp } = THREE.MathUtils;
    const pose = this.motion.matches ? REST_POSE : this.shownPose;
    this.camera.rotation.set(
      degToRad(clamp(pose.pitchDeg, -MAX_PITCH, MAX_PITCH)),
      degToRad(clamp(pose.yawDeg, -MAX_YAW, MAX_YAW)),
      degToRad(clamp(pose.rollDeg, -MAX_ROLL, MAX_ROLL)),
      "YXZ",
    );
    const distance = REST_DISTANCE - clamp(pose.dolly, 0, 1) * DOLLY_TRAVEL;
    this.camera.position.set(0, 0, distance).applyQuaternion(this.camera.quaternion);
  }

  private resize(): void {
    this.resizePending = false;
    const width = Math.max(1, this.root.clientWidth || innerWidth);
    const height = Math.max(1, this.root.clientHeight || innerHeight);
    for (const renderer of [this.backRenderer, this.frontRenderer]) {
      const ratio = Math.min(devicePixelRatio, 1);
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    // Half resolution: the reflection should be soft anyway, and it costs a quarter.
    this.water?.target.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    for (const card of this.coverCards) this.sizeCover(card);
    this.sizeFigure();
  }

  private sizeCover(card: Card): void {
    const { degToRad } = THREE.MathUtils;
    const yaw = degToRad(MAX_YAW);
    const pitch = degToRad(MAX_PITCH);
    const sinRoll = Math.sin(degToRad(MAX_ROLL));
    const slopeY = Math.tan(degToRad(FOV / 2));
    const slopeX = slopeY * this.camera.aspect;
    // Bound the four viewport rays through roll, pitch, then yaw. The bounds include
    // the camera's lateral orbit. Its resting z gives the farthest possible eye position.
    const rolledX = slopeX + slopeY * sinRoll;
    const rolledY = slopeY + slopeX * sinRoll;
    const pitchedX = rolledX / (Math.cos(pitch) - rolledY * Math.sin(pitch));
    const pitchedY = Math.tan(Math.atan(rolledY) + pitch);
    const yawDenominator = Math.cos(yaw) - pitchedX * Math.sin(yaw);
    const depth = REST_DISTANCE - card.mesh.position.z;
    const width = coverScale(depth, FOV, pitchedX / slopeY, MAX_YAW, 0)
      + 2 * REST_DISTANCE * Math.sin(yaw);
    const height = 2 * (depth * pitchedY / yawDenominator + REST_DISTANCE * Math.sin(pitch));
    card.mesh.scale.set(Math.max(width, height * card.aspect), Math.max(height, width / card.aspect), 1);
  }

  private sizeFigure(): void {
    const { x, y, h } = this.def.figureRect;
    const height = 2 * REST_DISTANCE * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.figure.mesh.position.set((x - 0.5) * height * this.camera.aspect, (0.5 - y) * height, 0);
    this.figure.mesh.scale.set(h * height * this.figure.aspect, h * height, 1);
    if (this.model) {
      // The model is 1 unit tall standing on y = 0. The cutout image has a margin around
      // the bust; the model has none, so it takes 80% of the card's height, same centre.
      const modelHeight = h * height * MODEL_FILL;
      this.model.scale.setScalar(modelHeight);
      // A flat model is centred on the card; an upright one stands with its base at the card's middle.
      const lift = this.def.figureFlat ? 0 : modelHeight / 2;
      this.model.position.set(this.figure.mesh.position.x, this.figure.mesh.position.y - lift, 0);
      if (this.mirror) {
        // Mirrored about the base: a negative y scale flips it under the waterline.
        this.mirror.scale.set(modelHeight, -modelHeight, modelHeight);
        // The mound's underside is dark and flat; tucking the mirror under its rim joins
        // the reflection to the base instead of leaving a gap.
        this.mirror.position.copy(this.model.position);
        this.mirror.position.y += modelHeight * MIRROR_TUCK;
      }
      if (this.halo) {
        // Around the lilies: a little left of the blade, a third of the way up.
        const size = modelHeight * 1.2;
        this.halo.mesh.scale.set(size, size, 1);
        this.halo.mesh.position.set(this.model.position.x - modelHeight * 0.03, this.model.position.y + modelHeight * 0.32, -1);
      }
    }
  }

  private loadModel(url: string): void {
    this.lights = new FigureLights(this.frontScene);
    this.lights.enableLayer(MIRROR_LAYER);
    this.lights.setTint(this.tint.value);
    this.environment = studioEnvironment(this.frontRenderer);
    this.frontScene.environment = this.environment;
    this.frontScene.environmentIntensity = 0.55;
    const { moonlit } = this.def;
    if (moonlit) {
      this.lights.setMoonlit();
      this.frontScene.environmentIntensity = 0.3;
      this.halo = this.addCard(this.backScene, -1, new THREE.ShaderMaterial({
        uniforms: { uTint: this.tint, uStrength: { value: moonlit.halo } },
        vertexShader: CARD_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }));
      this.halo.mesh.visible = false;
    }
    loadFigureModel(url, this.def.figureFlat !== undefined).then((model) => {
      if (this.disposed) {
        disposeObject(model);
        return;
      }
      model.rotation.y = THREE.MathUtils.degToRad(this.def.figureYawDeg ?? 0);
      if (this.def.figureFlat) model.rotation.x = THREE.MathUtils.degToRad(this.def.figureFlat.tiltDeg);
      if (this.def.moonlit) addSelfGlow(model, this.def.moonlit.glow);
      if (this.halo) this.halo.mesh.visible = true;
      this.model = model;
      this.frontScene.add(model);
      if (this.def.reflection) {
        this.mirror = mirrorOf(model);
        this.frontScene.add(this.mirror);
        this.water = this.makeWater(this.def.reflection);
      }
      this.figure.mesh.visible = false;
      this.sizeFigure();
    }, (error: unknown) => {
      // The cutout card stays.
      this.warnAsset("figure model", url);
      console.warn(error);
    });
  }

  private addCard<M extends THREE.Material>(scene: THREE.Scene, z: number, material: M): Card<M> {
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.position.z = z;
    mesh.renderOrder = z;
    scene.add(mesh);
    this.materials.push(material);
    return { mesh, aspect: 1 };
  }

  private addCover<M extends THREE.Material>(scene: THREE.Scene, z: number, material: M): Card<M> {
    const card = this.addCard(scene, z, material);
    this.coverCards.push(card);
    this.sizeCover(card);
    return card;
  }

  private makeTint(haze: boolean, gain: number): { material: THREE.ShaderMaterial; uniforms: TintUniforms } {
    const uniforms: TintUniforms = {
      uMap: { value: this.placeholder },
      uTint: this.tint,
      uGain: { value: gain },
      uOpacity: { value: haze ? 0.25 : 1 },
      uHaze: { value: haze ? 1 : 0 },
      uVideo: { value: false },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: CARD_VERTEX,
      fragmentShader: TINT_FRAGMENT,
      transparent: haze,
      depthWrite: !haze,
    });
    return { material, uniforms };
  }

  private addHaze(scene: THREE.Scene, z: number, url: string, label: string, gain: number): Haze {
    const { material, uniforms } = this.makeTint(true, gain);
    const card = this.addCover(scene, z, material);
    const video = document.createElement("video");
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    video.addEventListener("error", () => this.warnAsset(label, url), { signal: this.listeners.signal });
    if (url) video.src = url;
    else this.warnAsset(label, url);
    return { card, uniforms, video, texture: null, playbackFailed: false };
  }

  private updateHaze(): void {
    const opacity = 0.25 + 0.6 * this.smoothedEnergy;
    for (const layer of this.haze) {
      const { video, uniforms } = layer;
      const ready = !layer.playbackFailed && this.hasVideoFrame(video, "haze video");
      if (ready && !layer.texture) {
        layer.texture = videoTexture(video);
        layer.card.aspect = video.videoWidth / video.videoHeight;
        this.sizeCover(layer.card);
      }
      uniforms.uMap.value = ready && layer.texture ? layer.texture : this.placeholder;
      uniforms.uVideo.value = ready;
      uniforms.uOpacity.value = opacity;
    }
  }

  private updateBursts(): void {
    for (const { card } of this.bursts.values()) card.mesh.visible = false;
    if (this.motion.matches || this.bursts.size === 0) return;
    for (const { video } of this.pool.playing()) {
      const burst = this.bursts.get(video);
      if (!burst || video.seeking || !this.hasVideoFrame(video, "burst")) continue;
      if (!burst.texture) {
        burst.texture = videoTexture(video);
        burst.card.aspect = video.videoWidth / video.videoHeight;
        this.sizeCover(burst.card);
        this.setBurstMap(burst, burst.texture);
      }
      burst.card.mesh.visible = true;
    }
  }

  private setBurstMap(burst: Burst, texture: THREE.Texture): void {
    const { material } = burst.card.mesh;
    material.map = texture;
    material.needsUpdate = true; // The built-in shader decodes video maps differently.
  }

  private hasVideoFrame(video: HTMLVideoElement, label: string): boolean {
    if (video.error || video.readyState < video.HAVE_CURRENT_DATA) return false;
    if (video.videoWidth > 0 && video.videoHeight > 0) return true;
    this.warnAsset(label, video.getAttribute("src"));
    return false;
  }

  private loadImage(label: string, url: string, onLoad: (texture: THREE.Texture, aspect: number) => void): void {
    if (!url) {
      this.warnAsset(label, url);
      return;
    }
    new THREE.TextureLoader().load(url, (texture) => {
      if (this.disposed) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      this.images.push(texture);
      const image: HTMLImageElement = texture.image;
      onLoad(texture, image.naturalWidth / image.naturalHeight);
    }, undefined, () => this.warnAsset(label, url));
  }

  private updateTint(): void {
    const [r, g, b] = this.shownColour;
    this.tint.value.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
    this.lights?.setTint(this.tint.value);
  }

  private warnAsset(label: string, url: string | null | undefined): void {
    const asset = url || label;
    if (this.disposed || this.warnedAssets.has(asset)) return;
    this.warnedAssets.add(asset);
    console.warn(`Live scene: ${label} unavailable`, url);
  }
}
