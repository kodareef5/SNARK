// Draws the proving ground to a PNG without a browser. Yaw and pitch are in degrees. Yaw 0 faces +Z (north) and positive yaw turns toward +X.
// Scene flags: --poses N, --glide, --creatures, --states knockout|flinch, --looks, --gear, --dress, --creator TAB, --house TIER (--view VIEW), --slopes KIND|scene (--from near|far), --falling MS, --ragdoll SECONDS, --build, --fight WHAT, --launcher all|N (--first, --look STEPS; tools/snap/launcher.ts), --overhead WHAT, --used X,Z, --grow KIND,X,Z[,KIND,X,Z...], --chop X,Z,DEG[,TICKS], --ui (--console TEXT, --inventory, --station ID, --chat, --cone DEGREES, --sight scope|holo|dot (--share SHARE)); --zoom N magnifies the view N times.
// --graphics TIER draws as a client on that graphics tier does, textures and all, and --source DIR reads another tree's asset folders.
// --hide 6,9 leaves those skin zones of every survivor undrawn.
// --hour H draws at that hour of the day. --map FILE draws that map file in place of the proving ground, from its first spawn point unless --pos says otherwise,
// with its landmarks; --moved 1 draws their moving statics at their second state (a yacht's sails set).
// --saddles worn|saddled|both|own (--species ID, --close MOMENT, --levels) draws a creature in its saddle (tools/snap/saddles.ts).
// --ride SPECIES (--moment ground|run|air|bank|dive, --watch, --passenger) draws riding it in the whole client (tools/snap/ride.ts).
// --orbit ROUND,DOWN,NOTCHES with --ride or --fight draws the scene from the orbit camera, swung round by degrees (tools/snap/orbit.ts).
// --flight draws the pteranodon ridden through a flight, a picture at each moment (tools/snap/flight.ts), with --each DIR each on its own too.
// --hud MODE draws the HUD or one of its screens in the whole client (tools/snap/hud.ts).
// --blast LOOK (--surface WHAT, --at MS,MS) draws a blast at moments after it went off, --rocket a rocket in flight and --bolt a plasma bolt leaving its gun (tools/snap/blast.ts).
// --ion draws an ion strike's warning and beam from the ground and from the uplink's eye, by day and night (tools/snap/ion.ts).
// --fire draws a lit campfire and burning hulls from near, farther, far off and over them (tools/snap/fires.ts).
// --fields draws fields' shells from outside and within, struck, spent, rising and falling (tools/snap/fields.ts).
// --carjack draws a pull at the door (--kind ID, --side left|right, --cancel TICK, --eye thief|driver, --near, --rear).
// --skate films the skateboard stance and carve with five camera views (tools/skate/README.md).
// --strikes fists|hatchet|pick|soul_ball draws a blow as a sheet of its moments (tools/snap/strikes.ts).
// --teleport draws a teleport's beats at both pads and from afar (tools/snap/teleport.ts).
// --pad draws the teleporter's pad, unpowered and powered, by day and night, near and far (tools/snap/pad.ts).
// --turn survivor|trike|rex draws a body turning where it stands, its feet planted, as a sheet of moments (tools/snap/turn.ts).

import { zoomed } from "../client/core/optics.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { App } from "../client/core/app.ts";
import type { CreatorScreen } from "../client/core/ui/creator.ts";
import { Camera } from "../client/core/render/camera.ts";
import { FakeNet, type NetOptions } from "../tests/fixtures/assetnet.ts";
import { Harness } from "../tests/fixtures/net.ts";
import { shrinkToJoints, writeBones } from "../client/core/render/characters.ts";
import { DRAW_CUTOUT, DRAW_PLAIN, DRAW_SKINNED, DRAW_TEXTURED, DRAW_TWO_SIDED, FRAME, FramePacket, InstanceWriter, TRANSIENT_BUFFER, type TextureUpload } from "../client/core/render/packet.ts";
import { Scene, bodySeed } from "../client/core/render/scene.ts";
import "../client/core/render/city-late.ts";
import "../client/core/effects-late.ts";
import "../client/core/render/orb-late.ts";
import "../client/core/render/planted-late.ts";
import "../client/core/vehicle-ride.ts";
// The menu's pages, so --hud settings and --hud controls draw the pages and not their "Opening…" card.
import "../client/core/ui/menu-pages.ts";
import { skyFrame, theSky } from "../client/core/render/sky.ts";
import { Falling } from "../client/core/rubble.ts";
import { ClientSession, RemoteSample, type Rubble } from "../client/core/session.ts";
import { HAIR_STYLES, LOOK_BEARD, LOOK_BYTES, LOOK_EYE_COLOR, LOOK_HAIR, LOOK_HAIR_COLOR, LOOK_SEX, LOOK_SKIN, REGION_COUNT, defaultLook, randomLook, setRegion } from "../shared/anim/look.ts";
import { AnimState, CUE_DEAD, CUE_TORPOR, HumanAnim, LAYER_EAT, LAYER_FLINCH } from "../shared/anim/pose.ts";
import { GLIDE_DIVING, GLIDE_FLARED, GLIDE_TRIM } from "../shared/sim/character.ts";
import { EMOTES, EMOTE_NUMBER } from "../shared/anim/emotes.ts";
import { sizeSpan } from "../shared/anim/corpse.ts";
import { youngScale } from "../shared/sim/breeding.ts";
import type { Rig } from "../shared/anim/rigs.ts";
import { EYE_COLORS, HAIR_COLORS, SKIN_TONES } from "../shared/pack/palette.ts";
import { Rng } from "../shared/rng.ts";
import { GEAR_COUNT, GEAR_HELD, WORN_LENGTH } from "../shared/sim/entities.ts";
import { DRESSES, dressIn } from "../client/core/people-crowd.ts";
import { BOX_SELF, CMD_MOVE, CMD_SELECT, KEY_BYTES } from "../shared/net/protocol.ts";
import { dress } from "../server/commands/combat.ts";
import { Inventory } from "../shared/sim/items.ts";
import { stationRecipes } from "../client/core/ui/station.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { V_TORPOR } from "../shared/sim/vitals.ts";
import { ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING, HOLD_BOW, HOLD_HANDS, HOLD_PISTOL, HOLD_RIFLE, HOLD_TOOL, POSE_BALL, SWING_TICKS } from "../shared/sim/weapon.ts";
import { DOOR_HEIGHT, FLOOR_THICK, FOUNDATION_THICK, WALL_HEIGHT } from "../content/building.ts";
import { CORE_CONTENT } from "../content/core.ts";
import { compileContent, withContent, type Registry } from "../shared/content/registry.ts";
import { MOTION_STEPS, type MotionState } from "../shared/sim/motion.ts";
import { movingOf, type MotionSource } from "../client/core/render/motion.ts";
import { MATERIAL_CUTOUT, MATERIAL_TWO_SIDED, parsePack, type Pack } from "../shared/pack/pack.ts";
import { SKY_COLOR } from "../shared/pack/palette.ts";
import type { TextureRole } from "../shared/pack/texture.ts";
import { Heightfield } from "../shared/world/heightfield.ts";
import { NodeField, formOf, mix, type NodeSpot } from "../shared/world/nodes.ts";
import { mapHeightfield, mapNodes, parseMap, placeStatics, type MapFile } from "../shared/world/mapfile.ts";
import { CityStatics } from "../shared/world/city.ts";
import { NodeChanges } from "../client/core/render/farnodes.ts";
import { chunkAt } from "../shared/coords.ts";
import { PROVING_DIMS, PROVING_OBELISK, PROVING_SPAWN, SLOPE_WIDTH, SLOPE_X0, SLOPE_Z0, buildProvingHeightfield, populateProving, provingNodes } from "../shared/world/proving.ts";
import { GONE_FELL, StructureStore } from "../shared/world/structures.ts";
import { findAssets } from "./art/assets.ts";
import { corePackBytes } from "../tests/fixtures/pack.ts";
import { splitPack } from "./pack/split.ts";
import { HudModel } from "../client/core/hud.ts";
import { Chart } from "../client/core/tactical.ts";
import { latOf, lonOf, mapU, mapV } from "../shared/world/coords.ts";
import { IMAGE_MINIMAP, MINIMAP_SIZE } from "../client/core/ui/hud.ts";
import { Ui } from "../client/core/ui/ui.ts";
import { TEXT_GLOBAL, TEXT_LOCAL, TEXT_NOTICE, TEXT_TRIBE } from "../shared/net/protocol.ts";
import { headingOf } from "../client/core/hud.ts";
import { TIERS, tierOf } from "../client/core/assets/tiers.ts";
import { SOURCE } from "./art/source.ts";
import { gameFiles, type GameFiles } from "./snap/files.ts";
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyphPixel } from "./snap/font.ts";
import { encodePng } from "./snap/png.ts";
import { StreetDraws } from "../client/core/render/street-draws.ts";
import { PICK_SKY, Rasterizer } from "./snap/raster.ts";
import { drawUi } from "./snap/ui.ts";
import { DETAIL_SEQUENCES, MOMENTS, playDetails } from "./snap/details.ts";
import { slopesScene } from "./snap/slopes.ts";
import { atLevel, saddlesScene } from "./snap/saddles.ts";
import { RIDE_MOMENTS, rideGame, rideScene, type Game, type RideMoment } from "./snap/ride.ts";
import { orbitScene } from "./snap/orbit.ts";
import { launcherScene } from "./snap/launcher.ts";
import { blastSnap } from "./snap/blast.ts";
import { teleportReal, teleportSnap } from "./snap/teleport.ts";
import { padSnap } from "./snap/pad.ts";
import { fireSnap } from "./snap/fires.ts";
import { fieldSnap } from "./snap/fields.ts";
import { HUD_MODES, hudScene, type HudMode } from "./snap/hud.ts";
import { saddleAsset, saddleMeshes, type Ways } from "../tests/fixtures/saddles.ts";
import { frame as frameFlight, moments, recordFlight, stage } from "./snap/flight.ts";
import { carjackSheet } from "./snap/carjack.ts";
import { strikeSheet } from "./snap/strikes.ts";
import { turnSheet } from "./snap/turn.ts";
import { frozenPack } from "../tests/fixtures/pack.ts";
import type { InventoryScreen } from "../client/core/ui/inventory.ts";

/** A house two pieces square near the spawn point, seen from its corner, with an open door, windows, stairs to half an upper floor, and a pillar. */
export function houseScene(view: ProvingView, tier: string): void {
  const { reg, structs, hf } = view;
  const made = (piece: string): number => reg.index.get(`core:${piece}_${tier}`) ?? reg.index.get(`core:${piece}_wood`)!;
  const [cx, cz] = [PROVING_SPAWN.x - 24, PROVING_SPAWN.z - 2];
  const ground = hf.heightAt(cx, cz);
  const floor = ground + FOUNDATION_THICK;
  const add = (piece: string, x: number, y: number, z: number, yaw = 0): void => void structs.add(made(piece), cx + x, y, cz + z, yaw, 0, 1);
  const Q = 16384;
  for (const ox of [-1.5, 1.5]) for (const oz of [-1.5, 1.5]) add("foundation", ox, ground + FOUNDATION_THICK / 2, oz);
  const wy = floor + WALL_HEIGHT / 2;
  // The south side faces the camera and has a doorway and a window.
  add("doorframe", -1.5, wy, -3);
  add("door_open", -1.5, floor + DOOR_HEIGHT / 2, -3);
  add("windowframe", 1.5, wy, -3);
  for (const o of [-1.5, 1.5]) {
    add("wall", o, wy, 3);
    add("wall", 3, wy, o, Q);
  }
  add("wall", -3, wy, 1.5, Q);
  add("windowframe", -3, wy, -1.5, Q);
  // Half an upper floor, reached by stairs along the east wall.
  const up = floor + WALL_HEIGHT + FLOOR_THICK / 2;
  add("ceiling", -1.5, up, 1.5);
  add("ceiling", 1.5, up, 1.5);
  add("stairs", 1.5, floor + (WALL_HEIGHT + FLOOR_THICK) / 2, -1.5);
  add("pillar", -0.25, floor + WALL_HEIGHT / 2, 0.25);
  // Outside, by the door.
  const thing = (name: string, x: number, z: number): void => void structs.add(reg.index.get(`core:${name}`)!, cx + x, Math.ceil(hf.heightAt(cx + x, cz + z) * 512) / 512 + reg.halfY[reg.index.get(`core:${name}`)!]!, cz + z, 0, 0, 1);
  thing("storage_box", -4.2, -4.6);
  thing("storage_large", -5.8, -4.2);
  thing("vault", -7.6, -3.6);
  view.cam.x = cx - 5.5;
  view.cam.z = cz - 10;
  view.cam.y = ground + 4.6;
  view.cam.yaw = (27 * Math.PI) / 180;
  view.cam.pitch = (-17 * Math.PI) / 180;
}

/** Where an artist looks at a building tier from: houseScene's corner, and those of houseView. */
export const HOUSE_VIEWS = ["corner", "close", "far", "wall", "floor"] as const;
export type HouseView = (typeof HOUSE_VIEWS)[number];

/**
 * houseScene's house seen another way. "close" stands two metres from its north wall, which the noon sun lights.
 * "far" stands 40 m off, where coarser levels are drawn. "wall" and "floor" build a yard beside it, ten foundations by
 * six with ten walls along its north edge facing in, and look along the wall and across the floor.
 */
