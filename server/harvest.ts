// The server keeps only the nodes that were touched: the hits each has left and, once it is used up, the tick it grows back.
// That is saved per chunk, and clients are sent the used-up slots. Everything else about nodes comes from the map on both sides.
// A tree a blade cut is used up too. Its slot keeps the word of its cut, which is saved and sent with it.

import { QUALITY_MUL } from "../shared/sim/items.ts";
import { isAnky } from "./ankylo.ts";
import { keptClear } from "./keep-clear.ts";
import type { CreatureHarvestFacet, ItemDef, NodeDef } from "../shared/content/defs.ts";
import { stanceEye } from "../shared/sim/character.ts";
import { F_ALIVE } from "../shared/sim/entities.ts";
import { BitReader, BitWriter } from "../shared/net/codec.ts";
import { EVENT_HAND_PICK, EVENT_STRIKE, HARVEST_SEEN, NODES_CHANGES, S_EVENT, S_NODES, TOLD_CRUSHED, TOLD_CUT, TOLD_STANDS, TOLD_STUMP } from "../shared/net/protocol.ts";
import { Rng } from "../shared/rng.ts";
import { GAME_HOUR_TICKS } from "../shared/sim/lazy.ts";
import { leftAtPeriod } from "../shared/sim/breeding.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { CHUNK_SIZE, chunkCount, chunkCx, chunkCz, TICK_RATE } from "../shared/coords.ts";
import { CUT_HEIGHT_UNITS, CUT_LOW, CUT_STEP, cutHeight, cutSlopeX, cutSlopeZ, cutWord, handPickable, type NodeField, type NodeSpot, type NodeSource } from "../shared/world/nodes.ts";
import { HIT_NODE, castWorld, lookDirection, rayHit } from "../shared/world/ray.ts";
import { ROLE_FOUNDATION, ROLE_PILLAR } from "../shared/world/snap.ts";
import { Found } from "../shared/world/structures.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import { XP_HARVEST, type Progression } from "./progression.ts";
import type { Lists } from "./settings/lists.ts";
import type { Rules } from "./settings/rules.ts";
import type { EntityRecord, Records } from "./records.ts";
import { STAT_MELEE, statOf } from "./survival.ts";
import type { ServerWorld } from "./world.ts";
import { event } from "./events/bus.ts";
import { TreeClearance } from "./tree-clearance.ts";

/** The chunk blobs that hold used-up nodes. */
export const TAG_NODES = 2;
/** Metres from the eye, for picking with the use key. */
const REACH = 3.5;
/**
 * Metres. A node does not grow back while a survivor is this close, nor a foundation or a pillar, which is what the reference
 * game counts as built. It tries again after RETRY_TICKS. Counted from as far as its boxes reach from its middle, so a banyan
 * does not grow its outer trunks round someone standing among them.
 */
const CROWDED = 12;
const RETRY_TICKS = 30 * TICK_RATE;
/**
 * Chunks round a body's within which a client is told which nodes are used up, whatever its tier: the most a tier's near
 * field holds (ultra's 5, client/core/assets/tiers.ts) and one more, as a client's body crosses into a chunk before the
 * server's does.
 */
export const NODES_TOLD = 6;

const NODE_HARVESTED = 0, NODE_CRUSHED = 1, NODE_CUT = 2;
/** The changes of a chunk kept for the clients a few versions behind (S_NODES, the changes form). */
const CHANGES_KEPT = 16;

interface Touched {
  hits: number;
  /** Physical breakage clears the stump as well; harvesting retains the authored depleted form. */
  crushed: boolean;
  /** Tick it grows back, or 0 while it still stands. */
  respawnAt: number;
  /** The word of a tree a blade cut (cutWord), 0 otherwise. */
  cut: number;
}

/** A chunk's last changes, newest at `(n - 1) % CHANGES_KEPT`: the slot of each and the version it gave its chunk. */
interface Changes {
  slot: Uint8Array;
  version: Uint32Array;
  n: number;
}

const HARVEST = event("harvest");

/** What a node gives a worker who looks for one (Harvest.nearest): a tree's wood, a rock's stone, a bush's fiber, ore. */
export type Gathered = "wood" | "stone" | "fiber" | "metal";
const GIVES: Record<Gathered, number> = { wood: 1, stone: 2, fiber: 4, metal: 8 };

