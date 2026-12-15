// The capsule mesh carries its lit strips and jet plumes.

/** The rows of the capsule's light strip (the material DROP_LIGHT draws): the lantern's glass, the mast lamp, a seam. */
export const LIGHT_LANTERN = 0;
export const LIGHT_LAMP = 1;
export const LIGHT_SEAM = 2;
/** The jet nozzle's row in the packed glow material. */
export const GLOW_JET = 4;
/** Seconds between a mast lamp's groups of flashes, and between the flashes of a group. */
export const LAMP_PERIOD = 8;
export const LAMP_BEAT = 0.5;
/** A capsule draw carries its tier count, ring and seed in one word. */
export function packEffect(count: number, ringed: boolean, look: number): number {
  return Math.max(0, Math.min(15, count)) + (ringed ? 16 : 0) + 32 * (look & 255);
}

const fract = (v: number): number => v - Math.floor(v);
const clamp = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** A tier's colour as light: 0xRRGGBB to linear red, green and blue, in `out`. */
export function dropTint(rgb: number, out: Float32Array | number[]): void {
  out[0] = Math.pow(Math.floor(rgb / 65536) / 255, 2.2);
  out[1] = Math.pow((Math.floor(rgb / 256) % 256) / 255, 2.2);
  out[2] = Math.pow((rgb % 256) / 255, 2.2);
}

/**
 * How bright the mast lamp is at `seconds`: `count` flashes half a second apart, then dark to the eighth second. It is
 * never wholly out, so the capsule is found at night between groups.
 */
export function lampBeat(seconds: number, count: number): number {
  const t = seconds - LAMP_PERIOD * Math.floor(seconds / LAMP_PERIOD);
  const k = Math.floor(t / LAMP_BEAT);
  const within = fract(t / LAMP_BEAT);
  return k < count ? 0.12 + 0.88 * smooth(0, 0.08, within) * (1 - smooth(0.3, 0.55, within)) : 0.12;
}

/**
 * The light of a point of the capsule's lit strip, into `out`: `row` is which strip (LIGHT_), `across` where the point
 * is across it from -1 to 1, and `e` the draw's effect.
 */
export function dropLight(out: Float32Array | number[], row: number, across: number, ex: number, ey: number, ez: number, ew: number): void {
  dropTint(ey, out);
  const count = ew % 16;
  // Hotter along the strip's middle, as a tube of glass is.
  const core = 1 - across * across;
  let lit = row === LIGHT_LAMP ? lampBeat(ex, count) : row === LIGHT_SEAM ? 0.25 : 0.2 + 0.8 * ez;
  lit *= 0.55 + 0.45 * core;
  const white = 1.4 * lit * lit * core * core;
  for (let c = 0; c < 3; c++) out[c] = out[c]! * (0.35 + 4.2 * lit) + white;
}

/** The nozzle emits a plume that fades along its length and across its edge. */
export function dropGlow(out: Float32Array | number[], row: number, u: number, facing: number, ex: number, ey: number, ez: number, ew: number): number {
  if (row !== GLOW_JET) return 0;
  dropTint(ey, out);
  const fuel = clamp(1 - u);
  const body = facing * facing;
  const look = Math.floor(ew / 32) % 256;
  const bands = 0.5 + 0.5 * Math.cos(38 * u - 21 * ex + look);
  const heart = fuel * fuel * smooth(0.55, 1, facing) * (0.6 + 0.4 * bands);
  for (let c = 0; c < 3; c++) out[c] = out[c]! * (0.4 + 2.6 * fuel * body) + 5 * heart * heart;
  return ez * fuel * fuel * (3 - 2 * fuel) * Math.min(0.96, 1.4 * body) * (0.8 + 0.2 * bands);
}

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));

/** A tier's colour as light, in GLSL: for the sky's text too (supply-sky.ts). */
export const DROP_TINT_GLSL = `
vec3 dropTint(float rgb) {
  return pow(vec3(floor(rgb/65536.0), mod(floor(rgb/256.0),256.0), mod(rgb,256.0))/255.0, vec3(2.2));
}`;

/** The same in GLSL, for a fragment text that declares `uniform vec4 uEffect`. */
export const DROP_GLSL = `${DROP_TINT_GLSL}
float lampBeat(float seconds, float count) {
  float t = mod(seconds, ${f(LAMP_PERIOD)});
  float k = floor(t/${f(LAMP_BEAT)}), within = fract(t/${f(LAMP_BEAT)});
  return k < count ? 0.12 + 0.88*smoothstep(0.0,0.08,within)*(1.0-smoothstep(0.3,0.55,within)) : 0.12;
}
vec3 dropLight(float row, float across, vec4 e) {
  vec3 tint = dropTint(e.y);
  float core = 1.0 - across*across;
  float lit = row == ${f(LIGHT_LAMP)} ? lampBeat(e.x, mod(e.w,16.0)) : row == ${f(LIGHT_SEAM)} ? 0.25 : 0.2 + 0.8*e.z;
  lit *= 0.55 + 0.45*core;
  return tint*(0.35 + 4.2*lit) + 1.4*lit*lit*core*core;
}
vec4 dropGlow(float row, float u, float facing, vec4 e) {
  vec3 tint = dropTint(e.y);
  if (row != ${f(GLOW_JET)}) return vec4(0.0);
  float fuel = clamp(1.0-u,0.0,1.0);
  float body = facing*facing;
  float look = mod(floor(e.w/32.0),256.0);
  float bands = 0.5 + 0.5*cos(38.0*u - 21.0*e.x + look);
  float heart = fuel*fuel*smoothstep(0.55,1.0,facing)*(0.6 + 0.4*bands);
  return vec4(tint*(0.4 + 2.6*fuel*body) + 5.0*heart*heart, e.z*fuel*fuel*(3.0-2.0*fuel)*min(0.96,1.4*body)*(0.8 + 0.2*bands));
}`;

