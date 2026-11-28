import { expect, test } from "bun:test";
import { Details } from "../../client/core/details/details.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { wakeFoam } from "../../client/core/render/detailtext.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DETAIL_WAKE, FramePacket } from "../../client/core/render/packet.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { AnimState, LAYER_FLINCH } from "../../shared/anim/pose.ts";
import { CreatureAnim } from "../../shared/anim/creature.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { effectOf, type PackDetails } from "../../shared/pack/details.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { parseMap, writeMap } from "../../shared/world/mapfile.ts";
import { createMapWorld } from "../../server/world.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { flatMap } from "../fixtures/map.ts";

const reg = coreRegistry(), boat = reg.index.get("core:boat")!;
const rig = buildRig({ id: "core:boat", skeleton: "core:boat", names: ["chassis", "outboard"], parent: [-1, 0], rest: [0, 0, 0, 0, .98, -3.48], sockets: [
  { name: "wake_left", bone: 0, x: .84, y: .6, z: -3.05 }, { name: "wake_right", bone: 0, x: -.84, y: .6, z: -3.05 },
  { name: "spray_left", bone: 0, x: 1.04, y: .6, z: .95 }, { name: "spray_right", bone: 0, x: -1.04, y: .6, z: .95 },
  { name: "engine", bone: 1, x: 0, y: .38, z: -.22 },
] }, NO_CLIPS)!;
const art: PackDetails = {
  atlas: { offset: 0, side: 128 }, inputs: "test", pictures: [{ id: "test:particle", cell: 0, regions: [-1, -1], grey: 1, flat: 1 }],
  effects: ["wake", "spray", "smoke"].map(name => effectOf(`test:${name}`, { pictures: ["particle"], count: 1, shape: "point", life: 1, size: .2, colour: [240, 240, 240], speed: 0, gravity: 0, reach: 90 }, () => 0)),
  sheets: [{ owner: "core:boat", cues: {
    boat_wake: { effects: ["wake_left", "wake_right"].map(from => ({ effect: 0, from, at: "now", on: [3] })) },
    boat_spray: { effects: ["spray_left", "spray_right"].map(from => ({ effect: 1, from, at: "now", on: [3] })) },
    engine_smoke: { effects: [{ effect: 2, from: "engine", at: "now" }] },
  } }],
};
function fixture(sheet = art) {
  const world = createMapWorld(reg, parseMap(writeMap(flatMap(2, { seaLevel: 3 }))));
  const details = new Details(reg, sheet, defaultPalette(), kind => kind === boat ? new CreatureAnim(rig, .01, 0) : null), remote = new RemoteSample();
  remote.count = 1; remote.id[0] = 9; remote.gen[0] = 1; remote.kind[0] = boat;
  remote.x[0] = remote.z[0] = 64; remote.y[0] = 2.65; remote.vehicleQw[0] = 1; remote.vehicleEngineCondition[0] = 1;
  const cam = new Camera(); cam.x = 64; cam.y = 6; cam.z = 54; cam.aspect = 16 / 9; cam.update();
  const packet = new FramePacket(), tier = tierOf("medium");
  const frame = (tick: number) => { remote.tick = tick; packet.detailCount = 0; details.frame(packet, cam, remote, [], [], null, world.hf, tier, tick * 1000 / 30, world); };
  return { details, remote, frame, world };
}
/** The particles of the sheet's own effects, which the hull's bow sheet and rooster tail (details/water.ts) follow. */
const own = (details: Details): number[] => [...Array(details.pool.count).keys()].filter((i) => details.pool.effect[i]! < art.effects.length);

test("moving boat wakes resolve both native sockets onto visible water, never duplicate a cue at each socket", () => {
  const { details, remote, frame } = fixture(); frame(0); expect(details.pool.count).toBe(0);
  remote.z[0] = 65; frame(4); const made = own(details); expect(made.length).toBe(4);
  expect(made.map((i) => details.pool.effect[i])).toEqual([0, 0, 1, 1]);
  for (const i of made) expect(details.pool.y[i]).toBeCloseTo(3.025, 4);
  expect(details.pool.x[made[0]!]).toBeCloseTo(64.84, 4); expect(details.pool.x[made[1]!]).toBeCloseTo(63.16, 4);
  const all = details.pool.count; frame(4); expect(details.pool.count).toBe(all);
  for (let tick = 5; tick < 45; tick++) frame(tick);
  expect(details.pool.count).toBe(0);
});