export class Harvest {
  readonly field: NodeField;
  /** Per chunk. Goes up by one for each slot there that is used up, cut, crushed or grows back. */
  readonly version: Uint32Array;
  /** Per chunk changed since this process began, its last changes. A save's load changes versions and adds none. */
  private readonly changes = new Map<number, Changes>();
  private readonly changedSlots = new Uint8Array(CHANGES_KEPT);
  /** Chunks to save. */
  readonly dirty = new Set<number>();
  readonly tag = TAG_NODES;
  hits = 0;
  /** Bytes of used-up slots sent, to every client. */
  told = 0;
  /** A node whose boxes reach `reach` from (x, z) grew back in a chunk that is loaded, so a body may now be inside it. */
  onGrown: ((x: number, z: number, reach: number) => void) | null = null;
  portion?: (rec: EntityRecord, node: number) => Map<number, number> | undefined;

  private readonly world: ServerWorld;
  private readonly game: GameServer;
  private readonly records: Records;
  private readonly items: Items;
  private readonly progression: Progression;
  private readonly deadlines: DeadlineHeap;
  private readonly touched = new Map<number, Touched>();
  rules: Rules | null = null;
  lists: Lists | null = null;
  private readonly rng: Rng;
  private readonly dir = [0, 0, 0];
  private readonly spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  private readonly per: number;
  private readonly found = new Found();
  private readonly clearance: TreeClearance;
  /** Its kind in the deadline heap. */
  private readonly deadline: number;

  constructor(world: ServerWorld, game: GameServer, records: Records, items: Items, progression: Progression, deadlines: DeadlineHeap, seed: number) {
    this.world = world; this.clearance = new TreeClearance(world);
    this.game = game;
    this.records = records;
    this.items = items;
    this.progression = progression;
    this.deadlines = deadlines;
    this.deadline = deadlines.kind("node", (a, stamp) => this.due(a, stamp));
    this.field = world.nodeField!;
    this.per = this.field.source.perChunk;
    // Send an explicit initial empty state too: an observer can then distinguish its first witnessed
    // break from depletion that predated joining, and must not replay old break sounds or particles.
    this.version = new Uint32Array(chunkCount(world.dims)).fill(1);
    this.rng = new Rng(seed);
    world.unloaded!.usedUp = (chunk, index) => this.regrowsAt(chunk, index) > 0;
    world.unloaded!.crushed = (chunk, index) => this.crushed(chunk, index);
    world.unloaded!.cut = (chunk, index) => this.cut(chunk, index);
  }

  private key(chunk: number, index: number): number {
    return chunk * 256 + index;
  }

  /** A focus entered (delta 1) or left (delta -1) the chunks within `radius` of `center`. */
  retain(center: number, radius: number, delta: number, source?: NodeSource): void {
    this.field.retain(
      center,
      radius,
      delta,
      (chunk, index) => (this.touched.get(this.key(chunk, index))?.respawnAt ?? 0) > 0,
      (chunk, index) => this.touched.get(this.key(chunk, index))?.hits ?? -1,
      (chunk, index) => this.crushed(chunk, index),
      source,
      (chunk, index) => this.cut(chunk, index),
    );
  }

  get goneCount(): number {
    let n = 0;
    for (const t of this.touched.values()) if (t.respawnAt > 0) n++;
    return n;
  }

  /** The node the body looks at within `reach` metres, as chunk * 256 + slot, or -1. */
  target(c: Client, reach = REACH): number {
    const ents = this.world.ents;
    const e = c.ent;
    const d = this.dir;
    lookDirection(c.heldYaw, c.heldPitch, d);
    const eye = stanceEye(this.world.reg.move[ents.kind[e]!]!, ents.stance[e]!);
    if (castWorld(this.world, ents.x[e]!, ents.y[e]! + eye, ents.z[e]!, d[0]!, d[1]!, d[2]!, reach) !== HIT_NODE) return -1;
    return Math.floor(rayHit.ref / 65536) * 256 + (rayHit.ref & 0xffff);
  }

