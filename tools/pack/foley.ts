import type { Wav } from "./sound.ts";

interface Foley {
  seconds: number;
  attackMs: number;
  seed: number;
  noise: [level: number, decayMs: number, cutoffHz: number];
  modes: [hz: number, level: number, decayMs: number][];
}

/** The pack stores the synthesized take as samples, just like recorded sound. */
export function renderFoley(text: string, voice: string): Wav {
  const f: Foley | undefined = JSON.parse(text)[voice], rate = 24000;
  if (!f || !(f.seconds >= 0.01 && f.seconds <= 5) || !(f.attackMs > 0) ||
      !Number.isInteger(f.seed) || !Array.isArray(f.noise) || !Array.isArray(f.modes) ||
      ![f.noise, ...f.modes].every(row => row.length === 3 && row.every(n => Number.isFinite(n) && n > 0))) {
    throw new Error(`invalid foley voice ${voice}`);
  }
  const samples = new Float32Array(Math.round(f.seconds * rate));
  const [noiseLevel, noiseDecay, cutoff] = f.noise;
  const filter = 1 - Math.exp(-2 * Math.PI * cutoff / rate);
  let state = f.seed, noise = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate, ms = t * 1000;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    noise += filter * (state / 0x80000000 - 1 - noise);
    let value = noise * noiseLevel * Math.exp(-ms / noiseDecay);
    for (const [hz, level, decay] of f.modes) value += level * Math.sin(2 * Math.PI * hz * t) * Math.exp(-ms / decay);
    samples[i] = value * (1 - Math.exp(-ms / f.attackMs));
  }
  return { rate, channels: [samples] };
}
