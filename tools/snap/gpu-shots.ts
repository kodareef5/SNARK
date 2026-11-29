// Every weapon's shot as the shell's renderer draws it on this machine's card. Each column is a real server with real
// clients (tests/kit): a shooter fires at a stone wall and at open ground, a survivor 6 m to the side watches, turrets fire
// on a raider, and the jet's cannon fires from the field. Shots reach the scene by the game's own paths (session.fired,
// the server's events, the mounts' feed), the app's frames are handed to the lit probe's page (tools/probe-lit.ts), and
// the firing frame, the frame 60 ms on and the impact are read back from each view.
//
//   SNARK_GPU=nvidia bun tools/snap/gpu-shots.ts [--label before] [--rows rifle,turret_tek] [--tiers high] [--hours 13] [--size 800x450]
//   bun tools/snap/gpu-shots.ts --compare before after
//
// --dry makes the frames and names the pictures without a card; --debug prints the meshes each picture's frame draws;
// --untimed skips the frames' timing. The probe can pass 10 GB: run it alone, in a scope capped at 14 GB.
//
// Pictures go under var/gpu-shots/<label>/, the sheet to .cache/shots/<label>.html with every picture inside it, and
// --compare writes .cache/shots/compare.html. A run of a few rows or columns replaces only those in its label's set.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import type { FramePacket } from "../../client/core/render/packet.ts";
import type { ClientSession, CombatEvent } from "../../client/core/session.ts";
import type { ItemDef, StructureDef } from "../../shared/content/defs.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_SELECT, EVENT_ROCKET, EVENT_SHOT } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { W_THROWN } from "../../shared/sim/weapon.ts";
import { GONE_TAKEN } from "../../shared/world/structures.ts";
import { corePack, corePackBytes } from "../../tests/fixtures/pack.ts";
import { plant, turretCamp } from "../../tests/fixtures/turrets.ts";
import { camp, id, pilot, pos, put, record, screen, survivor, type ScreenHarness } from "../../tests/kit/kit.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck, type Readback } from "../probe-lit/shot.ts";
import { encodePng } from "./png.ts";

const ROOT = resolve(import.meta.dir, "../..");

// The game imports its late files when first needed; the harness never yields for an import to land, so all come up front.
for (const f of readdirSync(join(ROOT, "client/core")).filter((f) => f.endsWith("-late.ts") && f !== "sound-late.ts")) await import(join(ROOT, "client/core", f));
/** The late programs the page loads beside its own: every render late file it does not load, and the fields' sight. */
const PAGE_LATE = [...readdirSync(join(ROOT, "client/core/render")).filter((f) => f.endsWith("-late.ts") && f !== "orb-late.ts" && f !== "splash-late.ts").map((f) => `client/core/render/${f}`), "client/core/render/field-sight.ts"];

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
};
const list = (name: string, all: string): string[] => (arg(name) ?? all).split(",").filter(Boolean);
const [W, H] = (arg("size") ?? "800x450").split("x").map(Number) as [number, number];
const LABEL = arg("label") ?? "before";
const TIERS = list("tiers", "lowpoly,medium,high,ultra");
const HOURS = list("hours", "13,23").map(Number);
const OUT = resolve(arg("out") ?? "var/gpu-shots");
const SHEETS = resolve(".cache/shots");
const DRY = args.includes("--dry");
/** Keeps every frame for the page, not only those that put something on the card. */
const EVERY = args.includes("--every");
/** Prints the meshes each read frame draws. */
const DEBUG = args.includes("--debug");
/** Thumbnails in the sheet: this wide, as JPEG of this ffmpeg quality (2 best, 31 worst). */
const THUMB_W = 400, THUMB_Q = 6;
const load = (): string => loadavg().map((n) => n.toFixed(1)).join(" ");
const FRAME_MS = 1000 / 60;
const TICK_MS = 1000 / TICK_RATE;

// ---------------------------------------------------------------- what is pictured

/** A source of shots: a held weapon, a scoped one, a turret, the jet. Its key is what --rows names. */
interface Source {
  key: string;
  label: string;
  kind: "held" | "scoped" | "turret" | "jet";
  item: string;
  /** For a held or scoped gun: what it is loaded with, and what is fitted. */
  ammo?: string;
  attach?: string;
}

const HELD: [string, string][] = [
  ["rifle_plasma", "plasma rifle"], ["pistol_plasma", "plasma pistol"], ["rifle", "long rifle"], ["pistol", "simple pistol"],
  ["shotgun", "shotgun"], ["shotgun_pump", "pump shotgun"], ["pistol_fabricated", "fabricated pistol"], ["rifle_assault", "assault rifle"],
  ["rifle_sniper", "sniper rifle"], ["crossbow", "crossbow"], ["bow", "bow"], ["rocket_launcher", "rocket launcher"], ["flare_gun", "flare gun"],
];
export const SOURCES: Source[] = [
  ...HELD.map(([k, label]): Source => ({ key: k, label, kind: "held", item: `core:${k}` })),
  { key: "rifle_plasma_scope", label: "plasma rifle, scoped", kind: "scoped", item: "core:rifle_plasma" },
  { key: "rifle_scope", label: "long rifle with its scope", kind: "scoped", item: "core:rifle", attach: "core:scope" },
  { key: "rifle_sniper_scope", label: "sniper rifle, scoped", kind: "scoped", item: "core:rifle_sniper" },
  ...TURRET_MODELS.map((m): Source => ({ key: m.id.slice(5), label: m.label, kind: "turret", item: m.id })),
  { key: "jet", label: "XF-51 cannon", kind: "jet", item: "core:jet" },
];
/** The plasma rifle is the reference: its rows come first in every sheet. */
const REFERENCE = "rifle_plasma";
const ROWS = new Set(list("rows", SOURCES.map((s) => s.key).join(",")));
const unknown = [...ROWS].filter((r) => !SOURCES.some((s) => s.key === r));
if (unknown.length > 0 && import.meta.main && !args.includes("--compare")) throw new Error(`no such rows: ${unknown.join(", ")}; the rows are ${SOURCES.map((s) => s.key).join(", ")}`);
const chosen = SOURCES.filter((s) => ROWS.has(s.key));