  /** A swing can gather, rustle a plant, or miss a usable node. */
  struck(c: Client, chunk: number, index: number): boolean | "pick" {
    return this.hit(this.records.byPid.get(c.pid), chunk, index, false);
  }

  /** The use key picks its target or reports an exhausted plant that still has a visible form. */
  pick(c: Client): boolean | "empty" {
    const at = this.target(c);
    if (at < 0) return false;
    const chunk = at >> 8, index = at & 255, node = this.field.standing(chunk, index);
    if (!node) {
      const def = this.world.reg.defs[this.field.kindAt(chunk, index)];
      return def?.type === "node" && def.material === "plant" ? "empty" : false;
    }
    const t = rayHit.t, ents = this.world.ents, e = c.ent;
    const x = ents.x[e]! + this.dir[0]! * t, z = ents.z[e]! + this.dir[2]! * t;
    const y = ents.y[e]! + stanceEye(this.world.reg.move[ents.kind[e]!]!, ents.stance[e]!) + this.dir[1]! * t;
    if (this.hit(this.records.byPid.get(c.pid), chunk, index, true) !== true) return false;
    this.tellStrike(c, chunk, index, node, x, y, z, false, true);
    const def = this.world.reg.defs[node];
    if (def?.type === "node" && def.material === "plant" && this.field.standing(chunk, index)) {
      const w = this.game.begin(S_EVENT);
      w.u8(EVENT_HAND_PICK);
      w.u16(chunk);
      w.u8(index);
      for (const other of this.game.clients) {
        if (!other?.active || other.closed || other === c || other.ent < 0) continue;
        const body = other.body;
        if ((body.x - x) ** 2 + (body.y - y) ** 2 + (body.z - z) ** 2 <= HARVEST_SEEN ** 2) this.game.endOwn(other);
      }
    }
    return true;
  }

  tellStrike(c: Client, chunk: number, index: number, node: number, x: number, y: number, z: number, refused: boolean, picked: boolean): void {
    const hp = this.field.store.chunks[chunk]?.hp[index] ?? 0;
    const health = this.field.standing(chunk, index) ? Math.max(1, Math.min(255, Math.round(255 * hp / this.world.reg.nodeHits[node]!))) : 0;
    const w = this.game.begin(S_EVENT);
    w.u8(EVENT_STRIKE);
    w.u32(this.world.tick);
    w.varint(node);
    w.f32(x);
    w.f32(y);
    w.f32(z);
    w.u8(health);
    w.bool(refused);
    w.bool(picked);
    this.game.endOwn(c);
  }

  /** For load tests. Strikes or picks the node, whichever it takes. Play goes through a swing and `pick`. */
  strike(c: Client, chunk: number, index: number): boolean {
    const kind = this.field.standing(chunk, index);
    return kind !== 0 && this.hit(this.records.byPid.get(c.pid), chunk, index, handPickable((this.world.reg.defs[kind] as NodeDef).material)) === true;
  }

  /** Physical destruction uses the same depletion/save/regrowth feed, without items, XP or harvesting callbacks.
   * The map source also identifies an untouched tree in a chunk that no survivor has loaded. */
  breakTree(chunk: number, index: number): boolean {
    if (!Number.isInteger(chunk) || chunk < 0 || chunk >= this.version.length || !Number.isInteger(index) || index < 0 || index >= this.per) return false;
    const kind = this.field.kindAt(chunk, index), def = this.world.reg.defs[kind];
    if (def?.type !== "node" || def.material !== "wood") return false;
    const prior = this.touched.get(this.key(chunk, index));
    if (prior?.respawnAt) {
      this.field.source.at(chunk, index, this.spot);
      // A cut stump is crushed whether or not its kind leaves a short one.
      if (prior.crushed || (prior.cut === 0 && !this.field.forms.left[this.spot.form])) return false;
      prior.crushed = true; prior.cut = 0; this.field.set(chunk, index, false, true); this.dirty.add(chunk);
      this.changed(chunk, index); return true;
    }
    this.deplete(chunk, index, def, true); return true;
  }

