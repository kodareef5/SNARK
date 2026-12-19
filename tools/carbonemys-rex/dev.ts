// The real client/server in a separate local save. Each joining team receives the registered original dinosaurs once.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { CORE_CONTENT } from "../../content/core.ts";
import { SENTRY_WILD } from "../../shared/net/protocol.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { fittedSaddleId, parsePack } from "../../shared/pack/pack.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { COURSE_LOOP, course } from "../../shared/world/course.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import type { Host } from "../../server/host.ts";
import { EntityRecord } from "../../server/records.ts";
import { DEV_CONFIG, liveFileOf, startServer } from "../../server/main.ts";
import { formatReport, loadConfigFolder } from "../../server/settings/config.ts";
import { stopOnSignals } from "../../server/signals.ts";
import { ART } from "../art/source.ts";
import { buildClientApart } from "../build-client.ts";
import { made } from "../map.ts";
import { DINOSAUR_COURSE, dinosaurCourse, writeDinosaurCourse } from "./course.ts";

const ALLO = "core:allosaur";
const ANKY = "core:ankylo";
export const HUNTERS = [ALLO, ALLO, ALLO, ANKY];
const HUNTER_PADS = [
  { x: 141, z: 124, yaw: 0 }, { x: 127, z: 129, yaw: 0 },
  { x: 147, z: 138, yaw: 0 }, { x: 159, z: 124, yaw: 0 },
];
const TANK = "core:tek_anky", SNAKE = "core:basilisk", CRAWLER = "core:arthropluera", WHALE = "core:basilosaurus";
const BIRD = "core:archaeopteryx", SHELL = "core:ammonite";
export const LOT = [...HUNTERS, TANK, SNAKE, CRAWLER, WHALE];
const WOLF = "core:direwolf", DEINON = "core:deinonychus";
const FISH = "core:coelacanth", JELLY = "core:cnidaria";
const EEL = "core:electrophorus", PENGUIN = "core:kairuku";
const FRONTIER_PADS: [string, string, number, number][] = [
  [PENGUIN, "Kairuku", 153, 114],
  [PENGUIN, "Kairuku", 146, 115], [EEL, "Electrophorus", 205, 157],
  [WHALE, "Basilosaurus", 209, 202],
];
export const FRONTIER = FRONTIER_PADS.map(([id]) => id);
const HORSE = "core:equus", GALLI = "core:gallimimus";
const RUNNER_PADS: [string, string, number, number][] = [
  [HORSE, "Equus", 144, 122], [GALLI, "Gallimimus", 156, 122],
  [HORSE, "Bare Equus", 132, 119], [EEL, "Electrophorus", 202, 157],
];
export const RUNNERS = RUNNER_PADS.map(([id]) => id);
const CRAB = "core:karkinos", GULL = "core:ichthyornis", DODO = "core:dodo";
const SEVEN_PADS: [string, string, number, number][] = [
  ["core:iguanodon", "Iguanodon", 142, 124], ["core:hyaenodon", "Hyaenodon", 146, 115],
  [GULL, "Ichthyornis", 154, 116], ["core:kaprosuchus", "Kaprosuchus", 156, 127],
  ["core:giga", "Giganotosaurus", 117, 103], [CRAB, "Karkinos", 174, 130],
  ["core:kentrosaurus", "Kentrosaurus", 130, 132],
];
export const SEVEN = SEVEN_PADS.map(([id]) => id);

export function sevenCourse() {
  // Only the practice animals inhabit this shore.
  return writeMap({ ...dinosaurCourse(true), regions: [] });
}

function writeSevenCourse(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, sevenCourse());
  return path;
}

