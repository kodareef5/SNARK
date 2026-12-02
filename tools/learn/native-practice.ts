// Each example comes from the quicker clean flight of an actor and its reflection on the same street.
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BodyKeys } from "../../shared/flight/body.ts";
import { NATIVE_CONT, NATIVE_HEADS, NATIVE_INPUTS, NATIVE_LAYOUT, NATIVE_TICKS, nativeKeys, observeNative } from "../../shared/flight/suit-native.ts";
import { forwardFast, readNet, type Net } from "../../shared/learn/net.ts";
import { NativeCourse } from "./native-course.ts";

const buttons = NATIVE_HEADS[0];
export const PRACTICE_WIDTH = NATIVE_INPUTS + NATIVE_CONT + buttons;

/** Reflects the player's view across the vertical plane through its forward axis. */
export function mirrorNative(obs: Float32Array, out: Float32Array): void {
  out.set(obs);
  for (const i of [0, 3, 6]) out[i] = -out[i]!;
  const swap = (a: number, b: number) => {
    const was = out[a]!;
    out[a] = out[b]!;
    out[b] = was;
  };
  const heights = 23, rays = 48;
  for (let row = 0; row < 5; row++) {
    const at = heights + row * 5;
    swap(at, at + 4);
    swap(at + 1, at + 3);
  }
  for (let i = 1; i < 4; i++) swap(rays + i, rays + 8 - i);
}

export class PracticeFlight {
  readonly course = new NativeCourse();
  private readonly keys = new BodyKeys();
  private readonly obs = new Float32Array(NATIVE_INPUTS);
  private readonly reflected = new Float32Array(NATIVE_INPUTS);
  private readonly sticks = new Float32Array(NATIVE_CONT);
  private data = new Float32Array(PRACTICE_WIDTH * 32);
  decisions = 0;

  get rows(): Float32Array {
    return this.data.subarray(0, this.decisions * PRACTICE_WIDTH);
  }

  fly(net: Net, stage: number, seed: number, mirror: boolean): void {
    const c = this.course;
    c.reset(stage, seed, true);
    this.decisions = 0;
    let pitch = 0;
    while (!c.done) {
      observeNative(c.world, c.body, c.goal, this.obs, pitch);
      if (mirror) mirrorNative(this.obs, this.reflected);
      const action = forwardFast(net, mirror ? this.reflected : this.obs);
      for (let i = 0; i < NATIVE_CONT; i++) {
        const value = Math.min(1, Math.max(-1, action[i]!));
        this.sticks[i] = mirror && (i === 0 || i === 2) ? -value : value;
      }
      const at = this.decisions * PRACTICE_WIDTH;
      if (at + PRACTICE_WIDTH > this.data.length) {
        const more = new Float32Array(this.data.length * 2);
        more.set(this.data);
        this.data = more;
      }
      this.data.set(this.obs, at);
      this.data.set(this.sticks, at + NATIVE_INPUTS);
      let choice = 0;
      for (let i = 0; i < buttons; i++) {
        this.data[at + NATIVE_INPUTS + NATIVE_CONT + i] = action[NATIVE_CONT + i]!;
        if (action[NATIVE_CONT + i]! > action[NATIVE_CONT + choice]!) choice = i;
      }
      this.decisions++;
      for (let held = 0; held < NATIVE_TICKS && !c.done; held++) {
        nativeKeys(c.body, pitch, this.sticks, choice, this.keys);
        pitch = this.keys.pitch;
        c.step(this.keys);
      }
    }
  }
}

function clean(flight: PracticeFlight): boolean {
  const c = flight.course;
  return c.success && !c.contacts && !c.hardLandings;
}

export function choosePractice(original: PracticeFlight, mirror?: PracticeFlight): PracticeFlight | null {
  if (mirror && clean(mirror) && (!clean(original) || mirror.course.ticks + 3 < original.course.ticks)) return mirror;
  return clean(original) ? original : null;
}

export function nativePractice(net: Net, out: string, from: number, seeds: number) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(seeds) || seeds < 1 || from < 1 || from + 3 * seeds - 1 > 32768) {
    throw Error("All practice seeds must fit the training range 1..32768");
  }
  const original = new PracticeFlight(), mirror = new PracticeFlight();
  const byStageLane: Record<string, { original: number; mirror: number; skipped: number }> = {};
  const dest = dirname(out);
  mkdirSync(dest, { recursive: true });
  const temp = mkdtempSync(join(dest, ".practice-")), file = join(temp, "rows.bin");
  let playedDecisions = 0, rows = 0;
  try {
    const fd = openSync(file, "wx");
    try {
      for (let stage = 0; stage < 5; stage++) {
        const count = (stage === 4 ? 3 : 1) * seeds;
        for (let seed = from; seed < from + count; seed++) {
          original.fly(net, stage, seed, false);
          playedDecisions += original.decisions;
          if (stage === 4) {
            mirror.fly(net, stage, seed, true);
            playedDecisions += mirror.decisions;
          }
          const winner = choosePractice(original, stage === 4 ? mirror : undefined);
          const key = stage + "/" + original.course.lane;
          const tally = byStageLane[key] ??= { original: 0, mirror: 0, skipped: 0 };
          if (!winner) {
            tally.skipped++;
            continue;
          }
          if (winner === original) tally.original++;
          else tally.mirror++;
          writeFileSync(fd, winner.rows);
          rows += winner.decisions;
        }
      }
    } finally {
      closeSync(fd);
    }
    if (!rows) throw Error("The actor made no clean flights");
    renameSync(file, out);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { from, seeds, streetSeeds: 3 * seeds, rows, width: PRACTICE_WIDTH, playedDecisions, byStageLane };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    model: { type: "string" }, out: { type: "string" }, from: { type: "string", default: "1024" }, seeds: { type: "string", default: "768" },
  } });
  if (!values.model || !values.out) throw Error("Give --model actor.json and --out rows.bin");
  if (resolve(values.model) === resolve(values.out)) throw Error("The dataset needs its own output path");
  const net = readNet(JSON.parse(readFileSync(values.model, "utf8")), NATIVE_LAYOUT);
  if (typeof net === "string") throw Error(net);
  console.log(JSON.stringify(nativePractice(net, values.out, Number(values.from), Number(values.seeds))));
}
