// A tame kept into a soul ball leaves the snapshot at once; its still copy (Characters.keepGhost) is drawn where it
// stood, as the dead are, with no id, digitizing into the ball (client/core/soul-show.ts). It casts no shadow past half
// gone, it is refused for a body not drawn lately or far from the event, and there are four at most.

import { expect, test } from "bun:test";
import type { AppFrame } from "../../client/core/frame.ts";
import { GHOSTS } from "../../client/core/render/characters.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { SoulShow } from "../../client/core/soul-show.ts";
import { makeHandle } from "../../shared/ids.ts";
import { EVENT_BALL } from "../../shared/net/protocol.ts";
import { TUBE_SADDLE, sceneWorld } from "../fixtures/sceneworld.ts";
import { TUBE } from "../fixtures/textured.ts";

/** Tubes in their saddles at `places` ahead of the camera, drawn until their meshes have come, and a show to keep them. */
function stage(places: readonly (readonly [number, number])[]) {
  const w = sceneWorld();
  for (const [x, z] of places) w.place(TUBE, x, z, { colors: [8, 7, 14, 6], yaw: Math.PI / 2, saddle: TUBE_SADDLE });
  const show = new SoulShow(w.reg);
  w.scene.soulShow = show;
  // The pops' particles are not what is looked at here, and this card is not given what details draw with.
  w.scene.souls = false;
  for (let f = 0; f < 12; f++) w.frame(100);
  /** A keep of body `id` at (x, z) told with no thrower, as a stow with none tells it. */
  const kept = (id: number, x: number, z: number): void =>
    show.step({ session: { events: [{ kind: EVENT_BALL, kill: true, thrower: 0, tame: makeHandle(id, 0), item: w.kind(TUBE), x, y: 0, z, far: 0.25, vy: 2 }] }, sceneMs: w.now() } as unknown as AppFrame);
  return { w, show, kept };
}

const tubes = (w: ReturnType<typeof stage>["w"], p: FramePacket): number[] => [...Array(p.drawCount).keys()].filter((d) => p.drawMesh[d] === w.mesh(TUBE));
/** The tubes drawn, each once however many of its sections are drawn. */
const instances = (w: ReturnType<typeof stage>["w"], p: FramePacket): number => {
  const firsts = new Map<number, number>();
  for (const d of tubes(w, p)) firsts.set(p.drawFirst[d]!, p.drawInstances[d]!);
  return [...firsts.values()].reduce((n, k) => n + k, 0);
};
const casting = (w: ReturnType<typeof stage>["w"], p: FramePacket): number => {
  let n = 0;
  for (let c = 0; c < p.casterCount; c++) if (p.casterMesh[c] === w.mesh(TUBE)) n += p.casterInstances[c]!;
  return n;
};
const picked = (w: ReturnType<typeof stage>["w"], id: number): number => w.raster.pickId.reduce((n, v) => n + (v === id ? 1 : 0), 0);

test("a kept tame's copy is drawn after its body is gone, with no id, digitizing away", () => {
  const { w, kept } = stage([[32, 25]]);
  const id = w.remote.id[0]!;
  expect(picked(w, id)).toBeGreaterThan(100);
  kept(id, 32, 25);
  w.remote.count = 0;
  // The ball opens at once with no thrower: the copy is whole, then goes from the wash.
  let p = w.frame(0);
  expect(instances(w, p)).toBe(1);
  expect(picked(w, id)).toBe(0);
  const amounts: number[] = [];
  for (let f = 0; f < 5; f++) {
    p = w.frame(100);
    const d = tubes(w, p);
    amounts.push(d.length ? p.drawDigit[d[0]! * 4 + 3]! : -1);
  }
  expect(amounts.every((a) => a > 0 && a < 1)).toBe(true);
  for (let k = 1; k < amounts.length; k++) expect(amounts[k]!).toBeGreaterThan(amounts[k - 1]!);
  // Gone whole by two ticks before the shut, and its copy let go.
  for (let f = 0; f < 6; f++) p = w.frame(100);
  expect(instances(w, p)).toBe(0);
});

test("the copy casts a shadow while less than half gone, and none past it", () => {
  const { w, kept } = stage([[32, 25]]);
  kept(w.remote.id[0]!, 32, 25);
  w.remote.count = 0;
  const seen: [number, number][] = [];
  for (let f = 0; f < 8; f++) {
    const p = w.frame(f === 0 ? 0 : 50);
    const d = tubes(w, p);
    if (d.length) seen.push([p.drawDigit[d[0]! * 4 + 3]!, casting(w, p)]);
  }
  const before = seen.filter(([a]) => a < 0.5), after = seen.filter(([a]) => a > 0.5);
  expect(before.length).toBeGreaterThan(0);
  expect(after.length).toBeGreaterThan(0);
  expect(before.every(([, c]) => c > 0)).toBe(true);
  expect(after.every(([, c]) => c === 0)).toBe(true);
});

test("no copy is made of a body not drawn lately, or drawn far from where the event says", () => {
  const late = stage([[32, 25]]);
  const id = late.w.remote.id[0]!;
  late.w.remote.count = 0;
  for (let f = 0; f < 14; f++) late.w.frame(0);
  late.kept(id, 32, 25);
  expect(instances(late.w, late.w.frame(0))).toBe(0);
  const far = stage([[32, 25]]);
  far.kept(far.w.remote.id[0]!, 36, 25);
  far.w.remote.count = 0;
  expect(instances(far.w, far.w.frame(0))).toBe(0);
});

test("four copies at most are drawn at once, the nearest", () => {
  const places = [[30, 24], [32, 25], [34, 26], [36, 27], [33, 34]] as const;
  const { w, kept } = stage(places);
  expect(GHOSTS).toBe(4);
  const ids = places.map((_, i) => w.remote.id[i]!);
  places.forEach(([x, z], i) => kept(ids[i]!, x, z));
  w.remote.count = 0;
  const p = w.frame(0);
  expect(instances(w, p)).toBe(4);
});
