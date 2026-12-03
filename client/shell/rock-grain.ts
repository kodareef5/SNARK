// The first close rock starts the recipes. Until its grain and weights arrive it draws its ordinary material.
import { rockGrainKind } from "../../content/rock-grain.ts";
import { rockGrainMetres } from "../../content/rock-grain-span.ts";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import type { ProgramText } from "../core/render/programs.ts";
import { POST_VERTEX } from "../core/render/post.ts";
import { ROCK_ATLAS_BYTES, ROCK_PEAK_BYTES, ROCK_SIDE, GRAIN_UNIT, PAINT_UNITS, ROCK_FINISH, ROCK_FINISH_FRAGMENT, ROCK_GENERATED, ROCK_HEIGHT_FRAGMENT, RockPaint, rockSurface } from "../core/render/rock-grain.ts";

const SIDE = ROCK_SIDE, ROWS = 128, COMPLETE = 0x91b1;
interface Linked { program: WebGLProgram }
type Compile<P> = (variant: number, surface: (text: ProgramText) => ProgramText) => P;

function generator(gl: WebGL2RenderingContext, fragment: string): WebGLProgram {
  const program = gl.createProgram()!;
  for (const type of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER]) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, type === gl.VERTEX_SHADER ? POST_VERTEX : fragment);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return program;
}

export class RockGrain<P extends Linked> {
  private readonly gl: WebGL2RenderingContext;
  private readonly parallel: boolean;
  private readonly floating: boolean;
  private readonly compile: Compile<P>;
  private readonly paint: RockPaint;
  private readonly programs = new WeakMap<P, (P | null)[]>();
  private readonly spans = new WeakMap<P, WebGLUniformLocation | null>();
  private readonly checked = new WeakSet<P>();
  private atlas: WebGLTexture | null = null;
  private scratch: WebGLTexture | null = null;
  private fb: WebGLFramebuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private passes: WebGLProgram[] = [];
  private next = 0;
  private row = 0;
  private wanted = false;

  constructor(gl: WebGL2RenderingContext, materials: readonly PackMaterial[], compile: Compile<P>) {
    this.gl = gl;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile") !== null;
    this.floating = gl.getExtension("EXT_color_buffer_float") !== null;
    this.paint = new RockPaint(materials);
    this.compile = compile;
  }

  /** The next frame must reserve peak storage before allocating. The finished atlas releases its scratch. */
  get bytes(): number {
    if (!this.wanted || !this.floating || this.next < 0) return 0;
    return this.next === ROCK_GENERATED.length ? ROCK_ATLAS_BYTES : ROCK_PEAK_BYTES;
  }

  private clearPasses(): void {
    const gl = this.gl;
    for (const pass of this.passes) gl.deleteProgram(pass);
    this.passes.length = 0;
    gl.deleteTexture(this.scratch);
    gl.deleteFramebuffer(this.fb);
    gl.deleteVertexArray(this.vao);
    this.scratch = this.fb = this.vao = null;
  }

