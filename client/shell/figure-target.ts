// A stat sheet's figure on its stage (core figure-load.ts, render/figure-late.ts). After the finish, the frame's figure
// draws go into a small target of their own, cleared clear and many-sampled for clean edges, and are read back into the
// sheet's picture without waiting: a fence says when the copy has come, a frame or more later, and one is in flight at
// most. Until a copy comes, and while the context is lost, the sheet keeps the picture it has.

import { FRAME_FLOATS, type FigureDraw, type FramePacket } from "../core/render/packet.ts";
import { UNIT } from "../core/render/programs.ts";
import type { GlRenderer } from "./gl.ts";

/** Samples a pixel at most: the figure's edges are its outline on the glass. */
const SAMPLES = 4;
/** Frames with no figure before the stage lets its targets go. */
const LET_GO = 60;
/** Milliseconds a copy into the picture may take, on average, before the figure is drawn every other frame. */
const SLOW_COPY = 0.5;

// A triangle over the whole target at the far depth, from its vertex's number alone.
const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 1.0, 1.0);
}`;
// Where the depth test lets it, the sample is the figure's: it is made whole.
const COVER = `#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0, 0.0, 0.0, 1.0); }`;
// The resolved picture, its colour shared out by its cover and its rows top first, as a page's picture is.
const STRAIGHT = `#version 300 es
precision highp float;
uniform highp sampler2D uPicture;
uniform int uHeight;
out vec4 o;
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(uPicture, ivec2(q.x, uHeight - 1 - q.y), 0);
  o = c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}`;

/** What the stage's frame block swaps in and back out of the packet while the figure is drawn. */
interface Kept {
  readonly frame: Float32Array;
  readonly sun: Float32Array;
  light: number;
  fogStart: number;
  fogEnd: number;
  cascades: number;
  split: number;
}

class Stage {
  private readonly gl: WebGL2RenderingContext;
  private readonly renderer: GlRenderer;
  private readonly kept: Kept = { frame: new Float32Array(FRAME_FLOATS), sun: new Float32Array(3), light: 0, fogStart: 0, fogEnd: 0, cascades: 0, split: 0 };
  private made: {
    many: WebGLFramebuffer; color: WebGLRenderbuffer; depth: WebGLRenderbuffer;
    resolved: WebGLFramebuffer; picture: WebGLTexture;
    out: WebGLFramebuffer; straight: WebGLRenderbuffer;
    pack: WebGLBuffer; block: WebGLBuffer;
    width: number; height: number;
  } | null = null;
  private cover: WebGLProgram | null = null;
  private unpremultiply: WebGLProgram | null = null;
  private heightAt: WebGLUniformLocation | null = null;
  /** A stage whose programs would not link draws nothing. */
  private broken = false;
  private fence: WebGLSync | null = null;
  private pending: { image: FigureDraw["image"]; width: number; height: number; stamp: number } | null = null;
  private idle = 0;
  private skip = 0;
  /** The average time a copy into the picture takes, in milliseconds. */
  copyMs = 0;

  constructor(renderer: GlRenderer) {
    this.renderer = renderer;
    this.gl = renderer.gl;
  }