export function houseView(view: ProvingView, tier: string, look: HouseView): void {
  const { reg, structs, hf, cam } = view;
  const made = (piece: string): number => reg.index.get(`core:${piece}_${tier}`) ?? reg.index.get(`core:${piece}_wood`)!;
  const [cx, cz] = [PROVING_SPAWN.x - 24, PROVING_SPAWN.z - 2];
  const floor = hf.heightAt(cx, cz) + FOUNDATION_THICK;
  const at = (x: number, y: number, z: number, yaw: number, pitch: number): void => {
    [cam.x, cam.y, cam.z] = [x, y, z];
    cam.yaw = (yaw * Math.PI) / 180;
    cam.pitch = (pitch * Math.PI) / 180;
  };
  if (look === "close") at(cx - 2.6, floor + 1.62, cz + 5.2, 152, -6);
  else if (look === "far") at(cx - 16, hf.heightAt(cx - 16, cz - 36) + 1.62, cz - 36, 24, -2);
  if (look !== "wall" && look !== "floor") return;
  const [x0, z0] = [cx - 33, cz - 38];
  const ground = hf.heightAt(x0 + 15, z0 + 9);
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 6; j++) structs.add(made("foundation"), x0 + 1.5 + 3 * i, ground + FOUNDATION_THICK / 2, z0 + 1.5 + 3 * j, 0, 0, 1);
    // A wall's outside is its +Z face, so turned about it faces the floor.
    structs.add(made("wall"), x0 + 1.5 + 3 * i, ground + FOUNDATION_THICK + WALL_HEIGHT / 2, z0 + 18, 32768, 0, 1);
  }
  if (look === "wall") at(x0 + 0.8, ground + FOUNDATION_THICK + 1.62, z0 + 15.2, 72, -4);
  else at(x0 - 3, ground + 4.5, z0 - 3, 42, -16);
}

/** Uses up the node standing nearest (x, z), as a client is told one was: what is left of it stands there, or nothing. */
function useUp(view: ProvingView, x: number, z: number): void {
  const { nodes } = view;
  const spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  let [best, chunk, index] = [Infinity, -1, -1];
  for (let c = 0; c < PROVING_DIMS.chunksX * PROVING_DIMS.chunksZ; c++) {
    for (let i = 0; i < nodes.source.perChunk; i++) {
      nodes.source.at(c, i, spot);
      const d = Math.hypot(spot.x - x, spot.z - z);
      if (spot.kind !== 0 && d < best) [best, chunk, index] = [d, c, i];
    }
  }
  if (chunk >= 0) nodes.set(chunk, index, false);
}

/** Grows a node of kind `id` on the ground at (x, z), its variant, size and turn hashed from the place as a map's are. */
function growAt(view: ProvingView, id: string, x: number, z: number): void {
  const { reg, hf, nodes } = view;
  const kind = reg.index.get(id);
  if (kind === undefined || reg.defs[kind]?.type !== "node") throw new Error(`--grow takes a node kind, not "${id}"`);
  const h = mix(Math.round(x * 64), Math.round(z * 64), kind);
  nodes.store.add(formOf(nodes.forms, kind, h), x, hf.heightAt(x, z), z, (h >>> 8) & 0xffff, 0, 1);
}

/** Puts the view's survivor at (x, z) facing `degrees`, `ticks` into a swing of a hatchet. */
function chopAt(view: ProvingView, x: number, z: number, degrees: number, ticks: number): void {
  const r = view.remote;
  const st = new AnimState();
  r.tick = 100;
  st.setAction(ACT_SWING, HOLD_TOOL, r.tick - ticks);
  [r.x[0], r.y[0], r.z[0], r.yaw[0], r.flags[0], r.anim[0]] = [x, view.hf.heightAt(x, z), z, (degrees * Math.PI) / 180, 1, st.pack()];
  r.gear[GEAR_HELD] = view.reg.index.get("core:hatchet")!;
}

/** Removes houseScene's house and shows it falling as a client would, `ms` after the removal, from the south-west foundation. */
function fallingScene(view: ProvingView, ms: number): void {
  const { reg, structs, hf } = view;
  const [cx, cz] = [PROVING_SPAWN.x - 24, PROVING_SPAWN.z - 2];
  const gone: Rubble[] = [];
  const refs: number[] = [];
  const origin = { x: cx - 1.5, y: hf.heightAt(cx, cz) + FOUNDATION_THICK / 2, z: cz - 1.5 };
  structs.chunks.forEach((t, chunk) => {
    for (let s = 0; t && s < t.high; s++) {
      if (t.kind[s] === 0 || reg.role[t.kind[s]!]! < 0 || Math.abs(t.x[s]! - cx) > 4 || Math.abs(t.z[s]! - cz) > 4) continue;
      refs.push(chunk * 65536 + s);
      gone.push({ kind: t.kind[s]!, x: t.x[s]!, y: t.y[s]!, z: t.z[s]!, yaw: t.yaw[s]!, tw: reg.forms?.def[t.kind[s]!] ? t.twAt(s) : -1, cause: GONE_FELL, ox: origin.x, oy: origin.y, oz: origin.z, tick: 1, radius: 0, into: 0, map: 0 });
    }
  });
  for (const ref of refs) structs.remove(ref);
  const falling = new Falling(reg.halfY, (x, z) => hf.heightAt(x, z));
  falling.absorb(gone, 0, view.cam.x, view.cam.y, view.cam.z);
  falling.step(ms);
  view.scene.falling = falling;
}

/**
 * Creatures that died `seconds` ago, lying where they fell as a client draws them: on the proving ground's strips of 20
 * and 30 degrees, across the edge of a foundation, and a young one, with one of each kind standing alive beside them.
 */
function ragdollScene(view: ProvingView, seconds: number): void {
  const { reg, hf, structs, remote: r, cam } = view;
  const strip = (k: number): number => SLOPE_X0 + SLOPE_WIDTH * (k + 0.5);
  const [sx, sz] = [strip(1), SLOPE_Z0 + 8];
  const foundation = reg.index.get("core:foundation_wood")!;
  const [fx, fz] = [sx - 10, sz - 13];
  const fy = Math.max(...[-1.5, 1.5].flatMap((dx) => [-1.5, 1.5].map((dz) => hf.heightAt(fx + dx, fz + dz)))) + reg.halfY[foundation]!;
  structs.add(foundation, fx, fy, fz, 0, 0, 1);
  const st = new AnimState();
  const put = (id: number, kind: string, x: number, z: number, yaw: number, y = hf.heightAt(x, z), young = false): void => {
    const n = r.count++;
    [r.id[n], r.kind[n], r.x[n], r.y[n], r.z[n], r.yaw[n], r.flags[n]] = [id, reg.index.get(kind)!, x, y, z, yaw, 1];
    r.colors.fill(0, n * 6, n * 6 + 6);
    r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
    [r.span[n], r.grown[n], r.seat[n], r.hasLook[n]] = [young ? 1000 : 0, young ? 1500 : 0, 0, 0];
    r.anim[n] = st.pack();
  };
  r.count = 0;
  // Sorted by id, as a view is. The first four die.
  put(1, "core:raptor", sx, sz, 0.4);
  put(2, "core:parasaur", strip(2) + 1, sz + 3, 2.2);
  put(3, "core:raptor", fx + 1.2, fz, 1.3, fy + reg.halfY[foundation]!);
  put(4, "core:parasaur", sx - 3, sz - 11, 4, undefined, true);
  put(5, "core:raptor", sx - 13, sz - 6, 0.9);
  put(6, "core:parasaur", sx + 6, sz - 9, 5.4);
  put(7, "core:survivor", sx - 6, sz - 12, 2.8);
  [cam.x, cam.z] = [sx - 3, sz - 24];
  cam.y = hf.heightAt(cam.x, cam.z) + 3.5;
  cam.yaw = 0.05;
  cam.pitch = 0;
  cam.fovY = 0.8;
  r.tick = 100;
  view.render();
  r.tick += 0.5;
  view.render();
  // They die: each one's entity goes and its body's comes where it stood (ids 8 to 11), as the server sends them.
  const order = [4, 5, 6, 0, 1, 2, 3];
  const keys = ["id", "kind", "x", "y", "z", "yaw", "flags", "anim", "cue", "span", "grown", "seat", "hasLook"] as const;
  const was = keys.map((k) => Array.from(r[k]));
  const died = new Map<number, number>();
  order.forEach((from, j) => {
    keys.forEach((k, q) => (r[k][j] = was[q]![from]!));
    if (j < 3) return;
    died.set(r.id[j]!, Math.floor(r.tick));
    // A young one's body keeps the size it died at, sent as its span.
    if (r.grown[j] !== 0) r.span[j] = sizeSpan(youngScale(reg.birthScale[r.kind[j]!]!, r.span[j]!, r.grown[j]!, r.tick));
    [r.id[j], r.cue[j], r.grown[j]] = [5 + j, CUE_DEAD, 0];
  });
  r.died = died;
  r.count = 7;
  for (let f = 0; f < seconds * 60; f++) {
    r.tick += 0.5;
    view.scene.build(cam, r);
  }
}

export interface ProvingView {
  reg: Registry;
  hf: Heightfield;
  structs: StructureStore;
  nodes: NodeField;
  pack: Pack;
  scene: Scene;
  cam: Camera;
  remote: RemoteSample;
  raster: Rasterizer;
  /** The map's moving statics, where it has any. */
  motion?: MotionSource;
  /** The network the scene's levels come over, when they stream. */
  port: FakeNet | null;
  render(): FramePacket;
}

/**
 * The proving ground with a camera at the spawn point and two bodies standing in view. With `net`, the scene has only
 * the boot pack at start and fetches other levels over that network, and the rasterizer draws only what was uploaded.
 * With `files` as well (tools/snap/files.ts) those are fetched instead, textures among them. `game` is content and a pack
 * of its own in place of the core's. With `city`, a map's statics are the world's city as well, as a client's are, all
 * of them held whole by the near store: the far shadow, the sky's openness and what stands overhead come with it.
 * `shape` changes the ground before anything is made on it (tools/snap/range.ts).
 */
export function provingView(width = 640, height = 360, net?: NetOptions, files?: GameFiles, map?: MapFile, game?: { reg: Registry; pack: Uint8Array }, moved = 0, city = false, shape?: (hf: Heightfield) => void): ProvingView {
  const reg = game?.reg ?? withContent(compileContent(CORE_CONTENT).registry!, map?.content?.defs ?? []);
  const dims = map?.dims ?? PROVING_DIMS;
  const hf = map ? mapHeightfield(map) : buildProvingHeightfield();
  shape?.(hf);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  if (map) placeStatics(map, structs, reg);
  else populateProving(structs, hf, reg);
  const split = !net ? null : files ? { files: files.files.map((bytes) => ({ bytes })), manifest: files.manifest } : splitPack(corePackBytes(), "core");
  const port = split ? new FakeNet(split.files.map((f) => f.bytes), net) : null;
  const pack = parsePack(split ? split.files[0]!.bytes : (game?.pack ?? corePackBytes()));
  // Fills every chunk's nodes, as a client near each would have them. A map's are filled round the camera, and drawn far past that as a client draws them.
  const nodes = new NodeField(dims, reg, map ? (mapNodes(map, hf, reg) ?? { perChunk: 0, at: (_c, _i, out) => void (out.kind = 0) }) : provingNodes(hf, reg));
  if (!map) nodes.retain(0, 64, 1, () => false);
  const farNodes = map ? { farNodes: { nodes: nodes.source, held: (c: number) => nodes.isLoaded(c), gone: () => undefined, changes: new NodeChanges(dims) } } : {};
  // A map's moving statics stand as `moved` says, all at their first state where it is 0 and their second where 1.
  const states = new Map<number, MotionState>();
  if (map) for (const t of movingOf(reg, map.statics)) states.set(t.ref, { from: moved * MOTION_STEPS, to: moved as 0 | 1, at: 0 });
  const motion = map ? { motion: { states: () => states, tick: () => 0, statics: () => map.statics } } : {};
  const tideEyes = map ? map.tideEyes : [{ ...PROVING_OBELISK, color: "blue" as const, radius: 14, y: hf.heightAt(PROVING_OBELISK.x, PROVING_OBELISK.z) }];
  const held = map && city ? { city: { statics: new CityStatics(dims, map.statics, reg), complete: () => true } } : {};
  const scene = new Scene({ mapId: map?.id, tideEyes, ...(map?.orbs ? { orbs: map.orbs } : {}), dims, hf, structs, nodes: nodes.store, ...farNodes, ...motion, ...held }, reg, pack, split && port ? { manifest: split.manifest, port } : undefined);
  // A picture is the same on a busy machine: new chunks and near meshes are made whole in their frame.
  scene.layOutMs = Infinity;
  if (scene.near) scene.near.makeMs = Infinity;
  const cam = new Camera();
  cam.x = map?.spawns[0]!.x ?? PROVING_SPAWN.x;
  cam.z = map?.spawns[0]!.z ?? PROVING_SPAWN.z;
  cam.y = hf.heightAt(cam.x, cam.z) + 1.62;
  cam.aspect = width / height;
  const remote = new RemoteSample();
  const place = (id: number, kind: string, x: number, z: number, yaw: number): void => {
    const n = remote.count++;
    remote.id[n] = id;
    remote.kind[n] = reg.index.get(kind)!;
    remote.x[n] = x;
    remote.y[n] = hf.heightAt(x, z);
    remote.z[n] = z;
    remote.yaw[n] = yaw;
    remote.flags[n] = 1; // standing on the ground
    remote.anim[n] = 0; // at rest, looking level
  };
  if (!map) {
    place(101, "core:survivor", 254, 250, 2.6);
    place(102, "core:grazer", 259, 254, 0.7);
  }
  const raster = new Rasterizer(width, height, pack, hf, split?.manifest);
  return {
    reg, hf, structs, nodes, pack, scene, cam, remote, raster, port, ...motion,
    render() {
      const packet = scene.build(cam, remote);
      raster.render(packet);
      return packet;
    },
  };
}

/**
 * Runs the frames a streaming view takes, a sixtieth of a second apart, until a frame has nothing to put on the card
 * and nothing is on its way: what a client standing there long enough would draw on its tier. Only that frame is
 * drawn. The ones before carry their uploads to the card and draw nothing, which leaves the card the same. Returns how
 * many frames it took.
 */
