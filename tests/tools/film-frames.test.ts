import { expect, test } from "bun:test";
import { FramePacket } from "../../client/core/render/packet.ts";
import { SKATE_TRICKS, skateDirection, trickFor } from "../../shared/sim/skate-tricks.ts";
import { FAMILIES } from "../../tools/skate/move-takes.ts";
import { filmFrames } from "../../tools/snap.ts";

test("a film can draw a buffer uploaded between two pictures", () => {
  const packet = new FramePacket(), color = new Uint8ClampedArray(4);
  const resident = new Set<number>(), uploads: number[] = [];
  let pictures = 0;
  const take = (p: FramePacket) => {
    for (const u of p.uploads) { resident.add(u.buffer); uploads.push(u.buffer); }
    for (const id of p.drops) resident.delete(id);
  };
  const film = filmFrames(tick => {
    packet.uploads.length = packet.drops.length = 0;
    if (tick < 2) packet.uploads.push({ buffer: tick, data: new Uint8Array(1), slots: new Uint16Array(1) });
    if (tick === 1) packet.drops.push(0);
    packet.drawBuffer[0] = Math.min(tick, 1);
    return packet;
  }, { color, take, render(p) {
    take(p);
    expect(resident.has(p.drawBuffer[0]!)).toBe(true);
    color[0] = ++pictures;
  } });
  film.frame(0);
  const first = film.shot();
  film.frame(1);
  film.frame(2);
  expect(film.shot()[0]).toBe(2);
  expect(film.shot()[0]).toBe(2);
  expect(first[0]).toBe(1);
  expect([...resident]).toEqual([1]);
  expect(uploads).toEqual([0, 1]);
});

test("the skateboard film covers every trick with its playable direction", () => {
  const takes = FAMILIES.flatMap(f => f.takes);
  const tricks = new Set(takes.map(t => t.trick));
  for (const t of SKATE_TRICKS) expect(tricks.has(t.id)).toBe(true);
  for (const t of takes) {
    const row = SKATE_TRICKS[t.trick]!;
    if (!row.dirs.length) continue;
    const axis = (positive: string, negative: string) =>
      127 * (Number(t.keys.includes(positive)) - Number(t.keys.includes(negative)));
    expect(trickFor(row.family, skateDirection(axis("KeyD", "KeyA"), axis("KeyW", "KeyS")))).toBe(t.trick);
  }
});