  private allocate(anisotropy: (target: number) => void): boolean {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + GRAIN_UNIT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas = gl.createTexture());
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 10, gl.RGBA8, SIDE, SIDE, ROCK_GENERATED.length);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    anisotropy(gl.TEXTURE_2D_ARRAY);
    gl.activeTexture(gl.TEXTURE0 + PAINT_UNITS[0]);
    gl.bindTexture(gl.TEXTURE_2D, this.scratch = gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32F, SIDE, SIDE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.fb = gl.createFramebuffer();
    this.vao = gl.createVertexArray();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.scratch, 0);
    const height = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.atlas, 0, 0);
    const colour = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return height && colour;
  }

  /** Draws a strip of height a frame, then reads the finished layer for its slopes. A tier without grain releases the shared atlas and any unfinished work. */
  frame(near: number, reserved: number, anisotropy: (target: number) => void): boolean {
    const gl = this.gl;
    this.paint.frame();
    if (!(near & 5)) {
      if (this.atlas || this.passes.length) {
        this.clearPasses();
        gl.deleteTexture(this.atlas);
        this.atlas = null;
      }
      this.wanted = false;
      this.next = this.row = 0;
      return false;
    }
    if (!this.wanted || !this.floating || this.next < 0 || this.next >= ROCK_GENERATED.length) return false;
    if (!this.passes.length) {
      this.passes = [generator(gl, ROCK_HEIGHT_FRAGMENT), generator(gl, ROCK_FINISH_FRAGMENT)];
      return false;
    }
    if (!this.atlas) {
      if (reserved < ROCK_PEAK_BYTES) return false;
      if (this.parallel && this.passes.some(p => !gl.getProgramParameter(p, COMPLETE))) return false;
      if (this.passes.some(p => !gl.getProgramParameter(p, gl.LINK_STATUS))) {
        this.clearPasses();
        this.next = -1;
        return false;
      }
      if (!this.allocate(anisotropy)) {
        this.clearPasses();
        gl.deleteTexture(this.atlas);
        this.atlas = null;
        this.next = -1;
        return true;
      }
    }
    const [height, finish] = this.passes;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.bindVertexArray(this.vao);
    gl.viewport(0, this.row, SIDE, ROWS);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.scratch, 0);
    gl.useProgram(height!);
    gl.uniform1i(gl.getUniformLocation(height!, "uLayer"), ROCK_GENERATED[this.next]!);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.row += ROWS;
    if (this.row < SIDE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(null);
      return true;
    }
    this.row = 0;
    gl.viewport(0, 0, SIDE, SIDE);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.atlas, 0, this.next);
    gl.activeTexture(gl.TEXTURE0 + PAINT_UNITS[0]);
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.useProgram(finish!);
    gl.uniform1i(gl.getUniformLocation(finish!, "uHeight"), PAINT_UNITS[0]);
    const calibration = ROCK_FINISH[this.next]!;
    gl.uniform3f(gl.getUniformLocation(finish!, "uFinish"), calibration[0], calibration[1], calibration[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    if (++this.next === ROCK_GENERATED.length) {
      gl.activeTexture(gl.TEXTURE0 + GRAIN_UNIT);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      this.clearPasses();
    }
    return true;
  }

  choose(material: PackMaterial, textures: ReadonlyMap<number, WebGLTexture>, base: P, variant: number, near: number): P | undefined {
    const kind = rockGrainKind(material.id);
    if (kind < 0 || !(near & (1 << kind)) || !textures.has(material.mask) || kind === 2 && !textures.has(material.mask2)) return;
    if (kind !== 1) {
      this.wanted = true;
      if (this.next !== ROCK_GENERATED.length) return;
    }
    const slots = this.paint.ready(kind, textures);
    if (!slots) return;
    let variants = this.programs.get(base);
    if (!variants) this.programs.set(base, variants = []);
    const program = variants[kind] === undefined ? variants[kind] = this.compile(variant, text => rockSurface(text, kind)) : variants[kind];
    if (!program) return;
    const gl = this.gl;
    if (!this.checked.has(program)) {
      if (this.parallel && !gl.getProgramParameter(program.program, COMPLETE)) return;
      if (!gl.getProgramParameter(program.program, gl.LINK_STATUS)) {
        gl.deleteProgram(program.program);
        variants[kind] = null;
        return;
      }
      this.checked.add(program);
    }
    for (let i = 0; i < slots.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + PAINT_UNITS[i]!);
      gl.bindTexture(gl.TEXTURE_2D, textures.get(slots[i]!)!);
    }
    return program;
  }

  span(program: P, material: PackMaterial): void {
    let at = this.spans.get(program);
    if (at === undefined) {
      at = this.gl.getUniformLocation(program.program, "uRockSpan");
      this.spans.set(program, at);
    }
    this.gl.uniform1f(at, rockGrainMetres(material.id));
  }
}