/** The moments of a strip: the frame a shot is first drawn, 60 ms on, and when it has struck. */
const MOMENTS = ["fire", "60 ms", "impact"] as const;
/** A Tek turret's two more: its lens charged 3 ticks before the engagement's second bolt, and that bolt drawn. */
const CHARGE_MOMENTS = ["charge", "second bolt"] as const;
type Moment = (typeof MOMENTS)[number] | (typeof CHARGE_MOMENTS)[number];
/** Ticks before the second bolt's that the charge is taken at. */
const CHARGE_LEAD = 3;
const STRIPS = ["wall", "ground"] as const;
type Strip = (typeof STRIPS)[number];

/** One picture: where it goes in the sheet and where its pixels come back. */
interface Pic { source: string; view: string; col: string; strip: Strip; moment: Moment; key: string; frame: number; ms: number }
/** A picture as the set keeps it. */
export interface Kept { source: string; view: string; col: string; strip: Strip; moment: Moment; file: string; thumb: string; gpuMs: number | null; late: number }
export const pics: Pic[] = [];
export const notes: string[] = [];

// ---------------------------------------------------------------- filming a screen

/** What a frame puts on the card that later frames rely on: such a frame is never left out of a shot. */
const moved = (p: FramePacket): number => p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length + p.pieceUploads + p.faceUploads + p.printUploads;

/** A take asked for: the first frame at or after `at` (harness ms) is read for it. */
interface Want { at: number; pic: Omit<Pic, "key" | "frame" | "ms"> }

/**
 * One screen's frames into a shot from its first, as the app builds them. A frame is kept when it puts something on the
 * card or is read. A shot told to the screen (`armed`) marks the frame that first draws it, and the frames 60 ms on and at
 * its impact are read from there.
 */
class Film {
  /** Made at the screen's first frame, whose ground it takes. */
  private made: Shot | null = null;
  private wants: Want[] = [];
  /** A shot was handed to the session since the last frame. */
  private told = false;
  /** Waiting for a shot: the strip's moments to take once it is drawn, and the impact's delay. */
  private armed: { pic: Omit<Pic, "key" | "frame" | "ms" | "moment">; impactMs: number; extra: () => boolean; period: number } | null = null;
  /** After a Tek turret's first bolt: the render clock it was drawn at, and whether the charge is taken yet. */
  private follow: { pic: Omit<Pic, "key" | "frame" | "ms" | "moment">; clock: number; period: number; charged: boolean } | null = null;
  firedAt = -1;
  readonly s: ClientSession;
  private readonly key: string;

  constructor(h: ScreenHarness, s: ClientSession, key: string) {
    [this.s, this.key] = [s, key];
    const view = screen(h, s);
    view.width = W;
    view.height = H;
    shotsTold(s, () => void (this.told = true));
    const app = view.app as unknown as { frame: (...a: unknown[]) => FramePacket | null };
    const frame = app.frame.bind(app);
    app.frame = (...a) => {
      const p = frame(...a);
      if (p) this.took(p, h.now);
      return p;
    };
  }

  get shot(): Shot {
    if (!this.made) throw new Error(`${this.key} has drawn no frame`);
    return this.made;
  }

  /**
   * Waits for the next shot drawn on this screen, then takes the strip's three moments. `extra` marks one by other means.
   * With a `period` (ticks between a turret's shots) it then takes the charge before the next shot and that shot drawn.
   */
  arm(pic: Omit<Pic, "key" | "frame" | "ms" | "moment">, impactMs: number, extra: () => boolean = () => false, period = 0): void {
    this.told = false;
    this.firedAt = -1;
    this.armed = { pic, impactMs, extra, period };
  }

  get waiting(): boolean {
    return this.armed !== null || this.wants.length > 0 || this.follow !== null;
  }

  /** Gives up waiting for a shot. */
  disarm(): void {
    if (this.armed) notes.push(`${this.s.name}: no shot was drawn for ${this.armed.pic.source} ${this.armed.pic.view} ${this.armed.pic.col} ${this.armed.pic.strip}`);
    if (this.follow) notes.push(`${this.s.name}: no second bolt was drawn for ${this.follow.pic.source} ${this.follow.pic.col} ${this.follow.pic.strip}`);
    this.armed = null;
    this.wants = [];
    this.follow = null;
  }

  private took(p: FramePacket, now: number): void {
    if (!this.made) {
      this.made = new Shot(this.key, W, H, this.s.world!.hf, corePackBytes());
      this.made.shadows = true;
      // Each read frame is drawn three times more and timed, by the wall, until a pixel of the last is read.
      this.made.repeats = DRY || args.includes("--untimed") ? 0 : 3;
    }
    const a = this.armed;
    if (a && (this.told || a.extra())) {
      this.armed = null;
      this.firedAt = now;
      this.wants.push({ at: now, pic: { ...a.pic, moment: "fire" } }, { at: now + 60, pic: { ...a.pic, moment: "60 ms" } }, { at: now + a.impactMs, pic: { ...a.pic, moment: "impact" } });
      if (a.period > 0) this.follow = { pic: a.pic, clock: this.s.renderClock, period: a.period, charged: false };
      this.told = false;
    }
    // The next shot's charge, by the render clock the lens charges on, and then the first frame that draws that shot.
    const f = this.follow;
    if (f && !f.charged && this.s.renderClock >= f.clock + f.period - CHARGE_LEAD) {
      f.charged = true;
      this.told = false;
      this.wants.push({ at: now, pic: { ...f.pic, moment: "charge" } });
    } else if (f?.charged && this.told) {
      this.follow = null;
      this.wants.push({ at: now, pic: { ...f.pic, moment: "second bolt" } });
    }
    this.told = false;
    const due = this.wants.filter((w) => w.at <= now + 0.5);
    if (due.length > 0) {
      this.wants = this.wants.filter((w) => w.at > now + 0.5);
      for (const w of due) pics.push({ ...w.pic, key: this.shot.key, frame: this.shot.frames.length, ms: now - this.firedAt });
      if (DEBUG) console.log(`    ${due.map((w) => `${w.pic.source} ${w.pic.view} ${w.pic.strip} ${w.pic.moment}`).join(", ")}: ${drawnMeshes(p)}`);
      this.shot.add(p, true);
    } else if (moved(p) > 0 || EVERY) this.shot.add(p, false);
  }
}

