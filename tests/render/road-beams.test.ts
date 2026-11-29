import { expect, test } from "bun:test";
import { tierOf, forTouch } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { FRAME, FramePacket } from "../../client/core/render/packet.ts";
import { PROGRAMS, withDefines } from "../../client/core/render/programs.ts";
import { HEADLIGHT_RANGE, REVERSE_RANGE, RoadBeams, roadLight } from "../../client/core/render/road-beams.ts";
import { skyFrame, theSky } from "../../client/core/render/sky.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { Stage, squareMesh } from "../fixtures/stage.ts";
import { compileErrors, linkErrors } from "../fixtures/glsl.ts";
import { flatWorld } from "../fixtures/world.ts";

const head = [.7, .8, 2, .2] as const, rear = [.6, .7, -2, .1] as const;
const chassis = () => Float64Array.from([1,0,0,0, 0,1,0,0, 0,0,1,0]);
function drive() {
  const world = flatWorld(3), cam = new Camera(), p = new FramePacket(), beams = new RoadBeams(), m = chassis();
  cam.x = 96; cam.z = 64;
  p.lit = true; p.frame[FRAME.exposure] = 1;
  const write = (front: number, reverse: number, now = 0) => { beams.begin(p); beams.write(p, 0, 1, m, head, rear, front, reverse, cam, world, now); };
  const ground = (x: number, z: number) => roadLight(p.frame, x, 0, z, 0, 1, 0);
  return { world, cam, p, m, write, ground };
}

test("both banks light the road, with wide shoulders and a low cutoff", () => {
  const { write, ground, p } = drive();
  write(1, 1);
  expect(ground(0, 62)).toBeGreaterThan(.15);
  expect(ground(6, 32)).toBeLessThan(ground(0, 32));
  expect(ground(15, 32)).toBe(0);
  expect(roadLight(p.frame, 0, 1.4, 62, 0, 0, -1)).toBeGreaterThan(.3);
  expect(roadLight(p.frame, 0, 3, 62, 0, 0, -1)).toBe(0);
  expect(roadLight(p.frame, 0, 1, 32, 0, 0, 1)).toBe(0);
  expect(ground(0, 2 + HEADLIGHT_RANGE)).toBe(0);
  expect(ground(0, -6)).toBeGreaterThan(0);
  expect(ground(0, -2 - REVERSE_RANGE)).toBe(0);
  expect(ground(0, 0)).toBe(0);
  write(0, 1);
  expect(ground(0, 32)).toBe(0);
  expect(ground(0, -6)).toBeGreaterThan(0);
  write(0, 0);
  expect(ground(0, -6)).toBe(0);
});

test("the cutoff follows a banked car and both receivers respect exposure", () => {
  const { write, ground, p, m } = drive();
  write(1, 0);
  const strength = ground(0, 32);
  p.frame[FRAME.exposure] = 5000;
  write(1, 0);
  expect(ground(0, 32) * 5000).toBeCloseTo(strength, 5);
  p.lit = false; p.frame[FRAME.exposure] = 0;
  write(1, 0);
  expect(ground(0, 32)).toBeCloseTo(strength, 5);
  // A quarter roll sends the beam's top toward -X and its left shoulder up.
  m[0] = 0; m[1] = -1; m[4] = 1; m[5] = 0; m[7] = 1;
  write(1, 0, 200);
  expect(roadLight(p.frame, -1, 4, 20, 0, 0, -1)).toBeGreaterThan(0);
  expect(roadLight(p.frame, -4, 1, 20, 0, 0, -1)).toBe(0);
});

test("a broad wall lights on its face and clips the road behind it as a car moves", () => {
  const { write, ground, p, m, world, cam } = drive();
  const wall = world.kind("core:wall");
  for (let k = -3; k <= 3; k++) world.structs.add(wall, cam.x + k * 3, 1.5, cam.z + 16, 0, 0, 1);
  write(1, 0);
  expect(roadLight(p.frame, 0, .8, 15.9, 0, 0, -1)).toBeGreaterThan(.5);
  expect(ground(0, 15)).toBeGreaterThan(0);
  expect(ground(0, 17)).toBe(0);
  expect(ground(4, 20)).toBe(0);
  m[11] = 4;
  write(1, 0, 50);
  expect(ground(0, 17)).toBe(0);
  expect(roadLight(p.frame, 0, .8, 15.9, 0, 0, -1)).toBeGreaterThan(.5);
});

test("a narrow pillar cannot black out either side of the street behind it", () => {
  const { write, ground, world, cam } = drive();
  write(1, 0);
  const clean = ground(3, 42);
  expect(clean).toBeGreaterThan(.3);
  world.structs.add(world.kind("core:pillar"), cam.x, 3, cam.z + 16, 0, 0, 1);
  write(1, 0, 200);
  expect(ground(3, 42)).toBeCloseTo(clean, 5);
  expect(ground(-3, 42)).toBeCloseTo(clean, 5);
  const wall = world.kind("core:wall");
  for (let k = -5; k <= 5; k++) world.structs.add(wall, cam.x + k * 3, 1.5, cam.z + 30, 0, 0, 1);
  write(1, 0, 400);
  expect(ground(0, 28)).toBeGreaterThan(.3);
  expect(ground(0, 32)).toBe(0);
  expect(ground(3, 32)).toBe(0);
});

test("a phone's road lights link in the ground, body and building programs", () => {
  const check = (name: "terrain" | "flat" | "surface", tier: ReturnType<typeof tierOf>) => {
    const p = PROGRAMS[name](tier, "bc", false, false);
    const vertex = withDefines(p.vertex, p.defines), fragment = withDefines(p.fragment, p.defines);
    expect(p.defines).toContain("#define ROAD_LIGHT_CARS 1\n");
    expect(compileErrors(fragment)).toEqual([]);
    expect(linkErrors(vertex, fragment)).toEqual([]);
  };
  const phone = forTouch(tierOf("medium"), true);
  check("terrain", phone); check("flat", phone); check("surface", phone);
  check("flat", tierOf("lowpoly")); check("terrain", tierOf("lowpoly"));
});

test("the software renderer lights both palette and textured faces in the beam", () => {
  const mesh = squareMesh("test:wall", 4, ["base"]);
  const stage = new Stage(parsePack(buildPack([mesh], defaultPalette())), 65, 65);
  const world = flatWorld(3), beams = new RoadBeams(), m = chassis(), { cam, packet } = stage;
  cam.x = 96; cam.y = .8; cam.z = 64;
  m[7] = -cam.y;
  for (const flat of [true, false]) {
    stage.begin();
    skyFrame(22, theSky(), packet.frame);
    beams.begin(packet);
    stage.texture(0, "base", [Uint8Array.of(128, 128, 128, 255)]);
    stage.add("test:wall", 0, { x: 96, y: 0, z: 86, yaw: Math.PI, flat });
    const at = (32 * 65 + 32) * 4, unlit = stage.render()[at]!;
    beams.write(packet, 0, 1, m, head, rear, 1, 0, cam, world, 0);
    expect(stage.render()[at]!).toBeGreaterThan(unlit + 20);
  }
});
