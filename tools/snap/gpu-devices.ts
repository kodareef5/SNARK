// The devices drawn by the shell's own renderer on this machine's card: frames core builds in Bun, as snap's scenes make
// them, handed to the lit probe's page (tools/probe-lit.ts) and read back. A teleport trip seen by a watcher at each pad
// and by the traveller, on a real server; tek domes on the proving ground with its textures; a line of turrets firing
// on a raider; the orb's field on Vegas. Each feature's pictures and a sheet go under var/gpu-devices, and the GPU's time
// of the frames is told beside the load.
//
//   SNARK_GPU=nvidia bun tools/snap/gpu-devices.ts [teleport,pad,fields,turrets,line,orb] [--size 800x450] [--tiers medium,high,lowpoly] [--map FILE]

import "../../client/core/teleport-late.ts";
import "../../client/core/mounts-late.ts";
import "../../client/core/fields-late.ts";
import "../../client/core/effects-late.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { LOOK_RIM } from "../../client/core/render/field-shell.ts";
import { FieldSight } from "../../client/core/render/field-sight.ts";
import { MountPass, type HeadAim } from "../../client/core/render/passes/mounts.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { FIELD_BAR_IN, FIELD_DRY, FIELD_FAR, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_LEAD, FIELD_UP, FieldStanding, Fields, RULE_TEAM } from "../../shared/sim/fields.ts";
import { parseMap } from "../../shared/world/mapfile.ts";
import { PROVING_DIMS, buildProvingHeightfield } from "../../shared/world/proving.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { corePack, corePackBytes } from "../../tests/fixtures/pack.ts";
import { goTo, onPad, pad, padCamp, stand } from "../../tests/fixtures/teleport.ts";
import { plant, turretCamp } from "../../tests/fixtures/turrets.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { pilot, pos, put, screen, survivor, tame, type ScreenHarness } from "../../tests/kit/kit.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck, type Readback } from "../probe-lit/shot.ts";
import { label, provingView, type ProvingView } from "../snap.ts";
import { BASIN, PILLARS, digBasin } from "./fields.ts";
import { gameFiles } from "./files.ts";
import { PadStage, flattenForPad, padCells } from "./pad.ts";
import { encodePng } from "./png.ts";

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
};
const [W, H] = (arg("size") ?? "800x450").split("x").map(Number) as [number, number];
const TIERS = (arg("tiers") ?? "medium,high,lowpoly").split(",");
const OUT = resolve(arg("out") ?? "var/gpu-devices");
const load = (): string => loadavg().map((n) => n.toFixed(1)).join(" ");

/** A picture asked for: its sheet, the row and column it goes in, and where its pixels come back. */
interface Pic { sheet: string; row: string; col: string; key: string; frame: number; w: number; h: number; label?: string }
const pics: Pic[] = [];
const notes: string[] = [];

/** What a frame puts on the card that later frames rely on: such a frame is never left out of a shot. */
const moved = (p: FramePacket): number => p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length + p.pieceUploads + p.faceUploads + p.printUploads;

/** Takes a frame into a shot: read where asked and it puts nothing on the card, else only where it does. True if read. */
function feed(shot: Shot, p: FramePacket, takes: Omit<Pic, "key" | "frame" | "w" | "h">[]): boolean {
  if (takes.length > 0 && moved(p) === 0) {
    for (const t of takes) pics.push({ ...t, key: shot.key, frame: shot.frames.length, w: shot.width, h: shot.height });
    shot.add(p, true);
    return true;
  }
  if (moved(p) > 0) shot.add(p, false);
  return false;
}

/**
 * Each screen's frames into a shot of its own from its very first, as the app builds them: made before the screens
 * open, it takes each as it opens. A take is the next frame that puts nothing on the card.
 */
class Recorder {
  readonly shots = new Map<ClientSession, Shot>();
  private readonly fresh = new Set<ClientSession>();
  private readonly want = new Map<ClientSession, Omit<Pic, "key" | "frame" | "w" | "h">[]>();

  constructor(h: ScreenHarness, key: string, width = W, height = H) {
    const open = h.open.bind(h);
    h.open = (name, link) => {
      const s = open(name, link);
      const view = screen(h, s);
      view.width = width;
      view.height = height;
      this.want.set(s, []);
      const app = view.app as unknown as { frame: (...a: unknown[]) => FramePacket | null };
      const frame = app.frame.bind(app);
      app.frame = (...a) => {
        const p = frame(...a);
        if (p) this.fresh.add(s);
        return p;
      };
      return s;
    };
    const run = h.run.bind(h);
    h.run = (ms, each) => run(ms, (now) => {
      each?.(now);
      for (const s of this.fresh) {
        const p = screen(h, s).packet!;
        let shot = this.shots.get(s);
        if (!shot) {
          shot = new Shot(`${key}-${s.name}`, width, height, s.world!.hf, corePackBytes());
          shot.shadows = true;
          this.shots.set(s, shot);
        }
        const takes = this.want.get(s)!;
        if (feed(shot, p, takes)) takes.length = 0;
      }
      this.fresh.clear();
    });
  }