const SHARK = "core:great_white_shark";
const WILD_PADS: [string, string, number, number][] = [
  ["core:dilophosaur", "Dilophosaur", 149, 119], ["core:dimetrodon", "Dimetrodon", 142, 119],
  ["core:dimorph", "Dimorphodon", 155, 119], ["core:direbear", "Dire bear", 162, 122],
  ["core:carno", "Carnotaurus", 128, 123], ["core:bronto", "Brontosaurus", 130, 165],
  ["core:bronto", "Bronto platform", 162, 172],
  [WOLF, "Dire wolf leader", 138, 129], [WOLF, "Dire wolf", 133, 135], [WOLF, "Dire wolf", 143, 135],
  [DEINON, "Deinonychus leader", 165, 134], [DEINON, "Deinonychus", 160, 140], [DEINON, "Deinonychus", 170, 140],
  ["core:raptor", "Raptor", 128, 68], ["core:argentavis", "Argentavis", 141, 68],
  ["core:pteranodon", "Pteranodon", 157, 68], ["core:parasaur", "Parasaur", 171, 68],
  ["core:daeodon", "Daeodon", 113, 68], ["core:castoroides", "Castoroides", 100, 68],
  ["core:carbonemys", "Carbonemys", 87, 68], [CRAWLER, "Arthropluera", 186, 68],
  ["core:trike", "Triceratops", 86, 44], ["core:stego", "Stegosaurus", 106, 44],
  [ANKY, "Ankylosaurus", 125, 44], [ALLO, "Allosaurus", 144, 44],
  ["core:baryonyx", "Baryonyx", 164, 44], ["core:yutyrannus", "Yutyrannus", 186, 44],
  ["core:brachio", "Brachiosaurus", 66, 25], ["core:rex", "T. rex", 117, 20],
  ["core:spino", "Spinosaurus", 154, 20], [SNAKE, "Basilisk", 201, 20],
  [WHALE, "Basilosaurus", 208, 199], [SHARK, "Great white", 214, 180],
];
export const WILD = WILD_PADS.map(([id]) => id);
const EXTRA_NAMES = new Map([
  [TANK, "Tek Ankylosaurus"], [SNAKE, "Basilisk"], [CRAWLER, "Arthropluera"], [WHALE, "Basilosaurus"],
]);
const EXTRA_PADS = new Map([
  [TANK, { x: 172, z: 122, yaw: 0 }], [SNAKE, { x: 122, z: 157, yaw: 0 }],
  [CRAWLER, { x: 165, z: 103, yaw: 32768 }], [WHALE, { x: 204, z: 154, yaw: 0 }],
]);
const BARY = "core:baryonyx";
const YUTY = "core:yutyrannus";
const HEALER = "core:daeodon";
const BEAVER = "core:castoroides";
const SENTRIES = ["core:parasaur", "core:tek_parasaur"];
const HEALER_PADS = [
  { x: 149, z: 119, yaw: 45056 }, { x: 144, z: 131, yaw: 16384 }, { x: 154, z: 129, yaw: 49152 },
];
const REVIEW_SPECIES = ["core:carbonemys", "core:rex"];

export async function buildDinosaurReviewClient(options: Parameters<typeof buildClientApart>[0]): Promise<void> {
  if (!ART) throw new Error("Building the dinosaur review requires assets/source. Use --built with a prepared full-art client.");
  await buildClientApart(options);
}

/** Check the prepared client, including when it was built on a different machine. */
export function requireDinosaurReviewArt(dist: string, species: readonly string[] = REVIEW_SPECIES): void {
  const assets = resolve(dist, "assets");
  const manifest = parseManifest(readFileSync(resolve(assets, "manifest.json"), "utf8"));
  const boot = parsePack(readFileSync(resolve(assets, manifest.files[manifest.boot]!.name)));
  for (const def of CORE_CONTENT) {
    if (def.type !== "species" || !species.includes(def.id)) continue;
    const body = manifest.meshes.find(mesh => mesh.id === def.mesh);
    const rig = body?.rig === undefined ? undefined : boot.header.rigs[body.rig];
    const saddle = CORE_CONTENT.find(item => item.type === "item" && item.saddle?.fits === (def.family?.base ?? def.id));
    const base = saddle && `${saddle.id}/worn`;
    const meshId = base && def.family ? fittedSaddleId(base, def.mesh) : base;
    const worn = manifest.meshes.find(mesh => mesh.id === meshId);
    const fitted = def.id === TANK ? ["seat", "muzzle", "muzzle_r"].every(key => rig?.sockets?.some(s => s.name === key))
      : !saddle || (worn && worn.rig === body?.rig);
    if (!rig?.names?.length || rig.id !== def.mesh || body?.skeleton !== rig.skeleton || !fitted) {
      throw new Error(`Dinosaur review requires the original ${def.id} body, rig and fitted saddle. Rebuild the client from assets/source or use a prepared full-art build.`);
    }
  }
}