test("marine emitters reject land, airborne and sunken hulls, inverted frames and teleport trails", () => {
  for (const mode of ["land", "air", "sunk", "inverted", "teleport"] as const) {
    const { details, remote, frame, world } = fixture(); frame(0);
    if (mode === "land") world.hf.seaLevel = -Infinity;
    if (mode === "air") remote.y[0] = 5;
    if (mode === "sunk") remote.y[0] = 1;
    if (mode === "inverted") { remote.vehicleQw[0] = 0; remote.vehicleQz[0] = 1; }
    remote.z[0] = mode === "teleport" ? 100 : 65;
    frame(4); expect(details.pool.count).toBe(0);
  }
});

test("damaged outboard smoke follows its steering joint, stops underwater, and bounded wakes do not catch up after a stall", () => {
  const { details, remote, frame } = fixture();
  remote.vehicleEngineCondition[0] = .4; remote.vehicleEngineOn[0] = 1; remote.steering[0] = .55;
  frame(0); expect(details.pool.count).toBe(1);
  expect(details.pool.x[0]).toBeCloseTo(64 + Math.sin(.55) * .22, 4);
  expect(details.pool.y[0]).toBeCloseTo(4.01, 4);
  remote.vehicleEngineOn[0] = 0;
  for (let tick = 1; tick <= 300; tick++) { remote.z[0] = 64 + tick / 5; frame(tick); }
  expect(details.pool.count).toBeLessThanOrEqual(48);
  const before = details.pool.count; remote.z[0] = 127; frame(600); expect(details.pool.count).toBeLessThanOrEqual(before);
  for (let tick = 601; tick < 645; tick++) frame(tick); expect(details.pool.count).toBe(0);
  remote.y[0] = 0; remote.vehicleEngineOn[0] = 1; frame(650); expect(details.pool.count).toBe(0);
});


test("a floating hull surface cue starts on visible water rather than its submerged keel", () => {
  const sheet: PackDetails = { ...art, sheets: [{ owner: "core:boat", cues: { struck: { effects: [{ effect: 0, from: "ground", at: "now", on: [3] }] } } }] };
  const { details, remote, frame } = fixture(sheet); frame(0);
  const state = new AnimState(); state.layer = LAYER_FLINCH; state.layerStart = 1;
  remote.anim[0] = state.pack(); remote.cue[0] = state.packCue(); frame(1);
  expect(details.pool.count).toBe(1); expect(details.pool.y[0]).toBeCloseTo(3.025, 4);
});

test("stern foam is seeded and flows out of the hull, with the outside wake and bow spray stronger through a turn", () => {
  const effects = [...art.effects];
  effects[0] = { ...effects[0]!, face: "flat", pass: "blend", speed: [0.2,0.2] };
  effects[1] = { ...effects[1]!, speed: [2,2], up: .6 };
  const { details, remote, frame } = fixture({...art, effects});
  frame(0);
  let count = 0;
  for (let i=1;i<=5;i++) {
    const a=i*.13;
    remote.x[0]=64+8*(1-Math.cos(a)); remote.z[0]=64+8*Math.sin(a);
    remote.yaw[0]=a;remote.vehicleQy[0]=Math.sin(a/2);remote.vehicleQw[0]=Math.cos(a/2);
    count = details.pool.count; frame(i*4);
  }
  const pool = details.pool;
  // The sheet's answers are the last made in a frame.
  count = pool.count - 4;
  expect(Array.from(pool.effect.subarray(count, count + 4))).toEqual([0, 0, 1, 1]);
  expect(Array.from(pool.age.subarray(count, count + 4))).toEqual([0, 0, 0, 0]);
  for(let i=count;i<count+2;i++) {
    expect(pool.flags[i]).toBe(DETAIL_WAKE);
    expect(pool.widthScale[i]).toBeLessThan(.7);
  }
  const outward=(i:number)=>pool.vx[i]!*Math.cos(.65)-pool.vz[i]!*Math.sin(.65);
  expect(outward(count)).toBeGreaterThan(0);
  expect(outward(count+1)).toBeLessThan(-outward(count));
  expect(pool.vy[count+3]).toBeGreaterThan(pool.vy[count+2]!);
  const a=[0,0,0],b=[0,0,0];
  wakeFoam(0,.4,.2,a);wakeFoam(0,.4,.82,b);
  expect(Math.abs(a[0]!-b[0]!)).toBeGreaterThan(.01);
  wakeFoam(0,1,.2,a);expect(a[0]).toBe(0);
});

