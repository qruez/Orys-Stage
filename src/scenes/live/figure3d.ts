import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * Loads the figure model and normalises it: 1 unit tall, standing on y = 0, centred on x/z,
 * so the scene can place it like the cutout card.
 */
export async function loadFigureModel(url: string, flat = false): Promise<THREE.Group> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  // A flat model is centred on all three axes and sized by its widest side, so the
  // caller can tilt and turn it about its middle.
  model.position.set(-centre.x, flat ? -centre.y : -box.min.y, -centre.z);
  const unit = new THREE.Group();
  unit.add(model);
  unit.scale.setScalar(1 / ((flat ? Math.max(size.x, size.z) : size.y) || 1));
  // The caller scales and places the outer group; the unit scale stays inside.
  const group = new THREE.Group();
  group.add(unit);
  return group;
}

/** Key, fill and a rim light that takes the song colour from behind the figure. */
export class FigureLights {
  readonly rim = new THREE.DirectionalLight(0xffffff, 5);
  private readonly key = new THREE.DirectionalLight(0xfff1dc, 3.5);
  private readonly fill = new THREE.HemisphereLight(0xffffff, 0x1a0a08, 0.5);

  constructor(scene: THREE.Scene) {
    // Matches the reference: light from the upper left, the song's colour behind.
    this.key.position.set(-4, 6, 6);
    this.rim.position.set(2, 4, -6);
    scene.add(this.key, this.fill, this.rim);
  }

  /** Lets the lights also reach objects on another render layer (the water reflection). */
  enableLayer(layer: number): void {
    for (const light of [this.key, this.rim, this.fill]) light.layers.enable(layer);
  }

  /** Moonlight: a soft, cool light from above and a quieter coloured rim. */
  setMoonlit(): void {
    this.key.color.set(0xe4ebff);
    this.key.intensity = 2.2;
    this.key.position.set(1, 8, 5);
    this.rim.intensity = 1.5;
    this.fill.color.set(0xcfd8ff);
    this.fill.intensity = 0.6;
  }

  /** `tint` is the dark stage colour; the rim uses the same hue, brightened. */
  setTint(tint: THREE.Color): void {
    const hsl = { h: 0, s: 0, l: 0 };
    tint.getHSL(hsl);
    this.rim.color.setHSL(hsl.h, Math.min(1, hsl.s + 0.2), 0.62);
    this.fill.groundColor.setHSL(hsl.h, hsl.s, 0.08);
  }

  dispose(): void {
    this.key.dispose();
    this.rim.dispose();
    this.fill.dispose();
  }
}

/**
 * Soft studio reflections for the model. Without an environment the metal crown has
 * nothing to reflect and reads flat. Built once per scene, freed on dispose.
 */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const texture = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  return texture;
}

/** Lets light-coloured parts glow from their own texture (white petals, the blade). */
export function addSelfGlow(root: THREE.Object3D, strength: number): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of [node.material].flat()) {
      if (!(material instanceof THREE.MeshStandardMaterial) || !material.map) continue;
      material.emissiveMap = material.map;
      material.emissive.set(0xffffff);
      material.emissiveIntensity = strength;
      // Less mirror-like shine: wet earth otherwise sparkles like glitter.
      material.envMapIntensity = 0.4;
      material.normalScale.multiplyScalar(0.5);
      material.needsUpdate = true;
    }
  });
}

/** Frees every geometry, material and texture under `root`. */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    for (const material of [node.material].flat() as THREE.Material[]) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
}
