import { expect, test } from "bun:test";
import { MeshSender } from "../../client/core/render/mesh-sender.ts";
import { FramePacket } from "../../client/core/render/packet.ts";

const MB = 1 << 20;
const mesh = (slot: number, bytes: number) => ({ slot, mesh: 0, level: 0, data: new Uint8Array(bytes).map((_, i) => i % 251), indexCount: 6, indexBytes: 2 as const, quads: true });

test("a mesh larger than a frame's megabyte goes up in parts, in order, and is done with its last", () => {
  const sender = new MeshSender<string>(), big = mesh(7, 2.5 * MB), done: string[] = [];
  sender.add(big, "big");
  const parts: { at: number | undefined; whole: number | undefined; bytes: number }[] = [];
  const sent = new Uint8Array(big.data.length);
  for (let frame = 0; frame < 3; frame++) {
    const p = new FramePacket();
    expect(sender.step(p, (tag) => done.push(tag))).toBe(Math.min(MB, 2.5 * MB - frame * MB));
    expect(p.assetUploads.length).toBe(1);
    const u = p.assetUploads[0]!;
    sent.set(u.data, u.at ?? 0);
    parts.push({ at: u.at, whole: u.whole, bytes: u.data.length });
    expect(done).toEqual(frame === 2 ? ["big"] : []);
  }
  expect(parts).toEqual([{ at: 0, whole: 2.5 * MB, bytes: MB }, { at: MB, whole: 2.5 * MB, bytes: MB }, { at: 2 * MB, whole: 2.5 * MB, bytes: 0.5 * MB }]);
  expect(sent).toEqual(big.data);
  expect(sender.waiting).toBe(0);
});

test("small meshes go whole and together, up to the frame's megabyte", () => {
  const sender = new MeshSender<number>(), done: number[] = [];
  const KB400 = 400 * 1024;
  for (let k = 0; k < 5; k++) sender.add(mesh(k, KB400), k);
  const p = new FramePacket();
  sender.step(p, (tag) => done.push(tag));
  // Two whole and the first part of the third.
  expect(p.assetUploads.map((u) => [u.slot, u.at, u.data.length])).toEqual([[0, undefined, KB400], [1, undefined, KB400], [2, 0, MB - 2 * KB400]]);
  expect([done, sender.waiting]).toEqual([[0, 1], 3]);
});

test("clearing the queue names each mesh still waiting", () => {
  const sender = new MeshSender<string>(), lost: string[] = [];
  sender.add(mesh(1, 3 * MB), "a");
  sender.add(mesh(2, 10), "b");
  sender.step(new FramePacket(), () => {});
  sender.clear((tag) => lost.push(tag));
  expect([lost, sender.waiting]).toEqual([["a", "b"], 0]);
});
