// The lab puts its bodies down where they can do what the scene asks of them.
import { expect, test } from "bun:test";
import { draw } from "../../tools/decide/random.ts";
import { build, limbsClear } from "../../tools/decide/setups.ts";

test("a blocker stands facing down its corridor, the way it will leave", () => {
  const s = draw("blocker", 500014), b = build(s);
  try {
    const st = s.standers[0]!, e = b.standers[0]!.e;
    expect(st.yaw).toBeDefined();
    expect(b.lab.world.ents.yaw[e]).toBe(st.yaw!);
  } finally {
    b.lab.host.shutdown();
  }
});

test("a rex's goal is one its whole body can stand at, facing the way it comes in", () => {
  // Miami 500025 put the goal at the end of an alcove its middle fits and its head does not.
  const s = draw("miami", 500025), b = build(s), w = b.lab, reg = w.world.reg, move = reg.move[reg.index.get(s.kind)!]!;
  try {
    const ents = w.world.ents, x = ents.x[b.mover]!, z = ents.z[b.mover]!;
    const comes = Math.round((Math.atan2(b.goal.x - x, b.goal.z - z) / (2 * Math.PI)) * 65536) & 0xffff;
    expect(limbsClear(w, move, b.goal.x, b.goal.z, comes)).toBe(true);
  } finally {
    w.host.shutdown();
  }
});