/** The meshes a frame draws, by name, with how many of each. */
function drawnMeshes(p: FramePacket): string {
  const meshes = corePack().header.meshes, n = new Map<string, number>();
  for (let d = 0; d < p.drawCount; d++) {
    const name = meshes[p.drawMesh[d]!]?.id ?? `#${p.drawMesh[d]}`;
    n.set(name, (n.get(name) ?? 0) + Math.max(1, p.drawInstances[d]!));
  }
  return [...n].map(([k, v]) => `${k} ${v}`).join(", ") + `; ${p.transientCount} transient`;
}

/**
 * Calls `told` when a shot is handed to the session to draw: its own (`fired`) or another's (a shot or rocket event).
 * The arrays are watched, not changed: the one reach into the session's workings, kept here.
 */
function shotsTold(s: ClientSession, told: () => void): void {
  const own = s.fired, events = s.events;
  const ownPush = own.push.bind(own), eventPush = events.push.bind(events);
  own.push = (...x) => (told(), ownPush(...x));
  events.push = (...x: CombatEvent[]) => {
    if (x.some((e) => e.kind === EVENT_SHOT || e.kind === EVENT_ROCKET)) told();
    return eventPush(...x);
  };
}

/** Films every screen the harness opens from here on, from its first frame: each by its survivor's name. */
function filming(h: ScreenHarness, prefix: string): Map<string, Film> {
  const films = new Map<string, Film>(), open = h.open.bind(h);
  h.open = (name, link) => {
    const s = open(name, link);
    films.set(name, new Film(h, s, `${prefix}-${name}`));
    return s;
  };
  return films;
}

/** Runs the harness a frame at a time until no film waits, or for `most` ms. */
function until(h: ScreenHarness, films: Film[], most: number, each?: () => void): boolean {
  const end = h.now + most;
  while (films.some((f) => f.waiting) && h.now < end) h.run(FRAME_MS, each);
  const left = films.filter((f) => f.waiting);
  for (const f of left) f.disarm();
  return left.length === 0;
}

// ---------------------------------------------------------------- the stage

/** Where a held shot is fired: the shooter at S facing +z, a stone wall WALL m ahead, the ground GROUND m ahead. */
const S = { x: 128, z: 96 };
const WALL = 20, GROUND = 12;
/** The watcher 6 m to the side and a little behind, looking at a point down the line of fire. */
const SIDE = { x: S.x - 6, z: S.z - 3 }, SIDE_AT = { x: S.x, z: S.z + 9 };
const EYE = 1.62;
/** A thrown round's frame is taken this long after the press, the throw's release (its strike tick) and a tick past it. */
const THROW_MS = 350;

/** Stone walls across the line of fire, `d` m ahead of (x, z), facing back along it. */
function walls(h: ScreenHarness, x: number, z: number, d: number): number[] {
  const k = id("large_wall_stone"), reg = h.reg, out: number[] = [];
  for (let side = -6; side <= 6; side += 2 * reg.halfX[k]!) {
    const ref = h.world.structs.add(k, x + side, h.world.hf.heightAt(x + side, z + d) + reg.halfY[k]!, z + d, 0, 0, 100000);
    if (ref >= 0) out.push(ref);
  }
  return out;
}

/** Turns a screen's look to a point; `y` above the ground there. */
function aimAt(h: ScreenHarness, s: ClientSession, to: { x: number; z: number }, y: number): void {
  const p = pos(h, s), ctl = pilot(h, s);
  ctl.yaw = Math.atan2(to.x - p.x, to.z - p.z);
  ctl.pitch = Math.atan2(h.world.hf.heightAt(to.x, to.z) + y - (p.y + EYE), Math.hypot(to.x - p.x, to.z - p.z));
}

/** Sets a screen up as the owner plays: a tier, first person, the governor off. */
function look(h: ScreenHarness, s: ClientSession, tier: string): void {
  const v = screen(h, s);
  v.app.ui.settings.tier = tier as "high";
  v.app.ui.settings.steady = false;
  v.app.ui.settings.thirdPerson = false;
  v.app.view.thirdPerson = false;
}

/** The hour set on the server, and the sky's sweep let finish. */
function hour(h: ScreenHarness, admin: ClientSession, at: number): void {
  const said = h.say(admin, `settime ${at}:00`);
  if (!said.some((l) => /\d/.test(l))) notes.push(`settime ${at}: ${said.join(" / ")}`);
  h.run(400);
}

/** Puts a gun in the first hotbar slot loaded, fitted if asked, and has it in hand: the server's own minting, no bag. */
function arm(h: ScreenHarness, s: ClientSession, item: string, ammo: string | undefined, attach?: string): void {
  const rec = record(h, s), items = h.host.items, inv = items.inv(rec), slot = inv.hotbar, k = id(item);
  if (inv.item[slot] !== 0) items.burn(rec, slot, inv.count[slot]!, true);
  if (items.mintAt(rec, slot, k, 1) !== 1) throw new Error(`${item} could not be put in hand`);
  if (attach && !items.mintFitted(rec, slot, id(attach))) throw new Error(`${attach} could not be fitted to ${item}`);
  reload(h, s, ammo);
  s.command(CMD_SELECT, (w) => w.u8(0));
}