  /** The renderer's call after the finish, where the frame has a figure. */
  draw(p: FramePacket): void {
    const gl = this.gl, f = p.figure!;
    this.idle = 0;
    f.copyMs = this.copyMs;
    if (f.to <= f.from || this.fence || gl.isContextLost()) return;
    if (this.copyMs > SLOW_COPY && (++this.skip & 1) === 1) return;
    const w = Math.max(1, f.width), h = Math.max(1, f.height);
    const m = this.target(w, h);
    if (!m || !this.programs()) return;
    gl.bindBuffer(gl.UNIFORM_BUFFER, m.block);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, f.frame);
    gl.bindFramebuffer(gl.FRAMEBUFFER, m.many);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    // The figure's colour alone: its programs' alpha is not its cover.
    gl.colorMask(true, true, true, false);
    this.swap(p, f);
    const drawn = this.renderer.drawRange(p, f.from, f.to, f.viewProj, m.block);
    this.restore(p);
    gl.colorMask(false, false, false, true);
    if (drawn) {
      gl.depthFunc(gl.GREATER);
      gl.depthMask(false);
      gl.useProgram(this.cover);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
    }
    gl.colorMask(true, true, true, true);
    if (drawn) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, m.many);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, m.resolved);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.out);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.unpremultiply);
      gl.uniform1i(this.heightAt, h);
      gl.activeTexture(gl.TEXTURE0 + UNIT.details);
      gl.bindTexture(gl.TEXTURE_2D, m.picture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, m.pack);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      this.pending = { image: f.image, width: w, height: h, stamp: f.stamp };
      gl.useProgram(null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  /** Each frame before the interface is shown: a copy that has come goes into its picture; a stage long unused lets go. */
  land(): void {
    const gl = this.gl;
    if (gl.isContextLost()) {
      // A lost context's objects are gone with it: the stage starts again once it is back.
      this.fence = this.pending = this.made = this.cover = this.unpremultiply = null;
      return;
    }
    if (this.fence && this.pending && this.made) {
      const status = gl.clientWaitSync(this.fence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(this.fence);
      this.fence = null;
      const got = this.pending;
      this.pending = null;
      if (status === gl.WAIT_FAILED) return;
      const t = performance.now(), image = got.image;
      if (image.width !== got.width || image.height !== got.height) {
        image.data = new Uint8ClampedArray(got.width * got.height * 4);
        image.width = got.width;
        image.height = got.height;
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.made.pack);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, image.data);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      image.version++;
      image.stamp = got.stamp;
      this.copyMs += (performance.now() - t - this.copyMs) * 0.1;
      return;
    }
    if (++this.idle > LET_GO && this.made && !this.fence) this.letGo();
  }

  /** Swaps the figure's light into the packet for its draws. */
  private swap(p: FramePacket, f: FigureDraw): void {
    const k = this.kept;
    k.frame.set(p.frame);
    k.sun.set(p.sun);
    k.light = p.light;
    k.fogStart = p.fogStart;
    k.fogEnd = p.fogEnd;
    k.cascades = p.cascadeCount;
    k.split = p.split;
    p.frame.set(f.frame);
    p.sun.set(f.sun);
    p.light = f.light;
    // No fog, no shadow cascades and one depth range: the stage is a clear room.
    p.fogStart = 1e7;
    p.fogEnd = 2e7;
    p.cascadeCount = 0;
    p.split = 0;
  }

  private restore(p: FramePacket): void {
    const k = this.kept;
    p.frame.set(k.frame);
    p.sun.set(k.sun);
    p.light = k.light;
    p.fogStart = k.fogStart;
    p.fogEnd = k.fogEnd;
    p.cascadeCount = k.cascades;
    p.split = k.split;
  }

  /** The stage's targets at `w` by `h` pixels, made again at a new size. */
  private target(w: number, h: number): Stage["made"] {
    const gl = this.gl;
    if (this.made && this.made.width === w && this.made.height === h) return this.made;
    if (this.made) this.letGo();
    const samples = Math.min(SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
    const many = gl.createFramebuffer()!, color = gl.createRenderbuffer()!, depth = gl.createRenderbuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, many);
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const resolved = gl.createFramebuffer()!, picture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + UNIT.details);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolved);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    const out = gl.createFramebuffer()!, straight = gl.createRenderbuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out);
    gl.bindRenderbuffer(gl.RENDERBUFFER, straight);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, straight);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    const pack = gl.createBuffer()!, block = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, w * h * 4, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindBuffer(gl.UNIFORM_BUFFER, block);
    gl.bufferData(gl.UNIFORM_BUFFER, FRAME_FLOATS * 4, gl.DYNAMIC_DRAW);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (this.made = { many, color, depth, resolved, picture, out, straight, pack, block, width: w, height: h });
  }

  private letGo(): void {
    const gl = this.gl, m = this.made;
    if (!m) return;
    gl.deleteFramebuffer(m.many);
    gl.deleteFramebuffer(m.resolved);
    gl.deleteFramebuffer(m.out);
    gl.deleteRenderbuffer(m.color);
    gl.deleteRenderbuffer(m.depth);
    gl.deleteRenderbuffer(m.straight);
    gl.deleteTexture(m.picture);
    gl.deleteBuffer(m.pack);
    gl.deleteBuffer(m.block);
    this.made = null;
  }

  /** The stage's two programs, linked the first time; false until they are. */
  private programs(): boolean {
    if (this.cover && this.unpremultiply) return true;
    if (this.broken) return false;
    const gl = this.gl;
    const link = (fragment: string): WebGLProgram | null => {
      const program = gl.createProgram()!;
      for (let k = 0; k < 2; k++) {
        const shader = gl.createShader(k === 0 ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER)!;
        gl.shaderSource(shader, k === 0 ? VERTEX : fragment);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
      gl.deleteProgram(program);
      return null;
    };
    this.cover = link(COVER);
    this.unpremultiply = link(STRAIGHT);
    if (!this.cover || !this.unpremultiply) return !(this.broken = true);
    gl.useProgram(this.unpremultiply);
    gl.uniform1i(gl.getUniformLocation(this.unpremultiply, "uPicture"), UNIT.details);
    this.heightAt = gl.getUniformLocation(this.unpremultiply, "uHeight");
    gl.useProgram(null);
    return true;
  }
}

/** The figure's stage for `renderer`, which it draws into after each frame's finish. */
export function figureTarget(renderer: GlRenderer): { land(): void } {
  const stage = new Stage(renderer);
  renderer.aside = (p) => stage.draw(p);
  return stage;
}
