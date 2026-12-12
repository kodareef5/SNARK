// What a field's shell costs a GPU (client/core/render/field-shell.ts), measured as fire's is (tools/bench/fire-cost.ts):
// each text drawn full screen at 1,024 square in Chrome on this machine's GPU, blended, by timer query, seven rounds,
// the median, in ms a megapixel. The shell from outside, whole and struck; from within; as a far rim; and the meeting
// line (field-line.ts): LIT with a shell near less LIT with none. Gates: 0.10 outside, 0.06 within, 0.01 the line. Then
// the water round dry shells (dry-path.ts): LIT with one, two (medium) and four held less LIT with none, the eye in one
// under the sea, and a dry shell's wall from within; gate 0.048 for four, which is 0.1 ms at 1080p.
//
//   bun tools/bench/field-fill.ts

import { tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { airFrame } from "../../client/core/render/atmosphere.ts";
import { DRY_LEVEL, DRY_SHELLS } from "../../client/core/render/dry-path.ts";
import { FIELD_FRAGMENT, FIELD_VERTEX, SHELL_DRY, SHELL_INSIDE, SHELL_WHOLE, STRIKE_STEP } from "../../client/core/render/field-shell.ts";
import { FIELDS_AT, FRAME, FRAME_FLOATS } from "../../client/core/render/packet.ts";
import { LATE, PROGRAMS, withDefines } from "../../client/core/render/programs.ts";
import { skyFrame, theSky } from "../../client/core/render/sky.ts";
import { findChrome } from "../chrome.ts";
import { look, timeRuns } from "../probe-lit/sky.ts";

/** The gates, in ms a megapixel. */
export const GATES = { outside: 0.1, within: 0.06, line: 0.01, dry: 0.048 } as const;

/** Dry shells the eye's rays to the wall meet: the eye inside the first, 8 m under the surface. */
const DRY: readonly (readonly number[])[] = [[0, 0, 0, 7], [2, -1, 6, 3], [-2, 1, 6.5, 3], [0, 3, 9, 4]];

/**
 * A triangle over the whole screen for the shell's fragment text: the near face of a shell 14 m across seen from 30 m,
 * or its far face from within, its way from the centre turning across the screen as a ball's does.
 */
const FACE = `#version 300 es
uniform vec4 uShell, uLook;
out vec3 vRel, vDir;
flat out vec4 vA;
flat out vec2 vB;
void main() {
  vec2 at = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vRel = vec3(at.x * 14.0, at.y * 14.0, 30.0);
  vDir = normalize(vec3(at.x * 0.8, at.y * 0.8, uShell.y > 0.5 ? 1.0 : -1.0));
  vA = vec4(14.0, uShell.x, uShell.z, uShell.w);
  vB = uLook.xy;
  gl_Position = vec4(at, 0.0, 1.0);
}`;

/** The frame block at noon, with a shell's four strikes and, where `near`, a shell 14 m across 10 m ahead; `dry` dry shells held. */
function frame(near: boolean, dry = 0): number[] {
  const f = new Float32Array(FRAME_FLOATS);
  if (dry > 0) {
    f.set([8, dry, 1, 0, 0.004, 0.02, 0.03, 0, 0.06, 0.15, 0.2], DRY_LEVEL);
    for (let k = 0; k < dry; k++) f.set(DRY[k]!, DRY_SHELLS + 4 * k);
  }
  skyFrame(16, theSky(), f);
  airFrame(f, theSky(), 16, 0, 0, 0, 4000, 0, true);
  f[FRAME.eyeHeight] = 10;
  if (near) f.set([0, 0, 10, 14, 0, 0, 0, 0, 1, 0, 37], FIELDS_AT);
  // Four strikes on the first shell, of each age.
  for (let j = 0; j < 4; j++) {
    const x = 0.3 * (j - 1.5), l = Math.hypot(x, 0.2, 1);
    f.set([x / l, 0.2 / l, -1 / l, STRIKE_STEP + 0.1 + 0.15 * j], FIELDS_AT + 12 + 4 * j);
  }
  return [...f];
}

export interface FieldFill {
  renderer: string;
  timer: boolean;
  /** ms a megapixel of each run, by its name. */
  ms: Record<string, number>;
}

/** Times each look of the shell on medium and into high's light target, and LIT with and without a shell near on high. */
export async function fieldFill(): Promise<FieldFill> {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome to measure in");
  LATE.field ??= { vertex: FIELD_VERTEX, fragment: FIELD_FRAGMENT };
  const matrix = [...look(0, 0.1, 1)];
  const shell = (name: string, tier: Tier, light: boolean, flags: number, strikes: number, phase = 0): Record<string, unknown> => {
    const text = PROGRAMS.field!(tier, "rgba", false, light);
    return { name, vertex: FACE, fragment: withDefines(text.fragment, text.defines), samplers: {}, frame: frame(true), matrix, uniforms: { uShell: [flags, (flags & SHELL_INSIDE) !== 0 ? 1 : 0, strikes, 0], uLook: [1, phase, 0, 0], uGlow: [0.4, 0.5, 0.6, flags & SHELL_DRY ? 8 : 0], uFrom: [0] } };
  };
  // A wall full screen 5 m ahead for LIT, as the sky's timing page has it, on high, which draws the line on what stands:
  // every other thing the fragment text reads from its vertex text is nothing.
  const lit = PROGRAMS.flat!(tierOf("high"), "rgba", false, true), litText = withDefines(lit.fragment, lit.defines);
  const ins = [...litText.matchAll(/^\s*(flat\s+)?in\s+(?:highp\s+)?(\w+)\s+(\w+);/gm)].filter((m) => m[3] !== "vRel" && m[3] !== "vColor");
  const wall = `#version 300 es\nout vec3 vRel;\nflat out vec3 vColor;\n${ins.map((m) => `${m[1] ?? ""}out ${m[2]} ${m[3]};`).join("\n")}\nvoid main() {\n  vec2 at = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;\n  vRel = vec3(at.x * 3.0, at.y * 2.0 - 0.5, 5.0);\n  gl_Position = vec4(at, 0.5, 1.0);\n  vColor = vec3(0.6, 0.4, 0.3);\n${ins.map((m) => `  ${m[3]} = ${m[2]}(0);`).join("\n")}\n}`;
  const wallRun = (name: string, near: boolean, dry = 0): Record<string, unknown> => ({ name, vertex: wall, fragment: litText, samplers: lit.samplers, frame: frame(near, dry), matrix });
  const medium = tierOf("medium"), high = tierOf("high");
  const runs = [
    shell("outside, struck, medium", medium, false, SHELL_WHOLE, 1),
    shell("outside, struck, high", high, true, SHELL_WHOLE, 1),
    shell("outside, high", high, true, SHELL_WHOLE, 0),
    shell("within, struck, high", high, true, SHELL_WHOLE | SHELL_INSIDE, 1),
    shell("within, medium", medium, false, SHELL_WHOLE | SHELL_INSIDE, 0),
    shell("rising, high", high, true, SHELL_WHOLE, 1, 0.5),
    shell("rim, high", high, true, 0, 0),
    shell("flat rim, low poly", tierOf("lowpoly"), false, 0, 0),
    wallRun("LIT, no shell near", false),
    wallRun("LIT, a shell near", true),
    wallRun("LIT, one dry shell", false, 1),
    wallRun("LIT, two dry shells", false, 2),
    wallRun("LIT, four dry shells", false, 4),
    { ...shell("dry wall within, high", high, true, SHELL_WHOLE | SHELL_INSIDE | SHELL_DRY, 0), frame: frame(true, 1) },
  ];
  const t = await timeRuns(chrome, runs);
  return { renderer: String(t.renderer), timer: Boolean(t.timer), ms: Object.fromEntries(runs.map((r) => [r.name, t[r.name as string] as number])) };
}

if (import.meta.main) {
  const cost = await fieldFill();
  const ms = cost.ms;
  console.log(`full screen at 1,024 square on ${cost.renderer}, blended, ${cost.timer ? "by timer query" : "by the clock"}, in ms a megapixel:`);
  for (const [name, v] of Object.entries(ms)) console.log(`  ${name.padEnd(28)} ${v.toFixed(4)}`);
  const outside = Math.max(ms["outside, struck, medium"]!, ms["outside, struck, high"]!);
  const within = Math.max(ms["within, struck, high"]!, ms["within, medium"]!);
  const line = ms["LIT, a shell near"]! - ms["LIT, no shell near"]!;
  const row = (name: string, v: number, gate: number): string => `  ${name.padEnd(28)} ${v.toFixed(4)}  gate ${gate}${v <= gate ? "" : "  MISS"}`;
  console.log("gates:");
  console.log(row("outside", outside, GATES.outside));
  console.log(row("within", within, GATES.within));
  console.log(row("the meeting line", line, GATES.line));
  console.log(row("one dry shell", ms["LIT, one dry shell"]! - ms["LIT, no shell near"]!, GATES.dry));
  console.log(row("four dry shells", ms["LIT, four dry shells"]! - ms["LIT, no shell near"]!, GATES.dry));
}