/** Loads the gun in hand full, at once, if it is empty. */
function reload(h: ScreenHarness, s: ClientSession, ammo: string | undefined): void {
  const rec = record(h, s), items = h.host.items, inv = items.inv(rec), slot = inv.hotbar;
  const clip = h.reg.weapon[inv.item[slot]!]?.clip ?? 0;
  if (ammo && clip > 0 && inv.loaded[slot] === 0) items.mintLoaded(rec, slot, id(ammo), clip);
}

/** The first ammunition a weapon takes, and the item that is the round where it is its own (the flare gun). */
function ammoOf(h: ScreenHarness, item: string): string | undefined {
  const def = h.reg.defs[id(item)] as ItemDef;
  return def.weapon?.ammo?.[0] ?? (def.ammo ? item : undefined);
}

/** Milliseconds from the firing frame to the impact's: its flight `d` m out, and a little more for what it strikes to show. */
function impactMs(h: ScreenHarness, ammo: string | undefined, d: number): number {
  const speed = ammo ? h.reg.ammoSpeed[id(ammo)]! : 0;
  // A round with no speed is a streak that crosses its line at 600 m/s, in 34 to 150 ms (client/core/tracer.ts).
  const flight = speed > 0 ? (d / speed) * 1000 : Math.min(150, Math.max(34, (d / 600) * 1000));
  return Math.min(1500, Math.round(flight + 50));
}

/** A press of the trigger: a tap, or for a bow a full draw let go. */
function pull(h: ScreenHarness, s: ClientSession, item: string, each: () => void): void {
  const ctl = pilot(h, s), draw = h.reg.weapon[id(item)]?.drawTicks ?? 0;
  ctl.buttons |= BTN_PRIMARY;
  h.run(((draw > 0 ? draw + 4 : 2) * 1000) / TICK_RATE, each);
  ctl.buttons &= ~BTN_PRIMARY;
}

// ---------------------------------------------------------------- held and scoped

/** One column of held and scoped rows: a shooter's own view, and a watcher's from the side for the held. */
export function heldShots(tier: string, at: number, sources: Source[]): Shot[] {
  const col = `${tier} ${at}:00`;
  const c = camp({ god: true, at: { x: S.x - 30, z: S.z - 30 } });
  const h = c.h as ScreenHarness, ada = c.ada;
  const filmed = filming(h, `held-${tier}-${at}`);
  const sam = survivor(h, "sam", { screen: true, god: true, at: S });
  const wes = survivor(h, "wes", { screen: true, god: true, at: SIDE });
  const films = [filmed.get("sam")!, filmed.get("wes")!];
  const [own, side] = films as [Film, Film];
  notes.push(`held ${col}: ${walls(h, S.x, S.z, WALL).length} stone walls`);
  for (const s of [sam, wes]) look(h, s, tier);
  put(h, ada, { x: S.x - 30, z: S.z - 30 });
  hour(h, ada, at);
  for (const src of sources) {
    const ammo = ammoOf(h, src.item);
    hour(h, ada, at);
    arm(h, sam, src.item, ammo, src.attach);
    const zooms = src.kind === "scoped" ? zoomsOf(h, src) : [0];
    for (const zoom of zooms) {
      for (const strip of STRIPS) {
        const target = strip === "wall" ? { x: S.x, z: S.z + WALL } : { x: S.x, z: S.z + GROUND };
        const d = strip === "wall" ? WALL : Math.hypot(GROUND, EYE);
        const steady = (): void => {
          aimAt(h, sam, target, strip === "wall" ? EYE : 0);
          aimAt(h, wes, SIDE_AT, 1.2);
        };
        // Into the hand again where it was spent, loaded, steadied, and for a scope raised to its zoom.
        const inv = h.host.items.inv(record(h, sam));
        if (inv.item[inv.hotbar] === 0) arm(h, sam, src.item, ammo, src.attach);
        reload(h, sam, ammo);
        const ctl = pilot(h, sam);
        if (zoom > 0) ctl.buttons |= BTN_SECONDARY;
        h.run(1500, steady);
        if (zoom > 0) {
          screen(h, sam).app.zoomBy(zoom === zooms[0] ? 50 : -50);
          h.run(600, steady);
          // A sight that zooms says how far it is in; one that does not is at its one zoom.
          const shown = screen(h, sam).app.sight.sightZoom;
          if (zooms.length > 1 && Math.abs(shown - zoom) > 0.01) notes.push(`${src.key} ${col}: the sight shows ${shown}x, not ${zoom}x`);
        }
        const view = zoom > 0 ? `through its sight at ${zoom}x` : "first person";
        // A thrown round (the flare) is a prop of the server's, told to no shot path: it is marked by time after the throw.
        const from = h.now, thrown = h.reg.weapon[id(src.item)]?.kind === W_THROWN;
        const extra = (): boolean => thrown && h.now >= from + THROW_MS;
        own.arm({ source: src.key, view, col, strip }, impactMs(h, ammo, d), extra);
        if (zoom === 0) side.arm({ source: src.key, view: "from 6 m to the side", col, strip }, impactMs(h, ammo, d), extra);
        pull(h, sam, src.item, steady);
        until(h, zoom === 0 ? films : [own], 3000, steady);
        h.run(400, steady);
        ctl.buttons &= ~BTN_SECONDARY;
      }
    }
    console.log(`  ${col} ${src.key}: ${own.shot.frames.length} + ${side.shot.frames.length} frames, ${(process.memoryUsage().rss / 1e9).toFixed(1)} GB`);
  }
  h.host.shutdown();
  return films.map((f) => f.shot);
}