  take(s: ClientSession, t: Omit<Pic, "key" | "frame" | "w" | "h">): void {
    this.want.get(s)!.push(t);
  }

  waiting(s: ClientSession): boolean {
    return this.want.get(s)!.length > 0;
  }

  /** The shots of these screens, in this order. */
  of(sessions: ClientSession[]): Shot[] {
    return sessions.map((s) => this.shots.get(s)!);
  }
}

/** Tiles a sheet's pictures by row and column, each labelled, and writes it and each picture. */
function writeSheet(back: Readback, sheet: string, single = false): string {
  const mine = pics.filter((p) => p.sheet === sheet);
  // A sheet of one column is laid out four across.
  if (new Set(mine.map((p) => p.col)).size === 1) mine.forEach((p, i) => Object.assign(p, { row: `${Math.floor(i / 4)}`, col: `${i % 4}`, label: `${p.row}, ${p.col}` }));
  const rows = [...new Set(mine.map((p) => p.row))], cols = [...new Set(mine.map((p) => p.col))];
  // A wide sheet takes each picture at half its size; the pictures themselves are kept whole beside it.
  const half = cols.length > 4 ? 2 : 1;
  const W = Math.max(...mine.map((p) => p.w)) / half, H = Math.max(...mine.map((p) => p.h)) / half;
  const SW = W * cols.length, SH = H * rows.length;
  const out = new Uint8ClampedArray(SW * SH * 4);
  let missing = 0;
  mkdirSync(join(OUT, sheet), { recursive: true });
  for (const p of mine) {
    const px = back.pixels(p.key, p.frame);
    if (!px) {
      missing++;
      continue;
    }
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const r = rows.indexOf(p.row), c = cols.indexOf(p.col);
    for (let y = 0; y < p.h / half; y++) {
      for (let x = 0; x < p.w / half; x++) {
        for (let k = 0; k < 4; k++) {
          let sum = 0;
          for (let dy = 0; dy < half; dy++) for (let dx = 0; dx < half; dx++) sum += px[((y * half + dy) * p.w + x * half + dx) * 4 + k]!;
          out[((r * H + y) * SW + c * W + x) * 4 + k] = sum / (half * half);
        }
      }
    }
    const name = p.label ?? `${p.row}, ${p.col}`;
    if (single) writeFileSync(join(OUT, sheet, `${name}.png`.replace(/[^a-z0-9.+-]+/gi, "_")), encodePng(p.w, p.h, px));
    label(out, SW, name, c * W + 6, r * H + 6);
  }
  const file = join(OUT, `${sheet}-sheet.png`);
  writeFileSync(file, encodePng(SW, SH, out));
  return `${file}: ${mine.length - missing} of ${mine.length} pictures`;
}

/** A timed frame's median on the card, in ms. */
function timed(back: Readback, key: string, frame: number): string {
  const r = back.rounds(`${key}/${frame}`);
  if (!r) return "untimed";
  const ms = r.ms.filter(Number.isFinite).sort((a, b) => a - b);
  return `${(ms[Math.floor(ms.length / 2)] ?? NaN).toFixed(3)} ms, least ${(ms[0] ?? NaN).toFixed(3)}${r.card ? "" : " (wall)"}`;
}

// ---------------------------------------------------------------- teleport

const TP_MOMENTS = [-110, -80, -40, -18, -12, -6, -2, 0, 2, 6, 15, 40];

