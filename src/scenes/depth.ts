import type { SceneDef } from "./scenes";

/**
 * Plays a packed depth video (colour | matte side by side) as two layers: the back layer is
 * the <video> itself, cropped to its colour half (the compositor shows it with no copy), the
 * front layer is a WebGL canvas that keeps only the figure. Anything placed between them in the
 * DOM (lyrics) appears behind the figure. The canvas samples the same <video>, so the figure
 * never drifts from its background. One texture upload per frame, not two.
 */
const VERTEX = `
attribute vec2 p;
varying vec2 uv;
uniform vec2 scale;
void main() {
  uv = (p * scale) * 0.5 + 0.5;
  uv.y = 1.0 - uv.y;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 uv;
uniform sampler2D frame;
void main() {
  vec3 colour = texture2D(frame, vec2(uv.x * 0.5, uv.y)).rgb;
  float alpha = texture2D(frame, vec2(0.5 + uv.x * 0.5, uv.y)).r;
  gl_FragColor = vec4(colour * alpha, alpha);
}`;

/** Cover crop of a 16:9 frame on the screen: the scale applied to each axis (<= 1). */
function cover(width: number, height: number, videoAspect: number): { sx: number; sy: number } {
  const screenAspect = width / height;
  return {
    sx: screenAspect > videoAspect ? 1 : screenAspect / videoAspect,
    sy: screenAspect > videoAspect ? videoAspect / screenAspect : 1,
  };
}

/** The back layer: the packed video shown natively, clipped to its colour half. */
class BackLayer {
  readonly element = document.createElement("div");

  constructor(private readonly video: HTMLVideoElement) {
    this.element.className = "scene-layer scene-back";
    this.element.style.overflow = "hidden";
    Object.assign(video.style, { position: "absolute", maxInlineSize: "none" });
    this.element.append(video);
  }

  resize(width: number, height: number, videoAspect: number): void {
    const { sx, sy } = cover(width, height, videoAspect);
    // The colour half covers the screen; the matte half hangs off the right edge.
    const colourWidth = width / sx;
    const colourHeight = height / sy;
    Object.assign(this.video.style, {
      inlineSize: `${colourWidth * 2}px`,
      blockSize: `${colourHeight}px`,
      left: `${(width - colourWidth) / 2}px`,
      top: `${(height - colourHeight) / 2}px`,
    });
  }
}

class FrontLayer {
  readonly element: HTMLCanvasElement;
  private readonly gl: WebGLRenderingContext;
  private readonly scaleLocation: WebGLUniformLocation | null;

  constructor() {
    this.element = document.createElement("canvas");
    this.element.className = "scene-layer scene-front";
    const gl = this.element.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error("WebGL is not available");
    this.gl = gl;

    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.scaleLocation = gl.getUniformLocation(program, "scale");
  }

  /** Size the drawing buffer and crop the 16:9 frame to cover the screen. */
  resize(width: number, height: number, videoAspect: number): void {
    // The video is 1080p: a denser buffer only costs fill rate.
    const ratio = Math.min(devicePixelRatio, 1);
    this.element.width = Math.round(width * ratio);
    this.element.height = Math.round(height * ratio);
    this.gl.viewport(0, 0, this.element.width, this.element.height);
    const { sx, sy } = cover(width, height, videoAspect);
    this.gl.uniform2f(this.scaleLocation, sx, sy);
  }

  draw(video: HTMLVideoElement): void {
    const gl = this.gl;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.element.remove();
  }
}

export class DepthScene {
  readonly back: BackLayer;
  readonly front: FrontLayer;
  private readonly video = document.createElement("video");
  private frameHandle = 0;
  private paused = false;
  private disposed = false;
  private readonly onResize = () => this.resize();

  constructor(private readonly root: HTMLElement, scene: SceneDef) {
    Object.assign(this.video, { muted: true, loop: true, playsInline: true, src: scene.packed ?? "" });
    this.video.disablePictureInPicture = true;
    this.back = new BackLayer(this.video);
    this.front = new FrontLayer();
    this.video.addEventListener("loadedmetadata", this.onResize);
    addEventListener("resize", this.onResize);
    root.append(this.back.element, this.front.element);
    void this.video.play().catch(() => {});
    this.scheduleFrame();
  }

  private get videoAspect(): number {
    // The packed frame holds two images side by side.
    return this.video.videoWidth ? this.video.videoWidth / 2 / this.video.videoHeight : 16 / 9;
  }

  private resize(): void {
    for (const layer of [this.back, this.front]) layer.resize(innerWidth, innerHeight, this.videoAspect);
  }

  private scheduleFrame(): void {
    if (this.disposed || this.paused) return;
    this.frameHandle = this.video.requestVideoFrameCallback(() => {
      this.front.draw(this.video);
      this.scheduleFrame();
    });
  }

  pause(): void {
    this.paused = true;
    this.video.cancelVideoFrameCallback(this.frameHandle);
    this.video.pause();
  }

  resume(): void {
    if (!this.paused || this.disposed) return;
    this.paused = false;
    void this.video.play().catch(() => {});
    this.scheduleFrame();
  }

  dispose(): void {
    this.disposed = true;
    this.video.cancelVideoFrameCallback(this.frameHandle);
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    removeEventListener("resize", this.onResize);
    this.front.dispose();
    this.root.replaceChildren();
  }
}