/** Reserve room for the visible head and tail as well as the locomotion capsule. */
function placePreviewCreature(host: Host, id: string, kind: number, pad: { x: number; z: number }, frontRow = false, level = 40): number {
  const { world, records } = host;
  const aquatic = id === WHALE || id === SHARK || id === EEL;
  const reach = world.anims[kind]?.rig.reach ?? world.reg.bodyRadius[kind]!;
  // Try the team nearest the entrance first, then rows along the open ground. Occupants may have been ridden away.
  const neighbours = [];
  for (const other of records.byPid.values()) {
    if (other.dead || other.corpse || world.reg.defs[other.kind]?.type !== "species") continue;
    const ent = records.entOf.get(other.pid);
    neighbours.push({
      x: ent === undefined ? other.x : world.ents.x[ent]!,
      z: ent === undefined ? other.z : world.ents.z[ent]!,
      reach: reach + (world.anims[other.kind]?.rig.reach ?? world.reg.bodyRadius[other.kind]!),
    });
  }
  const offsets = frontRow
    ? [0, 6, 12, 24, 48].flatMap(dz => [0, -6, 6, -12, 12, -24, 24, -36, 36].map(dx => [dx, dz] as const))
    : [0, -36, 36, -72, 72, -108].flatMap(dx => [0, 24, -24, 48, -48, 72, -72, 96, -96].map(dz => [dx, dz] as const));
  for (const [dx, dz] of offsets) {
    const x = pad.x + dx, z = pad.z + dz;
    const depth = world.hf.waterAt(x, z) - world.hf.heightAt(x, z);
    if (aquatic ? depth < 6 : depth >= 0) continue;
    if (neighbours.some(other => Math.hypot(x - other.x, z - other.z) < other.reach)) continue;
    const e = host.spawnCreature(id, x, z, level, "admin", aquatic ? -2.8 : undefined);
    if (e >= 0) return e;
  }
  return -1;
}

