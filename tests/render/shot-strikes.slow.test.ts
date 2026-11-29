// Where a struck round lands (client/core/shot-strikes-late.ts), over every tier and every kind that can be struck.

import { expect, test } from "bun:test";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { FramePacket } from "../../client/core/render/packet.ts";
import { STRIKE_NODE } from "../../client/core/shots.ts";
import { ShotStrikes } from "../../client/core/shot-strikes-late.ts";
import { SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE } from "../../shared/net/rockets.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { tekWallKinds } from "../../shared/world/lattice/tek-walls.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const pack = corePack();
const [X, Z] = [100, 100];

test("on every tier, eight times the strikes a second stay under a hundred particles", () => {
  for (const tier of TIERS) {
    const world = flatWorld(4), details = new Details(reg, pack.header.details, pack.palette, () => null), cam = new Camera(), p = new FramePacket();
    [cam.x, cam.y, cam.z] = [X, 1.7, Z];
    cam.update();
    p.tier = tier;
    const strikes = new ShotStrikes(reg, { details, cam, tier, world });
    let most = 0;
    // Four a frame at sixty frames a second for five seconds, on the ground, a vehicle and a body in turn, 5 to 40 m ahead.
    for (let f = 0; f < 300; f++) {
      const ms = f * (1000 / 60);
      for (let k = 0; k < 4; k++) {
        const surface = [SURFACE_GROUND, SURFACE_VEHICLE, SURFACE_BODY][(f + k) % 3]!, ground = surface === SURFACE_GROUND;
        strikes.tell(X - 6 + k * 4, ground ? 0 : 1, Z + 5 + ((f * 7 + k) % 35), 0, ground ? 1 : 0, ground ? 0 : -1, surface, 3, 0, ms);
      }
      strikes.flush();
      p.beginFrame();
      details.frame(p, cam, null, [], [], null, world.hf, tier, ms);
      most = Math.max(most, details.pool.count);
    }
    expect([tier.name, most <= 100]).toEqual([tier.name, true]);
    expect(strikes.drawn).toBeLessThanOrEqual(5 * 30 + 4);
  }
});

test("every structure and node made of something throws something; a Tek wall throws nothing", () => {
  const flat = flatWorld(4), forms = nodeForms(reg), tek = tekWallKinds(reg.index);
  const world = { ...flat, nodes: new StructureStore(flat.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts) };
  const details = new Details(reg, pack.header.details, pack.palette, () => null), cam = new Camera(), p = new FramePacket(), tier = TIERS.find((t) => t.name === "medium")!;
  [cam.x, cam.y, cam.z] = [X, 1.7, Z];
  cam.update();
  p.tier = tier;
  p.beginFrame();
  details.frame(p, cam, null, [], [], null, world.hf, tier, 0);
  const strikes = new ShotStrikes(reg, { details, cam, tier, world }, (kind) => kind === tek.solid || kind === tek.door);
  const silent: string[] = [];
  let ms = 0, tried = 0;
  /** A strike on `ref` of `surface`, an hour after the last so no cap holds it back; whether it was drawn. */
  const struck = (surface: number, ref: number): boolean => {
    const was = strikes.drawn;
    strikes.tell(X, 1, Z + 10, 0, 0, -1, surface, ref, 0, (ms += 3600000));
    strikes.flush();
    return strikes.drawn > was;
  };
  for (const d of reg.defs) {
    if (d?.type !== "structure" || !d.material) continue;
    const kind = reg.index.get(d.id)!, ref = world.structs.add(kind, X, 0, Z + 20, 0, 0, 1);
    if (ref < 0) continue;
    const tekWall = kind === tek.solid || kind === tek.door;
    tried++;
    if (struck(SURFACE_BUILT, ref) === tekWall) silent.push(d.id);
    world.structs.remove(ref);
  }
  for (const d of reg.defs) {
    if (d?.type !== "node") continue;
    const ref = world.nodes.add(forms.first[reg.index.get(d.id)!]!, X, 0, Z + 20, 0, 0, 1);
    if (ref >= 0) tried++;
    if (ref >= 0 && !struck(STRIKE_NODE, ref)) silent.push(d.id);
    if (ref >= 0) world.nodes.remove(ref);
  }
  expect(silent).toEqual([]);
  expect(tried).toBeGreaterThan(100);
});
