// Run the same course at the branch point and on the feature, then exchange CPU cores.
import { TICK_DT } from "../../shared/coords.ts";
import { Body, MODE_SWIM, MODE_WALK, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";

const world = flatWorld(), shark = world.kind("core:great_white_shark"), survivor = world.kind("core:survivor");
world.hf.seaLevel = 12;
world.structs.add(world.kind("core:ceiling"), 60, 13, 80, 0, 0, 1);
const courses = [
  ["swimmer", world.reg.move[survivor]!, false],
  ["wild", world.reg.move[shark]!, false],
  ["mounted", world.reg.tamedMove[shark]!, false],
  ["walker", world.reg.move[survivor]!, true],
  ["airborne shark", world.reg.tamedMove[shark]!, true],
] as const;

for (const [name, params, air] of courses) {
  if (name === "airborne shark" && !params.breach) continue;
  const b = new Body(), times: number[] = [];
  b.x = 64;
  for (let sample = 0; sample < 25; sample++) {
    const start = performance.now();
    for (let tick = 0; tick < 60000; tick++) {
      if (!(tick % 30)) {
        b.z = 64; b.y = air ? 45 : 5; b.mode = air ? MODE_WALK : MODE_SWIM;
        b.grounded = false; b.vz = air ? 8 : params.swimSpeed; b.vy = air ? -2 : 0;
        b.tilt = 0; b.regenWait = 0; b.yaw = 0;
      }
      stepBody(world, b, 0, air ? 0 : 127, 0, air ? -8000 : 0, 0, params, TICK_DT);
    }
    if (sample >= 5) times.push((performance.now() - start) * 1e6 / 60000);
  }
  if (b.mode !== (air ? MODE_WALK : MODE_SWIM) || !Number.isFinite(b.z)) throw new Error(name + " left its course");
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, nsPerStep: (times[9]! + times[10]!) / 2 }));
}