/** Normal creature, tame, saddle and inventory paths; existing owned creatures survive reconnects without duplication. */
export function seedDinosaurPreview(host: Host, owner: EntityRecord, species: readonly string[] = REVIEW_SPECIES): number {
  if (!host.dev || !owner.team) throw new Error("Dinosaur review seeding requires a local development host and a real survivor team");
  const { world, records } = host, reg = world.reg;
  const pads = species === SEVEN ? SEVEN_PADS : species === RUNNERS ? RUNNER_PADS
    : species === FRONTIER ? FRONTIER_PADS : species === WILD ? WILD_PADS : undefined;
  let made = 0;
  for (let index = 0; index < species.length; index++) {
    const id = species[index]!, kind = reg.index.get(id);
    if (kind === undefined) continue; // Each independent species branch can use the same course.
    let owned = 0;
    for (const rec of records.byPid.values()) if (rec.kind === kind && rec.team === owner.team && !rec.dead && rec.corpse === null) owned++;
    if (owned > species.slice(0, index).filter(other => other === id).length) continue;
    const frontRow = id === HEALER && species !== WILD || (species.length === 1 && id === "core:rex");
    const row = pads?.[index];
    const pad = row ? { x: row[2], z: row[3], yaw: row[3] < 80 ? 0 : row[2] < 149 ? 24576 : 40960 } : EXTRA_PADS.get(id) ?? (species.includes(ALLO) && index < HUNTER_PADS.length ? HUNTER_PADS[index]!
      : species.includes(HEALER) && index < HEALER_PADS.length ? HEALER_PADS[index]!
      : frontRow ? { x: DINOSAUR_COURSE.spawn.x, z: DINOSAUR_COURSE.spawn.z + 13, yaw: 45056 }
      : DINOSAUR_COURSE.pads[index % DINOSAUR_COURSE.pads.length]!);
    const e = placePreviewCreature(host, id, kind, pad, frontRow, (id === ALLO || id === WOLF || id === DEINON) && !owned ? 65 : 40);
    if (e < 0) continue;
    const rec = records.byPid.get(world.ents.pid[e]!)!;
    if (!host.taming.give(rec, owner, 0, "forced")) throw new Error(`Preview tame refused for ${id}`);
    if (species === SENTRIES) {
      rec.name = id === "core:parasaur" ? "Bugle" : "Radar";
      host.sentry.start(rec, SENTRY_WILD);
    } else rec.name = row ? row[1] : EXTRA_NAMES.has(id) ? EXTRA_NAMES.get(id)! : id === ALLO ? ["Allosaurus leader", "Allosaurus left", "Allosaurus right"][owned]! : id === ANKY ? "Ankylosaurus miner" : `${id === BARY ? "Baryonyx" : id === YUTY ? "Yutyrannus" : id === "core:rex" ? "T. rex" : id === HEALER ? "Daeodon" : id === BEAVER ? "Castoroides" : "Carbonemys"} review`;
    rec.yaw = world.ents.yaw[e] = host.creatures.mind.look[e] = pad.yaw;
    const platform = id === "core:bronto" && owned > 0 && !!row;
    const saddle = platform ? reg.index.get("core:saddle_bronto_platform")! : reg.saddleFits.indexOf(reg.family[kind]!);
    if (platform) host.items.mint(rec, reg.index.get("core:piece_foundation_wood")!, 4);
    const bare = owned && species === RUNNERS && id === HORSE;
    if (saddle > 0 && !bare) rec.saddle = saddle;
    if (row) {
      const plant = ["core:iguanodon", "core:kentrosaurus", HORSE, GALLI, "core:bronto", "core:carbonemys",
        "core:trike", "core:tek_trike", "core:parasaur", "core:brachio", "core:stego", ANKY, BEAVER];
      const food = plant.includes(id) ? "berry" : [GULL, BARY, EEL, PENGUIN].includes(id) ? "meat_fish"
        : id === CRAB || id === CRAWLER ? "spoiled_meat" : "meat";
      host.items.mint(rec, reg.index.get("core:" + food)!, 40);
    } else if (id === TANK) {
      host.items.mint(rec, reg.index.get("core:element")!, 20);
      host.items.mint(rec, reg.index.get("core:berry")!, 100);
    } else if (id === SNAKE || id === WHALE || id === CRAWLER) {
      host.items.mint(rec, reg.index.get(id === CRAWLER ? "core:spoiled_meat" : "core:meat")!, 50);
      if (id === SNAKE) {
        const supply = (weapon: string, rounds: string) => {
          const gun = reg.index.get(weapon)!, ammo = reg.index.get(rounds)!;
          const inv = host.items.inv(owner);
          if (inv.total(gun) || !host.items.mint(owner, gun, 1)) return;
          host.items.mint(owner, ammo, 5);
          host.items.load(owner, inv.item.indexOf(gun), ammo, 1);
        };
        supply("core:rocket_launcher", "core:rocket");
        supply("core:rifle", "core:dart_pheromone");
      }
      if (id === WHALE) {
        for (const item of ["scuba_mask", "scuba_tank", "scuba_flippers", "meat", "spoiled_meat"]) {
          host.items.mint(owner, reg.index.get("core:" + item)!, item.includes("meat") ? 10 : 1);
        }
      }
    } else if (id === HEALER) {
      host.items.mint(rec, reg.index.get("core:meat_cooked")!, 30);
      host.items.mint(rec, reg.index.get("core:stimberry")!, 20);
    } else {
      host.items.mint(rec, reg.index.get(id === BARY ? "core:meat_fish" : id === ALLO || id === YUTY || id === "core:rex" ? "core:meat" : "core:berry")!, 100);
      if (species.includes(HEALER)) host.survival.add(rec, V_HEALTH, -.65 * host.survival.value(rec, V_HEALTH));
    }
    records.dirty.add(rec.pid); host.refreshBody(rec); made++;
  }
  return made;
}

function writeSentryCourse(path: string): string {
  const statics = Array.from({ length: 7 }, (_, i) => ({ kind: "core:wall", x: 140 + i * 3, y: 2.5, z: 137, yaw: 0 }));
  const map = made({ ...dinosaurCourse(), id: "preview:sentry", statics, nodes: [], regions: [] });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, writeMap(map));
  return path;
}

