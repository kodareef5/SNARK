// A teleport's six moves (shared/anim/emote-clips.ts): the server names them and plays them on those who go, so they pose
// to the same bits on both engines, no wheel page lists them, and the server's hit test poses a body playing one.

import { expect, test } from "bun:test";
import { HUMAN, HUMAN_BONES, B_FOOT_L, B_FOOT_R, B_HAND_L, B_HAND_R, B_CHEST } from "../../shared/anim/human.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { EMOTES, EMOTE_NUMBER, emoteClipId } from "../../shared/anim/emotes.ts";
import { AnimState, humanPose } from "../../shared/anim/pose.ts";
import { Solved, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { rayBody } from "../../shared/anim/zones.ts";
import { EMOTE_PAGES } from "../../client/core/ui/emotes.ts";
import { sourceClips } from "../../tools/simhash.ts";

const IDS = ["teleport_out_0", "teleport_out_1", "teleport_out_2", "teleport_in_0", "teleport_in_1", "teleport_in_2"];
const anim = sourceClips();

/** Every frame of each move posed and solved, and three rays through it, hashed; run as written on either engine. */
function poses(m: Record<string, any>): string {
  const st = new m.AnimState(), pose = new m.Pose(m.HUMAN_BONES), solved = new m.Solved(m.HUMAN_BONES);
  let h = 0x811c9dc5;
  const mix = (bytes: Uint8Array): void => {
    for (let k = 0; k < bytes.length; k++) h = Math.imul(h ^ bytes[k]!, 0x01000193);
  };
  const f = new Float32Array(1);
  for (const id of m.IDS) {
    const n = m.EMOTE_NUMBER.get(id), clip = m.anim.emotes[n];
    for (let frame = 0; frame < clip.frames + 8; frame++) {
      st.unpack(0);
      st.mode = 1;
      st.grounded = true;
      st.emote = n;
      st.emoteStart = 4000;
      m.humanPose(m.anim, st, 4000 + frame + 0.25, pose);
      m.solve(m.HUMAN, pose, solved);
      mix(new Uint8Array(solved.rot.buffer));
      mix(new Uint8Array(solved.pos.buffer));
      for (const [ox, oy, dx] of [[0, 1.6, 0], [0.1, 1.2, 0], [2, 1.4, -1]]) {
        h = Math.imul(h ^ m.rayBody(m.anim, st, 4000 + frame, 0, 0, 0, 0, ox, oy, dx === 0 ? 3 : 0.1, dx, 0, dx === 0 ? -1 : 0, 6), 0x01000193);
        f[0] = m.zoneHit.t;
        mix(new Uint8Array(f.buffer));
      }
    }
  }
  return (h >>> 0).toString(16);
}

const deps = { AnimState, Pose, Solved, HUMAN, HUMAN_BONES, EMOTE_NUMBER, IDS, anim, humanPose, solve, rayBody, zoneHit };

test("the six teleport moves are emotes written as code, in every pack's clips", () => {
  for (const id of IDS) {
    const n = EMOTE_NUMBER.get(id);
    expect(n).toBeDefined();
    const clip = anim.emotes[n!];
    expect(clip?.id).toBe(emoteClipId(id));
    // An out move outlasts the lock's 18 ticks; an in move is short.
    if (id.includes("out")) expect(clip!.frames).toBeGreaterThan(18);
    else expect(clip!.frames).toBeLessThanOrEqual(24);
  }
});

test("no wheel page lists a teleport move, and the arrivals leave the legs free", () => {
  const paged = new Set(EMOTE_PAGES.flatMap((p) => p.tags));
  for (const e of EMOTES.filter((x) => IDS.includes(x.id))) {
    expect(e.tags.some((t) => paged.has(t))).toBe(false);
    expect(e.loop).toBe(false);
    if (e.id.includes("_in_")) expect([e.mask, e.moving]).toEqual(["upper", true]);
  }
});

test("travellers brace with low hands and keep both feet on their gait", () => {
  const st = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  st.grounded = true;
  st.emoteStart = 100;
  for (const id of IDS) {
    const tick = id.includes("_out_") ? 117 : 108;
    st.emote = 0;
    humanPose(anim, st, tick, pose);
    solve(HUMAN, pose, solved);
    const feet = [B_FOOT_L, B_FOOT_R].map((foot) => solved.pos.slice(foot * 3, foot * 3 + 3));
    st.emote = EMOTE_NUMBER.get(id)!;
    humanPose(anim, st, tick, pose);
    solve(HUMAN, pose, solved);
    for (const [i, foot] of [B_FOOT_L, B_FOOT_R].entries()) {
      expect(solved.pos.slice(foot * 3, foot * 3 + 3)).toEqual(feet[i]!);
    }
    for (const hand of [B_HAND_L, B_HAND_R]) {
      expect(solved.pos[hand * 3 + 1]!).toBeLessThan(solved.pos[B_CHEST * 3 + 1]!);
      expect(solved.pos[hand * 3 + 2]!).toBeGreaterThan(solved.pos[B_CHEST * 3 + 2]!);
    }
  }
});

const node = Bun.which("node");
const nodeMajor = node ? Number((Bun.spawnSync([node, "--version"]).stdout.toString().match(/v(\d+)/) ?? [])[1]) : 0;

test("the teleport moves pose and are hit to the same bits under JavaScriptCore and V8", () => {
  const here = poses(deps);
  if (nodeMajor < 24) return;
  // Node is a second engine here only, as in tests/server/determinism.test.ts.
  const script = [
    'import { HUMAN, HUMAN_BONES } from "./shared/anim/human.ts";',
    'import { Pose } from "./shared/anim/clip.ts";',
    'import { EMOTE_NUMBER } from "./shared/anim/emotes.ts";',
    'import { AnimState, humanPose } from "./shared/anim/pose.ts";',
    'import { Solved, solve, zoneHit } from "./shared/anim/skeleton.ts";',
    'import { rayBody } from "./shared/anim/zones.ts";',
    'import { sourceClips } from "./tools/simhash.ts";',
    `const poses = ${poses.toString()};`,
    `console.log(poses({ AnimState, Pose, Solved, HUMAN, HUMAN_BONES, EMOTE_NUMBER, IDS: ${JSON.stringify(IDS)}, anim: sourceClips(), humanPose, solve, rayBody, zoneHit }));`,
  ].join("\n");
  const run = Bun.spawnSync([node!, "--no-warnings", "--input-type=module", "-e", script], { cwd: import.meta.dir + "/../.." });
  expect(run.stderr.toString()).toBe("");
  expect(run.stdout.toString().trim()).toBe(here);
});
