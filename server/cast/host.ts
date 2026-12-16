// Cast in the server: the world as the engine asks for it (ground, water, buildings, who can see where, the players), and
// bodies as the stage asks for them (civilians made, walked, turned, emoting and speaking through the creature systems,
// the emotes and the chat). The host makes one, steps it each tick and hears every line survivors say.

import { DecisionLog } from "./decide.ts";
import { GOVERN_S, parseHeads } from "./density.ts";
import { PART } from "../admin/parts.ts";
import { Cast } from "./engine.ts";
import { roadDriverFactory } from "./road-driver.ts";
import type { PlayerView } from "./intent.ts";
import { knownOf, readLibrary, SITUATIONS_DIR } from "./library.ts";
import { RecordSurvivors } from "./survivors.ts";
import { ModelGate, openRouter, type Ask } from "./model.ts";
import { Planner } from "./planner.ts";
import { castBody, rollBag, type CastStore } from "./people.ts";
import { Rng } from "../../shared/rng.ts";
import { HOTBAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { CastStage, type CastAir, type CastBag, type CastBeasts, type CastBoat, type CastBodies, type CastCarry, type CastGun, type CastMount, type CastNode, type CastWild, type IncidentKind, type Someone, type StagePlayer } from "./stage.ts";
import type { Corpses } from "../corpses.ts";
import type { Death } from "../death.ts";
import type { Harvest } from "../harvest.ts";
import type { ItemDef, SpeciesDef } from "../../shared/content/defs.ts";
import type { CarState } from "./drive.ts";
import { CastTalk } from "./talk.ts";
import { castBeast, castTag, COMP_CAST } from "./mark.ts";
import type { CastPlace, CastPoint, CastTraveler, CastWorld, Mover } from "./world.ts";
import type { Mounts, MountTraveler } from "../mounts.ts";
import type { Chat } from "../chat.ts";
import type { Combat } from "../combat.ts";
import type { Client } from "../game.ts";
import type { Creatures } from "../creatures.ts";
import type { Emotes } from "../emote.ts";
import { EMOTE_PLAY, EMOTE_STOP } from "../emote.ts";
import type { GameServer } from "../game.ts";
import type { Items } from "../items.ts";
import { placeFree } from "../place.ts";
import type { Records } from "../records.ts";
import type { Rules } from "../settings/rules.ts";
import type { Urban } from "../urban.ts";
import type { Riding } from "../riding.ts";
import type { Bus } from "../events/bus.ts";
import type { PeopleStore } from "../people/store.ts";
import type { EntityRecord } from "../records.ts";
import { worldHour, type ServerWorld } from "../world.ts";
import { GOAL_NONE, TEMPER_DEFENDS, TEMPER_FLEES } from "../behavior.ts";
import { CUE_ROAR } from "../../shared/anim/pose.ts";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import type { Archetype, Capability, Scene, Signal } from "../../shared/cast/catalogue.ts";
import type { CastSettings, Character } from "../../shared/cast/state.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { EMOTES, EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { CMD_TALK, OWN_TALK, RESULT_INVALID, RESULT_OK, TALK_BYE, TALK_LABEL_BYTES, TALK_LINE_BYTES, TEXT_LOCAL, TEXT_NOTICE, MAX_NAME_BYTES } from "../../shared/net/protocol.ts";
import { fitBytes, type BitWriter } from "../../shared/net/codec.ts";
import { holdWord } from "../../shared/sim/loot.ts";
import { BTN_JUMP, JET_CUIRASS, type Body as SimBody } from "../../shared/sim/character.ts";
import { GATE_LAND } from "../../shared/flight/course.ts";
import { F_ALIVE, F_AWAKE, F_GROUNDED, F_HELD, F_PLAYER, F_PROP, GEAR_HELD } from "../../shared/sim/entities.ts";
import type { HelicopterInput } from "../../shared/sim/helicopter.ts";
import { isBoatVehicle, isRotorVehicle, type BoatVehicleDefinition } from "../../shared/sim/vehicle.ts";
import { vehiclePoint, type VehicleFrame } from "../../shared/sim/vehicle-frame.ts";
import { autopilot, type CarrierGoal } from "../../shared/autopilot.ts";
import type { Bodies, Revision, RevisedKind } from "../../shared/people/doc.ts";
import { W_GUN } from "../../shared/sim/weapon.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { HIT_NONE, castWorld, rayHit } from "../../shared/world/ray.ts";
import type { Driver } from "../../shared/driving/drive.ts";
import { roadTerrain } from "../../shared/driving/terrain.ts";

export { COMP_CAST };
/** What the engine can do in this build: a scene needing more waits. Harvesting and hunting need the world's nodes and
 * carcasses as well (CastHostContext). */
export const CAST_CAN: readonly Capability[] = ["walk", "emote", "speech", "queue", "drive", "weapon", "shoot", "follow", "carry", "harvest", "hunt", "sail", "fly", "creature", "mount"];
/** The species Cast's people are. */
const CIVILIAN = "core:civilian";
/** Seconds a survivor's local line is kept for the planner. */
const SAID_KEPT_S = 120;
/** Reading regions between ticks: milliseconds kept free before the next tick, and the most one idle call spends. */
const IDLE_MARGIN_MS = 8, IDLE_MOST_MS = 10;
/** Metres from a survivor's own building it counts as home, where no scene starts a fight with it. */
const HOME_M = 60;
/** Bodies wild hunters may take as prey at once, and the ticks between fillings of that set. */
const QUARRY_MOST = 96, QUARRY_EVERY = 15;

export interface CastHostContext {
  world: ServerWorld;
  game: GameServer;
  records: Records;
  creatures: Creatures;
  emotes: Emotes;
  chat: Chat;
  items: Items;
  urban: Urban;
  bus: Bus;
  /** The eye of a body and the ammunition its weapon loads (server/combat.ts). */
  combat: Pick<Combat, "eye" | "ammoFor">;
  /** Puts a record's held item and worn pieces on its body (the host's refreshBody). */
  refresh: (rec: EntityRecord) => void;
  /** Parks a vehicle of a species at (x, z) facing yaw (radians), nobody's; its entity, or -1 (the host's own). */
  park: (id: string, x: number, z: number, yaw: number) => number;
  /** Named places on the map beside its spawn points (its landmarks). */
  places: readonly CastPlace[];
  seed: number;
  /** The server's settings, read again every few seconds (live); `settings` are laid over them (tests). */
  rules?: Rules | null;
  settings?: Partial<CastSettings>;
  /** The planner's model, when there is a key: an OpenRouter key (or a stand-in for tests). None keeps Cast on rules. */
  ask?: Ask | null;
  /** Folder of the decision log; none keeps it in memory. */
  logDir?: string | null;
  /** The cluster's people store: admin populations, outfits and named people. None draws everyone from the content. */
  people?: PeopleStore | null;
  /** An empty bag on the ground at (x, y, z) for things a person drops (server/death.ts spill). None drops nothing. */
  spill?: (x: number, y: number, z: number, name: string) => EntityRecord;
  /** The world's nodes, carcasses and lying bags, for Cast's workers and hunters; without them those scenes wait. */
  harvest?: Pick<Harvest, "nearest" | "strikeAs" | "field"> | null;
  corpses?: Pick<Corpses, "bodies" | "struck"> | null;
  death?: Pick<Death, "drop" | "remove"> | null;
  /** Creatures' seats, for Cast's riders; without it scenes that mount wait. */
  riding?: Pick<Riding, "seatNpc" | "alightNpc" | "mountOf" | "boardingNpc" | "reaches" | "standDown" | "riders"> | null;
}

/** Of a killed person's bag, the share of each stack kept, the rounds kept at most, and the chance its weapon is damaged and
 * by how much of its wear. Clothes and armour go with the body. */
const DEAD_KEEP = 0.5, DEAD_ROUNDS = 4, DEAD_DAMAGED = 0.5, DEAD_WEAR = 0.6;

export class CastHost {
  readonly cast: Cast;
  readonly stage: CastStage;
  readonly planner: Planner;
  readonly gate: ModelGate;
  readonly log: DecisionLog;
  private readonly ctx: CastHostContext;
  /** Each survivor's last few lines said in local chat, with the tick, for the planner's read of what it is up to. */
  private readonly said = new Map<string, { text: string; t: number }[]>();
  private readonly kind: number;
  private readonly players: StagePlayer[] = [];
  private readonly pool: StagePlayer[] = [];
  /** What a driver's look about it found, reused. */
  private readonly movers: Mover[] = [];
  /** A car's state as the stage reads it, reused. */
  private readonly carState: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  /** The objects `movers` hands out, kept however short the list it last gave. */
  private readonly moverPool: Mover[] = [];
  /** The store as Cast reads it, or null. */
  readonly store: CastStore | null;
  /** The survivors' memory of Cast, on their records, and the outcomes it gives them. */
  readonly survivors: RecordSurvivors;
  /** Who is talking to whom of Cast's people. */
  readonly talk: CastTalk;
  /** The situations library loaded now, and the folder it is read from. */
  situations: readonly Scene[] = [];
  situationsDir = SITUATIONS_DIR;
  /** Rolls each body's bag and a killed one's leavings. */
  private readonly rng: Rng;

  constructor(ctx: CastHostContext) {
    this.ctx = ctx;
    this.rng = new Rng(ctx.seed ^ 0xba9);
    const people = ctx.people ?? null;
    this.store = people ? {
      latest: <K extends RevisedKind>(kind: K, id: number) => (people.held().records[kind] as ReadonlyMap<number, Revision<Bodies[K]>>).get(id),
      population: (id, rev) => people.population(id, rev),
    } : null;
    const kind = ctx.world.reg.index.get(CIVILIAN);
    if (kind === undefined) throw new Error("cast: the content has no core:civilian");
    this.kind = kind;
    const can = CAST_CAN.filter((k) => (k !== "harvest" || !!ctx.harvest) && (k !== "hunt" || !!ctx.corpses) && (k !== "carry" || !!ctx.death) && (k !== "mount" || !!ctx.riding));
    this.cast = new Cast(this.worldView(), CAST_CATALOGUE, ctx.seed, can, this.settingsNow());
    this.network = roadDriverFactory(ctx.world);
    this.stage = new CastStage(this.cast, this.bodyView(), ctx.seed ^ 0x2545f491, this.driverNow());
    this.cast.stage = this.stage;
    this.cast.may = () => ctx.game.lane.may();
    this.cast.spots.clock = () => performance.now();
    this.talk = new CastTalk(this.cast, this.stage, ctx.seed ^ 0x7a1c);
    this.talk.itemName = (item) => {
      const def = ctx.world.reg.defs[ctx.world.reg.index.get(item) ?? -1] as { label?: string } | undefined;
      return def?.label ?? item.slice(item.indexOf(":") + 1).replace(/_/g, " ");
    };
    this.stage.itemName = this.talk.itemName;
    ctx.game.handle(CMD_TALK, (c, r) => {
      const serial = r.varint(), index = r.u8();
      if (r.overflow) return RESULT_INVALID;
      if (index === TALK_BYE) {
        this.talk.close(c.name);
        return RESULT_OK;
      }
      const got = this.talk.pick(c.name, serial, index);
      if (got.why) ctx.game.sendText(c, TEXT_NOTICE, got.why);
      return got.code;
    });
    ctx.game.own.add({ kind: OWN_TALK, unsent: 0, version: (c) => this.talk.version(c.name), write: (w, c) => this.writeTalk(w, c) });
    this.survivors = new RecordSurvivors({ world: ctx.world, game: ctx.game, records: ctx.records, items: ctx.items });
    this.cast.survivors = this.survivors;
    const faults = this.reload();
    if (faults.length) console.warn(`cast: the situations library was not loaded:\n${faults.join("\n")}`);
    this.cast.personName = (id) => this.store?.latest("person", id)?.body.name ?? null;
    // People hear what is said near them, as anyone standing there would: local chat only, never a tribe's or global, and
    // nothing while Cast is off. A line is kept two minutes at most for the planner's read of the speaker.
    ctx.chat.listeners.push((speaker, channel, x, z, text) => {
      if (channel !== TEXT_LOCAL || !this.cast.settings.enabled) return;
      this.stage.hear(speaker, x, z, text);
      const lines = (this.said.get(speaker) ?? []).filter((l) => ctx.world.tick - l.t < SAID_KEPT_S * TICK_RATE);
      lines.push({ text, t: ctx.world.tick });
      if (lines.length > 3) lines.shift();
      this.said.set(speaker, lines);
    });
    const settings = this.cast.settings;
    this.gate = new ModelGate(null, { callsPerHour: settings.callsPerHour, tokensPerHour: settings.callsPerHour * 6000 });
    this.modelFor(settings);
    this.log = new DecisionLog(ctx.logDir ?? null);
    this.planner = new Planner(this.cast, this.gate, this.log, () => Date.now());
    this.planner.model = settings.model;
    this.planner.views = () => this.views();
    this.planner.onChange = () => { this.saved.dirty = true; };
    // A blow on one of Cast's people is an attack it answers. Any blow, shot, blast or death that a survivor or one of
    // Cast's people is in is trouble to everyone near it (the creatures' own fights far from anyone are not).
    const nameOf = (pid: unknown) => (typeof pid === "number" && pid !== 0 ? ctx.records.byPid.get(pid)?.name || null : null);
    // Shots and blasts come from what is heard (heard(), every one, hit or miss); a blow, an arrow or fire from the hurt.
    const KIND: Record<string, IncidentKind> = { pierce: "fight", melee: "fight", fire: "fight" };
    ctx.bus.on("cast", "damaged", (e) => {
      const d = e.data as { target: string; victim: number; byPid: number; type: string; killed: boolean; taken?: number };
      if (d.target !== "body" || !this.cast.settings.enabled) return;
      const victim = ctx.records.byPid.get(d.victim), attacker = d.byPid ? ctx.records.byPid.get(d.byPid) : undefined;
      const by = nameOf(d.byPid);
      const ours = (r: EntityRecord | undefined) => !!r && (r.extra.has(COMP_CAST) || r.keyHash !== null);
      if (victim?.extra.has(COMP_CAST)) this.stage.attacked(d.victim, attacker?.keyHash !== null ? by : null, this.livePlayers(), d.taken !== 0, d.killed, attacker && attacker.keyHash === null ? attacker.pid : -1);
      // One of Cast's people killed a survivor: its story may answer it.
      if (d.killed && victim && victim.keyHash !== null && attacker?.extra.has(COMP_CAST) && victim.name) this.stage.killedPlayer(d.byPid, victim.name);
      if (!ours(victim) && !ours(attacker)) return;
      const at = ctx.records.entOf.get(d.victim);
      if (at === undefined) return;
      const x = ctx.world.ents.x[at]!, z = ctx.world.ents.z[at]!;
      const who = attacker?.keyHash !== null ? by : null;
      const kind = KIND[d.type];
      if (kind) this.stage.incident(x, z, kind, who);
      if (d.killed) this.stage.incident(x, z, "death", who);
    });
    // A survivor who has just risen is spared hostile scenes for a while.
    ctx.bus.on("cast", "session.spawn", (e) => {
      const name = nameOf((e.data as { pid: number }).pid);
      if (name) this.cast.rose(name, ctx.world.tick);
    });
    // A wild hunter going for one of Cast's people is trouble before its first bite: those near scream and run.
    ctx.creatures.mind.onHunt = (hunter, prey) => {
      const ents = ctx.world.ents;
      if (this.cast.settings.enabled) this.stage.incident(ents.x[prey]!, ents.z[prey]!, "beast", null, null, { n: 0 }, ents.pid[hunter]!);
    };
    this.sweep();
  }

  /**
   * A record is dying, struck last by `by` (a pid, or 0), its body still in the world: called before what it carried is
   * left in a cache. One of Cast's people leaves a small bag, never a fortune: its clothes and armour go with it, half of
   * each stack it carried, a few rounds, and its weapon, damaged half the time. Its killer is told the stage. A car of
   * Cast's a survivor wrecked is a claim against that survivor. Everything burned goes through the ledger.
   */
  fell(rec: EntityRecord, by: number): void {
    const tag = rec.extra.get(COMP_CAST);
    if (!tag) return;
    // A ridden animal's saddle was its rider's prop, and burns with it as props do.
    if (castBeast(rec)) rec.saddle = rec.saddleQuality = 0;
    if (!this.cast.settings.enabled) return;
    const { records, world, items } = this.ctx, reg = world.reg, ents = world.ents;
    const killer = by !== 0 ? records.byPid.get(by) : undefined;
    const name = killer && killer.keyHash !== null ? killer.name : null;
    const e = records.entOf.get(rec.pid);
    const x = e !== undefined ? ents.x[e]! : rec.x, z = e !== undefined ? ents.z[e]! : rec.z;
    if (new TextDecoder().decode(tag) === "car") {
      if (name) this.stage.wrecked(name, x, z);
      return;
    }
    const props = this.stage.propsOf(rec.pid);
    this.stage.fallen(rec.pid, name, x, z);
    if (!rec.inv) return;
    const inv = items.inv(rec);
    // What its scenes gave it goes with it, as its clothes do: a medic's kit is no prize for killing her.
    const left = new Map(Object.entries(props ?? {}).map(([id, n]) => [reg.index.get(id) ?? -1, n]));
    for (let s = 0; left.size && s < inv.cap; s++) {
      const n = Math.min(inv.count[s]!, left.get(inv.item[s]!) ?? 0);
      if (n <= 0) continue;
      left.set(inv.item[s]!, left.get(inv.item[s]!)! - n);
      items.burn(rec, s, n, true);
    }
    let rounds = DEAD_ROUNDS;
    for (let s = 0; s < inv.cap; s++) {
      const item = inv.item[s]!, n = inv.count[s]!;
      if (item === 0) continue;
      if (inv.armor >= 0 && s >= inv.armor) {
        items.burn(rec, s, n, true);
        continue;
      }
      if (reg.weapon[item]) {
        if (reg.uses[item]! > 0 && this.rng.float() < DEAD_DAMAGED) items.wear(rec, s, Math.ceil(inv.dur[s]! * DEAD_WEAR));
        continue;
      }
      const isRound = reg.ids[item]!.startsWith("core:round");
      const keep = isRound ? Math.min(n, rounds) : Math.floor(n * DEAD_KEEP + this.rng.float());
      if (isRound) rounds -= keep;
      if (keep < n) items.burn(rec, s, n - keep, true);
    }
  }

  /** Fires a round from a body no client runs (Projectiles.fireFrom): wired by the server once its projectiles exist. */
  shots: ((e: number, rec: EntityRecord, weapon: number, quality: number, ammo: number, yaw: number, pitch: number) => void) | null = null;

  /** Fills the hunters' quarry: Cast's awake people on their feet, the first QUARRY_MOST of them; none while CastPrey is off. */
  private quarry(): void {
    const { world, records, creatures } = this.ctx, ents = world.ents, q = creatures.mind.quarry;
    q.clear();
    if (!this.cast.settings.prey || !this.cast.settings.enabled) return;
    for (const pid of this.stage.pids()) {
      const e = records.entOf.get(pid);
      if (e === undefined || (ents.flags[e]! & (F_ALIVE | F_AWAKE)) !== (F_ALIVE | F_AWAKE) || ents.seat[e] !== 0 || this.stage.isBeast(pid)) continue;
      q.add(e);
      if (q.size >= QUARRY_MOST) return;
    }
  }

  /** Bodies a save kept of a run before: Cast's stories begin again, so its old bodies go (none is ever kept twice). */
  sweep(): number {
    const { records, creatures } = this.ctx;
    let n = 0;
    for (const rec of [...records.byPid.values()]) {
      if (!rec.extra.has(COMP_CAST) || (rec.team !== 0 && this.ctx.world.reg.vehicle[rec.kind])) continue;
      // What it wore and carried goes with it, through the ledger.
      if (rec.inv) this.ctx.items.burnAll(rec);
      const e = records.entOf.get(rec.pid);
      if (e !== undefined) creatures.remove(e);
      records.delete(rec.pid);
      n++;
    }
    return n;
  }

  /**
   * A shot or a blast, hit or miss: a gun's shot is a gunshot to everyone within hearing, a silenced one or a bow's only
   * trouble to those who see it close, a blast an explosion.
   */
  heard(kind: "shot" | "blast", x: number, z: number, by: string | null, silenced: boolean, from = -1): void {
    if (!this.cast.settings.enabled) return;
    if (kind === "blast") return this.stage.incident(x, z, "explosion", by);
    const { game, world } = this.ctx;
    const c = by ? game.clients.find((q) => q?.active && q.name === by) : undefined;
    const e = c ? c.ent : from;
    const held = e >= 0 ? world.ents.gears.get(e)?.[GEAR_HELD] ?? 0 : 0;
    const gun = world.reg.weapon[held]?.kind === W_GUN;
    // One of Cast's own who fired: its story's people take no fright at it, and others may fight back at it.
    const pid = !c && e >= 0 ? world.ents.pid[e]! : -1, story = pid >= 0 ? this.stage.storyOf(pid) : null;
    this.stage.incident(x, z, gun && !silenced ? "gunshot" : "fight", by, story, { n: 0 }, story !== null ? pid : -1);
  }

  /**
   * Reads the situations library again: its faults, each naming its file. A library with any fault is not taken, and
   * the one loaded before stays (none at start).
   */
  reload(): string[] {
    const lib = readLibrary(this.situationsDir, CAST_CATALOGUE, knownOf(this.ctx.world.reg));
    if (lib.faults.length) return lib.faults;
    this.situations = lib.scenes;
    this.cast.library(lib.scenes);
    return [];
  }

  /**
   * The use key, aimed at entity `e` (or at nothing, -1): with a talk open it ends it, and on one of Cast's people it
   * opens one. A result code, or -1 where it does not take the press.
   */
  use(c: Client, e: number): number {
    const { world, records } = this.ctx;
    const rec = e >= 0 && (world.ents.flags[e]! & F_PROP) === 0 ? records.byPid.get(world.ents.pid[e]!) : undefined;
    const ours = !!rec?.extra.has(COMP_CAST) && this.cast.settings.enabled;
    // An animal of a story is nobody's to take, ride or open: the press feeds it what the player holds, or nothing.
    if (castBeast(rec)) return this.feed(c, rec!);
    if (!ours) {
      if (!this.talk.panel(c.name)) return -1;
      this.talk.close(c.name);
      return RESULT_OK;
    }
    const why = this.talk.use({ name: c.name, x: c.body.x, z: c.body.z }, rec!.pid);
    if (why === null) return -1;
    if (why) this.ctx.game.sendText(c, TEXT_NOTICE, why);
    return RESULT_OK;
  }

  /** The use key on an animal of a story: food in hand feeds it one (its story hears `fed:<role>`); anything else is told no. */
  private feed(c: Client, rec: EntityRecord): number {
    const { records, items, world, game } = this.ctx, reg = world.reg;
    const me = records.byPid.get(c.pid), inv = me?.inv;
    const item = me && inv && inv.hotbar >= 0 && me.held >= 0 ? inv.item[inv.hotbar + me.held]! : 0;
    if (!me || !item || !(reg.defs[item] as ItemDef | undefined)?.eat || !this.cast.settings.enabled || !items.give(me, rec, item, 1)) {
      game.sendText(c, TEXT_NOTICE, `${rec.name || "That one"} belongs to someone.`);
      return RESULT_OK;
    }
    this.stage.fed(rec.pid, c.name);
    return RESULT_OK;
  }

  private writeTalk(w: BitWriter, c: Client): void {
    const t = this.talk.panel(c.name);
    const e = t ? this.ctx.records.entOf.get(t.pid) : undefined;
    if (!t || e === undefined) return void w.varint(0);
    w.varint(t.serial);
    w.u32(this.ctx.world.ents.handleOf(e));
    w.string(fitBytes(t.name, MAX_NAME_BYTES * 3));
    w.string(fitBytes(t.line, TALK_LINE_BYTES));
    w.u8(t.options.length);
    for (const o of t.options) {
      w.string(fitBytes(o.label, TALK_LABEL_BYTES));
      w.bool(o.short);
    }
  }

  /** Something happened in a story from outside the stage (a player picked an answer: `picked:<option>`). */
  signal(storyId: string, signal: Signal, player: string | null = null): boolean {
    return this.stage.signal(storyId, signal, player);
  }

  /** Kept in the world's save beside its records, a minute at a time (server/persist: a sidecar). */
  readonly saved = { dirty: false, serialize: (): string => this.cast.save() };

  private readonly network: () => Driver;

  /** The CastDriver row: the trained road driver unless it says hand. */
  private driverNow(): (() => Driver) | undefined {
    const who = (this.ctx.rules?.text("CastDriver") ?? "").trim().toLowerCase();
    return who === "hand" || who === "off" ? undefined : this.network;
  }

  /** The settings now: the server's Cast rows, then what the host was given over them. */
  settingsNow(): CastSettings {
    const r = this.ctx.rules;
    const fromRules: Partial<CastSettings> = r ? {
      enabled: r.on("CastEnabled"), size: r.num("CastSize"), activity: r.num("CastActivity"), spikiness: r.num("CastSpikiness"),
      maxBodies: r.num("CastMaxBodies"), levelHeads: parseHeads(r.text("CastLevelHeads")) ?? DEFAULT_SETTINGS.levelHeads, walkersMost: r.num("CastWalkersMost"), vehiclesMost: r.num("CastVehiclesMost"),
      tickBudgetMs: r.num("CastTickBudgetMs"), lateBudget: r.num("CastLateBudget"), crowdMax: r.num("CastCrowdMax"), hostility: r.num("CastHostility"),
      hostileCooldown: r.num("CastHostileCooldown"), model: r.text("CastModel"), callsPerHour: r.num("CastCallsPerHour"), hourlyBatch: r.num("CastHourlyBatch"),
      prey: r.on("CastPrey"), tonesOff: r.text("CastTonesOff").split(/[\s,]+/).filter(Boolean),
    } : {};
    return { ...DEFAULT_SETTINGS, ...fromRules, ...this.ctx.settings };
  }

  /** The planner's model for the settings: the host's stand-in, else OpenRouter with the setting's key or the
   * environment's; none without a key or a model. */
  private modelFor(s: CastSettings): void {
    if (this.ctx.ask !== undefined) {
      this.gate.ask = this.ctx.ask;
      return;
    }
    const key = this.ctx.rules?.text("CastModelKey") || process.env.OPENROUTER_API_KEY || "";
    const id = `${key ? key.slice(-6) : ""}:${s.model}`;
    if (id === this.modelId) return;
    this.modelId = id;
    this.gate.ask = key && s.model ? openRouter(key, s.model) : null;
  }
  private modelId = "";

  /** Settings changed live take hold within five seconds; everything stops at once when Cast is turned off. */
  /** Reads Cast's settings again now (they are read every five seconds anyway). */
  retune(): void {
    const s = this.settingsNow(), was = this.cast.settings.enabled;
    this.cast.settings = s;
    this.stage.roadDriver = this.driverNow();
    this.planner.model = s.model;
    this.gate.budget = { callsPerHour: s.callsPerHour, tokensPerHour: s.callsPerHour * 6000 };
    this.modelFor(s);
    this.log.cap = (this.ctx.rules?.num("CastLogMegabytes") ?? 256) * 2 ** 20;
    if (was && !s.enabled) {
      this.talk.closeAll();
      for (const st of [...this.cast.stories.values()]) if (st.phase !== "planned") this.cast.finish(st, this.ctx.world.tick, true);
    }
  }

  /** Cast was on, or its people were still walking off, at the last look. */
  private live = false;

  /** Milliseconds Cast's own step took, smoothed over a few seconds: the director and the stage, not the bodies' walking. */
  ms = 0;
  /**
   * What Cast cost lately, for the admin page: its worst tick in the governor's last 10 s, the engine's total and longest
   * tick over the last 5 s (one think and its jobs), and the regions read between ticks since the start.
   */
  readonly cost = { worst: 0, think: 0, thinkTick: 0, idleReads: 0 };
  /** The engine's milliseconds since the last 5 s mark: total and longest tick. */
  private engineSum = 0;
  private engineMost = 0;
  /** Each tick's milliseconds since the governor last looked, and the creatures part's total then. */
  private readonly times: number[] = [];
  private creaturesWas = -1;

  step(): void {
    const t0 = performance.now();
    this.run();
    const ms = performance.now() - t0;
    this.ms += (ms - this.ms) * 0.02;
    this.times.push(ms);
    if (this.ctx.world.tick % (GOVERN_S * TICK_RATE) === 0) this.govern();
  }

  /**
   * Called between ticks with the milliseconds left until the next tick is due. Reads regions Cast will want soon, so
   * the tick does not have to: it stops IDLE_MARGIN_MS before the next tick, and after IDLE_MOST_MS at the latest.
   */
  idle(spareMs: number): void {
    if (!this.cast.settings.enabled) return;
    const began = performance.now(), most = Math.min(IDLE_MOST_MS, spareMs - IDLE_MARGIN_MS);
    // While idle calls have time, the tick leaves reading ahead to them.
    this.cast.readsBetweenTicks = most > 0;
    while (performance.now() - began < most && this.cast.readOne()) this.cost.idleReads++;
  }

  /**
   * The governor's look, every GOVERN_S: Cast's median tick, with the creature systems' time a tick in the share of
   * their awake bodies that are Cast's, against CastTickBudgetMs; and the worst survivor's late share against
   * CastLateBudget.
   */
  private govern(): void {
    const { game, world } = this.ctx, ents = world.ents;
    const sorted = this.times.splice(0).sort((a, b) => a - b), median = sorted.length ? sorted[sorted.length >> 1]! : 0;
    this.cost.worst = sorted.at(-1) ?? 0;
    const total = game.parts.all[PART.creatures] ?? 0, ticks = GOVERN_S * TICK_RATE;
    const creatures = this.creaturesWas < 0 ? 0 : (total - this.creaturesWas) / ticks;
    this.creaturesWas = total;
    let ours = 0;
    for (const pid of this.stage.pids()) {
      const e = this.ctx.records.entOf.get(pid);
      if (e !== undefined && (ents.flags[e]! & F_AWAKE) !== 0) ours++;
    }
    // The creatures part steps the awake list alone, so its time is shared among those it holds.
    const awake = this.ctx.creatures.awakeCount;
    const ms = median + (awake > 0 ? (creatures * ours) / awake : 0);
    let late = 0;
    for (const c of game.clients) if (c?.active && !c.closed) late = Math.max(late, c.deferredShare);
    const s = this.cast.settings;
    this.cast.governor.step(ms, late, GOVERN_S, s.tickBudgetMs, s.lateBudget, this.cost.worst);
  }

  private run(): void {
    if (this.ctx.world.tick % (5 * TICK_RATE) === 0) {
      this.retune();
      // Off with nobody left, nothing changes, so nothing is saved. The look after it stops keeps the last change.
      const live = this.cast.settings.enabled || this.stage.count > 0;
      if (live || this.live) this.saved.dirty = true;
      this.live = live;
      this.forgetSaid();
      // The decisions made since the last look go to the disk, which the tick does not wait for.
      void this.log.flush();
      this.cost.think = this.engineSum;
      this.cost.thinkTick = this.engineMost;
      this.engineSum = this.engineMost = 0;
    }
    if (this.ctx.world.tick % QUARRY_EVERY === 0) this.quarry();
    if (!this.cast.settings.enabled) {
      // Turned off: the people still about walk off where no one sees, then nothing more happens.
      if (this.stage.count || this.stage.vehicles) this.stage.step(this.livePlayers());
      return;
    }
    if (this.ctx.world.tick % (5 * TICK_RATE) === 0) this.homes();
    const began = performance.now();
    this.cast.step();
    const ms = performance.now() - began;
    this.engineSum += ms;
    if (ms > this.engineMost) this.engineMost = ms;
    this.stage.step(this.livePlayers());
    this.talk.step(this.players);
    this.planner.step();
  }

  /** The survivors as the planner reads them: speed, whether driving, the classes of what they carry, their last lines. */
  private views(): PlayerView[] {
    const { game, world, records } = this.ctx, ents = world.ents, reg = world.reg;
    const out: PlayerView[] = [];
    for (const c of game.clients) {
      if (!c?.active || c.closed || c.ent < 0) continue;
      const carries: Record<string, number> = {};
      const inv = records.byPid.get(c.pid)?.inv;
      if (inv) for (let k = 0; k < inv.cap; k++) {
        const item = inv.item[k]!;
        if (!item) continue;
        const cls = (reg.defs[item] as { class?: string } | undefined)?.class ?? "item";
        carries[cls] = (carries[cls] ?? 0) + inv.count[k]!;
      }
      const e = c.drive >= 0 ? c.drive : c.ent;
      out.push({ name: c.name, speed: Math.hypot(ents.vx[e]!, ents.vz[e]!), driving: c.drive >= 0, carries, said: (this.said.get(c.name) ?? []).filter((l) => world.tick - l.t < SAID_KEPT_S * TICK_RATE).map((l) => l.text) });
    }
    return out;
  }

  /** Lines older than two minutes are forgotten, and a speaker with none left is forgotten too. */
  private forgetSaid(): void {
    const old = this.ctx.world.tick - SAID_KEPT_S * TICK_RATE;
    for (const [speaker, lines] of this.said) {
      const kept = lines.filter((l) => l.t >= old);
      if (kept.length) this.said.set(speaker, kept);
      else this.said.delete(speaker);
    }
  }

  /** How many survivors' lines Cast holds now (for a test of its forgetting). */
  get remembered(): number {
    return this.said.size;
  }

  /** Which survivors are home: near a building of their own or their tribe's. */
  private homes(): void {
    const { game, world, records } = this.ctx, { dims, structs } = world;
    for (const c of game.clients) {
      if (!c?.active || c.closed) continue;
      const team = records.byPid.get(c.pid)?.team ?? 0;
      let home = false;
      const { x, z } = c.body;
      for (let cz = Math.max(0, Math.floor((z - HOME_M) / CHUNK_SIZE)); !home && cz <= Math.min(dims.chunksZ - 1, Math.floor((z + HOME_M) / CHUNK_SIZE)); cz++) {
        for (let cx = Math.max(0, Math.floor((x - HOME_M) / CHUNK_SIZE)); !home && cx <= Math.min(dims.chunksX - 1, Math.floor((x + HOME_M) / CHUNK_SIZE)); cx++) {
          const t = structs.chunks[cz * dims.chunksX + cx];
          if (!t || t.live === 0) continue;
          for (let k = 0; k < t.high && !home; k++) if (t.kind[k] !== 0 && t.owner[k] !== 0 && (world.trust.sameTribe(t.owner[k]!, team) || t.owner[k] === c.pid) && Math.hypot(t.x[k]! - x, t.z[k]! - z) < HOME_M) home = true;
        }
      }
      this.cast.player(c.name).safe = home;
    }
  }

  /** The survivors in the world now, where each looks and what emote it plays. */
  private livePlayers(): StagePlayer[] {
    const { game, world, emotes } = this.ctx, ents = world.ents;
    let count = 0;
    for (const c of game.clients) {
      if (!c?.active || c.closed || c.ent < 0 || (ents.flags[c.ent]! & F_ALIVE) === 0) continue;
      const n = emotes.playingOf(c.ent);
      // The same objects each tick: nothing keeps one past the call it was given to.
      const p = (this.pool[count] ??= { name: "", x: 0, z: 0, yaw: 0, emote: undefined });
      p.name = c.name;
      p.x = c.body.x;
      p.z = c.body.z;
      p.yaw = (ents.yaw[c.ent]! / 65536) * Math.PI * 2;
      p.emote = n ? EMOTES[n - 1]!.id : undefined;
      this.players[count++] = p;
    }
    this.players.length = count;
    return this.players;
  }

  /** The server connects its mounts after both systems exist. */
  mounts: Mounts | null = null;
  private travelerTick = -1;
  private readonly tripBodies = new Map<number | string, readonly MountTraveler[]>();
  private readonly tripGroups = new Set<readonly MountTraveler[]>();
  private readonly civilians: readonly CastTraveler[] = [{ species: CIVILIAN }];

  /** The people in a moving vehicle and the animal under a rider can draw different guns. */
  private liveTravelers(id: string | number, mounts: Mounts): readonly MountTraveler[] {
    const { records, world, urban, riding, game } = this.ctx, ents = world.ents;
    if (this.travelerTick !== world.tick) {
      this.tripBodies.clear();
      this.travelerTick = world.tick;
    }
    const cached = this.tripBodies.get(id);
    if (cached) return cached;
    const e = typeof id === "number" ? records.entOf.get(id) : game.clients.find(c => c?.active && !c.closed && c.name === id)?.ent;
    const party: MountTraveler[] = [];
    if (e !== undefined && e >= 0 && (ents.flags[e]! & F_ALIVE)) {
      const seat = ents.seat[e]! - 1, carrier = seat >= 0 ? seat : e;
      const aboard = this.tripBodies.get(ents.pid[carrier]!);
      if (aboard) {
        this.tripBodies.set(id, aboard);
        return aboard;
      }
      this.tripBodies.set(ents.pid[carrier]!, party);
      const vehicle = world.reg.vehicle[ents.kind[carrier]!];
      const riders = vehicle ? urban.riders(carrier) : riding?.riders(carrier).map(r => r.pid) ?? [];
      const add = (body: number, ridden = false) => {
        const level = ents.level[body]!;
        const profile = mounts.traveler(ents.kind[body]!, ents.team[body]!, level, level, body, ridden);
        if (!profile) return;
        profile.height += ents.y[body]! - ents.y[carrier]!;
        party.push(profile);
      };
      if (!vehicle) add(carrier, riders.length > 0);
      for (const pid of riders) {
        const rider = records.entOf.get(pid);
        if (rider !== undefined && ents.seat[rider] === carrier + 1) add(rider);
      }
      if (seat >= 0 && !riders.includes(ents.pid[e]!)) add(e);
    }
    this.tripBodies.set(id, party);
    return party;
  }

  private tripExposure(from: CastPoint, to = from, party?: readonly CastTraveler[]): number {
    const mounts = this.mounts;
    if (!mounts?.defended) return 0;
    const { reg } = this.ctx.world;
    this.tripGroups.clear();
    let depth = 0;
    for (const member of party?.length ? party : this.civilians) {
      if (typeof member === "object") {
        const kind = reg.index.get(member.species);
        if (kind === undefined) continue;
        const low = member.level ?? member.levels?.[0] ?? 1;
        const high = member.level ?? member.levels?.[1] ?? (kind === this.kind ? 1 : Infinity);
        const profile = mounts.traveler(kind, 0, low, high);
        if (profile) depth = Math.max(depth, mounts.exposure(from, to, profile));
      } else {
        const group = this.liveTravelers(member, mounts);
        if (this.tripGroups.has(group)) continue;
        this.tripGroups.add(group);
        for (const profile of group) depth = Math.max(depth, mounts.exposure(from, to, profile));
      }
    }
    return depth;
  }

  private worldView(): CastWorld {
    const { world, game } = this.ctx;
    const self = this;
    return {
      rate: TICK_RATE,
      ...roadTerrain(world, (x, y, z, r, h) => placeFree(world, x, y, z, r, h)),
      tick: () => world.tick,
      hour: () => worldHour(world),
      defended: (at, within = 0) => (at ? this.mounts?.defendedNear(at.x, at.z, within) : this.mounts?.defended) ?? false,
      exposure: (from, to, party) => this.tripExposure(from, to, party),
      players: () => (self.players.length ? self.players : self.livePlayers()),
      seen: (x, z) => {
        const w = world.dims.chunksX, reach = game.opts.entityRadius + 1;
        const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
        for (const c of game.clients) {
          if (!c?.active || c.closed) continue;
          if (Math.abs((c.chunk % w) - cx) <= reach && Math.abs(Math.floor(c.chunk / w) - cz) <= reach) return true;
        }
        return false;
      },
      places: () => [...world.spawns.map((s) => ({ name: s.name, kind: "spawn", x: s.x, z: s.z })), ...this.ctx.places],
      movers: (x, z, r, self) => {
        const ents = world.ents, reg = world.reg, dims = world.dims, out = this.movers, pool = this.moverPool, own = this.ctx.records.entOf.get(self) ?? -1;
        let n = 0;
        const x0 = Math.max(0, Math.floor((x - r) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((x + r) / CHUNK_SIZE));
        const z0 = Math.max(0, Math.floor((z - r) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((z + r) / CHUNK_SIZE));
        for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
          for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
            if (e === own || (ents.flags[e]! & (F_ALIVE | F_PROP | F_HELD)) !== F_ALIVE || ents.seat[e]! > 0) continue;
            const move = reg.move[ents.kind[e]!];
            if (!move || Math.abs(ents.x[e]! - x) > r || Math.abs(ents.z[e]! - z) > r) continue;
            const def = reg.vehicle[ents.kind[e]!], m = (pool[n] ??= { x: 0, z: 0, vx: 0, vz: 0, r: 0, car: false, yaw: 0, halfLength: 0 });
            out[n] = m;
            m.x = ents.x[e]!;
            m.z = ents.z[e]!;
            m.vx = ents.vx[e]!;
            m.vz = ents.vz[e]!;
            m.car = !!def;
            m.r = def ? def.spec.halfWidth : move.radius;
            m.yaw = def ? ents.vehicleYaw[ents.vrow[e]!]! : 0;
            m.halfLength = def ? def.spec.halfLength : 0;
            n++;
          }
        }
        out.length = n;
        return out;
      },
      find: (what, x, z, r) => (what === "wild" ? this.wild(x, z, r) : this.loot(x, z, r)),
    };
  }

  /** The nearest creature nobody owns within r metres, past a few strides: not a person, a vehicle or a prop. */
  private wild(x: number, z: number, r: number): CastPlace | null {
    const { world } = this.ctx, ents = world.ents, reg = world.reg, dims = world.dims;
    let best: CastPlace | null = null, bestD = r;
    const span = Math.ceil(r / CHUNK_SIZE), ccx = Math.floor(x / CHUNK_SIZE), ccz = Math.floor(z / CHUNK_SIZE);
    for (let cz = Math.max(0, ccz - span); cz <= Math.min(dims.chunksZ - 1, ccz + span); cz++) {
      for (let cx = Math.max(0, ccx - span); cx <= Math.min(dims.chunksX - 1, ccx + span); cx++) {
        for (let i = ents.chunkHead[cz * dims.chunksX + cx]!; i >= 0; i = ents.next[i]!) {
          const kind = ents.kind[i]!, def = reg.defs[kind] as { type?: string; name?: string } | undefined;
          if (def?.type !== "species" || kind === this.kind || reg.vehicle[kind] || ents.team[i] !== 0 || (ents.flags[i]! & (F_ALIVE | F_PROP)) !== F_ALIVE || this.ctx.records.byPid.get(ents.pid[i]!)?.keyHash != null || this.stage.isBeast(ents.pid[i]!)) continue;
          const d = Math.hypot(ents.x[i]! - x, ents.z[i]! - z);
          if (d > 12 && d < bestD) (best = { name: def.name ?? "a creature", kind: "wild", x: ents.x[i]!, z: ents.z[i]! }), (bestD = d);
        }
      }
    }
    return best;
  }

  /** The nearest thing nobody built that holds loot within r metres, past a few strides. */
  private loot(x: number, z: number, r: number): CastPlace | null {
    const { world } = this.ctx, { dims, structs, reg } = world;
    let best: CastPlace | null = null, bestD = r;
    const span = Math.ceil(r / CHUNK_SIZE), ccx = Math.floor(x / CHUNK_SIZE), ccz = Math.floor(z / CHUNK_SIZE);
    for (let cz = Math.max(0, ccz - span); cz <= Math.min(dims.chunksZ - 1, ccz + span); cz++) {
      for (let cx = Math.max(0, ccx - span); cx <= Math.min(dims.chunksX - 1, ccx + span); cx++) {
        const t = structs.chunks[cz * dims.chunksX + cx];
        if (!t || t.live === 0) continue;
        for (let k = 0; k < t.high; k++) {
          const tag = t.kind[k] !== 0 && t.owner[k] === 0 ? reg.holds[t.kind[k]!] : null;
          if (tag == null) continue;
          const d = Math.hypot(t.x[k]! - x, t.z[k]! - z);
          if (d > 12 && d < bestD) (best = { name: holdWord(tag), kind: "loot", x: t.x[k]!, z: t.z[k]! }), (bestD = d);
        }
      }
    }
    return best;
  }

  /**
   * What Cast's workers reach in the world: the nodes they work (server/harvest.ts), what they carry and hand over
   * (server/items.ts, the ledger's own moves), and the game they hunt and butcher (server/behavior.ts, server/corpses.ts).
   * A group whose part of the world the host was not given is left out.
   */
  private workView(): Pick<CastBodies, "node" | "carry" | "wild"> {
    const { world, records, items, creatures, game } = this.ctx, ents = world.ents, reg = world.reg, mind = creatures.mind;
    const harvest = this.ctx.harvest ?? null, corpses = this.ctx.corpses ?? null, death = this.ctx.death ?? null;
    const ent = (pid: number): number => records.entOf.get(pid) ?? -1;
    const index = (item: string): number => reg.index.get(item) ?? 0;
    const client = (name: string) => game.clients.find((c) => c?.active && !c.closed && c.name === name && c.ent >= 0) ?? null;
    const recOf = (who: Someone) => ("pid" in who ? records.byPid.get(who.pid) : records.byPid.get(client(who.player)?.pid ?? -1)) ?? null;
    /** The item in its hand, or 0. */
    const inHand = (pid: number): number => {
      const rec = records.byPid.get(pid), inv = rec?.inv;
      return inv && inv.hotbar >= 0 && rec!.held >= 0 ? inv.item[inv.hotbar + rec!.held]! : 0;
    };
    /** Moves a carried item onto the belt if it is not there; its belt slot, or -1. */
    const belt = (pid: number, item: number): number => {
      const rec = records.byPid.get(pid);
      if (!rec || item === 0) return -1;
      const inv = items.inv(rec);
      if (inv.hotbar < 0) return -1;
      for (let s = inv.hotbar; s < inv.armor; s++) if (inv.item[s] === item) return s;
      let from = -1, to = -1;
      for (let s = 0; s < inv.hotbar && from < 0; s++) if (inv.item[s] === item) from = s;
      for (let s = inv.hotbar; s < inv.armor && to < 0; s++) if (inv.item[s] === 0) to = s;
      return from >= 0 && to >= 0 && items.move(rec, from, rec, to, inv.count[from]!) > 0 ? to : -1;
    };
    const hold = (pid: number, item: number) => {
      const rec = records.byPid.get(pid), slot = belt(pid, item);
      if (!rec || slot < 0) return false;
      rec.held = slot - items.inv(rec).hotbar;
      records.dirty.add(pid);
      this.ctx.refresh(rec);
      return true;
    };
    const carry: CastCarry | undefined = death ? {
      count: (pid, item) => {
        const rec = records.byPid.get(pid), k = index(item);
        return rec?.inv && k ? rec.inv.total(k) : 0;
      },
      ready: (pid, item) => belt(pid, index(item)) >= 0,
      give: (pid, to, item, n) => {
        const from = records.byPid.get(pid), into = recOf(to), k = index(item);
        if (!from || !into || !k || !items.give(from, into, k, n)) return false;
        if (inHand(pid) === 0 && from.held >= 0) this.ctx.refresh(from);
        return true;
      },
      drop: (pid, item, n) => {
        const rec = records.byPid.get(pid), k = index(item);
        if (!rec?.inv || !k) return false;
        const inv = rec.inv;
        let left = n;
        for (let s = inv.cap - 1; s >= 0 && left > 0; s--) {
          if (inv.item[s] !== k) continue;
          const take = Math.min(left, inv.count[s]!);
          if (death.drop(rec, s, take)) left -= take;
        }
        return left < n;
      },
      lying: (x, z, r, item) => {
        const k = item ? index(item) : 0, kind = reg.index.get("core:bag") ?? -1;
        let best: { pid: number; x: number; z: number } | null = null, bestD = r;
        this.near(x, z, r, (e) => {
          if (ents.kind[e] !== kind) return;
          const rec = records.byPid.get(ents.pid[e]!), d = Math.hypot(ents.x[e]! - x, ents.z[e]! - z);
          if (rec?.inv && d < bestD && (k === 0 ? rec.inv.used() > 0 : rec.inv.total(k) > 0)) (best = { pid: rec.pid, x: ents.x[e]!, z: ents.z[e]! }), (bestD = d);
        });
        return best;
      },
      pickUp: (pid, bagPid, item) => {
        const rec = records.byPid.get(pid), box = records.byPid.get(bagPid), e = ent(pid), b = ent(bagPid);
        if (!rec || !box?.inv || e < 0 || b < 0 || box.kind !== reg.index.get("core:bag") || Math.hypot(ents.x[e]! - ents.x[b]!, ents.z[e]! - ents.z[b]!) > 3) return 0;
        const want = item ? index(item) : 0, kinds = new Set<number>();
        for (let s = 0; s < box.inv.cap; s++) if (box.inv.item[s] !== 0 && (want === 0 || box.inv.item[s] === want)) kinds.add(box.inv.item[s]!);
        let took = 0;
        for (const k of kinds) {
          const n = box.inv.total(k);
          if (items.give(box, rec, k, n)) took += n;
        }
        if (box.inv.used() === 0) death.remove(box);
        return took;
      },
      holder: (item, x, z, r) => {
        const k = index(item);
        let best: Someone | null = null, bestD = r;
        if (!k) return null;
        for (const c of game.clients) {
          if (!c?.active || c.closed || c.ent < 0 || inHand(c.pid) !== k) continue;
          const d = Math.hypot(ents.x[c.ent]! - x, ents.z[c.ent]! - z);
          if (d <= bestD) (best = { player: c.name }), (bestD = d);
        }
        for (const pid of this.stage.pids()) {
          const e = ent(pid);
          if (e < 0 || inHand(pid) !== k) continue;
          const d = Math.hypot(ents.x[e]! - x, ents.z[e]! - z);
          if (d <= bestD) (best = { pid }), (bestD = d);
        }
        return best;
      },
      where: (who) => {
        const e = "pid" in who ? ent(who.pid) : (client(who.player)?.ent ?? -1);
        return e >= 0 && (ents.flags[e]! & F_ALIVE) !== 0 ? { x: ents.x[e]!, z: ents.z[e]! } : null;
      },
      trade: (pid, player, cost, gives) => {
        const body = records.byPid.get(pid), c = client(player), rec = c ? records.byPid.get(c.pid) : undefined;
        if (!body || !rec) return "full";
        for (const [item, n] of Object.entries(cost)) if (items.inv(rec).total(index(item)) < n) return `short:${item}`;
        for (const [item, n] of Object.entries(gives)) if (items.inv(body).total(index(item)) < n) return `stock:${item}`;
        // Paid, then given; anything that will not fit is taken back, so the trade is whole or not at all.
        const done: [EntityRecord, EntityRecord, number, number][] = [];
        const move = (a: EntityRecord, b: EntityRecord, item: string, n: number) => items.give(a, b, index(item), n) && done.push([a, b, index(item), n]) > 0;
        const ok = Object.entries(cost).every(([item, n]) => move(rec, body, item, n)) && Object.entries(gives).every(([item, n]) => move(body, rec, item, n));
        if (ok) return "";
        for (const [a, b, k, n] of done.reverse()) items.give(b, a, k, n);
        return "full";
      },
    } : undefined;
    return { ...(carry ? { carry } : {}), ...(harvest ? { node: this.nodeView(harvest, hold) } : {}), ...(corpses ? { wild: this.wildView(corpses, mind) } : {}) };
  }

  private nodeView(harvest: Pick<Harvest, "nearest" | "strikeAs" | "field">, hold: (pid: number, item: number) => boolean): CastNode {
    const { world, records } = this.ctx, ents = world.ents, reg = world.reg, field = harvest.field, forms = field.forms;
    const slotOf = (key: number) => field.store.chunks[key >> 8] ?? null;
    return {
      nearest: (x, z, r, material, skip) => {
        const key = harvest.nearest(x, z, r, material, skip);
        const t = key >= 0 ? slotOf(key) : null;
        if (!t) return null;
        const k = key & 255, form = t.kind[k]!;
        return { key, x: t.x[k]!, z: t.z[k]!, r: Math.max(forms.halfX[form]!, forms.halfZ[form]!) };
      },
      grip: (pid, material) => {
        const rec = records.byPid.get(pid);
        if (!rec?.inv || material === "fiber") return false;
        const on = material === "wood" ? "wood" : "stone", inv = rec.inv;
        let best = 0, power = 0;
        for (let s = 0; s < inv.armor && s < inv.cap; s++) {
          const tool = (reg.defs[inv.item[s]!] as ItemDef | undefined)?.tool;
          if (tool?.on === on && inv.dur[s]! > 0 && tool.power > power) (best = inv.item[s]!), (power = tool.power);
        }
        return best !== 0 && hold(pid, best);
      },
      strike: (pid, key) => {
        const rec = records.byPid.get(pid), e = records.entOf.get(pid), t = slotOf(key), k = key & 255;
        if (!rec || e === undefined || !t || field.standing(key >> 8, k) === 0) return false;
        const form = t.kind[k]!, reach = Math.max(forms.halfX[form]!, forms.halfZ[form]!) + 2.5;
        if (Math.hypot(ents.x[e]! - t.x[k]!, ents.z[e]! - t.z[k]!) > reach) return false;
        return harvest.strikeAs(rec, key >> 8, k);
      },
      standing: (key) => field.standing(key >> 8, key & 255) !== 0,
    };
  }

  /** Which kinds are game: wild creatures with meat on them, by content index. */
  private game: Uint8Array | null = null;

  private wildView(corpses: Pick<Corpses, "bodies" | "struck">, mind: Creatures["mind"]): CastWild {
    const { world, records } = this.ctx, ents = world.ents, reg = world.reg;
    const ent = (pid: number): number => records.entOf.get(pid) ?? -1;
    const survivor = reg.index.get("core:survivor") ?? -1;
    if (!this.game) {
      this.game = new Uint8Array(reg.defs.length);
      for (let k = 0; k < reg.defs.length; k++) {
        const def = reg.defs[k] as SpeciesDef | undefined;
        if (def?.type === "species" && k !== this.kind && !reg.vehicle[k] && (def.drops ?? []).some((d) => d.item === "core:meat")) this.game[k] = 1;
      }
    }
    const game = this.game;
    return {
      near: (x, z, r, kinds) => {
        const want = kinds?.map((id) => reg.index.get(id) ?? -1);
        const e = mind.nearWild(x, z, r, (o) => {
          const k = ents.kind[o]!;
          return k !== this.kind && (want ? want.includes(k) : game[k] === 1) && !records.byPid.get(ents.pid[o]!)?.dead && !this.stage.isBeast(ents.pid[o]!);
        });
        return e < 0 ? -1 : ents.pid[e]!;
      },
      where: (pid) => {
        const e = ent(pid);
        return e >= 0 && (ents.flags[e]! & F_ALIVE) !== 0 && !records.byPid.get(pid)?.dead ? { x: ents.x[e]!, z: ents.z[e]! } : null;
      },
      targetOf: (pid) => {
        const e = ent(pid), t = e >= 0 ? mind.targetOf(e) : -1;
        return t >= 0 ? ents.pid[t]! : -1;
      },
      carcass: (x, z, r) => {
        let best: { pid: number; x: number; z: number } | null = null, bestD = r;
        for (const b of corpses.bodies.values()) {
          if (b.e < 0 || b.left <= 0 || b.kind === this.kind || b.kind === survivor || b.rec.team !== 0) continue;
          const d = Math.hypot(b.x - x, b.z - z);
          if (d < bestD) (best = { pid: b.rec.pid, x: b.x, z: b.z }), (bestD = d);
        }
        return best;
      },
      butcher: (pid, carcass) => {
        const rec = records.byPid.get(pid), e = ent(pid), b = corpses.bodies.get(carcass);
        if (!rec || e < 0 || !b || b.e < 0 || b.left <= 0 || Math.hypot(ents.x[e]! - b.x, ents.z[e]! - b.z) > 3.5) return false;
        const inv = rec.inv, tool = inv && inv.hotbar >= 0 && rec.held >= 0 ? inv.item[inv.hotbar + rec.held]! : 0;
        const w = (reg.defs[tool] as ItemDef | undefined)?.weapon;
        return corpses.struck(rec, b.e, w?.kind === "melee" ? (w.damage ?? 10) : 10, tool);
      },
    };
  }

  /** Calls `each` with every entity in the chunks within r metres of (x, z). */
  private near(x: number, z: number, r: number, each: (e: number) => void): void {
    const { world } = this.ctx, ents = world.ents, dims = world.dims;
    const span = Math.ceil(r / CHUNK_SIZE), ccx = Math.floor(x / CHUNK_SIZE), ccz = Math.floor(z / CHUNK_SIZE);
    for (let cz = Math.max(0, ccz - span); cz <= Math.min(dims.chunksZ - 1, ccz + span); cz++) {
      for (let cx = Math.max(0, ccx - span); cx <= Math.min(dims.chunksX - 1, ccx + span); cx++) {
        for (let i = ents.chunkHead[cz * dims.chunksX + cx]!; i >= 0; i = ents.next[i]!) each(i);
      }
    }
  }

  private bodyView(): CastBodies {
    const { world, records, creatures, emotes, chat, items } = this.ctx, ents = world.ents, reg = world.reg, mind = creatures.mind;
    const ent = (pid: number): number => records.entOf.get(pid) ?? -1;
    const riding = this.ctx.riding ?? null;
    /** What walks for a body: the animal it sits on, else itself. */
    const legs = (pid: number): number => {
      const e = ent(pid);
      if (e < 0 || !riding || ents.seat[e] === 0) return e;
      const m = riding.mountOf(e);
      return m >= 0 ? m : e;
    };
    /** Where a vehicle entity stands and how it is turned. */
    const vehicleFrame = (v: number): VehicleFrame => {
      const r = ents.vrow[v]!;
      return { x: ents.x[v]!, y: ents.y[v]!, z: ents.z[v]!, yaw: ents.vehicleYaw[r]!, pitch: ents.vehiclePitch[r]!, roll: ents.vehicleRoll[r]!, qx: ents.vehicleQx[r]!, qy: ents.vehicleQy[r]!, qz: ents.vehicleQz[r]!, qw: ents.vehicleQw[r]! };
    };
    const combat = this.ctx.combat, eye = new Float64Array(3);
    /** The slot of the gun in its hand, or -1. */
    const gunSlot = (rec: EntityRecord): number => {
      const inv = items.inv(rec), s = inv.hotbar >= 0 && rec.held >= 0 ? inv.hotbar + rec.held : -1;
      return s >= 0 && reg.weapon[inv.item[s]!]?.kind === W_GUN ? s : -1;
    };
    /** Loads the gun in its hand from what it carries: the seconds a reload takes, or 0 for nothing loaded. */
    const loadGun = (rec: EntityRecord): number => {
      const slot = gunSlot(rec), inv = items.inv(rec), params = slot >= 0 ? reg.weapon[inv.item[slot]!] : undefined;
      const ammo = slot >= 0 ? combat.ammoFor(rec, slot) : 0, had = slot >= 0 ? inv.loaded[slot]! : 0;
      if (!params || ammo === 0 || items.load(rec, slot, ammo, params.clip) <= had) return 0;
      const e = ent(rec.pid);
      if (e >= 0) ents.rounds[e] = inv.loaded[slot]!;
      return params.reloadTicks / TICK_RATE;
    };
    const mark = (e: number) => ({ x: ents.x[e]!, y: ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * 0.6, z: ents.z[e]!, speed: Math.hypot(ents.vx[e]!, ents.vz[e]!) });
    const gun: CastGun = {
      held: (pid) => {
        const rec = records.byPid.get(pid), slot = rec ? gunSlot(rec) : -1;
        if (!rec || slot < 0) return null;
        const inv = items.inv(rec), ammo = combat.ammoFor(rec, slot);
        return { loaded: inv.loaded[slot]!, carried: ammo !== 0 ? inv.total(ammo) : 0, interval: (reg.weapon[inv.item[slot]!]?.swingTicks ?? 15) / TICK_RATE };
      },
      reload: (pid) => {
        const rec = records.byPid.get(pid);
        return rec ? loadGun(rec) : 0;
      },
      fire: (pid, x, y, z, yawOff, pitchOff) => {
        const rec = records.byPid.get(pid), e = ent(pid), slot = rec ? gunSlot(rec) : -1;
        if (!rec || e < 0 || slot < 0 || !this.shots || !items.spend(rec, slot)) return false;
        const inv = items.inv(rec), weapon = inv.item[slot]!;
        if (reg.uses[weapon]! > 0) items.wear(rec, slot, 1);
        ents.rounds[e] = inv.loaded[slot]!;
        combat.eye(e, eye);
        const dx = x - eye[0]!, dy = y - eye[1]!, dz = z - eye[2]!;
        const turn = 65536 / (Math.PI * 2), degree = 65536 / 360;
        this.shots(e, rec, weapon, inv.quality[slot]!, inv.ammo[slot]!, Math.atan2(dx, dz) * turn + yawOff * degree, Math.atan2(dy, Math.hypot(dx, dz)) * turn + pitchOff * degree);
        return true;
      },
      sees: (pid, x, y, z) => {
        const e = ent(pid);
        if (e < 0) return false;
        combat.eye(e, eye);
        const dx = x - eye[0]!, dy = y - eye[1]!, dz = z - eye[2]!, far = Math.hypot(dx, dy, dz);
        return far < 1e-3 || castWorld(world, eye[0]!, eye[1]!, eye[2]!, dx / far, dy / far, dz / far, far) === HIT_NONE || rayHit.t >= far - 0.5;
      },
      mark: (foe) => {
        if ("x" in foe) return { x: foe.x, y: groundUnder(world.hf, foe.x, foe.z, 0.3) + 1.2, z: foe.z, speed: 0 };
        let e = -1;
        if ("pid" in foe) e = ent(foe.pid);
        else for (const c of this.ctx.game.clients) if (c?.active && !c.closed && c.name === foe.player && c.ent >= 0) e = c.ent;
        if (e < 0 || (ents.flags[e]! & F_ALIVE) === 0) return null;
        if ("pid" in foe && records.byPid.get(foe.pid)?.dead) return null;
        return mark(e);
      },
    };
    /** The slots of what it carries: all but what it wears. */
    const carriedSlots = (inv: Inventory) => (inv.armor >= 0 ? inv.armor : inv.cap);
    const bag: CastBag = {
      carried: (pid) => {
        const rec = records.byPid.get(pid), items: Record<string, number> = {};
        if (!rec?.inv) return { items, held: null };
        const inv = this.ctx.items.inv(rec);
        for (let s = 0; s < carriedSlots(inv); s++) if (inv.item[s] !== 0) items[reg.ids[inv.item[s]!]!] = (items[reg.ids[inv.item[s]!]!] ?? 0) + inv.count[s]!;
        const h = inv.hotbar >= 0 && rec.held >= 0 ? inv.item[inv.hotbar + rec.held]! : 0;
        return { items, held: h ? reg.ids[h]! : null };
      },
      hand: (pid, player, item, n) => {
        const rec = records.byPid.get(pid), to = this.survivors.rec(player), id = reg.index.get(item);
        if (!rec?.inv || !to || id === undefined || !(n > 0)) return 0;
        return this.ctx.items.give(rec, to, id, n) ? n : 0;
      },
      drop: (pid, list) => {
        const rec = records.byPid.get(pid), e = ent(pid), spill = this.ctx.spill;
        if (!rec?.inv || e < 0 || !spill) return 0;
        const inv = this.ctx.items.inv(rec), want = new Set(list.map((i) => reg.index.get(i) ?? -1));
        const slots: number[] = [];
        for (let s = 0; s < carriedSlots(inv); s++) if (inv.item[s] !== 0 && want.has(inv.item[s]!)) slots.push(s);
        if (!slots.length) return 0;
        const cache = spill(ents.x[e]!, ents.y[e]!, ents.z[e]!, `${rec.name}'s things`);
        cache.inv = new Inventory(slots.length);
        let n = 0;
        for (const [k, s] of slots.entries()) n += this.ctx.items.move(rec, s, cache, k, 0);
        return n;
      },
    };
    const hf = world.hf, side = [0, 0, 0], radius = reg.move[this.kind]!.radius;
    const boat: CastBoat = {
      ashore: (car) => {
        const v = ent(car), def = v >= 0 ? reg.vehicle[ents.kind[v]!] : undefined;
        if (!def || !isBoatVehicle(def)) return null;
        const frame = vehicleFrame(v);
        // Out from either side amidships, a step at a time: the first dry ground no higher than a climb from the deck.
        for (let out = def.spec.halfWidth + radius; out <= def.spec.halfWidth + 4; out += 0.5) {
          for (const s of [1, -1]) {
            vehiclePoint(frame, [s * out, 0, 0], side);
            const ground = groundUnder(hf, side[0]!, side[2]!, radius);
            if (hf.heightAt(side[0]!, side[2]!) >= hf.waterAt(side[0]!, side[2]!) + 0.3 && ground - ents.y[v]! < 2.5 && placeFree(world, side[0]!, ground + 0.3, side[2]!, radius, 1.5)) return { x: side[0]!, z: side[2]! };
          }
        }
        return null;
      },
    };
    const flown = new Map<number, { goal: CarrierGoal; input: HelicopterInput; pilot: (b: SimBody) => HelicopterInput }>();
    const air: CastAir = {
      state: (car) => {
        const v = ent(car);
        if (v < 0 || ents.vrow[v]! < 0) return null;
        return { x: ents.x[v]!, y: ents.y[v]!, z: ents.z[v]!, vx: ents.vx[v]!, vy: ents.vy[v]!, vz: ents.vz[v]!, yaw: ents.vehicleYaw[ents.vrow[v]!]!, grounded: (ents.flags[v]! & F_GROUNDED) !== 0 };
      },
      steer: (car, goal) => {
        const v = ent(car), def = v >= 0 ? reg.vehicle[ents.kind[v]!] : undefined;
        if (v < 0 || !def || !isRotorVehicle(def)) return;
        if (!goal) {
          flown.delete(car);
          return this.ctx.urban.fly(v, null);
        }
        let f = flown.get(car);
        if (!f || f.goal !== goal) {
          const input = {} as HelicopterInput, spec = def.spec;
          flown.set(car, (f = { goal, input, pilot: (b) => autopilot(b, spec, goal, input) }));
        }
        this.ctx.urban.fly(v, f.pilot);
      },
      top: (x, z) => {
        const ground = hf.heightAt(x, z);
        return castWorld(world, x, ground + 400, z, 0, -1, 0, 400, true) !== HIT_NONE ? ground + 400 - rayHit.t : ground;
      },
    };
    const beast: CastBeasts = {
      sound: (pid) => {
        const e = ent(pid);
        if (e >= 0) creatures.cue(e, CUE_ROAR, false);
      },
      near: (x, z, r, tames) => {
        let best = -1, bestD = r;
        this.near(x, z, r, (o) => {
          const k = ents.kind[o]!;
          if (reg.defs[k]?.type !== "species" || k === this.kind || reg.vehicle[k] || (ents.flags[o]! & (F_ALIVE | F_AWAKE | F_PROP | F_PLAYER)) !== (F_ALIVE | F_AWAKE)) return;
          if (ents.team[o] !== 0 && !tames) return;
          const rec = records.byPid.get(ents.pid[o]!);
          if (!rec || rec.keyHash !== null || rec.dead || rec.extra.has(COMP_CAST)) return;
          const d = Math.hypot(ents.x[o]! - x, ents.z[o]! - z);
          if (d < bestD) (best = o), (bestD = d);
        });
        return best >= 0 ? ents.pid[best]! : -1;
      },
    };
    /** The slot of a saddle that fits creature kind `kind` in what `rec` carries, or -1. */
    const saddleIn = (rec: EntityRecord, kind: number): number => {
      if (!rec.inv) return -1;
      const inv = items.inv(rec);
      for (let s = 0; s < carriedSlots(inv); s++) if (inv.item[s] !== 0 && reg.saddleFits[inv.item[s]!] === reg.family[kind]) return s;
      return -1;
    };
    const mount: CastMount | undefined = riding ? {
      reaches: (pid, animal) => {
        const e = ent(pid), m = ent(animal);
        return e >= 0 && m >= 0 && riding.reaches(e, m);
      },
      seat: (pid, animal) => {
        const e = ent(pid), m = ent(animal), me = records.byPid.get(pid), rec = records.byPid.get(animal);
        if (e < 0 || m < 0 || !me || !rec || !castBeast(rec)) return false;
        // Saddled from the rider's bag first, then the animal's: worn, it leaves the bag, as a survivor's does.
        for (const from of rec.saddle === 0 ? [me, rec] : []) {
          const s = saddleIn(from, rec.kind), item = s >= 0 ? items.inv(from).item[s]! : 0, quality = s >= 0 ? items.inv(from).quality[s]! : 0;
          if (s < 0 || !items.burn(from, s, 1)) continue;
          rec.saddle = item;
          rec.saddleQuality = quality;
          records.dirty.add(rec.pid);
          this.ctx.refresh(rec);
          break;
        }
        return riding.seatNpc(e, m) === RESULT_OK;
      },
      on: (pid) => {
        const e = ent(pid), m = e >= 0 ? riding.mountOf(e) : -1;
        return m >= 0 ? ents.pid[m]! : -1;
      },
      boarding: (pid) => {
        const e = ent(pid);
        return e >= 0 && riding.boardingNpc(e);
      },
      alight: (pid) => {
        const e = ent(pid);
        return e >= 0 && riding.alightNpc(e) === RESULT_OK;
      },
    } : undefined;
    return {
      gun,
      bag,
      boat,
      air,
      beast,
      ...(mount ? { mount } : {}),
      ...this.workView(),
      spawn: (c: Character, a: Archetype, x: number, z: number, yaw: number, level = 1): number => {
        // An animal of a creature role: a creature of its species that its story minds, not its own temper.
        const kind = a.species === CIVILIAN ? this.kind : reg.index.get(a.species);
        if (kind === undefined) return -1;
        // Not inside a parked car or another body.
        if (!this.ctx.urban.roomFor(kind, x, z)) return -1;
        const e = creatures.spawn(kind, x, z, kind === this.kind ? 1 : level, "cast");
        if (e < 0) return -1;
        const rec = records.byPid.get(ents.pid[e]!)!;
        rec.name = c.name;
        rec.extra.set(COMP_CAST, castTag(c.id, kind !== this.kind));
        if (kind !== this.kind) {
          ents.setLook(e, rec.genome ? rec.genome.level : level, rec.genome ? rec.genome.colors : null, rec.name);
          ents.yaw[e] = Math.round((yaw / (Math.PI * 2)) * 65536) & 0xffff;
          mind.temperOf[e] = TEMPER_FLEES;
          mind.minded.add(e);
          return rec.pid;
        }
        const look = CAST_CATALOGUE.looks.find((l) => l.id === c.look);
        // Its body is a named person's record, or a person of its look's population sent as the seed it was drawn from.
        const body = castBody(c, look, CAST_CATALOGUE, reg, this.store, this.cast.casting.looks[c.look]);
        if (body) ents.setBodyLook(e, body.look, body.born);
        // What it wears, in its gear slots and its wardrobe; and what it carries.
        const inv = items.inv(rec);
        /** Makes an item in its bag and moves it to `to`, a gear slot, if one is given. */
        const put = (item: number, n: number, to: number) => {
          if (items.mint(rec, item, n, 0, 0, -1, "cast") === 0 || to < 0) return;
          for (let k = 0; k < inv.hotbar; k++) if (inv.item[k] === item) return void items.move(rec, k, rec, to, n);
        };
        const slotOf = (item: number) => (inv.armor < 0 ? -1 : reg.wearSlot[item]! >= 0 ? inv.armor + reg.wearSlot[item]! : reg.garmentSlot[item]! >= 0 ? inv.wardrobe + reg.garmentSlot[item]! : -1);
        // Garments go through the items' own restyle, which takes only an edition the store holds of that garment.
        for (const [k, w] of (body?.wardrobe ?? []).entries()) {
          const item = w ? reg.index.get(w[0]) : undefined;
          if (!w || item === undefined || inv.wardrobe < 0 || reg.garmentSlot[item] !== k) continue;
          const s = inv.wardrobe + k;
          if (inv.item[s] !== item) {
            if (inv.item[s] !== 0) continue;
            put(item, 1, s);
          }
          if (inv.item[s] === item && (w[1] !== 0 || w[2] !== 0)) void (items.restyle(rec, s, w[1], w[2]) || items.restyle(rec, s, w[1], 0) || items.restyle(rec, s, 0, w[2]));
        }
        // What the role wears fills the slots its wardrobe left.
        for (const w of body?.wear ?? look?.wear ?? []) {
          const item = reg.index.get(w), slot = item === undefined ? -1 : slotOf(item);
          if (item !== undefined && slot >= 0 && inv.item[slot] === 0) put(item, 1, slot);
        }
        // A weapon goes on its hotbar, ready to be drawn; the rest in its bag, with the small bag rolled for this one.
        let bar = 0;
        for (const [id, n] of Object.entries(a.items ?? {})) {
          const item = reg.index.get(id);
          if (item !== undefined) put(item, n, reg.weapon[item] && inv.hotbar >= 0 && n === 1 ? inv.hotbar + bar++ : -1);
        }
        for (const [id, n] of Object.entries(rollBag(a, this.rng, this.ctx.rules?.num("WorldLootAmountMultiplier")))) {
          const item = reg.index.get(id);
          if (item !== undefined) put(item, n, -1);
        }
        this.ctx.refresh(rec);
        ents.setLook(e, rec.genome ? rec.genome.level : 1, rec.genome ? rec.genome.colors : null, rec.name);
        ents.yaw[e] = Math.round((yaw / (Math.PI * 2)) * 65536) & 0xffff;
        if (a.temper === "defends") mind.temperOf[e] = TEMPER_DEFENDS;
        emotes.people.add(e);
        return rec.pid;
      },
      equip: (pid, props) => {
        const rec = records.byPid.get(pid);
        if (!rec?.inv) return;
        const inv = items.inv(rec);
        for (const [id, n] of Object.entries(props)) {
          const item = reg.index.get(id);
          if (item === undefined || items.mint(rec, item, n, 0, 0, -1, "cast") === 0) continue;
          // A weapon goes to a free place on its hotbar, ready to be drawn, as its archetype's do.
          if (!reg.weapon[item] || n !== 1 || inv.hotbar < 0) continue;
          const at = inv.item.findIndex((x, k) => x === item && k < inv.hotbar);
          for (let k = inv.hotbar; at >= 0 && k < inv.hotbar + HOTBAR_SLOTS; k++) if (inv.item[k] === 0) {
            items.move(rec, at, rec, k, n);
            break;
          }
        }
        this.ctx.refresh(rec);
      },
      remove: (pid) => {
        const rec = records.byPid.get(pid);
        // Off its animal first, as any seated body is before it leaves the world.
        riding?.standDown(pid);
        if (rec?.inv) items.burnAll(rec);
        const e = ent(pid);
        if (e >= 0) {
          if (emotes.playingOf(e)) emotes.request(e, EMOTE_STOP, 0);
          emotes.people.delete(e);
          creatures.remove(e);
        }
        records.delete(pid);
      },
      alive: (pid) => {
        const e = ent(pid);
        return e >= 0 && (ents.flags[e]! & F_ALIVE) !== 0 && !records.byPid.get(pid)?.dead;
      },
      at: (pid) => {
        const e = ent(pid);
        return e < 0 ? null : { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
      },
      awake: (pid) => {
        const e = legs(pid);
        return e >= 0 && (ents.flags[e]! & F_AWAKE) !== 0;
      },
      place: (pid, x, z) => {
        const e = legs(pid);
        if (e < 0) return;
        ents.setPosition(e, x, groundUnder(world.hf, x, z, 0.3), z);
        creatures.settle(e);
      },
      goTo: (pid, x, z, pace) => {
        const e = legs(pid);
        if (e < 0) return;
        // Walking somewhere is its own legs again, out of any suit flight.
        creatures.flight?.stop(e);
        mind.goTo(e, x, z, pace);
      },
      suitFly: (pid, x, z) => {
        const e = ent(pid), flight = creatures.flight;
        if (e < 0 || !flight || ents.seat[e] !== 0 || (ents.jetGear[e]! & JET_CUIRASS) === 0) return null;
        // Asleep, out of everyone's sight, it goes on foot as the cast's sleepers do; the flight steps only those awake.
        if ((ents.flags[e]! & F_AWAKE) === 0) {
          flight.stop(e);
          return null;
        }
        const f = flight.fly(e);
        if (!f) return null;
        const c = f.course;
        if (f.target >= 0 || c.n !== 1 || c.kind[0] !== GATE_LAND || c.gx[0] !== x || c.gz[0] !== z) {
          f.target = -1;
          f.loop = false;
          c.clear().add(GATE_LAND, x, Math.max(world.hf.heightAt(x, z), world.structs.topIn(x, z, x, z)), z, 0, 1, 2, 2, 2.5);
        }
        if (!f.pilot.done || (ents.flags[e]! & F_GROUNDED) === 0) return "flying";
        flight.stop(e);
        return "landed";
      },
      arrived: (pid, r) => {
        const e = legs(pid);
        return e >= 0 && mind.goalPace[e] !== GOAL_NONE ? mind.arrived(e, r) : false;
      },
      face: (pid, x, z) => {
        const e = legs(pid);
        if (e >= 0) mind.face(e, x, z);
      },
      emote: (pid, id) => {
        const e = ent(pid), n = EMOTE_NUMBER.get(id);
        return e >= 0 && n !== undefined && emotes.request(e, EMOTE_PLAY, n) === RESULT_OK;
      },
      stopEmote: (pid) => {
        const e = ent(pid);
        if (e >= 0 && emotes.playingOf(e)) emotes.request(e, EMOTE_STOP, 0);
      },
      say: (pid, name, text) => {
        const e = ent(pid);
        if (e >= 0) chat.npcSay(name, ents.x[e]!, ents.y[e]!, ents.z[e]!, text, undefined, e);
      },
      spawnCar: (kind, x, z, yaw) => {
        const e = this.ctx.park(kind, x, z, yaw);
        if (e < 0) return -1;
        const rec = records.byPid.get(ents.pid[e]!)!;
        rec.extra.set(COMP_CAST, new TextEncoder().encode("car"));
        return rec.pid;
      },
      parkedCar: (car) => {
        const e = ent(car), def = e >= 0 ? reg.vehicle[ents.kind[e]!] : undefined, rec = records.byPid.get(car);
        if (!rec || rec.team || !rec.extra.has(COMP_CAST)) return "claimed";
        if (!def || !isWheelVehicle(def) || rec.inv?.used()) return "keep";
        if (this.ctx.urban.hasOccupants(e) || this.ctx.urban.busy(e) || !this.ctx.urban.resting(e)) return "keep";
        for (const c of this.ctx.game.clients) {
          if (!c?.active || c.closed) continue;
          const dx = ents.x[e]! - c.body.x, dz = ents.z[e]! - c.body.z, d = Math.hypot(dx, dz);
          if (c.open === car || d < 32) return "keep";
          if (d > (this.ctx.game.opts.entityRadius + 2) * CHUNK_SIZE * 1.5) continue;
          // A spectator or a rider can look anywhere. Keep a wide margin around a walker's view.
          if (c.ent < 0 || c.drive >= 0 || c.led || ents.seat[c.ent] || !c.body.grounded) return "keep";
          const yaw = c.heldYaw * 2 * Math.PI / 65536;
          if (dx * Math.sin(yaw) + dz * Math.cos(yaw) > .17 * d) return "keep";
        }
        return "hidden";
      },
      removeCar: (car) => {
        flown.delete(car);
        const rec = records.byPid.get(car);
        if (!rec || rec.team !== 0 || !rec.extra.has(COMP_CAST)) return;
        if (rec.inv) items.burnAll(rec);
        const e = ent(car);
        if (e >= 0) creatures.remove(e);
        records.delete(car);
      },
      door: (car, which = "driver") => {
        const e = ent(car), def = e >= 0 ? reg.vehicle[ents.kind[e]!] : undefined;
        const seat = def?.seats.find((s) => (which === "driver" ? s.driver : !s.driver));
        if (!seat) return null;
        const out = [0, 0, 0];
        this.ctx.urban.door(e, seat, reg.move[this.kind]!.radius, out);
        return { x: out[0]!, z: out[2]! };
      },
      board: (pid, car, which = "driver") => {
        const e = ent(pid), v = ent(car), def = v >= 0 ? reg.vehicle[ents.kind[v]!] : undefined;
        const seat = def?.seats.find((s) => (which === "driver" ? s.driver : !s.driver));
        if (e < 0 || !seat || !def) return false;
        // A boat is boarded from its deck: the body steps aboard by its seat first, as one standing on the hull.
        if (isBoatVehicle(def)) {
          const at = onDeck(def, seat.anchor, vehicleFrame(v));
          ents.setPosition(e, at[0]!, at[1]!, at[2]!);
          ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
        }
        return this.ctx.urban.seatNpc(e, v, seat.id) === RESULT_OK;
      },
      aboard: (car) => {
        const v = ent(car), out: string[] = [];
        if (v < 0) return out;
        for (const c of this.ctx.game.clients) if (c?.active && c.ent >= 0 && ents.seat[c.ent] === v + 1) out.push(c.name);
        return out;
      },
      seated: (pid) => {
        const e = ent(pid);
        return e >= 0 && this.ctx.urban.seatedNpc(e);
      },
      boarding: (pid) => {
        const e = ent(pid);
        return e >= 0 && this.ctx.urban.boardingNpc(e);
      },
      alight: (pid) => {
        const e = ent(pid);
        return e >= 0 && this.ctx.urban.alightNpc(e) === RESULT_OK;
      },
      car: (car) => {
        const e = ent(car);
        if (e < 0 || ents.vrow[e]! < 0) return null;
        // One object, filled again each call: the stage reads a car's state before it asks for another's.
        const yaw = ents.vehicleYaw[ents.vrow[e]!]!, out = this.carState;
        out.x = ents.x[e]!;
        out.z = ents.z[e]!;
        out.yaw = yaw;
        out.vx = ents.vx[e]!;
        out.vz = ents.vz[e]!;
        out.speed = Math.hypot(out.vx, out.vz);
        out.self = car;
        out.along = out.vx * Math.sin(yaw) + out.vz * Math.cos(yaw);
        out.lastStaticCrash = this.ctx.urban.lastStaticCrash(car);
        const def = reg.vehicle[ents.kind[e]!];
        out.size = def && isWheelVehicle(def) ? def.spec : undefined;
        return out;
      },
      drive: (car, moveX, moveZ, handbrake) => {
        const e = ent(car);
        if (e >= 0) this.ctx.urban.drive(e, moveX, moveZ, handbrake ? BTN_JUMP : 0);
      },
      hold: (pid, item) => {
        const rec = records.byPid.get(pid), inv = rec?.inv;
        if (!rec || !inv || inv.hotbar < 0) return;
        const want = item === null ? -1 : reg.index.get(item) ?? -1;
        let slot = -1;
        for (let k = 0; want >= 0 && k < inv.cap - inv.hotbar && inv.hotbar + k < inv.armor; k++) if (inv.item[inv.hotbar + k] === want) slot = k;
        rec.held = slot;
        records.dirty.add(pid);
        // A gun is drawn loaded, from what it carries.
        if (slot >= 0 && reg.weapon[want]?.kind === W_GUN && inv.loaded[inv.hotbar + slot] === 0) loadGun(rec);
        this.ctx.refresh(rec);
      },
      attack: (pid, target) => {
        const e = legs(pid);
        let prey = -1;
        if ("pid" in target) prey = ent(target.pid);
        else for (const c of this.ctx.game.clients) if (c?.active && c.name === target.player && c.ent >= 0) prey = c.ent;
        if (e < 0 || prey < 0) return false;
        mind.attack(e, prey);
        return mind.targetOf(e) === prey;
      },
      calm: (pid) => {
        const e = legs(pid);
        if (e >= 0 && mind.targetOf(e) >= 0) mind.stay(e, 0);
      },
      fighting: (pid) => {
        const e = legs(pid);
        return e >= 0 && mind.targetOf(e) >= 0;
      },
    };
  }
}

/** Where a body stands on a boat's deck by a seat at `anchor`: on top of the hull part under it (the nearest, at the height
 * nearest the seat's floor), in the world. */
function onDeck(def: BoatVehicleDefinition, anchor: readonly number[], frame: VehicleFrame): number[] {
  let top = 0, best = Infinity;
  for (const b of def.spec.hullBoxes) {
    const dx = Math.max(0, Math.abs(anchor[0]! - b.at[0]) - b.half[0]), dz = Math.max(0, Math.abs(anchor[2]! - b.at[2]) - b.half[2]);
    const high = b.at[1] + b.half[1], d = Math.hypot(dx, dz) * 10 + Math.abs(high - (anchor[1]! - 0.55));
    if (d < best) (best = d), (top = high);
  }
  const out = [0, 0, 0];
  vehiclePoint(frame, [anchor[0]!, top, anchor[2]!], out);
  return out;
}