function sentryTargets(host: Host, owner: EntityRecord): void {
  const { records, world, creatures } = host;
  const living = [...records.byPid.values()].filter(r => !r.dead && !r.corpse);
  const raptor = living.find(r => !r.team && r.kind === world.reg.index.get("core:raptor"));
  const wild = raptor ? records.entOf.get(raptor.pid) : host.spawnCreature("core:raptor", 112, 126, 30);
  if (wild === undefined || wild < 0) throw new Error("The sentry course needs a wild Raptor.");
  // The wild hunter waits in Tek range while the other sentry can fall quiet.
  creatures.mind.stay(wild, 0xffffffff);

  const walker = living.find(r => r.team && r.team !== owner.team && r.name === "Copper" && r.kind === world.reg.index.get("core:trike"));
  const e = walker ? records.entOf.get(walker.pid) : host.spawnCreature("core:trike", 154, 158, 30, "admin");
  if (e === undefined || e < 0) throw new Error("The sentry course needs a Trike.");
  if (!walker) {
    const rec = records.byPid.get(world.ents.pid[e]!)!;
    const rival = new EntityRecord(0, owner.kind);
    rival.team = records.newTeam();
    rec.name = "Copper";
    if (!host.taming.give(rec, rival, 0, "forced")) throw new Error("The rival tribe could not tame its Trike.");
  }
  const point = (x: number, z: number) => ({ x, z, radius: 1.5, kind: 0, priority: 0, pull: 0 });
  const loop = course([point(154, 146), point(144, 146), point(144, 180), point(154, 180)], COURSE_LOOP);
  const refused = host.courses.give(e, loop, {});
  if (refused) throw new Error(refused);
}