test("a planing hull throws a low bow sheet out to each side and a rooster tail behind it; a slow one neither", () => {
  const run = (step: number) => {
    const { details, remote, frame } = fixture(); frame(0);
    remote.z[0] = 64 + step; frame(4);
    const bow = details.effectOf("splash/bow"), fan = details.effectOf("splash/tail"), pool = details.pool;
    // The bow's sheets at the spray sockets to each side; the tail's from the drive on the middle line.
    const sheets = [...Array(pool.count).keys()].filter((i) => pool.effect[i] === bow && Math.abs(pool.x[i]! - 64) > 0.5);
    const tail = [...Array(pool.count).keys()].filter((i) => pool.effect[i] === fan || (pool.effect[i] === bow && Math.abs(pool.x[i]! - 64) <= 0.5));
    return { pool, sheets, tail };
  };
  // 2.5 m in four ticks is near 19 m/s, past twice the boat's planing speed of 8.
  const fast = run(2.5);
  // Past 1.3 times its planing speed, two a side each beat.
  expect(fast.sheets.length).toBe(4);
  for (const i of fast.sheets) {
    const out = Math.sign(fast.pool.x[i]! - 64), vx = fast.pool.vx[i]!, vy = fast.pool.vy[i]!, vz = fast.pool.vz[i]!;
    // Out to its own side, forward, and lower than it goes across.
    expect(vx * out).toBeGreaterThan(0);
    expect(vz).toBeGreaterThan(-0.5);
    expect(vy).toBeLessThan(Math.hypot(vx, vz));
  }
  expect(fast.tail.length).toBeGreaterThanOrEqual(2);
  for (const i of fast.tail) expect(fast.pool.vz[i]!).toBeLessThan(0);
  const slow = run(0.3);
  expect([slow.sheets.length, slow.tail.length]).toEqual([0, 0]);
});

test("a hull played again from an earlier tick throws its bow sheet again, as a tool replaying a pass does", () => {
  const { details, remote, frame } = fixture();
  const bow = details.effectOf("splash/bow");
  const sheets = (): number => [...Array(details.pool.count).keys()].filter((i) => details.pool.effect[i] === bow).length;
  frame(100); remote.z[0] = 66.5; frame(104);
  expect(sheets()).toBeGreaterThan(0);
  for (let tick = 105; tick < 160; tick++) frame(tick);
  expect(sheets()).toBe(0);
  remote.z[0] = 64; frame(100); remote.z[0] = 66.5; frame(104);
  expect(sheets()).toBeGreaterThan(0);
});

test("through a turn a planing hull throws more and larger bow sheets on its outside than its inside", () => {
  const { details, remote, frame } = fixture(); frame(0);
  const bow = details.effectOf("splash/bow"), pool = details.pool;
  const sides = { outside: { n: 0, size: 0 }, inside: { n: 0, size: 0 } };
  // A turn to its right, 20 m across, near 20 m/s: its outside is to its left.
  for (let i = 1; i <= 8; i++) {
    const a = i * 0.13;
    remote.x[0] = 64 + 20 * (1 - Math.cos(a)); remote.z[0] = 64 + 20 * Math.sin(a);
    remote.yaw[0] = a; remote.vehicleQy[0] = Math.sin(a / 2); remote.vehicleQw[0] = Math.cos(a / 2);
    frame(i * 4);
    for (let k = 0; k < pool.count; k++) {
      if (pool.effect[k] !== bow || pool.age[k]! > 0.15) continue;
      const right = (pool.x[k]! - remote.x[0]!) * Math.cos(a) - (pool.z[k]! - remote.z[0]!) * Math.sin(a);
      const side = right > 0 ? sides.inside : sides.outside;
      side.n++;
      side.size += pool.size[k]!;
    }
  }
  expect(sides.inside.n).toBeGreaterThan(0);
  expect(sides.outside.n).toBeGreaterThan(sides.inside.n);
  expect(sides.outside.size / sides.outside.n).toBeGreaterThan(1.3 * (sides.inside.size / sides.inside.n));
});