export function settle(view: ProvingView, most = 5000): number {
  const { scene, cam, remote, raster, port } = view;
  const r = scene.assets.residency;
  for (let frame = 1; frame <= most; frame++) {
    scene.now += 1000 / 60;
    port?.advance(scene.now);
    const p = scene.build(cam, remote);
    const moved = p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length;
    const done = moved === 0 && r.flying === 0 && r.waiting === 0 && scene.characters.faces.idle;
    if (!done) p.drawCount = p.tileCount = 0;
    raster.render(p);
    if (done) return frame;
  }
  throw new Error(`the card was still being filled after ${most} frames`);
}

/** Writes `text` into a picture `width` pixels wide at (x, y), each pixel of the font `scale` pixels square, on a dark band. */
export function label(pixels: Uint8ClampedArray, width: number, text: string, x: number, y: number, scale = 2): void {
  const put = (px: number, py: number, rgb: readonly number[]): void => {
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) pixels.set(rgb, ((py + dy) * width + px + dx) * 4);
  };
  for (let py = y - scale; py < y + (GLYPH_HEIGHT + 1) * scale; py += scale) for (let px = x - scale; px < x + text.length * (GLYPH_WIDTH + 1) * scale; px += scale) put(px, py, [20, 22, 26]);
  [...text].forEach((ch, i) => {
    for (let col = 0; col < GLYPH_WIDTH; col++) for (let row = 0; row < GLYPH_HEIGHT; row++) if (glyphPixel(ch.charCodeAt(0), col, row)) put(x + (i * (GLYPH_WIDTH + 1) + col) * scale, y + row * scale, [240, 240, 240]);
  });
}

/** The smallest id whose body clock runs `seed` ticks ahead. */
function idWithSeed(seed: number): number {
  for (let id = 0; id < 1024; id++) if (bodySeed(id) === seed) return id;
  return 0;
}

/**
 * One row per modelled creature: standing, walking, running and striking, with a survivor beside it for size and a rider on the second.
 * `samples` gives each species the six region colours to be drawn in.
 */
export function creaturesScene(view: ProvingView, tick: number, facing: number, samples: ReadonlyMap<string, readonly number[]> = new Map()): void {
  const r = view.remote;
  r.count = 0;
  r.tick = tick;
  const st = new AnimState();
  // Every creature that is drawn on a skeleton of its own.
  const species = view.reg.defs.flatMap((d) => (d?.type === "species" && d.class === "creature" && d.skeleton !== undefined ? [d] : []));
  const kinds = species.map((d) => view.reg.index.get(d.id)!);
  const colours = species.map((d) => samples.get(d.id) ?? [d.color]);
  // Speed in steps of 0.6 m/s, and whether it is striking.
  const rows: readonly (readonly [number, boolean])[] = [[0, false], [4, false], [12, false], [0, true]];
  const put = (kind: number, x: number, z: number, colors: readonly number[]): number => {
    const n = r.count++;
    r.id[n] = idWithSeed(0) + 1024 * (n + 1);
    r.kind[n] = kind;
    r.x[n] = x;
    r.z[n] = z;
    r.y[n] = view.hf.heightAt(x, z);
    r.yaw[n] = facing;
    r.flags[n] = 1;
    r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
    for (let q = 0; q < 6; q++) r.colors[n * 6 + q] = colors[q] ?? 0;
    r.span[n] = r.grown[n] = r.seat[n] = 0;
    st.speed = 0;
    st.dir = 0;
    st.pitch = 0;
    st.mode = 1;
    st.stance = 0;
    st.grounded = true;
    st.setAction(ACT_NONE, HOLD_HANDS, 0);
    r.anim[n] = st.pack();
    return n;
  };
  kinds.forEach((kind, j) => {
    const z = 232 + j * 9;
    // Wide enough apart for the creature's length.
    const gap = Math.round(species[j]!.radius * 8.2);
    rows.forEach(([speed, strike], i) => {
      const n = put(kind, 256 + (1.5 - i) * gap, z, colours[j]!);
      st.speed = speed;
      // Each body is a little further into its clip, and the strike is part way through.
      r.id[n] = idWithSeed(i * 5) + 1024 * (n + 1);
      if (strike) st.setAction(ACT_SWING, HOLD_HANDS, tick - 10);
      r.anim[n] = st.pack();
      st.setAction(ACT_NONE, HOLD_HANDS, 0);
    });
    put(view.reg.index.get("core:survivor")!, 256 + 1.5 * gap + species[j]!.radius * 5, z, []);
    // A rider sits on the second creature of the row, in the low stance a rider has.
    const mount = r.count - 4;
    const rider = put(view.reg.index.get("core:survivor")!, r.x[mount]!, z, []);
    r.seat[rider] = r.id[mount]! + 1;
    st.stance = 1;
    r.anim[rider] = st.pack();
    st.stance = 0;
  });
  const cam = view.cam;
  cam.x = 256;
  cam.z = 196;
  cam.y = view.hf.heightAt(cam.x, cam.z) + 9;
  cam.fovY = 0.6;
  cam.yaw = 0;
  cam.pitch = -0.19;
  // With --young, each kind is shown grown, newborn, a third grown and three quarters grown, with its egg and a survivor for size.
  if (process.argv.includes("--young")) {
    r.count = 0;
    const now = tick + 1000;
    r.tick = now;
    kinds.forEach((kind, j) => {
      const z = 232 + j * 7;
      const gap = species[j]!.radius * 4;
      [1, 0, 0.3, 0.75].forEach((m, i) => {
        const n = put(kind, 250 + i * gap, z, colours[j]!);
        r.span[n] = m < 1 ? 1000 : 0;
        r.grown[n] = m < 1 ? now - m * 1000 + 1000 : 0;
      });
      const laid = view.reg.index.get(species[j]!.breeds?.egg ?? "");
      if (laid !== undefined) {
        const egg = put(laid, 250 + 4 * gap - 1, z, []);
        r.flags[egg] = 1 | 8;
      }
      put(view.reg.index.get("core:survivor")!, 250 + 4 * gap + 0.2, z, []);
    });
    cam.x = 258.5;
    cam.z = 212;
    cam.y = view.hf.heightAt(cam.x, cam.z) + 5.5;
    cam.fovY = 0.7;
    cam.pitch = -0.2;
    return;
  }
  // With --near, the camera is close to the raptors' row.
  if (process.argv.includes("--near")) {
    cam.x = 259;
    cam.z = 233;
    cam.y = view.hf.heightAt(cam.x, cam.z) + 2.2;
    cam.fovY = 0.9;
    cam.pitch = -0.12;
  }
}

/** Words to write under things a scene put in view, at points in the world. The pictures of --graphics carry them. */
const sceneLabels: { text: string; at: [number, number, number] }[] = [];

/**
 * A dodo's knock-out or its flinch, a row of bodies each a moment of it, as a client draws them from their states and cues.
 * The knock-out stands, goes down (a fifth, two fifths and two thirds in), lies, gulps a berry, and gets up (two fifths,
 * three fifths and four fifths in). The flinch walks, flinches over the walk (3, 5 and 8 ticks in), and flinches standing.
 */
export function statesScene(view: ProvingView, which: string, tick: number, facing: number, colors: readonly number[]): void {
  sceneLabels.length = 0;
  const r = view.remote;
  const kind = view.reg.index.get("core:dodo")!;
  r.count = 0;
  r.tick = tick;
  const st = new AnimState();
  const at = (frames: number): number => (tick - frames) & 255;
  type Moment = [label: string, set: (s: AnimState) => void];
  const knockout: Moment[] = [
    ["idle", () => {}],
    ["in 12", (s) => ((s.out = true), (s.cue = CUE_TORPOR), (s.cueStart = at(12)))],
    ["in 25", (s) => ((s.out = true), (s.cue = CUE_TORPOR), (s.cueStart = at(25)))],
    ["in 41", (s) => ((s.out = true), (s.cue = CUE_TORPOR), (s.cueStart = at(41)))],
    ["lying", (s) => (s.out = true)],
    ["eat 12", (s) => ((s.out = true), (s.layer = LAYER_EAT), (s.layerStart = at(12)))],
    ["out 30", (s) => ((s.cue = CUE_TORPOR), (s.cueStart = at(30)))],
    ["out 45", (s) => ((s.cue = CUE_TORPOR), (s.cueStart = at(45)))],
    ["out 58", (s) => ((s.cue = CUE_TORPOR), (s.cueStart = at(58)))],
  ];
  const flinch: Moment[] = [
    ["walk", (s) => (s.speed = 1)],
    ["flinch 3", (s) => ((s.speed = 1), (s.layer = LAYER_FLINCH), (s.layerStart = at(3)))],
    ["flinch 5", (s) => ((s.speed = 1), (s.layer = LAYER_FLINCH), (s.layerStart = at(5)))],
    ["flinch 8", (s) => ((s.speed = 1), (s.layer = LAYER_FLINCH), (s.layerStart = at(8)))],
    ["idle", () => {}],
    ["flinch 4", (s) => ((s.layer = LAYER_FLINCH), (s.layerStart = at(4)))],
  ];
  const moments = which === "flinch" ? flinch : knockout;
  const [x0, z0, gap] = [256, 240, 0.95];
  moments.forEach(([name, set], i) => {
    const n = r.count++;
    // The camera looks along +Z, so -X is to its right: the row reads from left to right.
    const x = x0 - (i - (moments.length - 1) / 2) * gap;
    // The same clock for every body, so each is where its cue puts it.
    r.id[n] = idWithSeed(0) + 1024 * (n + 1);
    r.kind[n] = kind;
    [r.x[n], r.z[n], r.y[n], r.yaw[n], r.flags[n]] = [x, z0, view.hf.heightAt(x, z0), facing, 1];
    r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
    for (let q = 0; q < 6; q++) r.colors[n * 6 + q] = colors[q] ?? 0;
    r.span[n] = r.grown[n] = r.seat[n] = r.hasLook[n] = 0;
    st.unpack(0);
    set(st);
    r.anim[n] = st.pack();
    r.cue[n] = st.packCue();
    sceneLabels.push({ text: name, at: [x, r.y[n]! - 0.08, z0] });
  });
  // Far enough back for the row and half a body each side, a little above it.
  const cam = view.cam;
  cam.fovY = 0.3;
  const across = Math.atan(Math.tan(cam.fovY / 2) * cam.aspect);
  const far = ((moments.length * gap) / 2 + 0.2) / Math.tan(across);
  cam.x = x0;
  cam.z = z0 - far;
  cam.y = view.hf.heightAt(x0, z0) + 0.35 + far * Math.tan(0.12);
  cam.yaw = 0;
  cam.pitch = -0.12;
}

/**
 * A survivor under its glider (planning/workstreams/glider.md), four times across: at its trim, slipping to its left, in a
 * dive and flared.
 */
export function glideScene(view: ProvingView, tick: number, facing: number): void {
  const r = view.remote;
  r.count = 0;
  r.tick = tick;
  const kind = view.reg.index.get("core:survivor")!;
  const st = new AnimState();
  // Speed, dir and phase.
  const rows = [[15, 0, GLIDE_TRIM], [10, 4, GLIDE_TRIM], [15, 0, GLIDE_DIVING], [0, 0, GLIDE_FLARED]] as const;
  rows.forEach((row, i) => {
    const n = r.count++;
    r.id[n] = idWithSeed(i * 7) + 1024 * (n + 1);
    r.kind[n] = kind;
    r.x[n] = 256 + (1.5 - i) * 4.6;
    r.z[n] = 230;
    r.y[n] = view.hf.heightAt(r.x[n]!, r.z[n]!) + 1.2;
    r.yaw[n] = facing;
    st.speed = row[0];
    st.dir = row[1];
    st.pitch = 0;
    st.mode = 1;
    st.stance = 0;
    st.grounded = false;
    st.setAction(ACT_NONE, HOLD_HANDS, 0);
    st.setJet(0, 0);
    st.setGlide(true, row[2]);
    r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
    r.flags[n] = 0;
    r.anim[n] = st.pack();
    r.cue[n] = st.packCue();
  });
  const cam = view.cam;
  cam.x = 256;
  cam.z = 206;
  cam.y = view.hf.heightAt(cam.x, cam.z) + 5.2;
  cam.fovY = 0.42;
}