  /**
   * A blade cut the tree in a slot on `word`'s plane (cutWord). It gives nothing. Returns the word kept, its height held
   * between CUT_LOW and the stem, or 0 if refused: no tree a blade cuts, a short stump, a crushed slot, a cut not CUT_STEP lower.
   */
  fell(chunk: number, index: number, word: number): number {
    if (!Number.isInteger(chunk) || chunk < 0 || chunk >= this.version.length || !Number.isInteger(index) || index < 0 || index >= this.per) return 0;
    if (!Number.isInteger(word) || word <= 0 || word > 0xffffff) return 0;
    const forms = this.field.forms, spot = this.spot;
    this.field.source.at(chunk, index, spot);
    const def = spot.kind === 0 ? undefined : this.world.reg.defs[spot.kind];
    if (def?.type !== "node" || def.material !== "wood" || forms.cutSteps[spot.form] === 0) return 0;
    // The stem in the word's own units, rounded down, so the height kept is never above it.
    const stem = Math.floor(forms.stem[spot.form]! * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS;
    const height = Math.min(stem, Math.max(CUT_LOW, cutHeight(word)));
    const kept = cutWord(height, cutSlopeX(word), cutSlopeZ(word));
    const prior = this.touched.get(this.key(chunk, index));
    if (prior?.respawnAt) {
      if (prior.crushed || prior.cut === 0 || cutHeight(kept) > cutHeight(prior.cut) - CUT_STEP) return 0;
      prior.cut = kept;
      this.dirty.add(chunk);
      this.field.set(chunk, index, false, false, kept);
      this.changed(chunk, index);
      return kept;
    }
    this.deplete(chunk, index, def, false, kept);
    return kept;
  }

  /**
   * An authoritative creature attack met this node. Combat owns reach, obstruction and once-per-action node dedup;
   * this method owns eligibility, yields and depletion.
   * Damage is depletion units at 100% melee, not combat health points; power multiplies non-flat resource rolls.
   */
  creature(rec: EntityRecord, chunk: number, index: number, profile: CreatureHarvestFacet, fuel?: number): boolean {
    const { reg, ents } = this.world;
    const def = reg.defs[rec.kind];
    const e = this.records.entOf.get(rec.pid);
    if (rec.dead || rec.out || rec.team === 0 || this.records.byPid.get(rec.pid) !== rec || e === undefined || (ents.flags[e]! & F_ALIVE) === 0 || def?.type !== "species" || def.class !== "creature") return false;
    if (!Number.isInteger(chunk) || chunk < 0 || chunk >= this.version.length || !Number.isInteger(index) || index < 0 || index >= this.per) return false;
    const kind = this.field.standing(chunk, index);
    if (kind === 0 || !this.field.store.chunks[chunk]) return false;
    const node = reg.defs[kind] as NodeDef;
    if (!node.material || !profile.materials.includes(node.material) || !(profile.damage > 0) || !Number.isFinite(profile.damage) || !(profile.power >= 0) || !Number.isFinite(profile.power)) return false;
    const shatter = node.material === "stone" && isAnky(def.id) && (this.rules?.on("AnkylosaurusOneHitRocks") ?? true);
    const force = shatter ? this.field.store.chunks[chunk]!.hp[index]! : profile.damage * statOf(reg, rec, STAT_MELEE, 1) * (this.rules?.num("DinoHarvestingDamageMultiplier") ?? 1);
    return this.gather(rec, chunk, index, profile.power, force, -1, profile, fuel);
  }

  /** A mounted browser shares the same node, loot and regrowth state as a survivor picking the bush. */
  browse(mount: EntityRecord, chunk: number, index: number): boolean {
    return this.hit(mount, chunk, index, true) === true;
  }

  /** A body no client runs (one of Cast's people) works a node: picks it if it is a bush, else strikes it with what it holds. */
  strikeAs(rec: EntityRecord, chunk: number, index: number): boolean {
    const kind = this.field.standing(chunk, index);
    return kind !== 0 && this.hit(rec, chunk, index, handPickable((this.world.reg.defs[kind] as NodeDef).material)) === true;
  }

  /** Per content index, what a node of it gives: GIVES_ bits. */
  private gives: Uint8Array | null = null;

  private givers(): Uint8Array {
    if (this.gives) return this.gives;
    const { defs } = this.world.reg, gives = this.gives = new Uint8Array(defs.length);
    for (let k = 0; k < defs.length; k++) {
      const def = defs[k];
      if (def?.type !== "node") continue;
      const ore = def.yields.some((y) => y.item === "core:ore" && y.min >= 1);
      gives[k] = def.material === "wood" ? GIVES.wood : def.material === "stone" ? GIVES.stone | (ore ? GIVES.metal : 0) : def.material === "plant" && def.yields.some((y) => y.item === "core:fiber" && y.max > 0) ? GIVES.fiber : 0;
    }
    return gives;
  }

  /** Whether a worker who looks for `what` works a node of this kind (nearest). */
  serves(kind: number, what: Gathered): boolean {
    return (this.givers()[kind]! & GIVES[what]) !== 0;
  }

  /**
   * The nearest standing node within r metres of (x, z) that gives `what` and that `skip` does not pass over, as
   * chunk * 256 + slot, or -1. Only chunks a survivor holds have standing nodes. Looks at 2r / 64 + 2 chunks a side at most.
   */
  nearest(x: number, z: number, r: number, what: Gathered, skip?: (key: number) => boolean): number {
    const dims = this.world.dims, forms = this.field.forms, bit = GIVES[what], gives = this.givers();
    let best = -1, bestD = r * r;
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE)), hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) {
      for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
        const chunk = cz * dims.chunksX + cx, t = this.field.store.chunks[chunk];
        if (!t) continue;
        for (let k = 0; k < t.high; k++) {
          const form = t.kind[k]!;
          if (form === 0 || forms.depleted[form] === 1 || (gives[forms.kind[form]!]! & bit) === 0) continue;
          const d = (t.x[k]! - x) ** 2 + (t.z[k]! - z) ** 2;
          if (d < bestD && !skip?.(chunk * 256 + k)) (best = chunk * 256 + k), (bestD = d);
        }
      }
    }
    return best;
  }

  private hit(rec: EntityRecord | undefined, chunk: number, index: number, byHand: boolean): boolean | "pick" {
    const world = this.world;
    const reg = world.reg;
    const table = this.field.store.chunks[chunk];
    // What is left of a used-up node stands in its slot, and gives nothing.
    const kind = this.field.standing(chunk, index);
    if (!table || kind === 0 || !rec) return false;
    const def = reg.defs[kind] as NodeDef;
    if (byHand && !handPickable(def.material) || !byHand && def.material === undefined) return false;

    let power = 1;
    let toolSlot = -1;
    const inv = this.items.inv(rec);
    const held = inv.hotbar >= 0 && rec.held >= 0 ? inv.hotbar + rec.held : -1;
    if (!byHand && held >= 0 && inv.item[held] !== 0 && inv.dur[held]! > 0) {
      const tool = (reg.defs[inv.item[held]!] as ItemDef).tool;
      const saw = reg.ids[inv.item[held]!] === "core:tek_chainsaw";
      if (saw && (def.material !== "wood" || !this.items.cut(rec, held))) return false;
      if (tool && tool.on === def.material) {
        power = tool.power * (saw ? QUALITY_MUL[inv.quality[held]!] ?? 1 : 1);
        toolSlot = held;
      }
    }
    const rules = this.rules;
    if (!byHand && def.material === "plant" && toolSlot < 0) return "pick";
    const force = byHand || !rules ? 1 : rules.num("PlayerHarvestingDamageMultiplier");
    return this.gather(rec, chunk, index, power, force, toolSlot);
  }

  /** Shared human/creature yield, XP, depletion and respawn accounting. A creature has no held tool to wear. */
  private gather(rec: EntityRecord, chunk: number, index: number, power: number, force: number, toolSlot: number, profile?: CreatureHarvestFacet, fuel?: number): boolean {
    const world = this.world, reg = world.reg, rules = this.rules;
    const table = this.field.store.chunks[chunk]!;
    const def = reg.defs[this.field.standing(chunk, index)] as NodeDef;
    // A fractional multiplier lands its extra blow by chance, so 0.5 is one blow in two swings.
    const part = force - Math.floor(force);
    let blows = Math.floor(force) + (part > 0 && this.rng.float() < part ? 1 : 0);
    if (blows > table.hp[index]!) blows = table.hp[index]!;
    if (fuel !== undefined && !(blows > 0)) return false;
    if (toolSlot >= 0) this.items.wear(rec, toolSlot, 1);
    if (blows === 0) return true;
    const amount = rules ? rules.num("HarvestAmountMultiplier") : 1;
    const each = this.lists?.multipliers("HarvestResourceItemAmountClassMultipliers");
    const portion = !profile && this.portion?.(rec, this.key(chunk, index));
    for (const y of def.yields) {
      if (y.tool && toolSlot < 0 && !profile) continue;
      const item = reg.index.get(y.item)!;
      let n = 0;
      for (let b = 0; b < blows; b++) n += (y.min + this.rng.int(y.max - y.min + 1)) * (y.flat ? 1 : power);
      n = Math.round(n * amount * (each?.get(item) ?? 1) * (profile?.yields?.find((entry) => entry.item === y.item)?.mult ?? 1));
      if (n <= 0) continue;
      // The first approved drop pays for the whole pulse, even when a module vetoes earlier drops.
      const cap = portion ? portion.get(item) : undefined;
      const { got, bagged } = this.items.harvest(rec, item, n, fuel, cap);
      if (portion && cap !== undefined) portion.set(item, cap - got);
      if (got + bagged === 0) continue;
      fuel = undefined;
      this.items.bus.after(HARVEST, { pid: rec.pid, node: def.id, item: y.item, n: got + bagged });
    }
    if (fuel !== undefined) return false;
    this.progression.addXp(rec, def.xp * blows, XP_HARVEST);
    this.hits++;

    const left = table.hp[index]! - blows;
    const k = this.key(chunk, index);
    this.dirty.add(chunk);
    if (left > 0) {
      table.hp[index] = left;
      this.touched.set(k, { hits: left, respawnAt: 0, crushed: false, cut: 0 });
      return true;
    }
    this.deplete(chunk, index, def);
    return true;
  }

  private deplete(chunk: number, index: number, def: NodeDef, crushed = false, cut = 0): void {
    const k = this.key(chunk, index);
    const respawnAt = this.world.tick + Math.max(1, Math.round(def.respawnHours * GAME_HOUR_TICKS * (this.rules ? this.rules.num("ResourcesRespawnPeriodMultiplier") : 1)));
    this.touched.set(k, { hits: 0, respawnAt, crushed, cut });
    this.dirty.add(chunk);
    this.field.set(chunk, index, false, crushed, cut);
    this.changed(chunk, index);
    this.deadlines.push(respawnAt, this.deadline, k, respawnAt);
  }

  /** A slot of a chunk changed: the chunk's version goes up by one, and the change is kept for the clients a few behind. */
  private changed(chunk: number, index: number): void {
    const version = (this.version[chunk] = this.version[chunk]! + 1);
    let kept = this.changes.get(chunk);
    if (!kept) this.changes.set(chunk, (kept = { slot: new Uint8Array(CHANGES_KEPT), version: new Uint32Array(CHANGES_KEPT), n: 0 }));
    const at = kept.n++ % CHANGES_KEPT;
    kept.slot[at] = index;
    kept.version[at] = version;
  }

  /** A deadline of its kind came due. */
  due(key: number, stamp: number): void {
    const t = this.touched.get(key);
    if (!t || t.respawnAt !== stamp) return;
    const chunk = key >> 8;
    const index = key & 255;
    this.field.source.at(chunk, index, this.spot);
    const reach = this.field.store.spread[this.spot.form]!;
    // A cut tree waits as a harvested one does, and as a crushed one for whatever stands where its top was.
    if ((!t.crushed && this.held(this.spot.x, this.spot.z, reach)) || keptClear(this.world, this.spot.x, this.spot.z, reach) || this.clearance.blocked(this.spot, t.crushed || t.cut !== 0)) {
      t.respawnAt = this.world.tick + RETRY_TICKS;
      this.deadlines.push(t.respawnAt, this.deadline, key, t.respawnAt);
      this.dirty.add(chunk);
      return;
    }
    this.touched.delete(key);
    this.field.set(chunk, index, true);
    this.changed(chunk, index);
    this.dirty.add(chunk);
    if (this.field.isLoaded(chunk)) this.onGrown?.(this.spot.x, this.spot.z, this.field.store.spread[this.spot.form]!);
  }

  /** Whether a survivor, or a foundation or pillar built there, keeps a node at (x, z) whose boxes reach `reach` from it from growing back. */
  held(x: number, z: number, reach: number): boolean {
    const rules = this.rules;
    const ents = this.world.ents;
    const near = CROWDED * (rules ? rules.num("ResourceNoReplenishRadiusPlayers") : 1) + reach;
    for (const c of this.game.clients) {
      if (!c?.active || c.ent < 0) continue;
      const dx = ents.x[c.ent]! - x;
      const dz = ents.z[c.ent]! - z;
      if (dx * dx + dz * dz < near * near) return true;
    }
    // A free-standing thing (a box, a fire, a bed) does not count, nor a wall or a ceiling by itself.
    const built = CROWDED * (rules ? rules.num("ResourceNoReplenishRadiusStructures") * rules.num("StructurePreventResourceRadiusMultiplier") : 1) + reach;
    const structs = this.world.structs;
    const role = this.world.reg.role;
    const n = structs.query(x - built, z - built, x + built, z + built, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!;
      const t = structs.chunks[Math.floor(ref / 65536)]!;
      const slot = ref & 0xffff;
      const r = role[t.kind[slot]!];
      if (r !== ROLE_FOUNDATION && r !== ROLE_PILLAR) continue;
      const dx = t.x[slot]! - x;
      const dz = t.z[slot]! - z;
      if (dx * dx + dz * dz < built * built) return true;
    }
    return false;
  }

  /** Marks every chunk with a touched node for saving. */
  all(): void {
    for (const key of this.touched.keys()) this.dirty.add(Math.floor(key / 256));
  }

  /**
   * A chunk's touched nodes for saving, or null if it has none. Layout: count, then slot, remaining hits (or depletion mode)
   * and respawnAt, and after a cut tree's its word in 24 bits.
   */
  encode(chunk: number): Uint8Array | null {
    const slots: number[] = [];
    for (let i = 0; i < this.per; i++) if (this.touched.has(this.key(chunk, i))) slots.push(i);
    if (slots.length === 0) return null;
    const w = new BitWriter(8 + slots.length * 15);
    w.varint(slots.length);
    for (const i of slots) {
      const t = this.touched.get(this.key(chunk, i))!;
      const cut = t.respawnAt > 0 && !t.crushed && t.cut !== 0;
      w.u8(i);
      // While depleted this field stores the depletion mode; living rows keep remaining hits.
      w.varint(t.respawnAt > 0 ? (cut ? NODE_CUT : t.crushed ? NODE_CRUSHED : NODE_HARVESTED) : t.hits);
      w.uint53(t.respawnAt);
      if (cut) w.bits(t.cut, 24);
    }
    return w.bytes().slice();
  }

  /** 0 for a node that is not used up. */
  regrowsAt(chunk: number, index: number): number {
    return this.touched.get(this.key(chunk, index))?.respawnAt ?? 0;
  }

  crushed(chunk: number, index: number): boolean {
    return this.touched.get(this.key(chunk, index))?.crushed ?? false;
  }

  /** The word of the cut tree in a slot (cutWord), or 0. */
  cut(chunk: number, index: number): number {
    return this.touched.get(this.key(chunk, index))?.cut ?? 0;
  }

  /** The respawn multiplier was `was` when these nodes were used up. Rescales the time each has left to the current rule. */
  retime(was: number): void {
    const is = this.rules ? this.rules.num("ResourcesRespawnPeriodMultiplier") : 1;
    const tick = this.world.tick;
    if (was === is || !(was > 0)) return;
    for (const [key, t] of this.touched) {
      if (t.respawnAt <= tick) continue;
      t.respawnAt = tick + leftAtPeriod(t.respawnAt - tick, was, is);
      this.deadlines.push(t.respawnAt, this.deadline, key, t.respawnAt);
      this.dirty.add(Math.floor(key / 256));
    }
  }

  decode(chunk: number, data: Uint8Array): void {
    const r = new BitReader(data);
    for (let n = r.varint(); n > 0 && !r.overflow; n--) {
      const index = r.u8();
      const value = r.varint();
      const respawnAt = r.uint53();
      if (respawnAt > 0 && value !== NODE_HARVESTED && value !== NODE_CRUSHED && value !== NODE_CUT) throw new Error("invalid saved node depletion mode");
      const crushed = respawnAt > 0 && value === NODE_CRUSHED, hits = respawnAt > 0 ? 0 : value;
      const cut = respawnAt > 0 && value === NODE_CUT ? r.bits(24) : 0;
      if (r.overflow) return;
      this.touched.set(this.key(chunk, index), { hits, respawnAt, crushed, cut });
      if (respawnAt > 0) {
        this.version[chunk] = this.version[chunk]! + 1;
        this.deadlines.push(respawnAt, this.deadline, this.key(chunk, index), respawnAt);
      }
    }
  }

  /**
   * Sends each chunk within NODES_TOLD whose version the client does not have: the slots changed since the version it
   * has, where the changes kept reach back that far, else every used-up slot.
   */
  sync(c: Client): void {
    const radius = NODES_TOLD;
    const dims = this.world.dims;
    const focus = this.game.replication.cameraChunk?.(c) ?? c.chunk;
    const cx = chunkCx(dims, focus);
    const cz = chunkCz(dims, focus);
    for (let z = Math.max(0, cz - radius); z <= Math.min(dims.chunksZ - 1, cz + radius); z++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(dims.chunksX - 1, cx + radius); x++) {
        const chunk = z * dims.chunksX + x;
        const version = this.version[chunk]!, known = c.nodesKnown[chunk]!;
        if (version === known) continue;
        const w = this.game.begin(S_NODES);
        w.u16(chunk);
        w.u32(version);
        // A client told nothing of the chunk holds no list to change.
        const changed = known === 0 ? 0 : this.changedSince(chunk, known);
        if (changed > 0) {
          w.u16(NODES_CHANGES | changed);
          for (let k = 0; k < changed; k++) this.tell(w, chunk, this.changedSlots[k]!);
        } else {
          // A chunk holds up to 256 nodes, and all of them may be used up, so the count takes more than a byte.
          const at = w.pos;
          w.u16(0);
          let n = 0;
          for (let i = 0; i < this.per; i++) {
            if ((this.touched.get(this.key(chunk, i))?.respawnAt ?? 0) === 0) continue;
            this.tell(w, chunk, i);
            n++;
          }
          const end = w.pos;
          w.pos = at;
          w.u16(n);
          w.pos = end;
        }
        this.told += w.byteLength;
        this.game.endOwn(c);
        c.nodesKnown[chunk] = version;
      }
    }
  }

  /** Writes a slot as S_NODES carries it: the slot, its state now and a cut tree's word. */
  private tell(w: BitWriter, chunk: number, index: number): void {
    const t = this.touched.get(this.key(chunk, index));
    const state = !t || t.respawnAt === 0 ? TOLD_STANDS : t.crushed ? TOLD_CRUSHED : t.cut !== 0 ? TOLD_CUT : TOLD_STUMP;
    w.u8(index);
    w.bits(state, 2);
    if (state === TOLD_CUT) w.bits(t!.cut, 24);
  }

  /**
   * Fills `changedSlots` with the slots of a chunk changed since its version `known`, each once and the oldest change
   * first, and returns how many. 0 where the changes kept do not reach back to it: the client needs the whole list.
   */
  private changedSince(chunk: number, known: number): number {
    const version = this.version[chunk]!, behind = version - known, kept = this.changes.get(chunk);
    if (!kept || behind < 1 || behind > CHANGES_KEPT || behind > kept.n) return 0;
    const slots = this.changedSlots;
    let n = 0;
    for (let back = behind - 1; back >= 0; back--) {
      const at = (kept.n - 1 - back) % CHANGES_KEPT, slot = kept.slot[at]!;
      // A version no change kept gave is one a save's load gave.
      if (kept.version[at] !== version - back) return 0;
      let seen = 0;
      while (seen < n && slots[seen] !== slot) seen++;
      if (seen === n) slots[n++] = slot;
    }
    return n;
  }
}