/** The zooms a scoped row is taken at: its sight's least, and its most where it zooms. */
function zoomsOf(h: ScreenHarness, src: Source): number[] {
  const optic = (h.reg.defs[id(src.attach ?? src.item)] as ItemDef).optic;
  if (!optic) throw new Error(`${src.key} has no sight`);
  const most = optic.max ?? optic.min;
  return most > optic.min ? [optic.min, most] : [optic.min];
}

// ---------------------------------------------------------------- turrets

/** A turret at T, a raider of another tribe set before a stone wall or in the open past the wall's end. */
const T = { x: 128, z: 110 };
const RAID_WALL = { x: T.x, z: T.z + 16 }, RAID_OPEN = { x: T.x - 16, z: T.z + 14 }, FAR = { x: T.x, z: T.z + 125 };
const T_SIDE = { x: T.x - 9, z: T.z - 4 };

/** Where the watcher stands for a turret firing on `raider`, 9 m to the side of the line of fire and 4 m back, and what it looks at. */
function besideFire(raider: { x: number; z: number }): { at: { x: number; z: number }; look: { x: number; z: number } } {
  const dx = raider.x - T.x, dz = raider.z - T.z, d = Math.hypot(dx, dz), ux = dx / d, uz = dz / d;
  return { at: { x: T.x - 9 * uz - 4 * ux, z: T.z + 9 * ux - 4 * uz }, look: { x: T.x + 0.3 * dx, z: T.z + 0.3 * dz } };
}

export function turretShots(tier: string, at: number, sources: Source[]): Shot[] {
  const col = `${tier} ${at}:00`;
  const c = turretCamp({ tribe: "Reds", at: { x: T.x - 30, z: T.z - 30 } });
  const h = c.h as ScreenHarness, ada = c.ada, team = c.me.team;
  // A tribe takes in only those its founder stands by: the watcher joins the turrets' tribe, so they never fire on it.
  put(h, ada, { x: T_SIDE.x, z: T_SIDE.z - 1 });
  const filmed = filming(h, `turrets-${tier}-${at}`);
  const kit = survivor(h, "kit", { tribe: "Reds", screen: true, god: true, at: T_SIDE });
  const bob = survivor(h, "bob", { tribe: "Blues", god: true, at: FAR });
  const film = filmed.get("kit")!;
  walls(h, RAID_WALL.x, RAID_WALL.z, 2.5);
  look(h, kit, tier);
  put(h, ada, { x: T.x - 30, z: T.z - 30 });
  for (const src of sources) {
    hour(h, ada, at);
    const t = plant(h, src.item, T.x, T.z, team, 400);
    // What it fires is its gun's round, not what it is fed.
    const gun = (h.reg.defs[id(src.item)] as StructureDef).mount?.weapon;
    const ammo = gun ? ammoOf(h, gun) : undefined;
    for (const strip of STRIPS) {
      const spot = strip === "wall" ? RAID_WALL : RAID_OPEN, side = besideFire(spot);
      const steady = (): void => aimAt(h, kit, side.look, 1.2);
      put(h, bob, FAR);
      put(h, kit, side.at);
      h.run(1200, steady);
      // The first shot the server fires from here on, drawn when the tick the remote bodies are shown at reaches it.
      const was = h.host.mounts.shots;
      let tick = -1;
      const extra = (): boolean => {
        if (tick < 0 && h.host.mounts.shots > was) tick = h.world.tick;
        return tick >= 0 && kit.shown >= tick;
      };
      // A Tek lens charges before each bolt after the first: its kinds take the charge and the second bolt too.
      const tek = ammo && h.reg.ammoBoltSize[id(ammo)]! > 0 ? (h.reg.defs[id(src.item)] as StructureDef).mount?.period ?? 0 : 0;
      film.arm({ source: src.key, view: "from 10 m to the side", col, strip }, impactMs(h, ammo, Math.hypot(spot.x - T.x, spot.z - T.z)), extra, tek);
      put(h, bob, spot);
      until(h, [film], 8000, steady);
      h.run(300, steady);
    }
    put(h, bob, FAR);
    h.run(300);
    h.world.structs.remove(t.ref, GONE_TAKEN, h.world.tick);
    h.run(500);
    console.log(`  ${col} ${src.key}: ${film.shot.frames.length} frames, ${h.host.mounts.shots} turret shots, ${(process.memoryUsage().rss / 1e9).toFixed(1)} GB`);
  }
  h.host.shutdown();
  return [film.shot];
}

// ---------------------------------------------------------------- the jet

