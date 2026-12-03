// A rock's masks hold the successive mixes of its stone, paint and metal.
import { PAINTED_GRAIN_LAYERS, paintedGrainMaterial } from "../../../content/rock-grain.ts";
import type { PackMaterial } from "../../../shared/pack/pack.ts";
import type { ProgramText } from "./programs.ts";
import { UNIT } from "./programs.ts";
export { ROCK_HEIGHT_FRAGMENT, ROCK_FINISH_FRAGMENT } from "../texgen/rock.ts";

export const ROCK_GENERATED = [0, 1, 2, 3, 7, 8, 11, 12] as const;
export const ROCK_SIDE = 512;
export const ROCK_ATLAS_BYTES = (4 * ROCK_SIDE * ROCK_SIDE - 1) / 3 * 4 * ROCK_GENERATED.length;
export const ROCK_PEAK_BYTES = ROCK_ATLAS_BYTES + 8 * ROCK_SIDE * ROCK_SIDE;
export const GRAIN_UNIT = UNIT.atlas;
export const PAINT_UNITS = [UNIT.prints, UNIT.texgen, UNIT.faces] as const;

/** The five painted tiles keep their full span. The eight 512-pixel recipes cover half that span. */
export function rockTileMetres(layer: number): number {
  if (layer === 3) return 0.375;
  if (layer === 12) return 0.125;
  return layer >= 4 && layer <= 6 || layer === 9 || layer === 10 ? 1.5 : 0.75;
}

/** Slope per pixel and the measured centre and contrast of each recipe's light, in array order. */
export const ROCK_FINISH = [
  [2.013759572, 1.079344511, 1.900228882],
  [2.013759572, 1.041483283, 1.768963158],
  [0.492695695, 0.997804224, 1.599065185],
  [1.249695503, 0.979092002, 2.171272278],
  [0.450058909, 1.008636951, 1.745206237],
  [1.0417168, 0.981620252, 2.054697275],
  [0.575793635, 0.999822855, 1.096570969],
  [2.353459045, 1.027052283, 1.077493072],
] as const;

const PAINT_NAMES: readonly string[] = PAINTED_GRAIN_LAYERS.map(paintedGrainMaterial);

/** Material pages fill their existing places in the table. An evicted texture can return in the same slot. */
export class RockPaint {
  private readonly materials: readonly PackMaterial[];
  private readonly slots = [[], [-1, -1, -1], [-1, -1]];
  private scanAfter = 0;

  constructor(materials: readonly PackMaterial[]) {
    this.materials = materials;
  }

  frame(): void {
    if (this.scanAfter > 0) this.scanAfter--;
  }

  ready(kind: number, textures: ReadonlyMap<number, unknown>): readonly number[] | undefined {
    const slots = this.slots[kind]!;
    if (slots.includes(-1) && !this.scanAfter) {
      this.scanAfter = 15;
      for (const material of this.materials) {
        const i = PAINT_NAMES.indexOf(material.id);
        if (i >= 0 && i < 3) this.slots[1]![i] = material.mask;
        else if (i >= 3) this.slots[2]![i - 3] = material.mask;
      }
    }
    for (const slot of slots) if (!textures.has(slot)) return;
    return slots;
  }
}

export const ROCK_LAYERS = [[0, 1, 2, 3], [4, 5, 6], [7, 8, 9, 10, 11, 12]] as const;

export function rockSurface(text: ProgramText, kind: number): ProgramText {
  const layers = ROCK_LAYERS[kind]!;
  const samplers: Record<string, number> = { ...text.samplers, uRockMask: UNIT.maps + 3 };
  if (layers.length > 4) samplers.uRockMask2 = UNIT.maps + 4;
  let paint = 0;
  const reads = layers.map((layer, index) => {
    const slot = ROCK_GENERATED.findIndex(value => layer === value);
    const scale = `uRockSpan / ${rockTileMetres(layer)}`;
    let read = "";
    if (slot >= 0) {
      samplers.uRockGrain = GRAIN_UNIT;
      read = `textureGrad(uRockGrain,vec3(uv*k,${slot}.0),dx*k,dy*k)`;
    } else {
      const name = `uRockPaint${paint}`;
      samplers[name] = PAINT_UNITS[paint++]!;
      read = `textureGrad(${name},uv*k,dx*k,dy*k)`;
    }
    return `  ${index === layers.length - 1 ? "" : `if (layer == ${index}) `}{ float k = ${scale}; return ${read}.rgb; }`;
  });
  const uniforms = Object.keys(samplers).filter(name => name.startsWith("uRock")).map(name =>
    `uniform highp ${name === "uRockGrain" ? "sampler2DArray" : "sampler2D"} ${name};`).join("\n");
  const weights = ["1.0", "m.r", "m.g", "m.b", "n.r", "n.g"].slice(0, layers.length);
  const count = layers.length;
  const shader = `${uniforms}
uniform float uRockSpan;
vec3 rockLayer(int layer,vec2 uv,vec2 dx,vec2 dy) {
${reads.join("\n")}
}
void rockSurface(inout vec3 albedo,inout vec2 bump,float metal,vec2 uv) {
  vec2 dx=dFdx(uv), dy=dFdy(uv);
  float near=1.0-smoothstep(12.0,20.0,length(vRel));
  if (near<=0.0) return;
  vec3 m=textureGrad(uRockMask,uv,dx,dy).rgb;
  ${count > 4 ? "vec3 n=textureGrad(uRockMask2,uv,dx,dy).rgb;" : ""}
  float weights[${count}]=float[${count}](${weights.join(",")});
  int first=0, second=0;
  float largest=0.0, next=0.0, left=1.0;
  for (int i=${count-1};i>=0;i--) {
    weights[i]*=left;
    left-=weights[i];
  }
  for (int i=0;i<${count};i++) {
    float w=weights[i];
    if (w>largest) { second=first; next=largest; first=i; largest=w; }
    else if (w>next) { second=i; next=w; }
  }
  vec3 grain=rockLayer(first,uv,dx,dy);
  if (next>0.06) grain=mix(grain,rockLayer(second,uv,dx,dy),next/(largest+next));
  ${kind === 1 ? "float vein=smoothstep(0.08,0.55,metal);" : ""}
  albedo*=mix(1.0,2.0*grain.r*grain.r,near*${kind === 1 ? "mix(0.75,1.0,vein)" : "1.0"});
  bump+=near*(grain.gb*2.0-1.0)*${(0.5*127/255).toFixed(9)}${kind === 1 ? "*mix(0.6,1.0,vein)" : ""};
}
`;
  const fragment = text.fragment.replace("vec3 bumped(vec2 b)", shader + "vec3 bumped(vec2 b)")
    .replace("vec3 n = bumped(bump);", "rockSurface(albedo,bump,mro.b,uv);\n  vec3 n = bumped(bump);");
  return { ...text, fragment, samplers };
}