/** The metal bands share the generator's alloy. Its glass carries current in the sender's colour. */
const metals = [[1, 1, 1], [.29, .32, .38], [.047, .059, .089], [.012, .016, .022], [1.27, .45, .09], [1.42, 1.38, 1.32]] as const;

export function dropMetal(rgb: Float64Array | number[], band: number): void {
  const tint = metals[band]!;
  for (let i = 0; i < 3; i++) rgb[i]! *= tint[i]!;
}

export function dropGlass(out: Float32Array | number[], u: number, v: number, facing: number, seconds: number, family: number, power: number, tier: number): void {
  const band = Math.floor(v);
  dropTint(band === 8 ? tier : family, out);
  const y = fract(v), a = 6.28*u + 2.6*y - 2*seconds;
  const wave = Math.sin(3*a + 1.6*Math.sin(9*y + seconds)) + .6*Math.sin(17*y - 4*u + seconds);
  const vein = Math.max(0, 1 - Math.abs(wave)*6);
  const rim = Math.max(1 - facing, Math.abs(2*y-1), Math.abs(2*u-1));
  const flash = Math.max(0, Math.cos(a*.5 + seconds*2)) ** 8;
  const facet = band === 6 ? .25 + .85*facing*facing : 1;
  const bright = facet * ((band === 7 ? 4 : 1.16) + .53*wave) + 1.6*flash + 2*vein + 1.65*rim**4;
  for (let c = 0; c < 3; c++) out[c] = power * (out[c]! * bright + .45*vein + .12*rim**6 + (band === 7 ? .55 : .01));
}

export const DROP_ALLOY_GLSL = `
vec3 dropMetal(float band) {
  ${metals.map((m, k) => `if (band == ${f(k)}) return vec3(${m.map(f).join(",")});`).join("\n  ")}
  return vec3(1.0);
}
vec3 dropGlass(vec2 uv, float facing, vec4 e) {
  float band = floor(uv.y);
  vec3 tint = dropTint(band == 8.0 ? e.w : e.y);
  float y = fract(uv.y), a = 6.28*uv.x + 2.6*y - 2.0*e.x;
  float wave = sin(3.0*a + 1.6*sin(9.0*y + e.x)) + 0.6*sin(17.0*y - 4.0*uv.x + e.x);
  float vein = max(0.0, 1.0-abs(wave)*6.0);
  float rim = max(1.0-facing, max(abs(2.0*y-1.0), abs(2.0*uv.x-1.0)));
  float flash = pow(max(0.0,cos(a*0.5+e.x*2.0)),8.0);
  float facet = band == 6.0 ? 0.25 + 0.85*facing*facing : 1.0;
  float bright = facet * ((band == 7.0 ? 4.0 : 1.16) + 0.53*wave) + 1.6*flash + 2.0*vein + 1.65*pow(rim,4.0);
  return e.z*(tint*bright + 0.45*vein + 0.12*pow(rim,6.0) + (band == 7.0 ? 0.55 : 0.01));
}`;

/** Palette vaults keep their light on coloured inlays and shade the neutral armour by its slope. */
export function flatVault(out: Float32Array | number[], palette: Uint8Array, index: number, up: number, facing: number, power: number, tally: boolean): void {
  const r = palette[index * 4]! / 255, g = palette[index * 4 + 1]! / 255;
  const glass = tally ? 1 : smooth(.12, .62, Math.abs(r - g));
  const light = .74 + .36*up + .46*(1-facing)**2 + 3.4*glass*power;
  for (let i = 0; i < 3; i++) {
    const c = palette[index * 4 + i]! / 255;
    out[i] = c * light * (.44 + .56*c);
  }
}

export const FLAT_VAULT_GLSL = `
  if (uEffect.y > 0.0 && uEffect.w < 0.0) {
    float glass = uEffect.w == -2.0 ? 1.0 : smoothstep(0.12,0.62,abs(vColor.r-vColor.g));
    float gain = 0.74 + 0.36*n.y + 0.46*(1.0-facing)*(1.0-facing) + 3.4*glass*uEffect.z;
    light = vColor * gain * (0.44 + 0.56*vColor);
  }
`;
