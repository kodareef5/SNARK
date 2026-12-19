// What the use key would act on, and the words under the crosshair that say so. Each frame the look is cast as the
// server casts it: at what was built, at the bodies near, at a node. What it is on is kept here for the keys' rows
// (keys.ts) to act on; the server's answer is the one that counts.

import { SHELL_SPECIES, shellChanging, SHELL_ACTION } from "../../shared/anim/shell.ts";
import { ANIM_ACTION_SHIFT } from "../../shared/anim/pose.ts";
import { handPickable } from "../../shared/world/nodes.ts";
import { holdIsVehicle, holdWord } from "../../shared/sim/loot.ts";
import { CMD_STRUCT, RESULT_OK, RESULT_SEARCHED } from "../../shared/net/protocol.ts";
import { CUE_DEAD, CUE_HELD, CUE_OUT, CUE_STARTLE } from "../../shared/anim/pose.ts";
import { JACK_FREE, JACK_HELD, JACK_WIND, seatMoveOf } from "../../shared/anim/reactions.ts";
import { mountSeats } from "../../shared/anim/seat.ts";
import { isMoored } from "../../content/vehicles/mooring.ts";
import { FORM_BREACH_A, FORM_OPEN } from "../../shared/content/breaks.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleIndex, makeHandle } from "../../shared/ids.ts";
import { PI, TAU } from "../../shared/math/scalar.ts";
import { inFlight } from "../../shared/sim/loose-flight.ts";
import { KEEP_REACH } from "../../shared/sim/balls.ts";
import { WANT_CUDDLE, WANT_FOOD, WANT_WALK, youngScale } from "../../shared/sim/breeding.ts";
import { BTN_MELEE, JET_CUIRASS, MF_WINDED, MODE_FLYER, MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { GEAR_COUNT, GEAR_HELD, GEAR_WORN } from "../../shared/sim/entities.ts";
import { motionProgress, motionTicks } from "../../shared/sim/motion.ts";
import { pinned, type Seat } from "../../shared/sim/seats.ts";
import { supplyName } from "../../shared/sim/supply.ts";
import { W_MELEE } from "../../shared/sim/weapon.ts";
import { kindWords, type Buildings } from "../../shared/world/buildings.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { TRAVEL_TERMINAL } from "../../shared/world/obelisks.ts";
import { HIT_NODE, HIT_NONE, HIT_STRUCTURE, castWorld, lookDirection, rayHit } from "../../shared/world/ray.ts";
import { OpenWallPick } from "./tek-wall-pick.ts";
import { playPrompt, throwPrompt } from "./play.ts";
import { ACT_REACH, NO_PIN, STRUCT_SEARCH, STRUCT_USE } from "../../shared/world/upkeep.ts";
import type { Builder } from "./build.ts";
import type { Controls } from "./controls.ts";
import { STAGES, STAGE_WHOLE, WRECK, formOf, isHeap, stageOf } from "../../shared/world/breaking.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { BAG } from "./render/dropped.ts";
import { SeatNotice, type Ridden } from "./seat-notice.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import { itemLabel, waitWords } from "./ui/item-words.ts";
import { STABILITY } from "../../shared/world/support.ts";
import { structName, type StructBase } from "./ui/structure-base.ts";
import type { FieldDock } from "./ui/field-dock.ts";
import type { EmoteBase } from "./ui/emote-base.ts";
import { DASH_CODE, type Placement } from "./dash-load.ts";
import { HEAVY_CODE } from "./heavy-load.ts";
import { SOAR_CODE } from "./soar-load.ts";
import { lookAt, riddenOf } from "./vehicle-look.ts";
import { WHEEL_CODE, askWheel } from "./tame-wheel-load.ts";

/** Metres. Matches the server's REACH. */
const REACH = 3.5;
/** The species Cast's people walk in. */
const CIVILIAN = "core:civilian";
/** Holding the use key on a structure this long opens its menu. */
const STRUCT_HOLD_MS = 350;
/** Metres. */
const NAME_RANGE = 30;
/** A bit of the replicated entity flags. */
const VIEW_FLAG_PROP = 8;
/** Ticks in the air before C stops being the crouch and becomes the glider's key, so a step off a kerb does not stand a crouched body up. */
export const GLIDER_KEY_TICKS = 6;

/** Whether seat `k` of the creature at `host` of `r` has someone in it. */
/** What a street's wreck says of itself by the look its row holds: as the map set it down, stripped, then a shell. */
const wreckWord = (form: number): string => (form === FORM_BREACH_A ? "stripped" : form === FORM_OPEN ? "shell" : "wreck");

/** What a moored hull or a harbour's wreck says of itself, looked at within reach: a word and no key. "" for any other kind. */
const deadBoats = new WeakMap<Registry, Uint8Array>();
const DEAD_BOAT_WORDS = ["", "derelict", "wreck", "burning wreck"] as const;
export function deadBoatWord(reg: Registry, kind: number): string {
  let words = deadBoats.get(reg);
  if (!words) {
    words = Uint8Array.from(reg.ids, (id, k) => (reg.ablaze[k] === 1 ? 3 : isMoored(id) ? 1 : id.startsWith("core:hulk_") ? 2 : 0));
    deadBoats.set(reg, words);
  }
  return DEAD_BOAT_WORDS[words[kind] ?? 0]!;
}

/**
 * What a city piece looked at says of itself: "rubble" for a heap, its stage where it is worn, and nothing for one that
 * stands whole. A wreck says its look, never a stage: its health is its rungs', and is not told within one. `placed` is
 * the kind the map set there, which its health is measured by, and `kind` what its row now holds.
 */
export function cityWord(reg: Registry, placed: number, kind: number, hp: number): string {
  if (reg.breakFamily[placed] === WRECK) return wreckWord(formOf(reg, kind));
  if (isHeap(reg, kind)) return "rubble";
  const stage = stageOf(reg, placed, hp);
  return stage === STAGE_WHOLE ? "" : STAGES[stage]!;
}

/**
 * The building the map's piece in `slot` of `chunk` is of, as a player reads it: its name, else its address, else its kind
 * in words. "" for a piece of no building, or where the map's buildings are not held.
 */
export function buildingWord(buildings: Buildings | null, chunk: number, slot: number): string {
  const b = buildings?.buildingOf(chunk, slot) ?? -1;
  return b < 0 ? "" : (buildings!.name(b) ?? buildings!.address(b) ?? kindWords(buildings!.kind(b)));
}

/** What a tap of the use key does to a built piece of `kind`, or "" for nothing: a door or a box is used, a device says its own word. */
export function useWord(reg: Registry, kind: number): string {
  if (reg.opens[kind] !== 0 || reg.structSlots[kind] !== 0) return "use";
  const use = reg.device[kind]?.use ?? "";
  return use.charAt(0).toLowerCase() + use.slice(1);
}

function taken(r: RemoteSample, host: number, k: number): boolean {
  for (let j = 0; j < r.count; j++) if (r.seat[j] === r.id[host]! + 1 && r.seatGen[j] === r.gen[host] && r.seatSlot[j] === k + 1) return true;
  return false;
}

/** The looked-at young one `id` wants care now, and the survivor can give it: a cuddle, a walk done, or the food in the bag. */
function careMet(s: ClientSession, id: number): boolean {
  const care = s.looked?.id === id ? s.looked.care : null;
  if (!care || care.careAt > s.serverTick) return false;
  if (care.want === WANT_FOOD) return (s.inventory?.total(care.wantItem) ?? 0) > 0;
  return care.want === WANT_CUDDLE || (care.want === WANT_WALK && care.walked >= 1);
}

/** The species' name of `kind` as its id says it. */
function speciesOf(reg: Registry, kind: number): string {
  const id = reg.ids[kind] ?? "";
  return id.slice(id.indexOf(":") + 1);
}

export class Prompts implements FramePart {
  /** Entity index of the tribe's creature under the crosshair, or -1. */
  lookedAt = -1;
  /** The same within reach of a survivor on foot, whose wheel a hold of the use key opens (ui/tame-wheel.ts), or -1. */
  tameAt = -1;
  /** Crosshair hit for boat service, including unclaimed hulls and salvage. */
  aimedBoat = -1;
  /** A car or aircraft under the crosshair within reach whose hold may be opened: nobody's, or the tribe's. -1 for none. */
  aimedCar = -1;
  /** Entity index of any body under the crosshair within NAME_RANGE, or -1: what the attack whistle names. */
  target = -1;
  /** useDownAt is when the use key went down, or -1. aimed is the ref of the player-built structure under the crosshair, or -1. */
  useDownAt = -1;
  aimed = -1;
  /** The use key went down on a structure. The body does not get the press until it proves to be a tap. */
  useKept = false;
  /** The ref of the map's thing that holds loot under the crosshair within reach, or -1 (server/holders.ts). */
  searchAimed = -1;
  /** The thing being searched while the use key is held on it, when that began, and the command that began it. */
  private searching = -1;
  private searchFrom = 0;
  private searchAsked = 0;
  /** The thing the server refused a search of, until the use key is let go: it is not asked again every frame. */
  private refused = -1;
  /** Empty searches in the survivor's current 16 m square, within the 30 m refill exclusion. */
  private readonly spent = new Set<number>();
  private spentX = 0;
  private spentZ = 0;
  /** Frames left of the synthetic use press that follows a tap. */
  usePulse = 0;
  /** Entity index of the egg under the crosshair, or -1. eggKept: the use key went down on one, and took it with CMD_TAKE. */
  eggAimed = -1;
  eggKept = false;
  /** The obelisk terminal under the crosshair within reach, or -1. */
  terminalAimed = -1;
  /** Why the server refused the last press of the use key on a seat. */
  readonly seatNotice = new SeatNotice();
  /** What the prompt's look is on, as a seat would be ridden: a vehicle, a saddled creature, or null. */
  private ridden: Ridden | null = null;
  /** The content index of a bag (client/core/render/dropped.ts), or -1. */
  private readonly bagKind: number;
  /** The look's direction as it was last cast. */
  readonly aim = [0, 0, 0];
  /** Build mode, once the editor's code has come (editor-load.ts). */
  builder: Builder | null;
  private readonly placement: Placement;
  private readonly openWalls: OpenWallPick;

  /** `builder` and `placement` have the prompt while a piece or a vehicle is in hand. */
  constructor(reg: Registry, builder: Builder | null, placement: Placement) {
    this.openWalls = new OpenWallPick(reg);
    this.bagKind = reg.index.get(BAG) ?? -1;
    this.builder = builder;
    this.placement = placement;
  }

  /** The synthetic use press that follows a tap, before the input is sent. */
  pulse(c: Controls): void {
    if (this.usePulse > 0) c.key("KeyE", --this.usePulse > 0);
  }

  /** The use key is let go, as when the page loses the keyboard. */
  release(): void {
    this.useDownAt = -1;
    this.useKept = this.eggKept = false;
    this.usePulse = 0;
  }

  step(f: AppFrame): void {
    const session = f.session, r = f.remote, world = f.world, nowMs = f.nowMs, alive = f.alive, eyeNow = f.eyeNow;
    const b = this.builder, v = this.placement;
    const menu = f.ui.screen<StructBase>("structure");
    menu.tick(nowMs);
    this.seatNotice.tick(nowMs);
    const move = seatMoveOf(session.survivorReact);
    const pulling = move === JACK_WIND || move === JACK_HELD;
    // With a piece in hand what is built is still aimed at, so it is used, mended and taken down as with an empty hand.
    const built = alive && !pulling && !v.active && session.driving < 0 ? this.builtAt(f, world, eyeNow) : ((this.aimed = this.terminalAimed = this.searchAimed = -1), "");
    this.search(f);
    const held = this.useDownAt >= 0 && nowMs - this.useDownAt >= STRUCT_HOLD_MS && f.ui.wantsPointerLock;
    if (this.aimed >= 0 && this.tameAt < 0 && held && !menu.open) {
      menu.begin(this.aimed);
      this.useDownAt = -1;
      this.useKept = false;
      f.controls.release();
    }
    const whom = alive ? this.who(f, world, eyeNow) : ((this.aimedBoat = this.aimedCar = this.lookedAt = this.tameAt = this.target = -1), "");
    if (this.lookedAt >= 0 && !WHEEL_CODE.screen) askWheel().catch(() => {});
    if (this.tameAt >= 0 && held && this.useDownAt >= 0) {
      [WHEEL_CODE.want, WHEEL_CODE.people] = [this.tameAt, r];
      this.useDownAt = -1;
      this.useKept = false;
      f.controls.release();
    }
    this.eggAimed = -1;
    // A move for two goes to the survivor the crosshair is on.
    const emotes = f.ui.screen<EmoteBase>("emotes"), characters = f.scene.characters;
    emotes.people = r;
    emotes.tick(nowMs);
    emotes.target = -1;
    emotes.targetName = "";
    for (let i = 0; i < r.count; i++) {
      if (r.id[i] !== this.target || !characters.human(r.kind[i]!)) continue;
      emotes.target = this.target;
      emotes.targetName = r.name[i]!;
    }
    if (emotes.open || f.ui.screen<FieldDock>("dock").page === "gestures") characters.wantEmotes();
    if (alive && pulling) {
      this.ridden = null;
      if (move === JACK_HELD) f.prompt = "Being pulled out: drive off";
      else if (f.ui.touch) f.prompt = "Pulling the driver out\nE  let go";
      else f.prompt = `Pulling the driver out   ${f.ui.inputDevice === 1 ? "Y" : "E"}  let go`;
      return;
    }
    // The wheel stands over the crosshair, where the prompt would be.
    f.prompt = !alive || f.ui.screen("tame-wheel").isOpen() ? "" : v.active ? v.notice : b?.active ? menu.notice || (b.notice !== "" && built !== "" ? `${b.notice}\n${built}` : b.notice || built) : menu.notice || this.seatNotice.notice || emotes.notice || this.handPrompt(f, world, eyeNow) || whom || built || this.gliderPrompt(f);
  }

  /**
   * The use key held on a thing that holds loot: the search is begun with the server, and after the thing's seconds it is
   * opened. Letting go, or looking away, ends it with nothing said.
   */
  private search(f: AppFrame): void {
    const x = Math.floor(f.session.own.x / 16), z = Math.floor(f.session.own.z / 16);
    if (x !== this.spentX || z !== this.spentZ) {
      this.spent.clear();
      this.spentX = x;
      this.spentZ = z;
    }
    const ref = this.searchAimed;
    if (this.useDownAt < 0) this.refused = -1;
    if (ref < 0 || this.useDownAt < 0 || this.spent.has(ref) || this.refused === ref || !f.ui.wantsPointerLock) {
      this.searching = -1;
      return;
    }
    const kind = f.world.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 0xffff] ?? 0;
    if (this.searching !== ref) {
      this.searching = ref;
      this.searchFrom = f.nowMs;
      this.searchAsked = f.session.command(CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_SEARCH)));
    } else if (f.nowMs - this.searchFrom >= f.reg.holdSeconds[kind]! * 1000) {
      f.session.command(CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)));
      this.searching = -1;
      this.useDownAt = -1;
      this.useKept = false;
      f.controls.release();
    }
  }

  /** Whether the server has said the thing at `ref` was searched already. */
  searched(ref: number): boolean {
    return this.spent.has(ref);
  }

  /** The server's answer to a search this began: one already searched is remembered, and any refusal ends the hold. True if the answer was this one's. */
  searchResult(seq: number, code: number): boolean {
    if (seq === 0 || seq !== this.searchAsked) return false;
    this.searchAsked = 0;
    if (code === RESULT_SEARCHED && this.searching >= 0) {
      if (this.spent.size >= 512) this.spent.clear();
      this.spent.add(this.searching);
    }
    if (code !== RESULT_OK) [this.refused, this.searching] = [this.searching, -1];
    return true;
  }

  /** What a press of the use key now would get into or out of: the seat the session is in, or what the prompt is on. */
  seatPress(session: ClientSession, r: RemoteSample): Ridden | null {
    const s = session, reg = s.registry;
    if (s.driving >= 0) return riddenOf(reg, s.bodyKind, true);
    if (s.own.seat > 0 && s.own.seatSlot !== 0 && !pinned(s.own.seatSlot)) {
      for (let i = 0; i < r.count; i++) if (r.id[i] === s.own.seat - 1) return riddenOf(reg, r.kind[i]!, true);
      return "creature";
    }
    return this.ridden;
  }

  /** With `use`, as the use key meets body `i`; else as a name tag does. */
  lookHit(f: AppFrame, i: number, ox: number, oy: number, oz: number, use = false): number {
    const r = f.remote, reg = f.reg;
    // A thing too heavy to carry is met along its length, once its code has come.
    if (reg.heavyItem[r.kind[i]!] !== 0) return HEAVY_CODE.code?.lookHit(f, i, ox, oy, oz, this.aim) ?? Infinity;
    // Scale of the body relative to its kind. Below 1 for a young one.
    const size = r.grown[i] !== 0 && (r.flags[i]! & VIEW_FLAG_PROP) === 0 ? youngScale(reg.birthScale[r.kind[i]!]!, r.span[i]!, r.grown[i]!, r.tick) : 1;
    return lookAt(reg, r, i, ox, oy, oz, this.aim, size, use);
  }

  /** The look as the input carries it, into `aim`. */
  private look(c: Controls): number[] {
    lookDirection(Math.round((c.yaw / TAU) * 65536) & 0xffff, Math.round((c.pitch / (PI / 2)) * 16384), this.aim);
    return this.aim;
  }

  /** Names the entity under the crosshair within NAME_RANGE, and sets lookedAt. */
  private who(f: AppFrame, world: CollisionWorld, eye: number): string {
    const s = f.session, r = f.remote, reg = f.reg, characters = f.scene.characters;
    const ox = s.own.x;
    const oy = s.own.y + eye;
    const oz = s.own.z;
    const d = this.look(f.controls);
    let best = castWorld(world, ox, oy, oz, d[0]!, d[1]!, d[2]!, NAME_RANGE) === HIT_NONE ? NAME_RANGE : rayHit.t;
    let hit = -1;
    for (let i = 0; i < r.count; i++) {
      // What is in someone's arms is no mark for the use key, a blow or a whistle.
      if ((r.cue[i]! & CUE_HELD) !== 0) continue;
      const t = this.lookHit(f, i, ox, oy, oz);
      if (t < best) {
        best = t;
        hit = i;
      }
    }
    const mine = hit >= 0 && s.tribe.team !== 0 && r.team[hit] === s.tribe.team;
    this.target = hit >= 0 && (r.flags[hit]! & VIEW_FLAG_PROP) === 0 ? r.id[hit]! : -1;
    this.aimedBoat = hit >= 0 && reg.vehicle[r.kind[hit]!]?.movement === "boat" ? r.id[hit]! : -1;
    this.lookedAt = hit >= 0 && mine && (r.flags[hit]! & VIEW_FLAG_PROP) === 0 && !characters.human(r.kind[hit]!) ? r.id[hit]! : -1;
    this.tameAt = this.lookedAt >= 0 && best <= REACH && reg.defs[r.kind[hit]!]?.type === "species" && !(r.cue[hit]! & CUE_DEAD) && s.driving < 0 && !s.own.seat && f.holding < 0 ? this.lookedAt : -1;
    // A car nobody owns, or the tribe's, within reach: F opens its hold from outside, as a boat's (server/vehicle-service.ts).
    this.aimedCar = hit >= 0 && best <= REACH + 1.5 && reg.vehicle[r.kind[hit]!] !== undefined && this.aimedBoat < 0 && (mine || r.team[hit] === 0) ? r.id[hit]! : -1;
    if (hit < 0 || r.name[hit] === "" || (r.flags[hit]! & VIEW_FLAG_PROP) !== 0) return "";
    // One of the city's people is talked to with the use key (server/cast/talk.ts).
    if (r.kind[hit] === reg.index.get(CIVILIAN)) {
      if (s.talk && handleIndex(s.talk.speaker) === r.id[hit]) return `E goodbye  ${r.name[hit]}`;
      return best <= REACH ? `E talk  ${r.name[hit]}` : r.name[hit]!;
    }
    // A creature's name is in the mark over it (fillOverhead).
    if (!characters.human(r.kind[hit]!)) return "";
    return `${r.name[hit]}${mine ? " (tribe)" : ""}  level ${r.level[hit]}`;
  }

  /** Sets `aimed` to the player-built structure within ACT_REACH, and returns its name and health. */
  private builtAt(f: AppFrame, world: CollisionWorld, eye: number): string {
    const s = f.session, reg = f.reg;
    this.aimed = -1;
    this.terminalAimed = -1;
    this.searchAimed = -1;
    const d = this.look(f.controls);
    const { x, y, z } = s.own;
    const hit = castWorld(world, x, y + eye, z, d[0]!, d[1]!, d[2]!, ACT_REACH);
    let ref = hit === HIT_STRUCTURE ? rayHit.ref : -1;
    const solid = ref >= 0 ? world.structs.chunks[ref >>> 16] : null;
    if (ref < 0 || (solid?.owner[ref & 65535] === 0 && !reg.motion[solid.kind[ref & 65535]!] && solid.kind[ref & 65535] !== reg.index.get(TRAVEL_TERMINAL))) {
      const panel = this.openWalls.at(world.structs, s.tribe.team, x, y + eye, z, d, hit === HIT_NONE ? ACT_REACH : rayHit.t);
      if (panel >= 0) ref = panel;
    }
    if (ref < 0) return "";
    const t = world.structs.chunks[Math.floor(ref / 65536)]!;
    const kind = t.kind[ref & 0xffff]!;
    const motion = reg.motion[kind];
    if (motion && rayHit.t <= REACH) {
      const state = s.motions.get(ref);
      const p = state ? motionProgress(state, motionTicks(motion), s.tickClock) : 0;
      const word = `E ${motion.say[state?.to === 1 ? 1 : 0]}`;
      return p > 0 && p < 1 ? `${word}  ${Math.round(p * 100)}%` : word;
    }
    if (kind === reg.index.get(TRAVEL_TERMINAL)) {
      this.terminalAimed = ref;
      return "E travel to another server";
    }
    // A piece nobody built says its building, and under it, if it breaks, how it stands: its health is not told within a stage.
    if (t.owner[ref & 0xffff] === 0) {
      // A thing that holds loot is searched by a hold of the use key.
      const tag = reg.holds[kind];
      if (tag != null && rayHit.t <= REACH && (holdIsVehicle(tag) ? s.searchWrecks : s.searchStreet)) {
        this.searchAimed = ref;
        if (s.open || !f.ui.playingField) return "";
        // A dead boat keeps its word, so that it is still told from one that sails.
        const name = deadBoatWord(reg, kind) || holdWord(tag);
        // Under it, how a piece that breaks stands, where that says more than its name: a wreck's look, as it is salvaged.
        const stands = reg.breakSet[kind] !== 0 ? cityWord(reg, s.mapKind(Math.floor(ref / 65536), ref & 0xffff) || kind, kind, t.hp[ref & 0xffff]!) : "";
        const under = stands !== "" && stands !== name ? `\n${stands}` : "";
        if (this.spent.has(ref)) return `${name}  searched${under}`;
        if (this.searching !== ref) return `hold E  search the ${name}${under}`;
        const done = Math.min(1, (f.nowMs - this.searchFrom) / Math.max(1, reg.holdSeconds[kind]! * 1000));
        return `searching the ${name}  ${Math.round(done * 100)}%${under}`;
      }
      // A boat nobody will sail again says so, so that nobody has to try it from every side.
      const dead = deadBoatWord(reg, kind);
      if (dead !== "") return dead;
      const of = buildingWord(s.buildings, Math.floor(ref / 65536), ref & 0xffff);
      const stands = reg.breakSet[kind] !== 0 ? cityWord(reg, s.mapKind(Math.floor(ref / 65536), ref & 0xffff) || kind, kind, t.hp[ref & 0xffff]!) : "";
      return of !== "" && stands !== "" ? `${of}\n${stands}` : of || stands;
    }
    // A powered device can have a different kind with no placement item.
    if (reg.pieceItem[kind] === 0 && !reg.device[kind]) return "";
    this.aimed = ref;
    const mine = s.tribe.team !== 0 && t.owner[ref & 0xffff] === s.tribe.team;
    const use = rayHit.t <= REACH ? useWord(reg, kind) : "";
    // With a piece in hand, how well a piece of the tribe's own stands is said too.
    const stands = mine && this.builder ? this.builder.stabilityOf(world, ref) : -2;
    return `${use ? `E ${use}  ` : mine ? "hold E  " : ""}${structName(reg, kind)}  ${Math.ceil(t.hp[ref & 0xffff]!)}/${reg.maxHp[kind]}${stands >= 0 ? `  stability ${stands} of ${reg.stabilityCap[kind] || STABILITY}` : ""}`;
  }

  /** The use button's prompt, and before it what a click of the soul ball in hand would do. */
  private handPrompt(f: AppFrame, world: CollisionWorld, eye: number): string {
    let use = this.prompt(f, world, eye);
    if (this.tameAt >= 0) use = use ? `${use}    hold E  options` : "hold E  options";
    const ball = this.ballPrompt(f, world, eye);
    return ball && use ? `${ball}    ${use}` : ball || use;
  }

  /** An empty ball offers to keep a creature or vehicle of the tribe within reach. */
  private ballPrompt(f: AppFrame, world: CollisionWorld, eye: number): string {
    const s = f.session, r = f.remote, reg = f.reg;
    const inv = s.inventory;
    if (!inv || s.held < 0 || inv.hotbar < 0 || s.driving >= 0 || s.own.seat > 0 || f.holding >= 0) return "";
    const slot = inv.hotbar + s.held;
    const item = inv.item[slot]!;
    if (item === 0) return "";
    if (reg.ballEmpty[item] !== 0) return throwPrompt(reg, s, s.kept[0].get(slot));
    if (reg.ballFull[item] === 0) return "";
    const ox = s.own.x;
    const oy = s.own.y + eye;
    const oz = s.own.z;
    const d = this.look(f.controls);
    const struck = castWorld(world, ox, oy, oz, d[0]!, d[1]!, d[2]!, KEEP_REACH);
    let best = struck === HIT_NONE ? KEEP_REACH : rayHit.t;
    let hit = -1;
    for (let i = 0; i < r.count; i++) {
      if ((r.cue[i]! & CUE_HELD) !== 0) continue;
      const t = this.lookHit(f, i, ox, oy, oz, true);
      if (t < best) {
        best = t;
        hit = i;
      }
    }
    if (hit < 0 || (r.flags[hit]! & VIEW_FLAG_PROP) !== 0 || r.kind[hit] === s.ownKind) return "";
    const kind = r.kind[hit]!, vehicle = reg.vehicle[kind];
    if (vehicle?.noBall || reg.defs[kind]?.type !== "species") return "";
    if (s.tribe.team === 0 || r.team[hit] !== s.tribe.team) return "";
    const name = r.name[hit] || `the ${speciesOf(reg, kind).replace(/_/g, " ")}`;
    return !vehicle && (r.cue[hit]! & CUE_OUT) !== 0 ? `${name} must be awake to go into a soul ball` : `click  keep ${name}`;
  }

  /** The keys of the creature or vehicle driven. */
  private drivePrompt(f: AppFrame): string {
    const s = f.session, reg = f.reg;
    const combat = reg.groundActions[s.bodyKind];
    const pulse = reg.saddlePulse[f.body.gear[GEAR_WORN]!];
    const mount = reg.defs[s.bodyKind], roar = mount?.type === "species" && mount.roar;
    // A tame ridden opens on F, as the hold of what is driven does (keys.ts); a tame played is the body itself.
    const inv = mount?.type !== "species" || s.play.on || f.device === 2 ? "" : f.device === 1 ? "X inventory   " : "F inventory   ";
    if (mount?.id === "core:tek_anky" && !s.play.on) {
      if (f.device === 2) return "E get off";
      return f.device === 1 ? "RT club   LT cannon   X inventory   Y get off" : "LMB club   RMB cannon   F inventory   E get off";
    }
    if (mount?.id === "core:basilisk" && !s.play.on) {
      if (s.own.creatureMode) return f.device === 2 ? "" : f.device === 1 ? "LT surface" : "RMB surface";
      if (f.device === 2) return "E get off";
      return f.device === 1 ? "RT bite   LT burrow   RS rocket   Y get off" : "LMB bite   RMB burrow   C rocket   E get off";
    }
    if (mount?.id === "core:arthropluera" && !s.play.on) {
      if (f.device === 2) return "E get off";
      return f.device === 1 ? "RT chew   LT acid spit   X inventory   Y get off" : "LMB chew   RMB acid spit   F inventory   E get off";
    }
    if (mount?.id === "core:ankylo" && !s.play.on) {
      if (f.device === 2) return "E get off";
      return f.device === 1 ? "RT club   LT bite   X inventory   Y get off" : "LMB club   RMB bite   F inventory   E get off";
    }
    if (mount?.id === "core:allosaur" && !s.play.on) {
      if (f.device === 2) return "E get off";
      const leader = s.own.creatureMode === 1;
      if (f.device === 1) return leader ? "RT bite   LT gash   RS call   X inventory   Y get off" : "RT bite   X inventory   Y get off";
      return leader ? "LMB bite   RMB gash   C call   F inventory   E get off" : "LMB bite   F inventory   E get off";
    }
    if (mount?.id === "core:yutyrannus" && !s.play.on) {
      if (f.device === 2) return "E get off";
      if (f.device === 1) return "RT bite   LT fear   RS courage   X inventory   Y get off";
      return "LMB bite   RMB fear   C courage   F inventory   E get off";
    }
    if (mount?.id === "core:baryonyx" && !s.play.on) {
      const swimming = s.own.mode === MODE_SWIM;
      if (f.device === 2) return swimming ? "Aim down to dive   E get off" : "E get off";
      const spin = swimming ? (f.device === 1 ? "LT spin" : "RMB spin") : "Swim to spin";
      return f.device === 1 ? `RT bite   ${spin}   X inventory   Y get off` : `LMB bite   ${spin}   F inventory   E get off`;
    }
    if (mount?.id === "core:daeodon" && !s.play.on) {
      if (f.device === 2) return "E get off";
      if (f.device === 1) return "RT bite   LT heal   X inventory   Y get off";
      return "LMB bite   RMB heal   F inventory   E get off";
    }
    if (mount?.id === "core:bronto" && reg.ids[f.body.gear[GEAR_WORN]!] === "core:saddle_bronto_platform" && !s.play.on) {
      if (f.device === 2) return "Park to fit four wood foundations";
      if (f.device === 1) return "RT sweep   RS fit four wood foundations   X cargo   Y step onto deck";
      return "LMB sweep   C fit four wood foundations   F cargo   E deck   Shift+E ground";
    }
    if (mount?.id === "core:grayzer" && !s.play.on) {
      if (f.device === 2) return "Harvest with Element shards   E get off";
      if (f.device === 1) return "RT stomp   LT harvest   X inventory   Y get off";
      return "LMB stomp   RMB harvest   C fit deck   X driveway   N head post   F cargo   E get off   Shift+E ground";
    }
    if (reg.tamedMove[s.bodyKind]?.breach) {
      if (f.device === 2) return "E get off";
      const pad = f.device === 1;
      const motion = s.own.mode === MODE_SWIM ? (pad ? "hold RS surge" : "hold C surge") : s.own.grounded ? (pad ? "A flop" : "Space flop") : "look to turn";
      return `${motion}   ${pad ? "RT" : "LMB"} bite   ${pulse ? (pad ? "LT" : "RMB") + " plasma pulse   " : ""}${inv}${pad ? "Y" : "E"} get off`;
    }
    if (combat?.soar && SOAR_CODE.code) return SOAR_CODE.code.words(combat, s.own.mode === MODE_FLYER, inv, f.device, s.own.act);
    if (pulse?.trigger === BTN_MELEE) return `LMB bite   ${roar ? "RMB roar   " : ""}G plasma pulse   ${inv}E get off`;
    if (pulse) return `LMB bite   RMB plasma pulse   ${inv}E get off`;
    if (combat?.primary?.impale) {
      const held = s.own.creatureSide || s.own.creatureMode;
      if (f.device === 1) return held ? "RT / LT throw   Hold A to jump   Y get off" : "RT / LT claws   LS + trigger grab   Hold A to jump";
      return held ? "Click to throw   Hold Space to jump   E off" : "LMB/RMB claws  Shift+click grab  Hold Space to jump";
    }
    if (combat?.modes?.[1]?.clip === "quadruped") {
      if (f.device === 1) return s.own.creatureMode ? "X stand   LS free sprint   Y get off" : "RT nip   LT jab   X all fours   Y get off";
      return s.own.creatureMode ? "R stand   Shift free sprint   F inventory   E off" : "LMB nip   RMB jab   R all fours   F inventory   E off";
    }
    if (combat) return `LMB attack   ${combat.charge ? "hold RMB charge" : combat.secondary ? `RMB ${combat.secondary.name.toLowerCase()}` : ""}   ${inv}E get off`;
    if (reg.vehicle[s.bodyKind]) return "E  exit vehicle";
    return `${roar ? "RMB  roar    " : ""}${inv}E  get off`;
  }

  /** Labels what the use button would act on, with the same ray the server casts. The server's answer is the one that counts. */
  private prompt(f: AppFrame, world: CollisionWorld, eye: number): string {
    const s = f.session, r = f.remote, reg = f.reg;
    const ox = s.own.x;
    const oy = s.own.y + eye;
    const oz = s.own.z;
    this.ridden = null;
    const move = seatMoveOf(s.survivorReact);
    if (move && move !== JACK_FREE) return "";
    if (s.own.seat > 0 && pinned(s.own.seatSlot)) return "Pinned by a creature";
    // While something too heavy to carry is dragged the key lets it go, and a mount's mouth at one takes it.
    const heavy = HEAVY_CODE.code ? HEAVY_CODE.code.held(f) : "";
    if (heavy !== "") return heavy ?? "";
    if (s.driving >= 0) return playPrompt(s, r, this.drivePrompt(f), f.device);
    // Seats in cars and saddles have a slot; a carried body has none. Who steers is handled above.
    if (s.own.seatSlot !== 0 && s.own.seat > 0) {
      for (let i = 0; i < r.count; i++) if (r.id[i] === s.own.seat - 1) {
        if (!r.team[i] && reg.ids[r.kind[i]!] === "core:equus") {
          return ((r.cue[i]! >>> 1) & 7) === CUE_STARTLE ? "E  feed now to calm the Equus" : "Wait for the Equus to rear    E  get off";
        }
        return reg.vehicle[r.kind[i]!] ? "E  exit passenger seat" : "E  get off";
      }
      return "E  get off";
    }
    if (f.holding >= 0) {
      for (let i = 0; i < r.count; i++) if (r.id[i] === f.holding && reg.ids[r.kind[i]!] === "core:ichthyornis") {
        return "Aim at a surface fish   Click to send   E set down";
      }
      return "E  set down   click  throw";
    }
    const d = this.look(f.controls);
    const struck = castWorld(world, ox, oy, oz, d[0]!, d[1]!, d[2]!, REACH);
    let best = struck === HIT_NONE ? REACH : rayHit.t;
    const node = struck === HIT_NODE ? rayHit.ref : -1;
    let hit = -1;
    for (let i = 0; i < r.count; i++) {
      // What is in someone's arms is no mark for the use key, a blow or a whistle.
      if ((r.cue[i]! & CUE_HELD) !== 0) continue;
      const t = this.lookHit(f, i, ox, oy, oz, true);
      if (t < best) {
        best = t;
        hit = i;
      }
    }
    if (hit >= 0) {
      // The server also treats using an occupant as using its vehicle or creature, useful when a person fills the doorway.
      if (r.seatSlot[hit] !== 0) for (let j = 0; j < r.count; j++) {
        if (r.id[j] === r.seat[hit]! - 1 && r.gen[j] === r.seatGen[hit]) { hit = j; break; }
      }
      // A vehicle destroyed is its wreck, which nobody boards.
      if (reg.vehicle[r.kind[hit]!] && ((r.flags[hit]! & VIEW_FLAG_PROP) !== 0 || (r.cue[hit]! & CUE_DEAD) !== 0)) return "wreck";
      if (reg.vehicle[r.kind[hit]!]) {
        this.ridden = riddenOf(reg, r.kind[hit]!, false);
        const code = DASH_CODE.code;
        if (code) return code.vehiclePrompt(reg, r, hit, ox, s.own.y, oz, world.hf.waterTop(ox, s.own.y, oz), s.own.mode === MODE_SWIM, s.pve ? 0 : s.tribe.team);
        return reg.vehicle[r.kind[hit]!]!.seats.length ? "E  get in" : "";
      }
      // A creature of the tribe that has seats, grown and awake, is ridden: its steering seat if it is free, else a passenger's.
      if (reg.ids[r.kind[hit]!] === "core:hyaenodon" && r.team[hit] && r.team[hit] === s.tribe.team) return "E  pet    F  inventory";
      const seats = mountSeats(reg, r.kind[hit]!, r.gear[hit * GEAR_COUNT + GEAR_WORN]!);
      if (seats) this.ridden = "creature";
      if (reg.ids[r.kind[hit]!] === SHELL_SPECIES && s.tribe.team !== 0 && r.team[hit] === s.tribe.team && !(r.cue[hit]! & (CUE_OUT | CUE_DEAD))) {
        if ((r.anim[hit]! >>> ANIM_ACTION_SHIFT) & SHELL_ACTION) return "Retracted    F  shell orders";
        if (shellChanging(r.cue[hit]!)) return "Emerging    F  shell orders";
        if (!seats || r.grown[hit] !== 0) return "F  shell orders / inventory";
        if (!taken(r, hit, 0)) return "E  ride Carbonemys    F  shell orders";
      }
      if (seats && s.tribe.team !== 0 && r.team[hit] === s.tribe.team && r.grown[hit] === 0 && (r.cue[hit]! & CUE_OUT) === 0) return this.ridePrompt(r, hit, seats, r.name[hit] || `the ${speciesOf(reg, r.kind[hit]!)}`);
      if ((r.flags[hit]! & VIEW_FLAG_PROP) !== 0) {
        if (reg.heavyItem[r.kind[hit]!] !== 0) return HEAVY_CODE.code?.looked(f, hit) ?? "";
        // A bag of one stack, as a thing thrown or let fall lies, is taken up whole (server/loose.ts); F still opens it.
        const sport = reg.sportItem[r.kind[hit]!]!;
        if (sport) {
          if (inFlight(r.anim[hit]!)) return "";
          this.eggAimed = makeHandle(r.id[hit]!, r.gen[hit]!);
          return `E  take ${itemLabel(reg, sport)}`;
        }
        const lying = r.kind[hit] === this.bagKind ? r.gear[hit * GEAR_COUNT + GEAR_HELD]! : 0;
        if (lying !== 0) {
          this.eggAimed = r.id[hit]!;
          return `E  take ${itemLabel(reg, lying)}`;
        }
        // On a prop, a nonzero grown tick marks a fertilised egg. An egg that is an item is taken up.
        const left = waitWords(Math.max(0, Math.ceil((r.grown[hit]! - s.serverTick) / TICK_RATE)));
        if (reg.propItem[r.kind[hit]!] !== 0) {
          this.eggAimed = r.id[hit]!;
          return `E  take ${r.name[hit]}${r.grown[hit] !== 0 ? `  ${left} to hatch` : ""}`;
        }
        if (r.grown[hit] !== 0) return `${r.name[hit]}  hatches in ${left}`;
        return this.dropPrompt(s, r, hit, reg.takeOnly[r.kind[hit]!] === 1);
      }
      if (reg.ids[r.kind[hit]!] === "core:pitbull" && (r.cue[hit]! & CUE_OUT) === 0) {
        return r.team[hit] === 0 ? "E  offer meat / pet the stray" : "E  greet / answer dog    F  inventory";
      }
      if (!r.team[hit] && !r.grown[hit] && !(r.cue[hit]! & CUE_OUT) && reg.taming[r.kind[hit]!]?.handSeconds) {
        const food = itemLabel(reg, reg.eats[r.kind[hit]!]![0]!);
        if (reg.ids[r.kind[hit]!] === "core:hyaenodon") return "Crouch and press E to pet";
        if (reg.ids[r.kind[hit]!] === "core:equus") return `E  offer ${food} from last hotbar slot    E again to ride`;
        return `E  offer ${food} from last hotbar slot`;
      }
      if (r.team[hit] === 0 && r.grown[hit] !== 0) return `E  take the young ${speciesOf(reg, r.kind[hit]!)}`;
      if (r.grown[hit] !== 0 && s.tribe.team !== 0 && r.team[hit] === s.tribe.team && careMet(s, r.id[hit]!)) return "E  care";
      // A small creature, wild or the tribe's, awake, is picked up. F still opens it.
      if (reg.carriable[r.kind[hit]!] === 1 && (r.team[hit] === 0 || (s.tribe.team !== 0 && r.team[hit] === s.tribe.team)) && (r.cue[hit]! & CUE_OUT) === 0) {
        return `E  pick up ${r.name[hit] || `the ${speciesOf(reg, r.kind[hit]!)}`}`;
      }
      return "";
    }
    // Aimed at nothing, E steps onto a free board of the tribe nearby, as after a fall (server/urban.ts nearbyBoard).
    if (node < 0 && struck !== HIT_STRUCTURE && s.tribe.team !== 0 && DASH_CODE.code?.nearbyBoard(reg, r, s.tribe.team, ox, s.own.y, oz)) return "E  ride skateboard";
    if (node < 0 || !s.nodeField) return "";
    // The use key can pick a plant with any tool in hand.
    const def = reg.defs[s.nodeField.standing(Math.floor(node / 65536), node & 0xffff)];
    if (def?.type !== "node") return "";
    const what = def.id.slice(def.id.indexOf(":") + 1).replaceAll("_", " ");
    if (handPickable(def.material)) return `E  pick ${what}`;
    const weapon = reg.weapon[s.own.held];
    if (!s.weaponsAllowed || s.own.glide !== 0 || (weapon && weapon.kind !== W_MELEE)) return "";
    const reach = reg.reach[weapon ? s.own.held : s.own.kind]!;
    if (best > reach) return `Move closer to gather from ${what}`;
    const button = f.ui.touch ? "Attack" : f.ui.inputDevice === 1 ? "RT" : "LMB";
    return `Hold ${button} to gather from ${what}`;
  }

  /** A saddled creature to ride: its steering seat if it is free, else a passenger's. */
  private ridePrompt(r: RemoteSample, hit: number, seats: readonly Seat[], name: string): string {
    let steer = -1;
    for (let k = 0; k < seats.length && steer < 0; k++) if (seats[k]!.driver) steer = k;
    if (!taken(r, hit, steer)) return `E  ride ${name}`;
    for (let k = 0; k < seats.length; k++) if (!seats[k]!.driver && !taken(r, hit, k)) return `E  ride ${name} as a passenger`;
    return "Every seat is taken";
  }

  /** A thing lying there that opens. A supply drop's capsule opens at its tier's level: below it the prompt says the level, and no key. */
  private dropPrompt(s: ClientSession, r: RemoteSample, hit: number, capsule: boolean): string {
    const rows = s.supply.rows;
    let at = -1;
    if (capsule) for (let k = 0; k < rows.length && at < 0; k++) {
      const d = rows[k]!;
      if (d.landed && d.left === 0 && Math.abs(d.x - r.x[hit]!) < 0.5 && Math.abs(d.z - r.z[hit]!) < 0.5) at = k;
    }
    const drop = at >= 0 ? rows[at]! : undefined;
    const level = drop ? (s.supply.tiers[drop.tier]?.level ?? 0) : 0;
    // Its name is said whole from the list: an entity's own is cut at twenty-four characters (EntityStore.setLook).
    const name = drop ? supplyName(s.supply.tiers[drop.tier]?.name ?? "", s.supply.classes[drop.cls]?.name ?? "", drop.ringed) : r.name[hit]!;
    if (!s.open && s.progress.level < level) return `${name}  opens at level ${level}`;
    return `E  ${s.open ? "close" : "open"} ${name}`;
  }

  /** What the glider's keys do now, for a survivor in the air that carries one: the cuirass's jet has Space, so there it is C. */
  private gliderPrompt(f: AppFrame): string {
    const s = f.session, own = s.own;
    if (s.driving >= 0 || own.seat || own.grounded || own.mode !== MODE_WALK || own.glideGear === 0) return "";
    const key = (own.jetGear & JET_CUIRASS) !== 0 ? "C" : "Space";
    if (own.glide !== 0) return `${key}  fold glider   Shift  dive   S  flare`;
    return s.simTick - f.airFrom >= GLIDER_KEY_TICKS && own.vy < -2 && (own.mflags & MF_WINDED) === 0 ? `${key}  open glider` : "";
  }
}