export function posesScene(view: ProvingView, tick: number, first: number, facing: number): void {
  const r = view.remote;
  r.count = 0;
  r.tick = tick;
  const kind = view.reg.index.get("core:survivor")!;
  // Speed, dir, pitch, mode, stance, grounded. Then, for a body in an action, its hold, the act (a swing by default) and the item held.
  const rows: readonly (readonly [number, number, number, number, number, number, number?, number?, string?])[] = [
    [0, 0, 0, 1, 0, 1], // idle
    [3, 0, 0, 1, 0, 1], // walk
    [7, 0, 0, 1, 0, 1], // jog
    [12, 0, 0, 1, 0, 1], // sprint
    [7, 4, 0, 1, 0, 1], // jog to its left
    [7, 8, 0, 1, 0, 1], // jog backward
    [0, 0, 20, 1, 0, 1], // looking up
    [0, 0, -20, 1, 0, 1], // looking down
    [0, 0, 0, 1, 0, 0], // in the air
    [0, 0, 0, 1, 1, 1], // crouched
    [3, 0, 0, 1, 1, 1], // crouched, moving
    [0, 0, 0, 2, 0, 0], // treading water
    [4, 0, 0, 2, 0, 0], // swimming
    [4, 0, 16, 2, 0, 0], // swimming upward
    [0, 0, 0, 1, 2, 1], // prone
    [1, 0, 0, 1, 2, 1], // crawling
    [0, 0, 0, 1, 0, 1, HOLD_HANDS], // a punch, start to end
    [0, 0, 0, 1, 0, 1, HOLD_TOOL], // a swing of a hatchet
    [7, 0, 0, 1, 0, 1, HOLD_TOOL], // the same at a jog
    [0, 0, -14, 1, 1, 1, HOLD_HANDS], // a punch, crouched and looking down
    [0, 0, 0, 1, 0, 1, HOLD_BOW, ACT_DRAW, "bow"], // a bow coming up as it is drawn
    [3, 0, 10, 1, 0, 1, HOLD_BOW, ACT_HOLD, "bow"], // drawn, walking, looking up
    [0, 0, 0, 1, 0, 1, HOLD_RIFLE, ACT_NONE, "rifle"], // a rifle at the shoulder
    [7, 0, -12, 1, 0, 1, HOLD_RIFLE, ACT_NONE, "rifle"], // at a jog, looking down
    [0, 0, 0, 1, 0, 1, HOLD_RIFLE, ACT_RELOAD, "rifle"], // brought down to be loaded
    [0, 0, 14, 1, 1, 1, HOLD_PISTOL, ACT_NONE, "pistol"], // a pistol, crouched, looking up
    [0, 0, 0, 1, 0, 1, HOLD_PISTOL, ACT_RELOAD, "pistol"], // a pistol being loaded
    [0, 0, 0, 1, 0, 1, HOLD_RIFLE, ACT_NONE, "crossbow"], // a crossbow
  ];
  const hatchet = view.reg.index.get("core:hatchet")!;
  // A picture shows two kinds of motion, one behind the other, with eight moments of each from left to right.
  const columns = 8;
  const st = new AnimState();
  const shown = rows.slice(first, first + 2);
  shown.forEach((row, j) => {
    for (let i = 0; i < columns; i++) {
      const n = r.count++;
      // A body's clock runs ahead of the world's by a seed made from its id. Ids are picked so each column is three ticks later.
      r.id[n] = idWithSeed(i * 3) + 1024 * (n + 1);
      r.kind[n] = kind;
      r.x[n] = 256 + (3.5 - i) * 1.3;
      r.z[n] = 228 + j * 2.4;
      r.y[n] = view.hf.heightAt(r.x[n]!, r.z[n]!) + (row[3] === 2 ? 1.2 : 0);
      r.yaw[n] = facing;
      st.speed = row[0];
      st.dir = row[1];
      st.pitch = row[2];
      st.mode = row[3];
      st.stance = row[4];
      st.grounded = row[5] === 1;
      // Each column is two ticks further into the action, regardless of the body's own clock.
      if (row[6] === undefined) st.setAction(ACT_NONE, HOLD_HANDS, 0);
      else st.setAction(row[7] ?? ACT_SWING, row[6], tick - i * 2);
      r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
      if (row[6] === HOLD_TOOL) r.gear[n * GEAR_COUNT + GEAR_HELD] = hatchet;
      if (row[8] !== undefined) r.gear[n * GEAR_COUNT + GEAR_HELD] = view.reg.index.get(`core:${row[8]}`)!;
      r.flags[n] = row[5];
      r.anim[n] = st.pack();
    }
  });
  // A distant camera with a narrow field of view keeps the bodies at the edges from stretching.
  const cam = view.cam;
  cam.x = 256;
  cam.z = 211;
  cam.y = view.hf.heightAt(cam.x, cam.z) + 4.4;
  cam.fovY = 0.25;
}

/**
 * The emote gallery: each emote named (or the page'th three of the list) as six moments across its clip, facing the
 * camera, its id under it. A pair shows its two sides face to face as the server stands them, at three moments.
 */
export function emotesScene(view: ProvingView, which: string, tick: number, face = Math.PI): void {
  const r = view.remote;
  r.count = 0;
  r.tick = tick;
  const kind = view.reg.index.get("core:survivor")!;
  const page = Number(which);
  // A page is four emotes: two lines of two, each at four moments.
  const ids = Number.isInteger(page) && which !== "" ? EMOTES.slice(page * 4, page * 4 + 4).map((e) => e.id) : which.split(",");
  const st = new AnimState();
  const anim = new HumanAnim(view.pack.clips);
  sceneLabels.length = 0;
  const [x0, z0, gapX, gapZ, moments] = [256, 228, 1.45, 4.2, 4];
  ids.forEach((id, slot) => {
    const n = EMOTE_NUMBER.get(id);
    if (!n) throw new Error(`no emote ${id}`);
    const def = EMOTES[n - 1]!;
    const frames = anim.emotes[n]?.frames ?? 30;
    const line = Math.floor(slot / 2), half = slot % 2;
    const z = z0 + line * gapZ;
    for (let c = 0; c < moments; c++) {
      // Moments spread over the clip: a loop over one turn of it, a one-shot inside its fades, where the move is.
      const at = def.loop ? Math.floor((c / moments) * frames) : Math.floor((0.15 + (0.7 * c) / (moments - 1)) * (frames - 1));
      // The camera looks along +Z, so -X is to its right: the line reads from left to right.
      const x = x0 - (half * moments + c - (2 * moments - 1) / 2) * gapX;
      for (const side of def.pair ? [0, 1] : [0]) {
        const k = r.count++;
        r.id[k] = idWithSeed(0) + 1024 * (k + 1);
        r.kind[k] = kind;
        // A pair stands face to face across the view, a little turned toward it.
        const px = def.pair ? x + (side === 0 ? def.pair.apart / 2 : -def.pair.apart / 2) : x;
        r.x[k] = px;
        r.z[k] = z;
        r.y[k] = view.hf.heightAt(px, z);
        r.yaw[k] = def.pair ? (side === 0 ? -Math.PI / 2 : Math.PI / 2) : face;
        r.flags[k] = 1;
        r.gear.fill(0, k * GEAR_COUNT, (k + 1) * GEAR_COUNT);
        r.span[k] = r.grown[k] = r.seat[k] = r.hasLook[k] = 0;
        st.unpack(0);
        st.setAction(ACT_NONE, HOLD_HANDS, 0);
        st.emote = side === 0 ? n : (EMOTE_NUMBER.get(def.pair!.with) ?? n);
        // A loop a turn in, past its fade, at the moment's frame.
        st.emoteStart = (tick - at - (def.loop ? frames : 0)) & 0xffff;
        r.anim[k] = st.pack();
        r.cue[k] = 0;
        r.emote[k] = st.packEmote();
      }
      if (c === 0) sceneLabels.push({ text: id, at: [x, view.hf.heightAt(x, z) - 0.1, z] });
    }
  });
  const cam = view.cam;
  cam.fovY = 0.3;
  const across = Math.atan(Math.tan(cam.fovY / 2) * cam.aspect);
  const far = (2 * moments * gapX) / 2 / Math.tan(across) + 1;
  cam.x = x0;
  cam.pitch = -0.32;
  cam.z = z0 - far;
  cam.y = view.hf.heightAt(x0, z0) + 0.9 - Math.tan(cam.pitch) * (far + gapZ / 2);
  cam.yaw = 0;
}

/** The front row wears each armor tier in full on each sex, weapon in hand. The back row holds each weapon in turn, plus one body in odd pieces. */
export function gearScene(view: ProvingView, facing: number): void {
  const r = view.remote;
  r.count = 0;
  r.tick = 0;
  const kind = view.reg.index.get("core:survivor")!;
  const item = (name: string): number => view.reg.index.get(`core:${name}`) ?? 0;
  const pieces = ["hat", "shirt", "gloves", "pants", "boots"];
  const tiers = ["cloth", "hide", "chitin", "flak"];
  const weapons = ["hatchet", "pick", "spear", "bow", "crossbow", "rifle", "pistol", "grenade"];
  const rows: { sex: number; held: string; worn: string[] }[][] = [[], []];
  tiers.forEach((tier, i) => {
    for (const sex of [0, 1]) rows[0]!.push({ sex, held: weapons[(i * 2 + sex + 3) % weapons.length]!, worn: pieces.map((p) => `${tier}_${p}`) });
  });
  [...weapons, "club", "slingshot"].forEach((w, i) => rows[1]!.push({ sex: i % 2, held: w, worn: [] }));
  rows[1]!.push({ sex: 0, held: "", worn: ["hide_hat", "", "", "flak_pants", "cloth_boots"] });
  rows.forEach((row, j) => {
    row.forEach((b, i) => {
      const n = r.count++;
      const look = defaultLook();
      look[LOOK_SEX] = b.sex;
      look[LOOK_HAIR] = 1 + ((i + j) % 4);
      look[LOOK_SKIN] = (i * 3 + j) % SKIN_TONES;
      r.id[n] = 1024 * (n + 1);
      r.kind[n] = kind;
      r.x[n] = 256 + (row.length / 2 - 0.5 - i) * 1.25;
      r.z[n] = 228 + j * 2.6;
      r.y[n] = view.hf.heightAt(r.x[n]!, r.z[n]!);
      r.yaw[n] = facing;
      r.flags[n] = 1;
      r.anim[n] = 0;
      r.hasLook[n] = 1;
      r.look.set(look, n * LOOK_BYTES);
      r.gear[n * 6] = b.held === "" ? 0 : item(b.held);
      for (let k = 0; k < 5; k++) r.gear[n * 6 + 1 + k] = b.worn[k] ? item(b.worn[k]!) : 0;
    });
  });
  const cam = view.cam;
  cam.x = 256;
  cam.z = 211;
  cam.y = view.hf.heightAt(cam.x, cam.z) + 4.6;
  cam.fovY = 0.27;
}

/** The armour the back row wears over each outfit, by body slot: hat, shirt, gloves, pants, boots. */
const DRESS_ARMOR: readonly string[][] = [
  ["", "cloth_shirt", "", "", ""],
  ["cloth_hat", "", "", "hide_pants", ""],
  ["", "", "chitin_gloves", "", "flak_boots"],
  ["", "hide_shirt", "", "cloth_pants", ""],
];

/** The front row is the four outfits (people-crowd.ts DRESSES) on a man and a woman each; the back row the same with armour over them. */
export function dressScene(view: ProvingView, facing: number): void {
  const r = view.remote;
  r.count = 0;
  r.tick = 0;
  const kind = view.reg.index.get("core:survivor")!;
  const item = (name: string): number => view.reg.index.get(`core:${name}`) ?? 0;
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < DRESSES.length * 2; i++) {
      const n = r.count++;
      const look = defaultLook();
      look[LOOK_SEX] = i & 1;
      look[LOOK_HAIR] = 1 + (i % 4);
      look[LOOK_SKIN] = (i * 3 + j) % SKIN_TONES;
      r.id[n] = 1024 * (n + 1);
      r.kind[n] = kind;
      r.x[n] = 256 + (DRESSES.length - 0.5 - i) * 1.25;
      r.z[n] = 228 + j * 2.6;
      r.y[n] = view.hf.heightAt(r.x[n]!, r.z[n]!);
      r.yaw[n] = facing;
      r.flags[n] = 1;
      r.anim[n] = 0;
      r.hasLook[n] = 1;
      r.look.set(look, n * LOOK_BYTES);
      r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
      if (j === 1) DRESS_ARMOR[i >> 1]!.forEach((piece, k) => void (r.gear[n * GEAR_COUNT + 1 + k] = piece ? item(piece) : 0));
      // The second outfit is dyed: red, white and black.
      dressIn(r.wardrobe, n * WORN_LENGTH, i >> 1, view.reg, (i >> 1) === 1 ? 233 | (10 << 8) | (11 << 16) : 0);
      r.hasWardrobe[n] = 1;
    }
  }
  const cam = view.cam;
  cam.x = 256;
  cam.z = 211;
  cam.y = view.hf.heightAt(cam.x, cam.z) + 4.6;
  cam.fovY = 0.36;
}

/** The front row is every hair style on each sex, some bearded. The back row is each sex with every slider at each end, then six random looks. */
export function looksScene(view: ProvingView, facing: number): void {
  const r = view.remote;
  r.count = 0;
  r.tick = 0;
  const kind = view.reg.index.get("core:survivor")!;
  const rng = new Rng(11);
  const looks: Uint8Array[][] = [[], []];
  for (let hair = 0; hair < HAIR_STYLES.length; hair++) {
    for (const sex of [0, 1]) {
      const look = defaultLook();
      look[LOOK_SEX] = sex;
      look[LOOK_HAIR] = hair;
      look[LOOK_SKIN] = (hair * 2 + sex * 3) % SKIN_TONES;
      look[LOOK_HAIR_COLOR] = (hair * 3 + sex) % HAIR_COLORS;
      look[LOOK_EYE_COLOR] = (hair + sex * 2) % EYE_COLORS;
      if (sex === 0 && hair % 2 === 1) look[LOOK_BEARD] = 1;
      looks[0]!.push(look);
    }
  }
  for (const sex of [0, 1]) {
    for (const end of [-1, 1]) {
      const look = defaultLook();
      look[LOOK_SEX] = sex;
      for (let region = 0; region < REGION_COUNT; region++) setRegion(look, region, end);
      looks[1]!.push(look);
    }
  }
  for (let i = 0; i < 6; i++) looks[1]!.push(randomLook(rng));
  looks.forEach((row, j) => {
    row.forEach((look, i) => {
      const n = r.count++;
      r.id[n] = 1024 * (n + 1);
      r.kind[n] = kind;
      r.x[n] = 256 + (row.length / 2 - 0.5 - i) * 1.15;
      r.z[n] = 228 + j * 2.6;
      r.y[n] = view.hf.heightAt(r.x[n]!, r.z[n]!);
      r.yaw[n] = facing;
      r.flags[n] = 1;
      r.anim[n] = 0;
      r.hasLook[n] = 1;
      r.look.set(look, n * LOOK_BYTES);
    });
  });
  const cam = view.cam;
  cam.x = 256;
  cam.z = 211;
  cam.y = view.hf.heightAt(cam.x, cam.z) + 4.6;
  cam.fovY = 0.27;
}

/**
 * A whole client against a whole server in this process, drawn with its interface. `setup` steers it before the picture is
 * taken. `game` is content, a pack and the server's clips and rigs of its own in place of the core's.
 */