/** The jet parked facing +z with its cannon on a stone wall ahead and on the ground; its pilot's view and a watcher's 8 m off. */
export function jetShots(tier: string, at: number): Shot[] {
  const col = `${tier} ${at}:00`;
  const c = camp({ god: true, at: { x: S.x - 30, z: S.z - 30 } });
  const h = c.h as ScreenHarness, ada = c.ada;
  const filmed = filming(h, `jet-${tier}-${at}`);
  const pilotS = survivor(h, "pia", { screen: true, god: true, at: { x: S.x + 4, z: S.z } });
  const wes = survivor(h, "wes", { screen: true, god: true, at: { x: S.x - 8, z: S.z + 2 } });
  const films = [filmed.get("pia")!, filmed.get("wes")!];
  for (const s of [pilotS, wes]) look(h, s, tier);
  const e = h.host.spawnVehicle("core:jet", S.x, S.z, record(h, pilotS).team, 0);
  if (e < 0) throw new Error("no room for the jet");
  const client = h.client(pilotS)!, ents = h.world.ents;
  const seat = h.reg.vehicle[ents.kind[e]!]!.seats[0]!;
  ents.setPosition(client.ent, S.x + seat.entry[0], seat.entry[1], S.z + seat.entry[2]);
  const mounted = h.host.urban.mount(client, e);
  h.run(1500);
  if (pilotS.driving !== e) throw new Error(`the pilot did not take the jet's seat (result ${mounted})`);
  const stone = walls(h, S.x, S.z, 40);
  hour(h, ada, at);
  for (const strip of STRIPS) {
    const steady = (): void => aimAt(h, wes, { x: S.x, z: S.z + 14 }, 1.5);
    const ctl = pilot(h, pilotS);
    // The cannon fires along the nose, level on the ground: for the open strip the wall is taken away and the round runs on.
    if (strip === "ground") for (const ref of stone) h.world.structs.remove(ref, GONE_TAKEN, h.world.tick);
    ctl.yaw = 0;
    ctl.pitch = 0;
    h.run(1200, steady);
    for (const f of films) f.arm({ source: "jet", view: f === films[0] ? "the pilot's view" : "from 8 m to the side", col, strip }, impactMs(h, undefined, 40));
    ctl.buttons |= BTN_PRIMARY;
    h.run(3 * TICK_MS, steady);
    ctl.buttons &= ~BTN_PRIMARY;
    until(h, films, 3000, steady);
    h.run(600, steady);
  }
  console.log(`  ${col} jet: ${films[0]!.shot.frames.length} + ${films[1]!.shot.frames.length} frames`);
  h.host.shutdown();
  return films.map((f) => f.shot);
}

// ---------------------------------------------------------------- the set

const folder = (label: string): string => join(OUT, label);
const indexFile = (label: string): string => join(folder(label), "index.json");
const safe = (s: string): string => s.replace(/[^a-z0-9.+-]+/gi, "_");

function readSet(label: string): Kept[] {
  return existsSync(indexFile(label)) ? (JSON.parse(readFileSync(indexFile(label), "utf8")) as Kept[]) : [];
}

/** RGBA at half size, each pixel the mean of four. */
function half(px: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array((w >> 1) * (h >> 1) * 4);
  for (let y = 0; y < h >> 1; y++) for (let x = 0; x < w >> 1; x++) for (let k = 0; k < 4; k++) {
    const at = (y * 2 * w + x * 2) * 4 + k;
    out[(y * (w >> 1) + x) * 4 + k] = (px[at]! + px[at + 4]! + px[at + w * 4]! + px[at + w * 4 + 4]!) >> 2;
  }
  return out;
}

/** JPEG thumbnails of RGBA frames, all `w` by `h`, through one ffmpeg. */
function thumbs(frames: { px: Uint8Array; file: string }[], w: number, h: number): void {
  if (frames.length === 0) return;
  const dir = join(OUT, ".thumbs");
  mkdirSync(dir, { recursive: true });
  const raw = new Uint8Array(frames.length * w * h * 4);
  frames.forEach((f, i) => raw.set(f.px, i * w * h * 4));
  const run = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-i", "pipe:0", "-q:v", String(THUMB_Q), join(dir, "%05d.jpg")], { stdin: raw });
  if (run.exitCode !== 0) throw new Error(`ffmpeg: ${run.stderr.toString()}`);
  frames.forEach((f, i) => writeFileSync(f.file, readFileSync(join(dir, `${String(i + 1).padStart(5, "0")}.jpg`))));
}