export function installDinosaurPreview(host: Host, species: readonly string[] = REVIEW_SPECIES): void {
  if (!host.dev) throw new Error("Dinosaur review is development-only");
  if (!species.some(id => host.world.reg.index.has(id))) throw new Error("No requested dinosaur is registered in this branch");
  const runners = species === RUNNERS, seven = species === SEVEN;
  let encounters = species.includes(WHALE) || species === WILD || runners || seven;
  let school = species.includes(BARY);
  let colony = species.includes(BEAVER) && !species.includes(HEALER);
  let targets = species === SENTRIES;
  host.game.sessions.onBody.on(client => {
    const owner = host.records.byPid.get(client.pid);
    if (!owner) return;
    seedDinosaurPreview(host, owner, species);
    if (seven || runners || species === WILD || species === FRONTIER) {
      const { items, world } = host, saw = world.reg.index.get("core:tek_chainsaw")!;
      const inv = items.inv(owner);
      if (seven || runners) {
        const berry = world.reg.index.get("core:berry")!;
        if (!inv.total(berry) && !items.mintAt(owner, inv.hotbar + HOTBAR_SLOTS - 1, berry, 60)) items.mint(owner, berry, 60);
        const extra = world.reg.index.get(seven ? "core:meat_fish" : "core:bio_toxin")!;
        if (!inv.total(extra)) items.mint(owner, extra, 10);
      } else if (species === FRONTIER) {
        const toxin = world.reg.index.get("core:bio_toxin")!;
        if (!inv.total(toxin) && !items.mintAt(owner, inv.hotbar + HOTBAR_SLOTS - 1, toxin, 10)) items.mint(owner, toxin, 10);
      }
      if (!seven && !inv.total(saw)) {
        for (const [slot, quality] of [[0, 0], [1, 5]] as const) {
          if (!items.mintAt(owner, inv.hotbar + slot, saw, 1, quality)) items.mint(owner, saw, 1, quality);
        }
      }
      const fuel = world.reg.index.get("core:element")!;
      if (!seven && !inv.total(fuel)) items.mint(owner, fuel, 10);
      for (const part of ["hat", "shirt", "gloves", "pants", "boots"]) {
        const item = world.reg.index.get("core:meridian_" + part)!;
        if (!inv.total(item) && !items.mintAt(owner, inv.armor + world.reg.wearSlot[item]!, item, 1)) items.mint(owner, item, 1);
      }
      if (!seven) for (const part of ["scuba_mask", "scuba_tank", "scuba_flippers", "piece_wall_wood"]) {
        const item = world.reg.index.get("core:" + part)!;
        if (!inv.total(item)) items.mint(owner, item, part === "piece_wall_wood" ? 4 : 1);
      }
      host.refreshBody(owner);
    }
    if (encounters) {
      encounters = false;
      const has = (id: string) => [...host.records.byPid.values()].some(r => !r.dead && !r.team && r.kind === host.world.reg.index.get(id));
      const wild = (id: string, x: number, z: number, y?: number) => {
        if (has(id)) return;
        host.spawnCreature(id, x, z, 5, "wild", y);
      };
      if (seven) {
        for (const [id, points] of [
          [DODO, [[171, 144], [174, 146], [176, 143]]],
          [FISH, [[190, 137], [192, 143], [189, 149]]],
        ] as const) {
          if (has(id)) continue;
          for (const [x, z] of points) host.spawnCreature(id, x, z, 5, "wild", id === FISH ? -1.1 : undefined);
        }
        return;
      }
      if (runners || species === FRONTIER) {
        if (runners) {
          wild(HORSE, 145, 94);
          wild(GALLI, 120, 92);
        }
        if (!runners && !has(PENGUIN)) for (const x of [172, 174, 176]) host.spawnCreature(PENGUIN, x, 146, 5, "wild");
        if (!has(EEL)) {
          let key = 0;
          for (const [x, z] of [[193, 136], [196, 133], [198, 137]] as const) {
            const e = host.spawnCreature(EEL, x, z, 5, "wild", -1.55);
            if (e < 0) continue;
            const rec = host.records.byPid.get(host.world.ents.pid[e]!)!;
            host.creatures.school(e, rec, key ||= rec.pid);
          }
        }
        return;
      }
      if (species === WILD) {
        wild("core:dilophosaur", 149, 82);
        wild("core:arthropluera", 112, 99);
        wild(FISH, 194, 145, -1.4);
        if (![...host.records.byPid.values()].some(r => r.kind === host.world.reg.index.get(JELLY) && !r.dead)) {
          let key = 0;
          for (const [x, z, y] of [[205, 164, -1.9], [203, 165, -2.25], [207, 163, -1.55]] as const) {
            const e = host.spawnCreature(JELLY, x, z, 5, "wild", y);
            if (e < 0) continue;
            const rec = host.records.byPid.get(host.world.ents.pid[e]!)!;
            host.creatures.school(e, rec, key ||= rec.pid);
          }
        }
        return;
      }
      wild(BIRD, 135, 80);
      wild(SHELL, 212, 202, host.world.hf.heightAt(212, 202) + 1);
      wild("core:anglerfish", 208, 193, -7);
      wild(CRAWLER, 191, 181, -2);
    }
    if (school) {
      school = false;
      const fish = "core:anglerfish";
      if (![...host.records.byPid.values()].some(r => r.kind === host.world.reg.index.get(fish) && !r.team && !r.dead)) {
        for (const z of [146, 154, 174, 195]) host.spawnCreature(fish, 208, z, 4, "wild", -2.35);
      }
    }
    if (targets) {
      sentryTargets(host, owner);
      targets = false;
    }
    if (!colony) return;
    colony = false;
    for (const rec of host.records.byPid.values()) {
      if (rec.kind === host.world.reg.index.get(BEAVER) && !rec.team && !rec.dead) return;
    }
    for (const z of [153, 160]) host.spawnCreature(BEAVER, 174, z, 20, "wild");
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (key: string): string | undefined => { const at = args.indexOf(key); return at < 0 ? undefined : args[at + 1]; };
  const root = resolve(import.meta.dir, "../..");
  const dist = resolve(value("--dist") ?? resolve(root, "client/dist"));
  if (args.includes("--built")) {
    if (!existsSync(resolve(dist, "assets/manifest.json")) || !existsSync(resolve(dist, "main.js"))) throw new Error("No prepared client build. Run without --built first.");
  } else await buildDinosaurReviewClient({ quick: true, dist });
  const beavers = args.includes("--castoroides");
  const healer = args.includes("--daeodon");
  const sentry = args.includes("--sentry");
  const theropods = args.includes("--theropods");
  const seven = args.includes("--seven");
  const runners = args.includes("--runners");
  const frontier = args.includes("--frontier") || runners;
  const wild = args.includes("--wild") && !frontier;
  const lot = args.includes("--lot"), hunters = lot || args.includes("--hunters");
  const species = sentry ? SENTRIES : seven ? SEVEN : runners ? RUNNERS : frontier ? FRONTIER : wild ? WILD : lot ? LOT : hunters ? HUNTERS : theropods ? [BARY, YUTY] : healer ? [HEALER, "core:carbonemys", BEAVER] : beavers ? [BEAVER] : args.includes("--rex-only") ? ["core:rex"] : REVIEW_SPECIES;
  requireDinosaurReviewArt(dist, seven ? [...SEVEN, DODO, FISH] : wild ? [...WILD, FISH, JELLY] : lot ? [...LOT, SHELL, BIRD] : species);
  const folder = value("--config") ?? DEV_CONFIG, { rules, report } = loadConfigFolder(folder, args);
  for (const line of formatReport(report, rules)) console.log(line);
  const dbPath = resolve(value("--db") ?? resolve(root, sentry ? "var/sentry/world.db" : seven ? "var/seven/world.db" : runners ? "var/runners/world.db" : frontier ? "var/frontier/world.db" : wild ? "var/wild/world.db" : lot ? "var/lot/world.db" : hunters ? "var/batch/world.db" : theropods ? "var/theropods/world.db" : healer ? "var/daeodon/world.db" : beavers ? "var/castoroides/world.db" : "var/carbonemys-rex/world.db")); mkdirSync(dirname(dbPath), { recursive: true });
  const live = liveFileOf(folder), map = value("--map") ? resolve(value("--map")!) : sentry ? writeSentryCourse(resolve(root, "var/sentry/course.snmp")) : seven ? writeSevenCourse(resolve(root, "var/seven/course.snmp")) : writeDinosaurCourse(resolve(root, frontier ? "var/frontier/course.snmp" : wild ? "var/wild/course.snmp" : lot ? "var/lot/course.snmp" : hunters ? "var/batch/course.snmp" : theropods ? "var/theropods/course.snmp" : "var/carbonemys-rex/course.snmp"), theropods || lot || wild || frontier, hunters);
  const server = startServer({ dev: true, clientDir: dist, hostname: value("--host") ?? "127.0.0.1", port: Number(value("--port") ?? 8796), dbPath, config: rules, map, ...(live ? { live } : {}) });
  installDinosaurPreview(server.host, species);
  stopOnSignals(() => server.stop());
  console.log(`Dinosaur preview: http://localhost:${server.port}\nIsolated save: ${dbPath}`);
  if (lot) console.log("The whale waits in the pool on the left. The wild bird starts behind you. Equip the loaded launcher before mounting the Basilisk.");
  if (seven) console.log("The Giganotosaurus stands west of the gate. Look east for the Karkinos, shore dodos and fish.");
  else if (runners) console.log("Equus and Gallimimus ahead. Turn around for the wild horse. The eels swim in the east pool.");
  else if (frontier) console.log("Kairuku ahead. The school hunts at the near end of the east pool. Offer Bio Toxin after a shock.");
  else if (wild) console.log("The trees are ahead. Turn around for the wild Dilo and three rows of saddled mounts. The shark and whale are in the east pool.");
  else if (hunters) console.log("E to ride. Keep the three Allosaurus together. Right-click to gash as leader and press C to call. Walk the Anky up to the ore and left-click to mine.");
  else if (theropods) console.log("E to ride. Swim east into the pool and right-click to spin. On land ride the Yutyrannus and right-click for fear or crouch for courage.");
  else if (sentry) console.log("Watch the map as Copper walks behind the wall. Switch Radar to tribes only to ignore the wild Raptor.");
  else if (healer) console.log("E to ride the Daeodon. Right-click to heal the injured turtle and beaver. Open its inventory to feed a Stimberry.");
  else if (beavers) console.log("Press E to ride the saddled beaver. Hold the left mouse button to gnaw through a tree. Look for wild beavers and their dam beside the pool.");
  else console.log("E mount/dismount · W/A/S/D travel · Shift run · LMB bite · Rex RMB roar · aim down to dive with Carbonemys · F inventory and turtle shell orders");
}