/** A real trip, as tools/snap/teleport.ts teleportReal sets it, each row a client's own frames. */
function teleportShots(tier: string): Shot[] {
  const c = padCamp({ tribe: "Ridge", god: true });
  const h = c.h as ScreenHarness, ada = c.ada;
  const rec = new Recorder(h, `tp-${tier}`);
  const a = pad(h, ada, c.at), b = pad(h, ada, { x: c.at.x + 60, z: c.at.z });
  const A = onPad(h, a), B = onPad(h, b);
  put(h, ada, { x: A.x, z: A.z - 14 });
  const eve = survivor(h, "eve", { tribe: "Ridge", screen: true, god: true, at: { x: A.x, z: A.z - 15 } });
  const bea = survivor(h, "bea", { tribe: "Other", god: true, at: { x: A.x + 30, z: A.z - 30 } });
  tame(h, ada, "raptor", { at: onPad(h, a, 3.5, 2) });
  tame(h, ada, "dodo", { at: onPad(h, a, -3, 3) });
  stand(h, ada, a, 1, -1);
  stand(h, eve, a, -1.5, 0.5);
  stand(h, bea, a, 5, -4);
  const watchA = survivor(h, "wat", { screen: true, god: true, at: { x: A.x - 8, z: A.z - 15 } });
  const watchB = survivor(h, "wes", { screen: true, god: true, at: { x: B.x - 8, z: B.z - 15 } });
  const rows = [
    { name: "watcher at pad A", s: watchA, at: A, eye: true },
    { name: "watcher at pad B", s: watchB, at: B, eye: true },
    { name: "eve who goes", s: eve, at: null, eye: false },
  ];
  for (const r of rows) {
    const view = screen(h, r.s);
    view.app.ui.settings.tier = tier as "high";
    view.app.ui.settings.steady = false;
    view.app.ui.settings.thirdPerson = !r.eye;
    view.app.view.thirdPerson = !r.eye;
  }
  const aim = (): void => {
    for (const r of rows) {
      if (!r.at) continue;
      const p = pos(h, r.s), ctl = screen(h, r.s).app.controls;
      ctl.yaw = Math.atan2(r.at.x - p.x, r.at.z - p.z);
      ctl.pitch = Math.atan2(r.at.y + 1.2 - (p.y + 1.6), Math.hypot(r.at.x - p.x, r.at.z - p.z));
    }
    const e = screen(h, eve).app.controls;
    e.yaw = 0.35;
    e.pitch = -0.12;
  };
  h.run(1500, aim);
  takeTeleports(ada);
  const code = goTo(h, ada, a);
  const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN);
  if (!begin) throw new Error(`no teleport began (${code})`);
  const T = begin.at;
  const moments = tier === "lowpoly" ? [-80, -18, -2, 0, 6, 40] : TP_MOMENTS;
  const next = rows.map(() => 0);
  for (let guard = 0; guard < 4000 && next.some((n, k) => n < moments.length || rec.waiting(rows[k]!.s)); guard++) {
    h.run(1000 / 60, () => {
      aim();
      rows.forEach((r, k) => {
        if (next[k]! >= moments.length) return;
        const u = moments[next[k]!]!;
        const shown = r.eye ? r.s.shown : r.s.renderClock;
        if (shown < T + u) return;
        next[k]!++;
        rec.take(r.s, { sheet: `teleport-${tier}`, row: r.name, col: u === 0 ? "T" : u < 0 ? `T${u}` : `T+${u}` });
      });
    });
  }
  notes.push(`teleport ${tier}: moved ${h.host.teleports.moved}, bodies ${h.host.teleports.bodies}`);
  const shots = rec.of(rows.map((r) => r.s));
  // The watcher at A's frames are timed on the card: the charge's peak, the go's flash, against before it began.
  shots[0]!.repeats = 11;
  shots[0]!.together = 60;
  return shots;
}

// ---------------------------------------------------------------- the pad

/** The pad's cells (tools/snap/pad.ts) on each tier, on the proving ground with its textures, each settled before it is taken. */
async function padShots(): Promise<Shot[]> {
  const files = await gameFiles();
  const view: ProvingView = provingView(W, H, {}, files, undefined, undefined, 0, false, flattenForPad);
  const { scene, cam, hf } = view;
  scene.viewHeight = H;
  cam.aspect = W / H;
  const stage = new PadStage(view);
  const shots: Shot[] = [];
  let base = 100_000;
  for (const tier of TIERS) {
    const shot = new Shot(`pad-${tier}`, W, H, hf, files.files[0]!.slice());
    shot.manifest = files.manifest;
    shot.shadows = true;
    scene.assets.tier = tierOf(tier);
    for (const c of padCells()) {
      base += 20_000;
      const t = stage.cell(c);
      scene.now = base - 6000;
      for (let k = 0; k < 400; k++) {
        scene.now += 1000 / 60;
        view.port?.advance(scene.now);
        stage.at(t - 1);
        const p = scene.build(cam, view.remote);
        const r = scene.assets.residency;
        if (moved(p) > 0) shot.add(p, false);
        else if (r.flying === 0 && r.waiting === 0 && k > 4) break;
      }
      scene.now = base;
      stage.at(t);
      for (let frame = 0; ; frame++) {
        const p = scene.build(cam, view.remote);
        if (feed(shot, p, [{ sheet: `pad-${tier}`, row: c.row, col: c.col }])) break;
        if (frame >= 120) throw new Error(`Pad view did not settle for ${c.row}, ${c.col}`);
        scene.now += 1000 / 60;
        view.port?.advance(scene.now);
      }
    }
    console.log(`  pad ${tier}: ${shot.frames.length} frames, ${(process.memoryUsage().rss / 1e9).toFixed(1)} GB`);
    shots.push(shot);
  }
  return shots;
}

// ---------------------------------------------------------------- fields

const [FX, FZ, FR] = [256, 300, 14];
const TICK = 3000;

interface Cell {
  name: string;
  tier?: string;
  hour?: number;
  back: number;
  up: number;
  pitch: number;
  yaw?: number;
  /** Puts walls where the shell meets them. */
  walls?: boolean;
  /** Where the eye is instead, in the world. */
  eye?: readonly [number, number, number];
  set(t: Fields, sight: FieldSight, y: number, ms: number): void;
}