export function clientPicture(width: number, height: number, look: Uint8Array | null, setup: (app: App, run: (ms: number) => void, h: Harness) => void, game?: Game): Uint8ClampedArray {
  const h = new Harness({}, 1, 60, { dev: true, ...(game?.host ?? {}) }, game?.reg);
  const pack = parsePack(game?.pack ?? corePackBytes());
  const app = new App(h.join("ada", {}, { manual: true, look }), h.reg, pack);
  // A picture is taken from the eye, as a page that takes pictures does; a setup that wants the view from behind sets it.
  app.fromEye = true;
  let packet = app.frame(0, width, height);
  const run = (ms: number): void => h.run(ms, (now) => (packet = app.frame(now, width, height)));
  run(500);
  setup(app, run, h);
  run(50);
  const raster = new Rasterizer(width, height, pack, app.session.world!.hf);
  // The rasterizer saw none of the uploads earlier frames carried, so the scene sends them again.
  app.scene!.resetUploads();
  packet = app.frame(h.now + 1, width, height);
  raster.render(packet!);
  drawUi(raster.color, width, height, app.ui.frame);
  return raster.color;
}

/** An unpictured frame still uploads its buffers before the client reuses the packet. */
export function filmFrames(build: (now: number) => FramePacket | null, raster: Pick<Rasterizer, "take" | "render" | "color">) {
  let packet: FramePacket | null = null;
  return {
    frame(now: number) {
      if (packet) raster.take(packet);
      packet = build(now);
    },
    shot() {
      if (packet) {
        raster.render(packet);
        packet = null;
      }
      return raster.color.slice();
    },
  };
}

/** The film advances a whole client and takes a picture at each chosen moment. */
export function clientFilm(width: number, height: number, look: Uint8Array | null, setup: (app: App, run: (ms: number) => void, h: Harness) => void, film: (app: App, run: (ms: number) => void, shot: () => Uint8ClampedArray) => void, reg?: Registry): void {
  const h = new Harness({}, 1, 60, { dev: true }, reg);
  const pack = parsePack(corePackBytes());
  const app = new App(h.join("ada", {}, { manual: true, look }), h.reg, pack);
  app.fromEye = true;
  app.frame(0, width, height);
  const run = (ms: number): void => h.run(ms, now => { app.frame(now, width, height); });
  run(500);
  setup(app, run, h);
  run(50);
  const raster = new Rasterizer(width, height, pack, app.session.world!.hf);
  app.scene!.resetUploads();
  const frames = filmFrames(now => app.frame(now, width, height), raster);
  frames.frame(h.now + 1);
  film(app, ms => h.run(ms, frames.frame), frames.shot);
}

/** The view a model is drawn with: narrow, so that near and far parts are drawn nearly the same size. */
const MODEL_FOV = 0.2;

export interface ModelShot {
  /** Index of the mesh in the pack, and the level of it to draw. */
  mesh: number;
  level: number;
  /** More meshes drawn with it, at the same level, with its rig and colours: the parts of a body. */
  also?: readonly number[];
  /** In place of `mesh` and `also`, rigid meshes each where it stands, x, y, z in metres and its yaw in 1/65,536 turns: a landmark's pieces. */
  placed?: readonly (readonly [mesh: number, x: number, y: number, z: number, yaw: number])[];
  /** Degrees the camera stands around the model from its front, toward its left, and above its middle. */
  around: number;
  above: number;
  /** The point looked at, and the radius in metres of the ball about it that the picture holds. */
  centre: readonly [number, number, number];
  radius: number;
  /** Review the geometry at an explicit camera distance and vertical field of view, in metres and radians. */
  perspective?: { distance: number; fovY: number };
  /** The rig a skinned mesh follows, as it is posed (`rig.solved`). Null for a rigid mesh. */
  rig: Rig | null;
  /** Palette index of each colour region. */
  colors: readonly number[];
  /** Draws the level with its materials, a draw for each of its sections, where it has them. Their textures must be on the card. */
  textured?: boolean;
  /** The height of the ground: what lies below it is hidden, as the ground hides it, from a camera above it. */
  floor?: number;
  /** Lit as the lit tiers light, which is the default, or as low poly. */
  lit?: boolean;
  /** Forward, up and left components of the key light in the camera's frame. */
  keyLight?: readonly [number, number, number];
  /** Model-only camera roll and a neutral key, fill and reflected lights. */
  studio?: { roll?: number; exposure?: number };
  /** The hour of the day the lit picture's light and sky are, noon where not given: a glow is seen by night. */
  hour?: number;
  /** How many times nearer the picture is than the ball: the view narrowed from where the ball puts the camera, so near and far parts keep their sizes. */
  zoom?: number;
  /** The level of the hurt and decay layer of each material that has one, in LAYER_LEVELS (client/core/render/surface.ts); 0 for none. Its texture must be on the card. */
  layer?: number;
  /** The wear story the layer is drawn with (client/core/render/wear.ts), 0 for none. */
  wear?: number;
  /** Bones of `rig` drawn shrunk to their joints, as a saddle hides them. */
  hides?: readonly number[];
}

/**
 * One mesh of a pack on its own: no world and no content, so an asset can be looked at before anything uses it
 * (tools/art/sheet.ts). The light stays over the camera's left shoulder, so every side is lit alike. A lit picture has
 * the noon sun's light and the noon sky's, as a mirror shows it too, and the background is painted over the dome after.
 */
export class ModelView {
  private readonly streetDraws: StreetDraws;
  readonly raster: Rasterizer;
  readonly cam = new Camera();
  private readonly packet = new FramePacket();
  private readonly writer = new InstanceWriter(this.packet.transient);
  private readonly pack: Pack;
  private readonly background: readonly [number, number, number];
  /** What the next picture puts on the card first. */
  private readonly sending: TextureUpload[] = [];

  constructor(pack: Pack, width: number, height: number, background: readonly [number, number, number]) {
    this.raster = new Rasterizer(width, height, pack, new Heightfield({ chunksX: 1, chunksZ: 1 }, 64, 0, 1));
    this.pack = pack;
    this.streetDraws = new StreetDraws(pack.header, pack.header.rigs);
    this.background = background;
    this.cam.aspect = width / height;
    this.cam.fovY = MODEL_FOV;
    this.packet.sky.set(background);
    this.packet.fogStart = 1e8;
    this.packet.fogEnd = 2e8;
  }

  /** Puts a texture in `slot`, its place in the pack's list, before the next picture: its pictures in the rgba variant, smallest first. */
  texture(slot: number, role: TextureRole, pictures: readonly Uint8Array[]): void {
    const top = 1 << (pictures.length - 1);
    pictures.forEach((data, k) => this.sending.push({ slot, role, format: "rgba", top, size: 1 << k, row: 0, rows: 1 << k, data, last: k === pictures.length - 1 }));
  }

  draw(shot: ModelShot): void {
    const { cam, packet: p } = this;
    const a = (shot.around * Math.PI) / 180;
    const e = (shot.above * Math.PI) / 180;
    // Far enough off that the ball fits the narrower way.
    cam.fovY = MODEL_FOV;
    const half = Math.min(cam.fovY / 2, Math.atan(Math.tan(cam.fovY / 2) * cam.aspect));
    const far = shot.perspective?.distance ?? shot.radius / Math.sin(half);
    cam.x = shot.centre[0] + far * Math.sin(a) * Math.cos(e);
    cam.y = shot.centre[1] + far * Math.sin(e);
    cam.z = shot.centre[2] + far * Math.cos(a) * Math.cos(e);
    cam.yaw = a + Math.PI;
    cam.pitch = -e;
    cam.roll = shot.studio?.roll ?? 0;
    cam.near = Math.max(0.05, far - shot.radius * 1.5);
    cam.far = far + shot.radius * 1.5;
    if (shot.perspective) cam.fovY = shot.perspective.fovY;
    if (shot.zoom !== undefined) cam.fovY = 2 * Math.atan(Math.tan(MODEL_FOV / 2) / shot.zoom);
    cam.update();
    p.beginFrame();
    p.viewProj.set(cam.viewProj);
    p.camX = cam.x;
    p.camY = cam.y;
    p.camZ = cam.z;
    // Toward the camera, up, and to the camera's left.
    const [front, up, left] = shot.keyLight ?? [0.55, 0.75, 0.4];
    const sun = [Math.sin(a) * front - Math.cos(a) * left, up, Math.cos(a) * front + Math.sin(a) * left];
    const length = Math.hypot(sun[0]!, sun[1]!, sun[2]!);
    for (let k = 0; k < 3; k++) p.sun[k] = sun[k]! / length;
    p.lit = shot.lit ?? true;
    if (p.lit) {
      skyFrame(shot.hour ?? 12, theSky(), p.frame);
      p.frame.set(p.sun, FRAME.sun);
      // The background is painted where nothing is drawn, so the dome need not be: as under water, the clear colour is.
      p.frame[FRAME.eyeHeight] = -1;
      if (shot.studio) {
        p.frame.set([0.94, 0.91, 0.87], FRAME.sunColor);
        p.frame.set([Math.cos(a) * 0.82, 0.4, -Math.sin(a) * 0.82], FRAME.moon);
        p.frame.set([0.31, 0.34, 0.36], FRAME.moonColor);
        p.frame.set([0.40, 0.42, 0.44], FRAME.skyAbove);
        p.frame.set([0.20, 0.21, 0.21], FRAME.skyBelow);
        for (const field of [FRAME.skySide, FRAME.skySun, FRAME.skyAlong]) p.frame.fill(0, field, field + 3);
        p.frame[FRAME.skyScale] = 1.18;
        p.frame[FRAME.exposure] = shot.studio.exposure ?? 0.93;
      }
    }
    if (shot.rig) {
      writeBones(p.bones, 0, shot.rig.solved, shot.rig.rest, null, -cam.x, -cam.y, -cam.z, 0);
      if (shot.hides) shrinkToJoints(p.bones, 0, shot.hides, shot.rig.rest);
      p.boneCount = shot.rig.bones;
      this.writer.setSkinned(0, 0, shot.colors[0] ?? 0);
    }
    const parts = shot.placed ?? [shot.mesh, ...(shot.also ?? [])].map((m) => [m, 0, 0, 0, 0] as const);
    const colors = Uint8Array.from({ length: 6 }, (_, q) => shot.colors[q] ?? 0);
    parts.forEach(([, x, y, z, yaw], k) => {
      if (!shot.rig && (k === 0 || shot.placed)) this.writer.set(k, x - cam.x, y - cam.y, z - cam.z, yaw, shot.colors[0] ?? 0);
      if (k === 0 || shot.placed) this.writer.regions(k, colors, 0);
      p.transientIds[k] = 1;
    });
    p.transientCount = shot.placed ? parts.length : 1;
    const sections = shot.textured ? this.pack.header.meshes[shot.mesh]!.lods[shot.level]!.sections : undefined;
    p.drawCount = 0;
    for (const [k, [mesh]] of parts.entries()) {
      const runs = (shot.textured ? this.pack.header.meshes[mesh]!.lods[shot.level]!.sections : undefined) ?? [-1, 0, 0];
      for (let r = 0; r < runs.length; r += 3) {
        const d = p.drawCount++;
        p.drawMesh[d] = mesh;
        p.drawLod[d] = shot.level;
        p.drawBuffer[d] = TRANSIENT_BUFFER;
        p.drawFirst[d] = shot.placed ? k : 0;
        p.drawInstances[d] = 1;
        p.drawOffset.fill(0, d * 3, d * 3 + 3);
        p.drawFlags[d] = DRAW_PLAIN | (shot.rig ? DRAW_SKINNED : 0);
        const material = this.pack.header.materials?.[runs[r]!];
        if (!material) continue;
        p.drawFlags[d]! |= DRAW_TEXTURED | ((material.flags & MATERIAL_TWO_SIDED) !== 0 ? DRAW_TWO_SIDED : 0) | ((material.flags & MATERIAL_CUTOUT) !== 0 ? DRAW_CUTOUT : 0);
        p.drawMaterial[d] = runs[r]!;
        p.drawFirstIndex[d] = runs[r + 1]!;
        p.drawIndexCount[d] = runs[r + 2]!;
        if (material.layer !== undefined) [p.drawLayer[d], p.drawWear[d]] = [shot.layer ?? 0, shot.layer ? (shot.wear ?? 0) : 0];
      }
    }
    p.texUploads.push(...this.sending);
    this.sending.length = 0;
    // The sky a material reflects is the game's. Where nothing is drawn, the background is put back.
    const sky = sections ? [0, 1, 2].map((k) => this.pack.palette[SKY_COLOR * 4 + k]! / 255) : this.background;
    p.sky.set(sky);
    this.streetDraws.write(p);
    this.raster.render(p);
    const { color, pickKind, depth, width, height } = this.raster;
    const [red, green, blue] = this.background.map((c) => c * 255) as [number, number, number];
    if (shot.floor !== undefined && cam.y > shot.floor) {
      // Where the ground lies nearer than what was drawn, it hides it.
      const ray = [0, 0, 0];
      const on = [0, 0, 0];
      for (let at = 0; at < pickKind.length; at++) {
        if (pickKind[at] === PICK_SKY) continue;
        cam.ray(((at % width) + 0.5) / width, (Math.floor(at / width) + 0.5) / height, ray);
        if (ray[1]! >= 0) continue;
        const t = (shot.floor - cam.y) / ray[1]!;
        if (!this.project(cam.x + ray[0]! * t, shot.floor, cam.z + ray[2]! * t, on) || on[2]! >= depth[at]!) continue;
        pickKind[at] = PICK_SKY;
        depth[at] = on[2]!;
        color[at * 4] = red;
        color[at * 4 + 1] = green;
        color[at * 4 + 2] = blue;
      }
    }
    if (!sections && !p.lit) return;
    for (let at = 0; at < pickKind.length; at++) {
      if (pickKind[at] !== PICK_SKY) continue;
      color[at * 4] = red;
      color[at * 4 + 1] = green;
      color[at * 4 + 2] = blue;
    }
  }