/** The pictures of a check, written into the label's set, which keeps what other runs took of other rows and columns. */
function keep(back: Readback, prefix: string): string[] {
  const mine = pics.filter((p) => p.key.startsWith(prefix));
  // A row taken again in a column replaces all it had there, whatever its views were called.
  const again = new Set(mine.map((p) => `${p.source}|${p.col}`));
  const set = new Map(readSet(LABEL).filter((k) => !again.has(`${k.source}|${k.col}`)).map((k) => [`${k.source}|${k.view}|${k.col}|${k.strip}|${k.moment}`, k]));
  const small: { px: Uint8Array; file: string }[] = [];
  let tw = 0, th = 0, missing = 0;
  const times = new Map<string, number[]>();
  for (const p of mine) {
    const px = back.pixels(p.key, p.frame);
    if (!px) {
      missing++;
      continue;
    }
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const dir = join(folder(LABEL), safe(p.col), safe(p.source), safe(p.view));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${p.strip}-${safe(p.moment)}.png`);
    writeFileSync(file, encodePng(W, H, px));
    let t = px, w = W, h = H;
    while (w > THUMB_W * 1.5) [t, w, h] = [half(t, w, h), w >> 1, h >> 1];
    [tw, th] = [w, h];
    small.push({ px: t, file: file.replace(/\.png$/, ".jpg") });
    const gpu = back.time(`${p.key}/${p.frame}`);
    if (gpu !== null) (times.get(`${p.source} ${p.view}`) ?? times.set(`${p.source} ${p.view}`, []).get(`${p.source} ${p.view}`)!).push(gpu);
    set.set(`${p.source}|${p.view}|${p.col}|${p.strip}|${p.moment}`, { source: p.source, view: p.view, col: p.col, strip: p.strip, moment: p.moment, file, thumb: file.replace(/\.png$/, ".jpg"), gpuMs: gpu, late: Math.round(p.ms) });
  }
  thumbs(small, tw, th);
  mkdirSync(folder(LABEL), { recursive: true });
  writeFileSync(indexFile(LABEL), JSON.stringify([...set.values()], null, 1));
  const out = [`renderer ${back.device.renderer}; load ${load()}; ${mine.length - missing} of ${mine.length} pictures`];
  for (const [row, ms] of times) {
    ms.sort((a, b) => a - b);
    out.push(`${row}: frame ${ms[Math.floor(ms.length / 2)]!.toFixed(2)} ms on the card (median of ${ms.length} read frames, by the wall)`);
  }
  return out;
}

// ---------------------------------------------------------------- the sheet

const COLS = (): string[] => {
  const tiers = ["lowpoly", "medium", "high", "ultra"], hours = ["13:00", "23:00"];
  return tiers.flatMap((t) => hours.map((hh) => `${t} ${hh}`));
};
const VIEW_ORDER = ["first person", "from 6 m to the side", "from 10 m to the side", "the pilot's view", "from 8 m to the side"];
const SHOT_ORDER = (k: Kept): number[] => {
  const s = SOURCES.findIndex((x) => x.key === k.source);
  const v = VIEW_ORDER.indexOf(k.view);
  return [k.source.startsWith(REFERENCE) ? (k.source === REFERENCE ? -2 : -1) : 0, s, v < 0 ? 10 : v, v < 0 ? Number(k.view.match(/[\d.]+/)?.[0] ?? 0) : 0];
};
const before = (a: number[], b: number[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
};

const uri = (file: string): string => (existsSync(file) ? `data:image/jpeg;base64,${readFileSync(file).toString("base64")}` : "");
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** The rows of a set, by source and view, the reference first, each with its pictures by column, strip and moment. */
function rowsOf(sets: Kept[][]): { name: string; source: string; view: string }[] {
  const seen = new Map<string, Kept>();
  for (const set of sets) for (const k of set) seen.set(`${k.source}|${k.view}`, k);
  return [...seen.values()].sort((a, b) => before(SHOT_ORDER(a), SHOT_ORDER(b))).map((k) => ({ name: `${SOURCES.find((s) => s.key === k.source)?.label ?? k.source}, ${k.view}`, source: k.source, view: k.view }));
}

const STYLE = `
:root{--bg:#f4f4f2;--fg:#1d1f22;--mute:#5d636b;--line:#d5d7da;--cell:#fff;--ref:#fff6d6}
@media (prefers-color-scheme:dark){:root{--bg:#141619;--fg:#e8e8e6;--mute:#9aa0a8;--line:#30343a;--cell:#1c1f23;--ref:#2a2616}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}p{margin:0 0 8px;color:var(--mute)}
nav{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 16px}nav a{color:inherit;border:1px solid var(--line);border-radius:4px;padding:2px 6px;text-decoration:none;font-size:12px}
.filters{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px;font-size:13px}
.row{border:1px solid var(--line);border-radius:6px;padding:8px;margin-bottom:12px;background:var(--cell);overflow-x:auto}
.row.ref{background:var(--ref)}
table{border-collapse:collapse}th,td{padding:2px;vertical-align:top;font-size:12px;font-weight:normal;color:var(--mute);text-align:left}
th.col{white-space:nowrap;padding-right:8px}
img{display:block;width:240px;height:auto;border-radius:2px;cursor:zoom-in}img.big{width:${THUMB_W}px}
.cap{font-size:11px;color:var(--mute)}.none{width:240px;height:135px;display:flex;align-items:center;justify-content:center;border:1px dashed var(--line);color:var(--mute);font-size:11px}
`;
const SCRIPT = `
document.addEventListener("click",e=>{if(e.target.tagName==="IMG")e.target.classList.toggle("big")});
function only(){const t=[...document.querySelectorAll("[data-f]")].filter(x=>x.checked).map(x=>x.dataset.f);
document.querySelectorAll("tr[data-col]").forEach(r=>{const [tier,hour]=r.dataset.col.split(" ");r.hidden=!(t.includes(tier)&&t.includes(hour))})}
`;
const filters = (): string => `<div class="filters">${["lowpoly", "medium", "high", "ultra", "13:00", "23:00"].map((f) => `<label><input type="checkbox" data-f="${f}" checked onchange="only()"> ${f}</label>`).join("")}</div>`;

/** The moments a row was taken at: three, or five for a Tek turret's. */
const momentsOf = (sets: Kept[][], source: string, view: string): readonly Moment[] =>
  sets.some((set) => set.some((k) => k.source === source && k.view === view && k.moment === "charge")) ? [...MOMENTS, ...CHARGE_MOMENTS] : MOMENTS;

/** A cell's pictures: wall then ground, each at the row's moments. */
function cell(set: Kept[], source: string, view: string, col: string, moments: readonly Moment[] = MOMENTS): string {
  return STRIPS.flatMap((strip) => moments.map((m) => {
    const k = set.find((x) => x.source === source && x.view === view && x.col === col && x.strip === strip && x.moment === m);
    if (!k) return `<td><div class="none">not taken</div></td>`;
    const src = uri(k.thumb);
    return `<td>${src ? `<img src="${src}" alt="${esc(`${source} ${view} ${col} ${strip} ${m}`)}" loading="lazy">` : `<div class="none">no file</div>`}<div class="cap">${m === "fire" ? "drawn" : `+${k.late} ms`}${k.gpuMs !== null ? `, ${k.gpuMs.toFixed(1)} ms` : ""}</div></td>`;
  })).join("");
}

function head(moments: readonly Moment[] = MOMENTS): string {
  return `<tr><th></th>${STRIPS.map((s) => `<th colspan="${moments.length}">${s === "wall" ? "at a stone wall" : "at open ground"}: ${moments.join(", ")}</th>`).join("")}</tr>`;
}

/** The set's sheet: one block a row, its columns down the side, each cell a strip of moments at the wall and the ground. */
export function sheet(label: string, set: Kept[]): string {
  const rows = rowsOf([set]);
  const body = rows.map((r) => {
    const cols = COLS().filter((c) => set.some((k) => k.source === r.source && k.view === r.view && k.col === c));
    return `<section class="row${r.source === REFERENCE ? " ref" : ""}" id="${safe(r.source + "-" + r.view)}"><h2>${esc(r.name)}${r.source === REFERENCE ? " (the reference)" : ""}</h2><table>${head(momentsOf([set], r.source, r.view))}${cols.map((c) => `<tr data-col="${c}"><th class="col">${c}</th>${cell(set, r.source, r.view, c, momentsOf([set], r.source, r.view))}</tr>`).join("")}</table></section>`;
  }).join("\n");
  return page(`Shots, ${label}`, `${set.length} pictures from the real renderer on this machine's card. Each cell: the frame a shot is first drawn, 60 ms on, and its impact, at a stone wall and at open ground. The caption gives the time since the shot was drawn and the frame's time on the card, by the wall. Click a picture to see it larger.`, rows, body);
}

function page(title: string, intro: string, rows: { name: string; source: string; view: string }[], body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><h1>${esc(title)}</h1><p>${esc(intro)}</p>${filters()}<nav>${rows.map((r) => `<a href="#${safe(r.source + "-" + r.view)}">${esc(r.name)}</a>`).join("")}</nav>${body}<script>${SCRIPT}</script></body></html>`;
}

/** Two sets side by side: each column's line from the first set, then the same line from the second. */
export function compare(a: string, A: Kept[], b: string, B: Kept[]): string {
  const rows = rowsOf([A, B]);
  const body = rows.map((r) => {
    const cols = COLS().filter((c) => [...A, ...B].some((k) => k.source === r.source && k.view === r.view && k.col === c));
    return `<section class="row${r.source === REFERENCE ? " ref" : ""}" id="${safe(r.source + "-" + r.view)}"><h2>${esc(r.name)}</h2><table>${head(momentsOf([A, B], r.source, r.view))}${cols.map((c) => `<tr data-col="${c}"><th class="col">${c}<br>${esc(a)}</th>${cell(A, r.source, r.view, c, momentsOf([A, B], r.source, r.view))}</tr><tr data-col="${c}"><th class="col">${c}<br>${esc(b)}</th>${cell(B, r.source, r.view, c, momentsOf([A, B], r.source, r.view))}</tr>`).join("")}</table></section>`;
  }).join("\n");
  return page(`Shots, ${a} and ${b}`, `Each column's line from ${a}, then the same line from ${b}, picture by picture. Click a picture to see it larger.`, rows, body);
}

// ---------------------------------------------------------------- the run

/** Writes the comparison of two sets to .cache/shots/compare.html. */
function compareSets(a: string, b: string): void {
  const A = readSet(a), B = readSet(b);
  if (A.length === 0 || B.length === 0) throw new Error(`--compare needs two sets that exist: ${a} has ${A.length} pictures, ${b} ${B.length}`);
  mkdirSync(SHEETS, { recursive: true });
  const file = join(SHEETS, "compare.html");
  writeFileSync(file, compare(a, A, b, B));
  console.log(`${file}: ${(readFileSync(file).length / 1e6).toFixed(1)} MB`);
}

/** The checks for the lit probe: for each column, its held and scoped rows, its turrets and the jet, each a camp of its own. */
function checksOf(): LitCheck[] {
  const columns = TIERS.flatMap((tier) => HOURS.map((at) => ({ tier, at })));
  const held = chosen.filter((s) => s.kind === "held" || s.kind === "scoped"), turrets = chosen.filter((s) => s.kind === "turret");
  const check = (name: string, prefix: string, shots: () => Shot[]): LitCheck => ({
    name,
    shots() {
      console.log(`${name}: making frames, load ${load()}`);
      const t0 = performance.now();
      const made = shots();
      console.log(`  ${name}: ${made.map((s) => `${s.key} ${s.frames.length} frames, ${s.read.length} read`).join("; ")}; ${((performance.now() - t0) / 1000).toFixed(0)} s`);
      return made;
    },
    judge: (back) => ({ ok: true, lines: keep(back, prefix) }),
  });
  const checks: LitCheck[] = [];
  for (const { tier, at } of columns) {
    if (held.length > 0) checks.push(check(`held ${tier} ${at}`, `held-${tier}-${at}-`, () => heldShots(tier, at, held)));
    if (turrets.length > 0) checks.push(check(`turrets ${tier} ${at}`, `turrets-${tier}-${at}-`, () => turretShots(tier, at, turrets)));
    if (chosen.some((s) => s.kind === "jet")) checks.push(check(`jet ${tier} ${at}`, `jet-${tier}-${at}-`, () => jetShots(tier, at)));
  }
  return checks;
}

async function run(): Promise<boolean> {
  const checks = checksOf();
  if (DRY) {
    // Frames made and pictures chosen, with no card: for working on the staging.
    for (const c of checks) {
      const shots = await c.shots();
      for (const s of shots) console.log(`  ${s.key}: ${s.frames.length} frames, ${s.read.length} read`);
    }
    for (const p of pics) console.log(`  ${p.source} | ${p.view} | ${p.col} | ${p.strip} | ${p.moment}: ${p.key} frame ${p.frame}, +${p.ms.toFixed(0)} ms`);
    return true;
  }
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome");
  const ok = await litProbe(chrome, checks, PAGE_LATE);
  mkdirSync(SHEETS, { recursive: true });
  const file = join(SHEETS, `${LABEL}.html`);
  writeFileSync(file, sheet(LABEL, readSet(LABEL)));
  console.log(`\n${file}: ${(readFileSync(file).length / 1e6).toFixed(1)} MB`);
  return ok;
}

if (import.meta.main) {
  if (args.includes("--compare")) {
    const i = args.indexOf("--compare");
    const [a, b] = [args[i + 1], args[i + 2]];
    if (!a || !b) throw new Error("--compare takes two labels: --compare before after");
    compareSets(a, b);
    process.exit(0);
  }
  const t0 = performance.now();
  const ok = await run();
  console.log("\nnotes:");
  for (const n of notes) console.log(`  ${n}`);
  console.log(`${((performance.now() - t0) / 1000).toFixed(0)} s; Bun's peak ${(process.resourceUsage().maxRSS / 1e6).toFixed(1)} GB`);
  console.log(ok ? "done" : "FAILED");
  process.exit(ok ? 0 : 1);
}