const stranger = (t: Fields, y: number, state = FIELD_UP, x = FX, z = FZ, r = FR): number => t.add(x, y, z, r, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -1000, state);
const onShell = (y: number, a: number, h: number): [number, number, number] => [FX + FR * Math.sin(a) * Math.cos(h), y + FR * Math.sin(h), FZ - FR * Math.cos(a) * Math.cos(h)];
const struck = (t: Fields, s: FieldSight, y: number, ms: number): void => {
  stranger(t, y);
  s.ended(...onShell(y, -0.3, 0.25), ms - 120);
  s.ended(...onShell(y, 0.25, 0.5), ms - 380);
  s.ended(...onShell(y, 0.05, 0.15), ms - 40);
  s.blast(...onShell(y, 0.45, 0.2), 6, ms - 260);
};

const CELLS: Cell[] = [
  { name: "outside own tribe's", back: 34, up: 1.7, pitch: 6, set: (t, s, y) => void (stranger(t, y), (s.standing!.bits[0] = 1)) },
  { name: "outside another tribe's", back: 34, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
  { name: "within", back: 8, up: 1.7, pitch: 4, set: (t, _s, y) => void stranger(t, y) },
  { name: "within, looking up", back: 4, up: 1.7, pitch: 40, set: (t, _s, y) => void stranger(t, y) },
  { name: "struck by shots and a blast", back: 30, up: 1.7, pitch: 6, set: struck },
  { name: "struck, seen from within", back: 6, up: 1.7, pitch: 8, set: (t, s, y, ms) => {
    stranger(t, y);
    // On the far side, which the eye within looks at.
    s.ended(...onShell(y, Math.PI + 0.1, 0.3), ms - 100);
    s.ended(...onShell(y, Math.PI - 0.2, 0.15), ms - 300);
    s.blast(...onShell(y, Math.PI + 0.3, 0.2), 6, ms - 200);
  } },
  { name: "nearly spent, blinking", back: 30, up: 1.7, pitch: 6, set: (t, _s, y) => void (t.stage[stranger(t, y)] = 1) },
  { name: "rising, half way", back: 30, up: 1.7, pitch: 6, set: (t, _s, y) => void t.setState(stranger(t, y, FIELD_CHARGING), FIELD_UP, TICK - FIELD_LEAD - 2) },
  { name: "falling, a third of the way", back: 30, up: 1.7, pitch: 6, set: (t, _s, y) => void t.setState(stranger(t, y), FIELD_DOWN, TICK - FIELD_LEAD + 1) },
  { name: "at night", hour: 23, back: 34, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
  { name: "at night, within", hour: 23, back: 8, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
  { name: "meets the ground", back: 18, up: 0.6, pitch: -8, yaw: 30, set: (t, _s, y) => void stranger(t, y) },
  { name: "meets walls", back: 22, up: 1.7, pitch: -2, yaw: 12, walls: true, set: (t, _s, y) => void stranger(t, y) },
  { name: "meets walls, from within", back: 9, up: 1.7, pitch: -2, yaw: 0, walls: true, set: (t, _s, y) => void stranger(t, y) },
  { name: "the orb's rim, struck, night", hour: 23, back: 30, up: 1.7, pitch: 6, set: (t, s, y, ms) => {
    t.look[stranger(t, y)] = LOOK_RIM;
    s.ended(FX + 3, y + 6, FZ - Math.sqrt(FR * FR - 9 - 36), ms - 150);
  } },
  { name: "nine at once", back: 30, up: 6, pitch: 2, yaw: 180, set: (t, s, y) => {
    for (let k = 0; k < 9; k++) stranger(t, y, FIELD_UP, FX + (28 + 6 * k) * Math.sin(0.25 * (k - 4)), FZ - 30 + (28 + 6 * k) * Math.cos(0.25 * (k - 4)), 5);
    s.standing!.bits[0] = 1 << 4;
  } },
  ...dryCells(),
];

/** Dry shells in the basin dug under the sea (tools/snap/fields.ts): from inside, from the water, over and inside one across the surface, a pillar through a wall. */
function dryCells(): Cell[] {
  const dry = (x: number, y: number, z: number, r: number) => (t: Fields): void => void t.add(x, y, z, r, 7, RULE_TEAM, FIELD_DRY | FIELD_BAR_IN | FIELD_STOP_IN, -1000, FIELD_UP);
  const bed = dry(BASIN.x, BASIN.bed + 1, BASIN.z, 12), across = dry(BASIN.x, -9, BASIN.z, 15);
  return [
    { name: "dry, inside on the bed", eye: [BASIN.x - 1, BASIN.bed + 1.7, BASIN.z - 7], yaw: 3, back: 0, up: 0, pitch: 8, set: bed },
    { name: "dry, from the water", eye: [BASIN.x - 6, BASIN.bed + 5, BASIN.z - 30], yaw: 7, back: 0, up: 0, pitch: 2, set: bed },
    { name: "dry, over one across the surface", eye: [BASIN.x, 9, BASIN.z - 34], back: 0, up: 0, pitch: -24, set: across },
    { name: "dry, inside one across the surface", eye: [BASIN.x - 2, -5, BASIN.z - 8], yaw: 6, back: 0, up: 0, pitch: 28, set: across },
    { name: "dry, a pillar through the wall", eye: [BASIN.x - 17, BASIN.bed + 3, BASIN.z - 6], yaw: 34, back: 0, up: 0, pitch: 4, set: bed },
  ];
}

async function fieldShots(): Promise<Shot[]> {
  // The proving ground as a client draws it, its assets and textures fetched as a client fetches them.
  const files = await gameFiles();
  const view: ProvingView = provingView(W, H, {}, files, undefined, undefined, 0, false, digBasin);
  const manifest = files.manifest, boot = files.files[0]!;
  const { scene, cam, remote, hf, structs, reg } = view;
  scene.viewHeight = H;
  cam.aspect = W / H;
  remote.count = 0;
  const sight = new FieldSight();
  scene.fieldsSeen = sight;
  const ground = hf.heightAt(FX, FZ);
  // A row of walls the shell's south side cuts through, east of the eye's line.
  const wall = reg.index.get("core:wall")!, pillar = reg.index.get("core:pillar")!;
  for (const [x, z] of PILLARS) structs.add(pillar, x, hf.heightAt(x, z) + 3, z, 0, 0, 6250);
  const walls: number[] = [];
  const shots: Shot[] = [];
  for (const tier of TIERS) {
    const shot = new Shot(`fields-${tier}`, W, H, hf, boot.slice());
    shot.manifest = manifest;
    shot.shadows = true;
    scene.assets.tier = tierOf(tier);
    const cells = tier === "lowpoly" ? CELLS.filter((c) => /another|within$|struck by|meets walls$|orb|dry, inside on/.test(c.name)) : CELLS;
    let base = 100_000;
    for (const c of cells) {
      base += 20_000;
      for (const ref of walls.splice(0)) structs.remove(ref);
      if (c.walls) for (let k = -2; k <= 2; k++) walls.push(structs.add(wall, FX + 3 * k + 2, hf.heightAt(FX + 3 * k + 2, FZ - FR + 1.5) + 1.5, FZ - FR + 1.5, 0, 0, 10000));
      scene.hour = c.hour ?? 14;
      const t = new Fields(PROVING_DIMS.chunksX, PROVING_DIMS.chunksZ);
      sight.table = t;
      sight.standing = new FieldStanding();
      sight.tick = TICK;
      sight.struck = 0;
      const yaw = ((c.yaw ?? 0) * Math.PI) / 180;
      [cam.x, cam.z] = [FX - c.back * Math.sin(yaw), FZ - c.back * Math.cos(yaw)];
      cam.y = hf.heightAt(cam.x, cam.z) + c.up;
      if (c.eye) [cam.x, cam.y, cam.z] = c.eye;
      cam.yaw = yaw;
      cam.pitch = (c.pitch * Math.PI) / 180;
      // The card filled for this view, then the strikes set at the moment drawn.
      scene.now = base - 6000;
      for (let k = 0; k < 400; k++) {
        scene.now += 1000 / 60;
        view.port?.advance(scene.now);
        const p = scene.build(cam, remote);
        const r = scene.assets.residency;
        if (moved(p) > 0) shot.add(p, false);
        else if (r.flying === 0 && r.waiting === 0 && k > 4) break;
      }
      c.set(t, sight, ground, base);
      for (let k = 3; k >= 0; k--) {
        scene.now = base - (k * 1000) / 60;
        remote.tick = TICK;
        const p = scene.build(cam, remote);
        if (scene.fieldShells) scene.fieldShells.orbLight = c.name.startsWith("the orb") ? Float64Array.of(0.22, 0.1, 0.34) : null;
        if (k > 0) {
          if (moved(p) > 0) shot.add(p, false);
          continue;
        }
        if (!feed(shot, p, [{ sheet: `fields-${tier}`, row: c.name, col: tier }])) notes.push(`fields ${tier} ${c.name}: the frame drawn still uploaded`);
        const pass = scene.fieldShells as unknown as { whole: number; rims: number; draws: number } | null;
        console.log(`  fields ${tier} ${c.name}: ${shot.frames.length} frames, ${(process.memoryUsage().rss / 1e9).toFixed(1)} GB`);
        notes.push(`fields ${tier} ${c.name}: ${pass?.whole ?? 0} whole, ${pass?.rims ?? 0} rims, ${pass?.draws ?? 0} draws, ${p.drawCount} in all`);
      }
    }
    shots.push(shot);
  }
  scene.fieldsSeen = null;
  return shots;
}

// ---------------------------------------------------------------- turrets

const TURRET_MOMENTS_MS = [0, 400, 900, 1300, 1700, 2400, 3000, 3600];

/** A tribe's line of auto, heavy and Tek turrets and a raider of another tribe walking at it, from a bystander's eye. */
function turretShots(tier: string): Shot[] {
  const c = turretCamp({ tribe: "Reds", items: { piece_turret_heavy: 2, piece_turret_tek: 2 } });
  const h = c.h as ScreenHarness, ada = c.ada, team = c.me.team;
  const rec = new Recorder(h, `tu-${tier}`);
  // The bystander of the turrets' tribe, off to the side, looking along the line at where the raider comes in.
  // A tribe takes in only those its founder stands by, and the two join before the turrets stand, which would fire on them.
  put(h, ada, { x: c.at.x - 9, z: c.at.z - 3 });
  const watch = survivor(h, "kit", { tribe: "Reds", screen: true, god: true, at: { x: c.at.x - 9, z: c.at.z - 2 } });
  // The same bystander's mate, close to a turret, looking at it: its reach shown.
  put(h, ada, { x: c.at.x + 1.5, z: c.at.z + 2 });
  const close = survivor(h, "lou", { tribe: "Reds", screen: true, god: true, at: { x: c.at.x + 1.5, z: c.at.z + 3.2 } });
  // The raider of another tribe, made unkillable before any turret stands, so the line keeps firing on him.
  const bob = survivor(h, "bob", { tribe: "Blues", god: true, at: { x: c.at.x + 14, z: c.at.z + 90 } });
  const kinds = ["core:turret_auto", "core:turret_heavy", "core:turret_auto", "core:turret_tek", "core:turret_auto", "core:turret_heavy", "core:turret_auto", "core:turret_tek"];
  const line = kinds.map((k, i) => plant(h, k, c.at.x - 10.5 + 3 * i, c.at.z + 6, team, 400));
  h.run(400);
  for (const s of [watch, close]) {
    const v = screen(h, s);
    v.app.ui.settings.tier = tier as "high";
    v.app.ui.settings.steady = false;
    v.app.ui.settings.thirdPerson = false;
    v.app.view.thirdPerson = false;
  }
  put(h, ada, { x: c.at.x - 30, z: c.at.z - 20 });
  const target = { x: c.at.x + 3, z: c.at.z + 14 };
  const aim = (): void => {
    const p = pos(h, watch), ctl = screen(h, watch).app.controls;
    ctl.yaw = Math.atan2(target.x - p.x, target.z - p.z);
    ctl.pitch = -0.05;
    const q = pos(h, close), t = onTurret(h, line[4]!.ref), cc = screen(h, close).app.controls;
    cc.yaw = Math.atan2(t.x - q.x, t.z - q.z);
    cc.pitch = Math.atan2(t.y - (q.y + 1.6), Math.hypot(t.x - q.x, t.z - q.z));
  };
  h.run(1500, aim);
  rec.take(watch, { sheet: `turrets-${tier}`, row: "bystander", col: "idle" });
  rec.take(close, { sheet: `turrets-${tier}`, row: "looking at one", col: "idle" });
  h.run(200, aim);
  // Set down 40 m out and walking in.
  put(h, bob, { x: c.at.x + 14, z: c.at.z + 44 });
  const t0 = h.now;
  const walking = (): void => {
    aim();
    const b = pos(h, bob);
    const p = pilot(h, bob);
    p.yaw = Math.atan2(c.at.x - 4 - b.x, c.at.z + 12 - b.z);
    p.moveZ = Math.hypot(c.at.x - 4 - b.x, c.at.z + 12 - b.z) > 3 ? 1 : 0;
  };
  for (const ms of TURRET_MOMENTS_MS) {
    while (h.now - t0 < ms) h.run(1000 / 60, walking);
    rec.take(watch, { sheet: `turrets-${tier}`, row: "bystander", col: `raider +${(ms / 1000).toFixed(1)} s` });
    if (ms === 900 || ms === 2400) rec.take(close, { sheet: `turrets-${tier}`, row: "looking at one", col: `raider +${(ms / 1000).toFixed(1)} s` });
    h.run(1000 / 60, walking);
    h.run(1000 / 60, walking);
  }
  for (let k = 0; k < 20 && (rec.waiting(watch) || rec.waiting(close)); k++) h.run(1000 / 60, walking);
  notes.push(`turrets ${tier}: ${h.host.mounts.shots} shots fired; looked at ${screen(h, close).app.aimed}`);
  return rec.of([watch, close]);
}

const onTurret = (h: ScreenHarness, ref: number): { x: number; y: number; z: number } => {
  const t = h.world.structs.chunks[ref >>> 16]!, s = ref & 65535;
  return { x: t.x[s]!, y: t.y[s]!, z: t.z[s]! };
};

/** A hundred auto turrets 25 m ahead on medium (as tests/render/mounts-pass.test.ts lines them), with heads and without. */
function turretLineShots(): Shot[] {
  const reg = coreRegistry();
  const auto = reg.index.get("core:turret_auto")!;
  const dims = { chunksX: 16, chunksZ: 16 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  hf.heights.fill(32 * 64);
  // The proving ground's grass, where a bare field's tint of 0 is drawn magenta.
  const grass = buildProvingHeightfield();
  hf.tint.fill(grass.tint[grass.nx * (grass.nz >> 1) + (grass.nx >> 1)]!);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const refs: number[] = [];
  for (let k = 0; k < 100; k++) refs.push(structs.add(auto, 512 - 19 * 0.9 + (k % 20) * 1.8, 0.45, 510 + Math.floor(k / 20) * 2, 0, 0, 3000));
  const bytes = corePackBytes();
  const shots: Shot[] = [];
  for (const tier of ["medium", "high"]) {
    const scene = new Scene({ dims, hf, structs }, reg, corePack());
    const pass = new MountPass(reg, scene.assets);
    scene.mountPass = pass;
    pass.aims = new Map<number, HeadAim>(refs.map((r, i) => [r, { yaw: Math.sin(i), pitch: 0.2 * Math.cos(i) }]));
    scene.assets.tier = tierOf(tier);
    scene.viewHeight = 720;
    const cam = new Camera();
    [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.aspect] = [512, 3, 485, 0, -0.08, 1280 / 720];
    cam.update();
    // The pass's own time in the frame's build, heads drawn and not, by turns.
    const build = (on: boolean, n: number): number => {
      scene.mountPass = on ? pass : null;
      const t0 = performance.now();
      for (let k = 0; k < n; k++) scene.build(cam, null);
      return ((performance.now() - t0) / n) * 1000;
    };
    for (let k = 0; k < 50; k++) build(k % 2 === 0, 1);
    const us = [0, 1, 2, 3, 4, 5].map((k) => {
      const first = k % 2 === 0, a = build(first, 200), b = build(!first, 200);
      return first ? a - b : b - a;
    }).sort((x, y) => x - y);
    notes.push(`turret line ${tier}: the heads add ${us[3]!.toFixed(1)} us to the frame's build (median of 6 pairs, ${us.map((u) => u.toFixed(0)).join(" ")})`);
    for (const shadows of [true, false]) {
      const shot = new Shot(`line-${tier}-${shadows ? "shadows" : "flat"}`, 1280, 720, hf, bytes.slice());
      shot.shadows = shadows;
      scene.mountPass = pass;
      for (let f = 0; f < 6; f++) {
        scene.now = f * 16;
        const p = scene.build(cam, null);
        if (moved(p) > 0 || f === 0) shot.add(p, false);
      }
      const col = shadows ? "" : ", no sun shadows";
      scene.now = 200;
      const withHeads = scene.build(cam, null);
      const drawsWith = withHeads.drawCount;
      feed(shot, withHeads, [{ sheet: "turret-line", row: tier, col: `100 heads${col}` }]);
      scene.mountPass = null;
      scene.now = 216;
      const without = scene.build(cam, null);
      const drawsWithout = without.drawCount;
      feed(shot, without, [{ sheet: "turret-line", row: tier, col: `no heads${col}` }]);
      if (shadows) notes.push(`turret line ${tier}: ${drawsWith} draws with the heads, ${drawsWithout} without (+${drawsWith - drawsWithout}); ${pass.draws} head draws; casters ${withHeads.casterCount} and ${without.casterCount}`);
      shot.repeats = 15;
      shot.together = 60;
      shots.push(shot);
    }
  }
  return shots;
}

// ---------------------------------------------------------------- orb on Vegas

const VEGAS = [arg("map") ?? "var/maps/las-vegas.snmap", "../../../var/maps/las-vegas.snmap"].map((f) => resolve(f)).find(existsSync);

async function orbShots(): Promise<Shot[]> {
  if (!VEGAS) {
    notes.push("orb: no Vegas map here");
    return [];
  }
  const map = parseMap(new Uint8Array(readFileSync(VEGAS)));
  const orb = map.orbs?.[0];
  if (!orb) {
    notes.push("orb: the Vegas map has no orb");
    return [];
  }
  const files = await gameFiles(undefined, undefined, [], map.content?.landmarks);
  // The city is left to the near store as it streams, not held whole: held whole it fills the frame's draws.
  const view = provingView(W, H, {}, files, map, undefined, 0, false);
  const { scene, cam, remote, hf } = view;
  remote.count = 0;
  scene.viewHeight = H;
  cam.aspect = W / H;
  const sight = new FieldSight();
  scene.fieldsSeen = sight;
  const shots: Shot[] = [];
  const ground = hf.heightAt(orb.x, orb.z);
  const r = orb.radius + 6;
  for (const tier of ["medium", "high"]) {
    const shot = new Shot(`orb-${tier}`, W, H, hf, files.files[0]!.slice());
    shot.manifest = files.manifest;
    shot.shadows = true;
    scene.assets.tier = tierOf(tier);
    let base = 400_000;
    for (const [name, hour, back, up, strike] of [["dusk", 19, 220, 30, false], ["night", 23, 220, 30, false], ["night, struck", 23, 160, 20, true], ["day, struck", 13, 160, 20, true]] as const) {
      base += 30_000;
      const t = new Fields(map.dims.chunksX, map.dims.chunksZ);
      const row = t.add(orb.x, orb.y + orb.centre, orb.z, r, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN | FIELD_FAR, -1000, FIELD_UP);
      t.look[row] = LOOK_RIM;
      sight.table = t;
      sight.standing = new FieldStanding();
      sight.tick = TICK;
      sight.struck = 0;
      scene.hour = hour;
      [cam.x, cam.z] = [orb.x + 30, orb.z - back];
      cam.y = Math.max(hf.heightAt(cam.x, cam.z) + 2, ground + up);
      cam.yaw = Math.atan2(orb.x - cam.x, orb.z - cam.z);
      cam.pitch = Math.atan2(orb.y + orb.centre - cam.y, Math.hypot(orb.x - cam.x, orb.z - cam.z));
      scene.now = base - 20000;
      for (let k = 0; k < 1500; k++) {
        scene.now += 1000 / 60;
        view.port?.advance(scene.now);
        const p = scene.build(cam, remote);
        const res = scene.assets.residency;
        if (moved(p) > 0) shot.add(p, false);
        else if (res.flying === 0 && res.waiting === 0 && k > 4) break;
      }
      if (strike) {
        // A shot from the eye's side stopped on the field, near its middle as seen.
        const cy = orb.y + orb.centre, dx = cam.x - orb.x, dz = cam.z - orb.z, d = Math.hypot(dx, dz);
        sight.ended(orb.x + (dx / d) * r * 0.96, cy + r * 0.28, orb.z + (dz / d) * r * 0.96, base - 150);
        sight.blast(orb.x + (dx / d) * r * 0.9 + 8, cy - r * 0.1, orb.z + (dz / d) * r * 0.9, 6, base - 300);
      }
      for (let k = 3; k >= -300; k--) {
        scene.now = base - (k * 1000) / 60;
        remote.tick = TICK;
        const p = scene.build(cam, remote);
        // Drawn at the first frame from the moment on that puts nothing on the card.
        if (k > 0 || (moved(p) > 0 && k > -300)) {
          if (moved(p) > 0) shot.add(p, false);
          continue;
        }
        if (!feed(shot, p, [{ sheet: "orb", row: name, col: tier }])) notes.push(`orb ${tier} ${name}: the frame drawn still uploaded`);
        const pass = scene.fieldShells as unknown as { whole: number; rims: number; draws: number } | null;
        notes.push(`orb ${tier} ${name}: ${pass?.whole ?? 0} whole, ${pass?.rims ?? 0} rims, ${pass?.draws ?? 0} draws, ${p.drawCount} in all`);
        break;
      }
    }
    shots.push(shot);
  }
  return shots;
}

// ---------------------------------------------------------------- the run

const lines = (back: Readback, prefix: string): string[] => {
  const out = [`renderer ${back.device.renderer}; load ${load()}`];
  for (const p of pics.filter((q) => q.key.startsWith(prefix))) {
    const t = back.rounds(`${p.key}/${p.frame}`);
    if (t) out.push(`${p.sheet} ${p.row} ${p.col}: ${timed(back, p.key, p.frame)}`);
  }
  return out;
};

const check = (name: string, prefix: string, shots: () => Shot[] | Promise<Shot[]>, sheets: () => string[]): LitCheck => ({
  name,
  async shots() {
    console.log(`${name}: making frames, load ${load()}`);
    const made = await shots();
    for (const s of made) console.log(`  ${s.key}: ${s.frames.length} frames, ${s.read.length} read`);
    return made;
  },
  judge(back) {
    const out = lines(back, prefix);
    for (const sheet of sheets()) out.push(writeSheet(back, sheet, true));
    return { ok: true, lines: out };
  },
});

const wanted = (args[0] && !args[0].startsWith("--") ? args[0] : "teleport,fields,turrets,orb").split(",");
const checks: LitCheck[] = [];
if (wanted.includes("teleport")) for (const tier of TIERS) checks.push(check(`teleport ${tier}`, `tp-${tier}`, () => teleportShots(tier), () => [`teleport-${tier}`]));
if (wanted.includes("pad")) checks.push(check("pad", "pad-", padShots, () => TIERS.map((t) => `pad-${t}`)));
if (wanted.includes("fields")) checks.push(check("fields", "fields-", fieldShots, () => TIERS.map((t) => `fields-${t}`)));
if (wanted.includes("turrets") || wanted.includes("line")) {
  if (wanted.includes("turrets")) for (const tier of TIERS) checks.push(check(`turrets ${tier}`, `tu-${tier}`, () => turretShots(tier), () => [`turrets-${tier}`]));
  checks.push(check("turret line", "line-", turretLineShots, () => ["turret-line"]));
}
if (wanted.includes("orb")) checks.push(check("orb", "orb-", orbShots, () => ["orb"]));

mkdirSync(OUT, { recursive: true });
const chrome = findChrome();
if (!chrome) throw new Error("no Chrome");
const ok = await litProbe(chrome, checks, ["client/core/render/field-sight.ts"]);
console.log("\nnotes:");
for (const n of notes) console.log(`  ${n}`);
console.log(ok ? "done" : "FAILED");
process.exit(ok ? 0 : 1);