  /** Where a point of the model is in the last picture: x and y in pixels and the depth the rasterizer keeps. False behind the camera. */
  project(x: number, y: number, z: number, out: number[]): boolean {
    const m = this.cam.viewProj;
    const [rx, ry, rz] = [x - this.cam.x, y - this.cam.y, z - this.cam.z];
    const w = m[3]! * rx + m[7]! * ry + m[11]! * rz;
    if (w <= 0.05) return false;
    out[0] = (((m[0]! * rx + m[4]! * ry + m[8]! * rz) / w) * 0.5 + 0.5) * this.raster.width;
    out[1] = (0.5 - ((m[1]! * rx + m[5]! * ry + m[9]! * rz) / w) * 0.5) * this.raster.height;
    out[2] = (m[2]! * rx + m[6]! * ry + m[10]! * rz + m[14]!) / w;
    return true;
  }
}

/**
 * A session for the interface to be drawn from without a server: a real one on a connection that goes nowhere, so a
 * screen finds every field it reads (an object made by hand once lacked `tamed`, and `--ui --inventory` crashed), at
 * server tick 1000, in the tribe `tribe`.
 */
export function standInSession(reg: Registry, tribe = ""): ClientSession {
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "snap", key: new Uint8Array(KEY_BYTES), registry: reg, resolveMap: () => null });
  s.renderClock = 1000;
  s.tribe.name = tribe;
  return s;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const arg = (name: string): string | undefined => {
    const i = args.indexOf("--" + name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (args.includes("--skate")) {
    const { skateReview } = await import("./snap/skate.ts");
    await skateReview(arg);
    process.exit(0);
  }
  if (args.includes("--blast") || args.includes("--rocket") || args.includes("--bolt")) {
    blastSnap(args, arg, provingView);
    process.exit(0);
  }
  if (args.includes("--pad")) {
    padSnap(arg, (w, h, shape) => provingView(w, h, undefined, undefined, undefined, undefined, 0, false, shape));
    process.exit(0);
  }
  if (args.includes("--teleport")) {
    if (args.includes("--real")) teleportReal(arg);
    else teleportSnap(arg, provingView);
    process.exit(0);
  }
  if (args.includes("--fire")) {
    fireSnap(arg, provingView);
    process.exit(0);
  }
  if (args.includes("--fields")) {
    fieldSnap(arg, provingView);
    process.exit(0);
  }
  if (args.includes("--ion")) {
    const { ionSnap } = await import("./snap/ion.ts");
    ionSnap(arg, provingView);
    process.exit(0);
  }
  const [w, h] = (arg("size") ?? "960x540").split("x").map(Number);
  // With --ride or --fight, the orbit camera once the scene is set (tools/snap/orbit.ts); a bare --orbit takes its defaults.
  const orbit = args.includes("--orbit") ? (arg("orbit")?.startsWith("--") === false ? arg("orbit")! : "") : null;
  if (args.includes("--creator")) {
    const tab = Number(arg("creator") ?? 0) || 0;
    const pixels = clientPicture(w!, h!, null, (app) => {
      app.ui.screen<CreatorScreen>("creator").tab = tab;
      // A random look, so the controls show what they do.
      randomLook(new Rng(5), app.ui.screen<CreatorScreen>("creator").look);
    });
    const out = resolve(arg("out") ?? "artifacts/creator.png");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w!, h!, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--flight")) {
    // The pteranodon ridden through a flight (tools/snap/flight.ts), a picture at each moment, four across.
    const t0 = performance.now();
    const f = recordFlight();
    const shots = moments(f);
    const [fw, fh] = (arg("size") ?? "400x260").split("x").map(Number) as [number, number];
    const across = 4;
    const [W, H] = [across * fw, Math.ceil(shots.length / across) * fh];
    const pixels = new Uint8ClampedArray(W * H * 4);
    const view = provingView(fw, fh);
    let next = 0;
    for (let i = 0; i < f.ticks.length && next < shots.length; i++) {
      stage(f, i, view.remote);
      // Every tick is drawn, as a client draws it, so each body's gait goes on from the last; only the moments are kept.
      for (const half of [0.5, 0]) {
        view.remote.tick = f.ticks[i]!.tick - half;
        if (half > 0 || shots[next]!.at !== i) {
          view.scene.build(view.cam, view.remote);
          continue;
        }
        frameFlight(f, shots[next]!, view.cam, (x, z) => view.hf.heightAt(x, z));
        // The rasterizer saw none of the uploads the frames before carried.
        view.scene.resetUploads();
        view.render();
        const [ox, oy] = [(next % across) * fw, Math.floor(next / across) * fh];
        for (let y = 0; y < fh; y++) pixels.set(view.raster.color.subarray(y * fw * 4, (y + 1) * fw * 4), ((oy + y) * W + ox) * 4);
        label(pixels, W, shots[next]!.label, ox + 6, oy + 6);
        // --each DIR: each moment as a picture of its own as well.
        const each = arg("each");
        if (each) {
          const one = view.raster.color.slice();
          label(one, fw, shots[next]!.label, 6, 6);
          mkdirSync(resolve(each), { recursive: true });
          writeFileSync(resolve(each, `${String(next + 1).padStart(2, "0")}-${shots[next]!.label.replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")}.png`), encodePng(fw, fh, one));
        }
        next++;
      }
    }
    label(pixels, W, "the pteranodon ridden, as a client draws it from what the server sends", 6, H - 22);
    const out = resolve(arg("out") ?? "artifacts/flight.png");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(W, H, pixels));
    console.log(`${out}\n${W}x${H}  ${shots.length} moments of ${f.ticks.length} ticks  ${(performance.now() - t0).toFixed(0)} ms`);
    process.exit(0);
  }
  if (args.includes("--turn")) {
    // A body turning where it stands, its feet planted (tools/snap/turn.ts).
    const [tw, th] = (arg("size") ?? "240x300").split("x").map(Number) as [number, number];
    const columns = Number(arg("columns") ?? 10), what = arg("turn") ?? "survivor";
    const pixels = new Uint8ClampedArray(tw * columns * th * 2 * 4);
    const view = provingView(tw, th);
    turnSheet(view, { what, by: (Number(arg("by") ?? 90) * Math.PI) / 180, over: Number(arg("over") ?? 0.6), columns, every: Number(arg("every") ?? 6), far: Number(arg("far") ?? (what === "survivor" ? 4.5 : 12)), width: tw, height: th }, pixels);
    const out = resolve(arg("out") ?? `artifacts/turn-${what}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(tw * columns, th * 2, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--carjack")) {
    const [w, h] = (arg("size") ?? "400x300").split("x").map(Number) as [number, number];
    const kind = arg("kind") ?? "compact", side = arg("side") ?? "driver";
    const cancel = arg("cancel");
    const eye = args.includes("--eye") ? arg("eye") ?? "" : undefined;
    if (eye !== undefined && eye !== "thief" && eye !== "driver") throw new Error("Choose thief or driver for the eye");
    const frames = arg("frames");
    if (frames) mkdirSync(resolve(frames), { recursive: true });
    const each = frames ? (i: number, tile: Uint8ClampedArray) => writeFileSync(resolve(frames, `${String(i).padStart(4, "0")}.png`), encodePng(w, h, tile)) : undefined;
    const pixels = carjackSheet(kind, side, cancel === undefined ? undefined : Number(cancel), w, h, eye, args.includes("--near"), args.includes("--rear"), each);
    if (frames) { console.log(resolve(frames)); process.exit(0); }
    const out = resolve(arg("out") ?? `artifacts/carjack-${kind}-${side}${eye ? "-" + eye : ""}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w * 4, h * 3, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--strikes")) {
    // A blow's moments from outside, a tile each (tools/snap/strikes.ts).
    const [tw, th] = (arg("size") ?? "250x400").split("x").map(Number) as [number, number];
    const columns = Number(arg("columns") ?? 8), step = Number(arg("step") ?? 1), from = Number(arg("from") ?? 0);
    const what = arg("strikes") ?? "fists";
    const pixels = new Uint8ClampedArray(tw * columns * th * 2 * 4);
    if (args.includes("--eye")) {
      // From the striker's own eye, in the whole client: --look DEGREES pitches the view, --crouch, --walk.
      const frames = Math.max(1, Math.round(step * 2));
      // A soul ball's cast is one long act: its second row goes on in it.
      let onward = false;
      clientFilm(tw, th, defaultLook(), (app, run, hh) => {
        const s = app.session;
        if (what !== "fists") {
          const item = hh.reg.index.get(`core:${what}`)!;
          onward = hh.reg.holdPose[item] === POSE_BALL;
          const rec = hh.host.records.byPid.get(hh.world.ents.pid[hh.ent(s)]!)!;
          hh.host.items.mint(rec, item, 1);
          run(200);
          const inv = s.inventory!;
          s.command(CMD_MOVE, (wr) => (wr.bits(BOX_SELF, 1), wr.varint(inv.item.indexOf(item)), wr.bits(BOX_SELF, 1), wr.varint(inv.hotbar), wr.u16(0), wr.u16(item)));
          run(150);
          s.command(CMD_SELECT, (wr) => wr.u8(0));
          run(1500);
        }
        app.view.thirdPerson = false;
        app.controls.yaw = 0;
        app.controls.pitch = (Number(arg("look") ?? 0) * Math.PI) / 180;
        if (args.includes("--crouch")) app.controls.key("KeyC", true);
        if (args.includes("--walk")) app.controls.key("KeyW", true);
        run(600);
      }, (app, run, shot) => {
        app.controls.mouseButton(0, true);
        // A held button strikes again as a swing ends, with the other move: a row for each.
        const own = app.session.own;
        for (let row = 0; row < 2; row++) {
          // From the frame its own predicted swing is `from` ticks old, and no swing left over from the row before.
          for (let i = 0; i < 120 && !(row > 0 && onward) && !(own.act === ACT_SWING && own.actTicks === from); i++) run(1000 / 60);
          for (let c = 0; c < columns; c++) {
            const from_ = shot();
            for (let py = 0; py < th; py++) pixels.set(from_.subarray(py * tw * 4, (py + 1) * tw * 4), ((row * th + py) * tw * columns + c * tw) * 4);
            run((frames * 1000) / 60);
          }
          for (let i = 0; i < 120 && !onward && own.act === ACT_SWING && own.actTicks >= from && own.actTicks < SWING_TICKS - 1; i++) run(1000 / 60);
        }
      });
      const out = resolve(arg("out") ?? `artifacts/strikes-${what}-eye.png`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(tw * columns, th * 2, pixels));
      console.log(out);
      process.exit(0);
    }
    const view = provingView(tw, th);
    strikeSheet(view, { what, face: (Number(arg("face") ?? 35) * Math.PI) / 180, look: Number(arg("look") ?? 0), crouch: args.includes("--crouch"), speed: Number(arg("speed") ?? 0), close: args.includes("--close"), columns, from, step, width: tw, height: th }, pixels);
    const out = resolve(arg("out") ?? `artifacts/strikes-${what}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(tw * columns, th * 2, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--fight")) {
    // A survivor faces a dummy in flak six metres off. --fight takes "punch" or "club" (up close, as the blow lands), "bow" or
    // "slingshot" (at full draw), "loosed" or "slung" (the arrow or the stone in the air), "rifle" (the round's tracer) or
    // "shotgun" (a shell's ten tracers) or "flare" (the flare gun's flare two seconds up, the view raised to it).
    const what = arg("fight") ?? "bow";
    const flare = what === "flare";
    const close = what === "punch" || what === "club";
    const sling = what === "slingshot" || what === "slung";
    const pixels = clientPicture(w!, h!, defaultLook(), (app, run, hh) => {
      const s = app.session;
      const ents = hh.world.ents;
      const e = hh.ent(s);
      const rec = hh.host.records.byPid.get(ents.pid[e]!)!;
      const far = close ? 1.4 : 6;
      const d = hh.host.spawnCreature("core:dummy", ents.x[e]!, ents.z[e]! + far, 1);
      const drec = hh.host.records.byPid.get(ents.pid[d]!)!;
      ents.yaw[d] = drec.yaw = 32768;
      for (const part of ["hat", "shirt", "gloves", "pants", "boots"]) dress(hh.host, drec, hh.reg.index.get(`core:flak_${part}`)!);
      hh.host.refreshBody(drec);
      const k = (name: string): number => hh.reg.index.get(`core:${name}`)!;
      const gun = what === "rifle" || what === "shotgun";
      const weapon = gun ? what : what === "punch" ? "" : what === "club" ? "club" : sling ? "slingshot" : flare ? "flare_gun" : "bow";
      if (weapon !== "") {
        hh.host.items.mint(rec, k(weapon), 1);
        if (weapon !== "club" && !flare) hh.host.items.mint(rec, k(gun ? `round_${weapon}` : sling ? "stone" : "arrow_stone"), 20);
        run(200);
        const inv = s.inventory!;
        const from = inv.item.indexOf(k(weapon));
        s.command(CMD_MOVE, (wr) => (wr.bits(BOX_SELF, 1), wr.varint(from), wr.bits(BOX_SELF, 1), wr.varint(inv.hotbar), wr.u16(0), wr.u16(k(weapon))));
        run(150);
        s.command(CMD_SELECT, (wr) => wr.u8(0));
        run(gun ? 5400 : 1500);
      }
      app.view.thirdPerson = args.includes("--third");
      app.controls.yaw = args.includes("--third") ? 0.5 : 0;
      app.controls.pitch = close ? 0.02 : flare ? 0.9 : -0.02;
      run(200);
      app.controls.mouseButton(0, true);
      if (close) run(260);
      else if (flare) {
        run(1000 / 10);
        app.controls.mouseButton(0, false);
        run(2000);
      } else if (gun) run(1000 / 60);
      else {
        run(1400);
        if (what === "loosed" || what === "slung") {
          app.controls.mouseButton(0, false);
          run(1000 / 30);
        }
      }
      if (orbit !== null) orbitScene(app, run, orbit);
    });
    const out = resolve(arg("out") ?? `artifacts/fight-${what}${orbit !== null ? "-orbit" : ""}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w!, h!, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--hud")) {
    const mode = (arg("hud") ?? "play") as HudMode;
    if (!HUD_MODES.includes(mode)) throw new Error(`--hud takes ${HUD_MODES.join(", ")}, not "${mode}"`);
    const pixels = clientPicture(w!, h!, defaultLook(), (app, run, hh) => hudScene(app, run, hh, mode));
    const out = resolve(arg("out") ?? `artifacts/hud-${mode}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w!, h!, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--ride")) {
    const species = arg("ride") ?? "pteranodon";
    const moment = (arg("moment") ?? "air") as RideMoment;
    if (!RIDE_MOMENTS.includes(moment)) throw new Error(`--moment takes ${RIDE_MOMENTS.join(", ")}, not "${moment}"`);
    const [watch, passenger] = [args.includes("--watch"), args.includes("--passenger")];
    const pixels = clientPicture(w!, h!, defaultLook(), (app, run, hh) => {
      rideScene(app, run, hh, species, moment, watch, passenger);
      if (orbit !== null) orbitScene(app, run, orbit);
    }, rideGame(species, passenger));
    const out = resolve(arg("out") ?? `artifacts/ride-${species}-${moment}${watch ? "-watched" : passenger ? "-passenger" : ""}${orbit !== null ? "-orbit" : ""}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w!, h!, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--overhead")) {
    // Before a survivor: her Pip, a pair of hers mating, a wild dodo knocked out and half tamed, her baby, and Bob's Bolt.
    // --overhead names the one she looks at: tame, pair, taming, baby or enemy.
    const what = arg("overhead") ?? "tame";
    const pixels = clientPicture(w!, h!, defaultLook(), (app, run, hh) => {
      const ents = hh.world.ents;
      const me = hh.ent(app.session);
      const ada = hh.host.records.byPid.get(ents.pid[me]!)!;
      const [x, z] = [ents.x[me]!, ents.z[me]!];
      const other = hh.join("bob");
      run(500);
      hh.say(other, "enablecheats");
      hh.say(other, `tp ${(x + 8).toFixed(3)} ${(z - 8).toFixed(3)}`);
      hh.say(other, "tribe create Reef");
      const bob = hh.host.records.byPid.get(hh.client(other)!.pid)!;
      const dodo = (dx: number, dz: number, owner: typeof ada | null, female: boolean, name = "") => {
        const e = hh.host.spawnCreature("core:dodo", x + dx, z + dz, 12);
        const rec = hh.host.records.byPid.get(ents.pid[e]!)!;
        rec.genome!.female = female;
        if (owner) hh.host.taming.give(rec, owner, 1);
        hh.host.creatures.mind.stay(e, 0xffffffff);
        ents.yaw[e] = rec.yaw = 32768;
        rec.name = name;
        hh.host.refreshBody(rec);
        return { e, rec };
      };
      const pip = dodo(0, 3.2, ada, false, "Pip");
      const f = dodo(-2.2, 5.5, ada, true);
      const m = dodo(-1.1, 6.2, ada, false);
      f.rec.mating = m.rec.mating = true;
      const wild = dodo(2, 4, null, true);
      hh.host.survival.add(wild.rec, V_TORPOR, wild.rec.vitals!.max[V_TORPOR]! / 1e6 + 1);
      const baby = dodo(1.2, 2.2, ada, true);
      baby.rec.span = 100000;
      baby.rec.grown = hh.world.tick + 95000;
      ents.setYoung(baby.e, baby.rec.span, baby.rec.grown);
      hh.host.refreshBody(baby.rec);
      const bolt = dodo(3.4, 6.5, bob, false, "Bolt");
      run(14000);
      wild.rec.tame!.affinity = 230;
      // Her name prompts stay shut, or the panel covers the view.
      app.session.tamed.length = 0;
      const look = { tame: pip, pair: f, taming: wild, baby, enemy: bolt }[what] ?? pip;
      const eye = ents.y[me]! + 1.62;
      const [dx, dz] = [ents.x[look.e]! - x, ents.z[look.e]! - z];
      app.controls.yaw = Math.atan2(dx, dz);
      app.controls.pitch = Math.atan2(ents.y[look.e]! + (look === baby ? 0.08 : 0.3) - eye, Math.hypot(dx, dz));
      run(1500);
    });
    const out = resolve(arg("out") ?? `artifacts/overhead-${what}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w!, h!, pixels));
    console.log(out);
    process.exit(0);
  }
  if (args.includes("--build")) {
    // A survivor has placed a foundation and a wall, and holds a doorframe aimed at where it would go.
    const pixels = clientPicture(w!, h!, defaultLook(), (app, run, hh) => {
      const s = app.session;
      const rec = hh.host.records.byPid.get(hh.world.ents.pid[hh.ent(s)]!)!;
      const k = (name: string): number => hh.reg.index.get(`core:${name}`)!;
      for (const [slot, piece] of ["piece_foundation_wood", "piece_wall_wood"].entries()) {
        hh.host.items.mint(rec, k(piece), 5);
        run(200);
        const inv = s.inventory!;
        const from = inv.item.indexOf(k(piece));
        s.command(CMD_MOVE, (wr) => (wr.bits(BOX_SELF, 1), wr.varint(from), wr.bits(BOX_SELF, 1), wr.varint(inv.hotbar + slot), wr.u16(0), wr.u16(k(piece))));
        run(150);
      }
      const click = (): void => {
        app.mouseButton(0, true);
        app.mouseButton(0, false);
        run(300);
      };
      s.command(CMD_SELECT, (wr) => wr.u8(0));
      app.controls.yaw = 0.25;
      app.controls.pitch = Math.atan2(-1.62, 5.5);
      run(300);
      click();
      // Places a wall on the far edge. Then, looking a little left, previews the same item as a doorframe on the west edge.
      s.command(CMD_SELECT, (wr) => wr.u8(1));
      app.controls.pitch = Math.atan2(-1.62, 6.6);
      run(300);
      click();
      app.key("KeyR", true);
      app.key("KeyR", false);
      app.controls.yaw = 0.5;
      app.controls.pitch = Math.atan2(-1.62, 5.4);
      run(300);
      if (args.includes("--menu")) {
        // With --menu, the survivor puts the piece away, walks toward the wall and holds the use key on it.
        s.command(CMD_SELECT, (wr) => wr.u8(255));
        app.controls.yaw = 0.25;
        app.controls.pitch = 0.05;
        app.key("KeyW", true);
        run(700);
        app.key("KeyW", false);
        run(200);
        app.key("KeyE", true);
        run(500);
        app.key("KeyE", false);
        run(50);
      }
      if (args.includes("--third")) app.view.thirdPerson = true;
    });
    const out = resolve(arg("out") ?? "artifacts/build.png");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(w!, h!, pixels));
    console.log(out);
    process.exit(0);
  }
  const source = resolve(arg("source") ?? SOURCE);
  const mapPath = arg("map");
  const mapFile = mapPath ? parseMap(new Uint8Array(readFileSync(mapPath)), true, true) : undefined;
  const look = (arg("view") ?? "corner") as HouseView;
  if (!HOUSE_VIEWS.includes(look)) throw new Error(`--view takes ${HOUSE_VIEWS.join(", ")}, not "${look}"`);
  /** Puts what the flags ask for in front of the view's camera. */
  const setup = async (view: ProvingView): Promise<void> => {
    const pos = arg("pos")?.split(",").map(Number);
    if (pos) [view.cam.x, view.cam.y, view.cam.z] = pos as [number, number, number];
    view.cam.yaw = (Number(arg("yaw") ?? 0) * Math.PI) / 180;
    view.cam.pitch = (Number(arg("pitch") ?? -4) * Math.PI) / 180;
    if (arg("hour") !== undefined) view.scene.hour = Number(arg("hour"));
    if (mapFile) {
      // With no --pos the camera is at the map's first spawn point, at eye height and facing as it does.
      if (!pos) {
        view.cam.y = view.hf.heightAt(view.cam.x, view.cam.z) + 1.62;
        if (arg("yaw") === undefined) view.cam.yaw = (mapFile.spawns[0]!.yaw / 65536) * 2 * Math.PI;
      }
      view.nodes.retain(chunkAt(mapFile.dims, view.cam.x, view.cam.z), 4, 1, () => false);
    }
    if (args.includes("--house")) {
      houseScene(view, arg("house") ?? "wood");
      houseView(view, arg("house") ?? "wood", look);
    }
    if (args.includes("--slopes")) sceneLabels.splice(0, sceneLabels.length, ...slopesScene(view, arg("slopes") ?? "scene", arg("from") === "far" ? "far" : "near"));
    if (args.includes("--falling")) fallingScene(view, Number(arg("falling") ?? 450));
    if (args.includes("--ragdoll")) ragdollScene(view, Number(arg("ragdoll") ?? 4));
    if (args.includes("--gear")) gearScene(view, (Number(arg("face") ?? 150) * Math.PI) / 180);
    if (args.includes("--looks")) looksScene(view, (Number(arg("face") ?? 150) * Math.PI) / 180);
    if (args.includes("--dress")) dressScene(view, (Number(arg("face") ?? 150) * Math.PI) / 180);
    // --hide ZONES: every survivor leaves those skin zones undrawn (shared/anim/skin-zones.ts), as a garment over them would.
    const hide = arg("hide")?.split(",").reduce((m, z) => m | (1 << Number(z)), 0);
    if (hide) view.scene.characters.skinHidden = () => hide;
    if (args.includes("--creatures")) {
      // Each creature in the colours its asset is reviewed in.
      const samples = new Map((await findAssets(source)).flatMap((a) => (a.spec.kind === "creature" ? [[a.id, a.spec.regions.map((region) => region.sample)] as const] : [])));
      creaturesScene(view, Number(arg("tick") ?? 40), (Number(arg("face") ?? 90) * Math.PI) / 180, samples);
    }
    if (args.includes("--states")) {
      const dodo = (await findAssets(source)).find((a) => a.id === "core:dodo")?.spec;
      statesScene(view, arg("states") ?? "knockout", Number(arg("tick") ?? 400), (Number(arg("face") ?? -90) * Math.PI) / 180, dodo?.kind === "creature" ? dodo.regions.map((region) => region.sample) : []);
    }
    if (args.includes("--emotes")) emotesScene(view, arg("emotes") ?? "0", Number(arg("tick") ?? 2000), (Number(arg("face") ?? 180) * Math.PI) / 180);
    if (args.includes("--poses")) posesScene(view, Number(arg("tick") ?? 0), Number(arg("poses") ?? 0) || 0, (Number(arg("face") ?? 90) * Math.PI) / 180);
    if (args.includes("--glide")) glideScene(view, Number(arg("tick") ?? 0), (Number(arg("face") ?? 150) * Math.PI) / 180);
    if (args.includes("--launcher")) launcherScene(view, arg("launcher") ?? "all", (Number(arg("face") ?? 0) * Math.PI) / 180, args.includes("--first"), Number(arg("look") ?? 0), arg("item") ?? "core:rocket_launcher");
    if (saddles) {
      // In the colours its asset is reviewed in.
      const own = (await findAssets(source)).find((a) => a.id === species)?.spec;
      const regions = sampleSaddle?.regions ?? (own?.kind === "creature" ? own.regions : []);
      const colors = regions.map((region) => region.sample);
      sceneLabels.splice(0, sceneLabels.length, ...saddlesScene(view, species, saddleOf(view.reg), Number(arg("tick") ?? 200), args.includes("--close") || args.includes("--levels") ? (arg("close")?.startsWith("--") === false ? arg("close")! : "ridden, biting") : "", colors));
    }
    const used = arg("used")?.split(",").map(Number);
    if (used) useUp(view, used[0]!, used[1]!);
    const grow = arg("grow")?.split(",") ?? [];
    for (let i = 0; i + 2 < grow.length; i += 3) growAt(view, grow[i]!, Number(grow[i + 1]), Number(grow[i + 2]));
    const chop = arg("chop")?.split(",").map(Number);
    if (chop) chopAt(view, chop[0]!, chop[1]!, chop[2]!, chop[3] ?? 8);
  };
  const graphics = arg("graphics");
  const sequence = arg("details");
  // A creature in its saddle: the raptor's made in code, or with "own" whatever its species' asset made.
  const saddles = arg("saddles");
  if (saddles !== undefined && !["worn", "saddled", "both", "own"].includes(saddles)) throw new Error(`--saddles takes worn, saddled, both or own, not "${saddles}"`);
  const species = arg("species") ?? "core:raptor";
  const saddleOf = (reg: Registry): string => reg.ids[reg.saddleFits.findIndex((fits) => fits === reg.family[reg.index.get(species) ?? -1])] ?? "";
  const sampleSaddle = saddles && saddles !== "own" ? saddleAsset(saddles as Ways) : null;
  const extra = sampleSaddle ? saddleMeshes(frozenPack(), saddles as Ways) : [];
  // The conversion examples are skinned to the historical fixture, whose joints differ from the production rig.
  const modelSource = sampleSaddle ? resolve(import.meta.dir, "../tests/fixtures/art") : source;
  if (saddles !== undefined && args.includes("--levels")) {
    // The one near, ridden, at each level of its mesh in turn, side by side, on one tier.
    const tier = graphics ?? "medium";
    const files = await gameFiles(modelSource, undefined, extra);
    // The saddled model where the pack has one, which is drawn in place of the body; else the body, with its worn saddle.
    const meshId = files.manifest.meshes.some((m) => m.id === `${species}/saddled`) ? `${species}/saddled` : species;
    const mesh = files.manifest.meshes.findIndex((m) => m.id === meshId);
    const count = files.manifest.meshes[mesh]!.levels.length;
    const [W, H] = [w! * count, h!];
    const pixels = new Uint8ClampedArray(W * H * 4);
    for (let level = 0; level < count; level++) {
      const view = provingView(w, h, {}, files, mapFile);
      view.scene.assets.tier = tierOf(tier);
      view.scene.viewHeight = h!;
      await setup(view);
      atLevel(view.scene.assets, view, mesh, level, h!);
      settle(view);
      const p = view.scene.packet;
      const drawnAt = [...Array(p.drawCount).keys()].filter((d) => p.drawMesh[d] === mesh).map((d) => p.drawLod[d]!);
      for (let y = 0; y < h!; y++) pixels.set(view.raster.color.subarray(y * w! * 4, (y + 1) * w! * 4), (y * W + level * w!) * 4);
      label(pixels, W, `level ${drawnAt[0] ?? "-"}, ${files.manifest.meshes[mesh]!.levels[drawnAt[0] ?? 0]!.tris} triangles`, level * w! + 8, 8);
    }
    label(pixels, W, `${meshId} with ${saddles === "own" ? "its own saddle" : saddles}, ${tier}`, 8, H - 22);
    const out = resolve(arg("out") ?? `artifacts/saddles-${saddles}-levels-${tier}.png`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(W, H, pixels));
    console.log(out);
    process.exit(0);
  }
  if (sequence !== undefined) {
    // A dodo's details as they play, frames at moments after the occasion, from 3 m and from 20 m, on one tier.
    if (!(DETAIL_SEQUENCES as readonly string[]).includes(sequence)) throw new Error(`--details takes ${DETAIL_SEQUENCES.join(", ")}, not "${sequence}"`);
    const tier = graphics ?? "medium";
    const [fw, fh] = (arg("size") ?? "320x240").split("x").map(Number) as [number, number];
    const view = provingView(fw, fh, {}, await gameFiles(source), mapFile);
    view.scene.assets.tier = tierOf(tier);
    view.scene.viewHeight = fh;
    const t0 = performance.now();
    const seq = playDetails(view, sequence, fw, fh, { settle: (v) => void settle(v), zoom: Number(arg("zoom") ?? 1) });
    // A sheet for each distance, four frames across.
    const cols = 4;
    const rows = Math.ceil(MOMENTS.length / cols);
    const [W, H] = [cols * fw, rows * fh];
    const base = arg("out") ?? `artifacts/details/${sequence}-${tier}`;
    seq.frames.forEach((frames, j) => {
      const pixels = new Uint8ClampedArray(W * H * 4);
      frames.forEach((frame, i) => {
        const [ox, oy] = [(i % cols) * fw, Math.floor(i / cols) * fh];
        for (let y = 0; y < fh; y++) pixels.set(frame.subarray(y * fw * 4, (y + 1) * fw * 4), ((oy + y) * W + ox) * 4);
        label(pixels, W, seq.labels[i]!, ox + 6, oy + 6);
      });
      label(pixels, W, `${sequence} on ${seq.ground}, ${tier}, ${j === 0 ? "near" : "20 m"}, a phone's pixels a metre`, 6, H - 22);
      const out = resolve(`${base}-${j === 0 ? "near" : "far"}.png`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, encodePng(W, H, pixels));
      console.log(out);
    });
    seq.counts.forEach((c, i) => console.log(`${seq.labels[i]!.padEnd(7)} ${c}`));
    console.log(`${W}x${H}  ${(performance.now() - t0).toFixed(0)} ms`);
    process.exit(0);
  }
  if (graphics !== undefined) {
    // As a client on a graphics tier draws it, its assets read from disk where a client fetches them, once the card
    // holds all it wants. With "all", the four tiers side by side.
    const names = graphics === "all" ? TIERS.map((t) => t.name) : [graphics];
    for (const name of names) if (!TIERS.some((t) => t.name === name)) throw new Error(`--graphics takes ${TIERS.map((t) => t.name).join(", ")} or all, not "${name}"`);
    const t0 = performance.now();
    const files = await gameFiles(modelSource, undefined, extra, mapFile?.content?.landmarks);
    console.log(`asset files from ${relative(process.cwd(), modelSource) || "."}: ${files.manifest.textures?.length ?? 0} textures, ${(files.files.reduce((n, f) => n + f.length, 0) / 1048576).toFixed(1)} MB, ${(performance.now() - t0).toFixed(0)} ms`);
    const across = names.length > 1 ? 2 : 1;
    const [W, H] = [w! * across, h! * Math.ceil(names.length / across)];
    const pixels = new Uint8ClampedArray(W * H * 4);
    for (const [i, name] of names.entries()) {
      const t1 = performance.now();
      const view = provingView(w, h, {}, files, mapFile, undefined, Number(arg("moved") ?? 0));
      view.scene.assets.tier = tierOf(name);
      view.scene.viewHeight = h!;
      await setup(view);
      const frames = settle(view);
      const [ox, oy] = [(i % across) * w!, Math.floor(i / across) * h!];
      for (let y = 0; y < h!; y++) pixels.set(view.raster.color.subarray(y * w! * 4, (y + 1) * w! * 4), ((oy + y) * W + ox) * 4);
      if (names.length > 1) label(pixels, W, name, ox + 10, oy + 10);
      const m = view.cam.viewProj;
      for (const { text, at } of sceneLabels) {
        const [rx, ry, rz] = [at[0] - view.cam.x, at[1] - view.cam.y, at[2] - view.cam.z];
        const cw = m[3]! * rx + m[7]! * ry + m[11]! * rz;
        if (cw <= 0.05) continue;
        const px = (((m[0]! * rx + m[4]! * ry + m[8]! * rz) / cw) * 0.5 + 0.5) * w!;
        const py = (0.5 - ((m[1]! * rx + m[5]! * ry + m[9]! * rz) / cw) * 0.5) * h!;
        // Words that would fall off the picture are left out.
        const lx = Math.round(ox + px - text.length * (GLYPH_WIDTH + 1));
        if (lx < ox + 2 || lx + text.length * (GLYPH_WIDTH + 1) * 2 > ox + w! - 2 || py < 2 || py + (GLYPH_HEIGHT + 2) * 2 > h!) continue;
        label(pixels, W, text, lx, Math.round(oy + py));
      }
      const p = view.scene.packet;
      const r = view.scene.assets.residency;
      const textured = [...Array(p.drawCount).keys()].filter((d) => (p.drawFlags[d]! & DRAW_TEXTURED) !== 0).length;
      console.log(`${name.padEnd(8)} ${frames} frames to fill the card with ${(r.ledger / 1048576).toFixed(1)} MB, ${(r.texLedger / 1048576).toFixed(1)} MB of it textures; draws ${p.drawCount}, ${textured} with materials; triangles ${p.triangles}; ${(performance.now() - t1).toFixed(0)} ms`);
    }
    const out = resolve(arg("out") ?? "artifacts/snap.png");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(W, H, pixels));
    console.log(`${out}\n${W}x${H}  ${(performance.now() - t0).toFixed(0)} ms`);
    process.exit(0);
  }
  const view = provingView(w, h, undefined, undefined, mapFile);
  await setup(view);
  // --zoom N: the view magnified N times, as through a sight (client/core/optics.ts); with --ui --sight scope its lens
  // spans --share of the height (D1077). The rasterizer draws the whole view, which the lens masks.
  const zoom = Number(arg("zoom") ?? 1);
  if (zoom > 1) [view.cam.fovY, view.cam.zoom] = [zoomed(view.cam.fovY, zoom), zoom];
  const t0 = performance.now();
  const packet = view.render();
  const ms = performance.now() - t0;
  if (args.includes("--ui")) {
    // The interface as a client standing at the camera would see it, with stand-in numbers.
    const ui = new Ui();
    const hud = new HudModel();
    const cam = view.cam;
    hud.x = cam.x;
    hud.y = cam.y - 1.62;
    hud.z = cam.z;
    hud.lon = lonOf(view.hf.dims, cam.x);
    hud.lat = latOf(view.hf.dims, cam.z);
    hud.heading = headingOf(cam.yaw);
    hud.compass = "N";
    hud.fps = 60;
    hud.nearby = view.remote.count;
    hud.clock = "06:30";
    hud.formatReadout();
    // --cone DEGREES: the crosshair opened to a held weapon's cone (shared/sim/aim.ts).
    const cone = arg("cone");
    if (cone !== undefined) hud.cone = Math.tan((Number(cone) * Math.PI) / 180) / Math.tan(cam.fovY / 2);
    // --sight scope|holo|dot: a scope's reticle, a holo-scope's tint and red crosshair, or a laser's dot below the middle
    // (weapons-plan.md, M10). The view is not zoomed.
    const sight = arg("sight");
    // With --zoom, its magnification ladder from --min to --max (its zoom for each by default).
    if (sight === "scope") [hud.scope, hud.sightShare, hud.magnify, hud.magnifyMin, hud.magnifyMax] = [true, Number(arg("share") ?? 1), zoom, Number(arg("min") ?? zoom), Number(arg("max") ?? zoom)];
    else if (sight === "holo") [hud.holo, hud.tint, hud.crossTint] = [true, 0.22, 0xff3a30];
    else if (sight === "dot") {
      hud.dots[0] = { u: 0.5, v: 0.58, alpha: 1 };
      hud.dotCount = 1;
    }
    [1, 0.6, 0.8, 0.45].forEach((v, i) => (hud.vitals[i]!.fraction = v));
    hud.markers.push({ kind: "creature", u: mapU(view.hf, 259), v: mapV(view.hf, 254) }, { kind: "self", u: mapU(view.hf, cam.x), v: mapV(view.hf, cam.z) });
    // The minimap as a client draws it, once the tiles its window touches have been made, one a step.
    const chart = (hud.chart = new Chart(view.hf, view.pack.palette));
    for (let i = 0; i < 6; i++) {
      chart.tiles.step();
      chart.drawMini(null, 0, mapU(view.hf, cam.x), mapV(view.hf, cam.z), MINIMAP_SIZE, true);
    }
    ui.frame.images[IMAGE_MINIMAP] = chart.mini.image;
    const typed = arg("console");
    if (typed !== undefined) {
      ui.console.open = true;
      for (const line of ["> help", "enablecheats <password>", "help [command]", "pos", "spectate", "time", "who"]) ui.console.print(line);
      ui.console.edit(typed);
    }
    let session: ClientSession | null = null;
    const standIn = (tribe: string): ClientSession => standInSession(view.reg, tribe);
    if (args.includes("--inventory")) {
      // A stand-in inventory, to look at the screen without a server.
      const inv = new Inventory(40);
      const item = (id: string): number => view.reg.index.get(id)!;
      inv.set(0, item("core:stone"), 100, 0, 0, 0);
      inv.set(1, item("core:stone"), 37, 0, 0, 0);
      inv.set(2, item("core:berry"), 24, 0, 0, 9000);
      inv.set(3, item("core:fiber"), 180, 0, 0, 0);
      inv.set(12, item("core:meat"), 3, 0, 0, 4000);
      inv.set(13, item("core:waterskin"), 1, 0, 0, 0);
      session = standIn("");
      session.inventory = inv;
      ui.registry = view.reg;
      ui.palette = view.pack.palette;
      ui.screen<InventoryScreen>("inventory").open = true;
      ui.screen<InventoryScreen>("inventory").held = 1;
      ui.screen<InventoryScreen>("inventory").hover = 2;
    }
    const stationId = arg("station");
    if (stationId !== undefined) {
      // --station ID: a station of that structure kind open beside the bag (its panel, planning/reference/stations-plan.md,
      // S4), holding three units' ingredients of each thing it makes and every engram known. A lit kind burns for 15 minutes.
      const kind = view.reg.index.get(stationId);
      if (kind === undefined || view.reg.defs[kind]?.type !== "structure") throw new Error(`--station: ${stationId} is not a structure`);
      session ??= standIn("");
      session.inventory ??= new Inventory(40);
      const slots = new Inventory(Math.max(1, view.reg.structSlots[kind]!));
      let free = 0;
      for (const item of stationRecipes(view.reg, kind)) {
        const needs = view.reg.recipeOf[item]!;
        for (let k = 0; k + 1 < needs.length && free < slots.cap; k += 2) if (slots.total(needs[k]!) === 0) slots.set(free++, needs[k]!, Math.min(view.reg.stack[needs[k]!]!, needs[k + 1]! * 3), 0, 0, 0);
      }
      session.open = { name: stationId.slice(stationId.indexOf(":") + 1).replace(/_/g, " "), inventory: slots, takeOnly: false };
      session.station = { kind, ref: 0, out: view.reg.burning[kind] === 1 ? session.serverTick + 900 * TICK_RATE : 0, lanes: [], jobs: [] };
      session.progress.engrams.push(...view.reg.defs.flatMap((d, k) => (d?.type === "engram" ? [k] : [])));
      session.progress.level = 100;
      ui.registry = view.reg;
      ui.palette = view.pack.palette;
      ui.screen<InventoryScreen>("inventory").open = true;
    }
    if (args.includes("--chat")) {
      // Lines on each channel, and the chat box open on the tribe channel with a line being typed.
      session ??= standIn("Night Shift");
      const said: [number, string][] = [
        [TEXT_NOTICE, "bob joined Night Shift."],
        [TEXT_GLOBAL, "cy: anyone trading hide for narcotics? I am at the pool with far more than I can carry"],
        [TEXT_LOCAL, "bob: right behind you"],
        [TEXT_TRIBE, "bob: the wall is up"],
        [TEXT_GLOBAL, "ada: hello, island"],
      ];
      for (const [channel, text] of said) ui.chat.print(channel, text, 1000);
      if (arg("chat") !== "shut") {
        ui.chat.begin(TEXT_TRIBE, session);
        ui.chat.edit("on my way");
      }
    }
    ui.build(w! / h!, hud, session);
    drawUi(view.raster.color, w!, h!, ui.frame);
  }
  const out = resolve(arg("out") ?? "artifacts/snap.png");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(w!, h!, view.raster.color));
  console.log(`${out}\n${w}x${h}  tiles ${packet.tileCount}  draws ${packet.drawCount}  triangles ${packet.triangles}  uploads ${packet.uploads.length}  ${ms.toFixed(0)} ms`);
}
