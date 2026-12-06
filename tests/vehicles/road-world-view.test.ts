import { expect, spyOn, test } from "bun:test";
import { RoadWorldView, ROAD_WORLD_VIEW_SIZE } from "../../shared/driving/road-world-view.ts";
import { hullTable } from "../../shared/world/convex.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { flatWorld } from "../fixtures/world.ts";

const pose = {x: 60, z: 60, yaw: 0};
const cell = (row: number, column: number) => row * 7 + column;

function street() {
  const { hf, dims } = flatWorld();
  const stores = () => new StructureStore(dims, Float32Array.of(0, .06, 15, 1, 5),
    Float32Array.of(0, 1.3, .05, 2, 1), Float32Array.of(0, .09, 15, 1, .1), Uint8Array.of(0, 0, 0, 1, 0));
  const structs = stores(), nodes = stores(), view = new RoadWorldView({hf, structs, nodes});
  return {structs, nodes, view, out: new Float32Array(ROAD_WORLD_VIEW_SIZE)};
}

test("thin poles between sight lines appear beside and behind the car", () => {
  const {view, structs, nodes, out} = street();
  structs.add(1, 58.8, 1.3, 62.1, 0, 0, 1);
  nodes.add(1, 62.2, 1.3, 55.4, 0, 0, 1);
  view.write(out, 0, pose, 0, 30);
  expect(out[cell(3, 4)]).toBe(1);
  expect(out[cell(1, 1)]).toBe(1);
  expect(out.reduce((a, b) => a + b)).toBe(2);
  view.write(out, 0, {...pose, yaw: Math.PI / 2}, 0, 30);
  expect(out[cell(2, 5)]).toBe(1);
  expect(out[cell(3, 1)]).toBe(1);
  expect(out.reduce((a, b) => a + b)).toBe(2);
});

test("the ground, sidewalk, high deck and soft plants leave the street open", () => {
  const {view, structs, nodes, out} = street();
  structs.add(2, 60, -.01, 60, 0, 0, 1);
  structs.add(2, 60, .09, 60, 0, 0, 1);
  structs.add(2, 60, 4, 60, 0, 0, 1);
  nodes.add(3, 60, 2, 60, 0, 0, 1);
  view.write(out, 0, pose, 0, 30);
  expect(out.some(v => v !== 0)).toBe(false);
});

test("a diagonal wall leaves the corners of its bounding rectangle open", () => {
  const {view, structs, out} = street();
  structs.add(4, 60, 1, 65, 8192, 0, 1);
  view.write(out, 0, pose, 0, 30);
  expect(out[cell(3, 1)]).toBe(1);
  expect(out[cell(4, 4)]).toBe(1);
  expect(out[cell(3, 5)]).toBe(0);
  expect(out[cell(5, 1)]).toBe(0);
});

test("a convex resource shows its solid face and leaves its missing corner clear", () => {
  const {hf, dims, structs} = flatWorld();
  const hulls = hullTable(2, kind => kind === 0 ? [] : [{corners: [
    [-5, 0, -5], [5, 0, -5], [-5, 0, 5], [-5, 2, -5], [5, 2, -5], [-5, 2, 5],
  ]}]);
  const nodes = new StructureStore(dims, Float32Array.of(0, 5), Float32Array.of(0, 2), Float32Array.of(0, 5),
    null, {start: new Uint32Array(3), box: new Float32Array(0), hulls});
  nodes.add(1, 60, 0, 65, 0, 0, 1);
  const view = new RoadWorldView({hf, structs, nodes}), out = new Float32Array(ROAD_WORLD_VIEW_SIZE);
  view.write(out, 0, pose, 40, 30);
  expect(out[cell(5, 5)]).toBe(1);
  expect(out[cell(5, 1)]).toBe(0);
});

test("a recent impact rotates with the car and expires on the world clock", () => {
  const {view} = street(), out = new Float32Array(ROAD_WORLD_VIEW_SIZE + 2).fill(5);
  const car = {...pose, yaw: Math.PI / 2, lastStaticCrash: {x: 65, z: 57, nx: -1, nz: 0, tick: 5}};
  view.write(out, 1, car, 35, 30);
  expect(out[57]).toBeCloseTo(-.3);
  expect(out[58]).toBeCloseTo(.5);
  expect(out[59]).toBe(.75);
  expect(out[0]).toBe(5);
  expect(out[60]).toBe(5);
  view.write(out, 1, car, 125, 30);
  expect(out.slice(1, 60).some(v => v !== 0)).toBe(false);
});

test("invalid poses, clocks and impact coordinates never enter the observation", () => {
  const {view, structs, out} = street();
  const query = spyOn(structs, "query");
  view.write(out.fill(4), 0, {...pose, yaw: Infinity}, 12, 30);
  view.write(out, 0, {...pose, z: NaN}, 12, 30);
  view.write(out, 0, pose, 12, -1);
  expect(query).toHaveBeenCalledTimes(0);
  view.write(out, 0, {...pose, lastStaticCrash: {x: Infinity, z: 60, nx: 1, nz: 0, tick: 0}}, 12, 30);
  expect(out.every(v => v === 0)).toBe(true);
  expect(() => view.write(out, 1, pose, 0, 30)).toThrow(RangeError);
});

test("all sectors share one local query per collision store", () => {
  const {view, structs, nodes, out} = street();
  const s = spyOn(structs, "query"), n = spyOn(nodes, "query");
  view.write(out, 0, pose, 10, 30);
  expect(s).toHaveBeenCalledTimes(1);
  expect(n).toHaveBeenCalledTimes(1);
  const [x0, z0, x1, z1] = s.mock.calls[0]!;
  expect([x0, z0, x1, z1]).toEqual([50, 50, 70, 92]);
});
