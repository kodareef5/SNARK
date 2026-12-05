// The ion cannon of a linked uplink (planning/workstreams/uplink.md). A survivor seated at a desk in their tribe's signal
// asks for a strike on the map (CMD_ION). UplinkIonCannonRange measures from the firing dish. Zero allows the whole map.
// The dish burns ion charges from its slots (UplinkIonCannonChargesPerStrike, one by default) and keeps the cost and wait.
// A column of light warns everyone within UplinkIonCannonWarnReach and every sky eye over the target for the warning's
// seconds. A beam comes down from above the map and meets the first thing over the place. A Tek shield that stops what
// comes in takes it whole. Else it goes off on the roof, ground or water it meets, as a blast whose source is the caller.
// UplinkIonCannonNamesCaller lets the warning and death notes name the caller's tribe. A restart, the dish or the desk
// breaking, or the caller leaving the tribe during the warning calls it off and gives the charges and the wait back.
// The uplink module rules who may fire and fills the numbers (`uplink.ion`).

import { TICK_RATE } from "../shared/coords.ts";
import type { BitReader } from "../shared/net/codec.ts";
import { writeAnswer, writeOff, writeStrike, writeWarn } from "../shared/net/ion.ts";
import { madeBy } from "../shared/net/made.ts";
import { CMD_ION, RESULT_BUSY, RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, RESULT_SHORT, SESSION_ALIVE, S_ION, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { MADE_UNKNOWN, SURFACE_BUILT, SURFACE_GROUND, SURFACE_WATER } from "../shared/net/rockets.ts";
import { DMG_ENERGY, DMG_EXPLOSIVE } from "../shared/sim/damage.ts";
import { FIELD_STOP_IN } from "../shared/sim/field-flags.ts";
import { WET_SKIN } from "../shared/sim/fields.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, rayHit } from "../shared/world/ray.ts";
import { Found } from "../shared/world/structures.ts";
import type { EventData } from "./api/module.ts";
import type { Combat, Source } from "./combat.ts";
import type { Coverage } from "./coverage.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { moved, saved } from "./saved.ts";
import type { ServerWorld } from "./world.ts";

/** What the module answers where it says nothing: its rows' defaults. Seconds, metres and points. */
export const ION_COOLDOWN = 3600;
export const ION_WARNING = 12;
export const ION_RADIUS = 10;
export const ION_DAMAGE = 15000;
/** The item a strike burns from its dish. */
export const ION_CHARGE = "core:ion_charge";
/** Ticks between looks for someone come near during a warning, who is then told of it. */
const RETELL_TICKS = TICK_RATE;
/** Strikes that land in one tick; the rest due then land in the ticks after, in the order fired. */
export const ION_LANDS_PER_TICK = 2;
/** Metres over the highest thing at the place the world's ray starts, and over the ground the shells' ray starts. */
const OVER = 2;
const SHELL_TOP = 2000;
/** Metres over the place a sky eye is asked about the column: clear of the roof it stands on. */
const EYE_UP = 1;

/**
 * A dish's ion wait and its strike in warning, kept on the dish's record: the tick it may fire again; and while a strike
 * is coming, the tick it lands, the place, the caller's pid and the wait before it, so a restart gives both back.
 */
export const ION_WAIT = part(() => ({ ready: 0, until: 0, x: 0, z: 0, by: 0, was: 0, charges: 1 }));

saved({
  name: "ion",
  has: (rec) => {
    const p = rec.part(ION_WAIT);
    return !!p && (p.ready > 0 || p.until > 0);
  },
  write(rec, w) {
    const p = rec.part(ION_WAIT)!;
    w.u32(p.ready);
    w.u32(p.until);
    if (p.until === 0) return;
    w.f32(p.x);
    w.f32(p.z);
    w.uint53(p.by);
    w.u32(p.was);
    w.u8(p.charges);
  },
  read(rec, r) {
    const p = rec.own(ION_WAIT);
    p.ready = r.u32();
    p.until = r.u32();
    if (p.until === 0) return;
    p.x = r.f32();
    p.z = r.f32();
    p.by = r.uint53();
    p.was = r.u32();
    p.charges = r.remainingBits >= 8 ? r.u8() : 1;
  },
  rebase(rec, delta) {
    const p = rec.part(ION_WAIT);
    if (!p) return;
    p.ready = moved(p.ready, delta);
    p.until = moved(p.until, delta);
    p.was = moved(p.was, delta);
  },
});

/** A dish as the strike needs it: its record, tribe and place, or null once it is gone. */
export interface IonDish {
  readonly rec: EntityRecord;
  readonly team: number;
  readonly x: number;
  readonly z: number;
  readonly name: string;
}

export interface IonContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly coverage: Coverage;
  readonly items: Items;
  readonly combat: Combat;
  /** The dish of a device id, or null. */
  dish(id: number): IonDish | null;
  /** Every dish standing, for the strikes a load finds in warning. */
  dishes(): Iterable<number>;
  /** Tells those near of a blast, as a round's is told (Projectiles.boom). */
  boom(x: number, y: number, z: number, radius: number, by: string | null, item: number, surface: number, made: number, nx: number, ny: number, nz: number): void;
  /** Whether a down or unconscious body is `e`. */
  isDown(e: number): boolean;
  /** Writes a line to a tribe's log. */
  log(team: number, text: string): void;
  tribeName(team: number): string;
}

/** What the module said, or its defaults. */
interface Grant {
  cooldown: number;
  warning: number;
  radius: number;
  damage: number;
  warnReach: number;
  range: number;
  charges: number;
  structureDamage: number;
  shieldDamage: number;
  namesCaller: boolean;
  admin: boolean;
}

type IonImpact = Pick<Source, "structureDamage" | "shieldDamage" | "deathName">;

/** A strike in warning. */
interface Pending {
  readonly id: number;
  readonly dish: number;
  /** The caller's pid and tribe as it fired, and the desk it sat at, with that desk's kind. */
  readonly by: number;
  readonly team: number;
  readonly desk: number;
  readonly deskKind: number;
  readonly x: number;
  readonly z: number;
  /** Where the beam meets the world as the warning began. */
  y: number;
  readonly from: number;
  readonly until: number;
  readonly radius: number;
  readonly damage: number;
  readonly impact: IonImpact;
  readonly warnReach: number;
  readonly charges: number;
  /** The dish's ready tick it set, and the one before, given back if it is called off. */
  readonly ready: number;
  readonly was: number;
  readonly admin: boolean;
  /** Who was told of it, by connection. */
  readonly told: Set<Client>;
  toldAt: number;
}

/** Where a beam met the world: the place, the way out of the face, what it met and what that is made of; or a shell's row. */
export interface IonMeet {
  y: number;
  nx: number;
  ny: number;
  nz: number;
  surface: number;
  made: number;
  /** The shell's row in the fields' table, or -1 where none stopped it. */
  shell: number;
}

export class Ion {
  /** Strikes fired, landed, landed on a shell, and called off: for the tests and the bench. */
  readonly stats = { fired: 0, landed: 0, shielded: 0, off: 0 };
  /** The desk a session's survivor sits at, a structure's ref, or -1 (server/rest.ts seatedAt); the host sets it. */
  operating: (c: Client) => number = () => -1;
  private readonly ctx: IonContext;
  private readonly pending = new Map<number, Pending>();
  /** Dishes a load found with a strike in warning, given back on the next step. */
  private readonly found = new Set<number>();
  private readonly charge: number;
  private readonly madeOf: Uint8Array;
  private serial = 0;
  /** Where the last beam met the world. */
  readonly meet: IonMeet = { y: 0, nx: 0, ny: 1, nz: 0, surface: SURFACE_GROUND, made: MADE_UNKNOWN, shell: -1 };
  private readonly built: { hf: ServerWorld["hf"]; structs: ServerWorld["structs"] };

  constructor(ctx: IonContext) {
    this.ctx = ctx;
    const reg = ctx.world.reg;
    this.charge = reg.index.get(ION_CHARGE) ?? 0;
    this.madeOf = Uint8Array.from(reg.defs, (d) => (d?.type === "structure" ? madeBy(d.material) : MADE_UNKNOWN));
    this.built = { hf: ctx.world.hf, structs: ctx.world.structs };
    ctx.game.handle(CMD_ION, (c, r) => this.command(c, r));
    ctx.combat.onHarm.on((victim, points) => {
      if (this.harmed && points > 0 && victim.team !== 0 && !ctx.world.trust.sameTribe(victim.team, this.striker)) this.harmed.add(victim.team);
    });
    for (const id of ctx.dishes()) this.loaded(id);
  }

  /** Strikes in warning now. */
  get warning(): number {
    return this.pending.size;
  }

  /** The tick dish `id` may fire again, 0 for now. */
  readyOf(id: number): number {
    return this.ctx.dish(id)?.rec.part(ION_WAIT)?.ready ?? 0;
  }

  /** A dish came: one a load found with a strike in warning is given back. */
  loaded(id: number): void {
    if (this.pending.has(id)) return;
    if ((this.ctx.dish(id)?.rec.part(ION_WAIT)?.until ?? 0) > 0) this.found.add(id);
  }

  /** CMD_ION. Never throws: what cannot be read or done is a result. */
  private command(c: Client, r: BitReader): number {
    const dish = r.uint53(), x = r.f32(), z = r.f32();
    if (r.overflow) return RESULT_INVALID;
    return this.fire(c, dish, x, z);
  }

  /** Calls a strike on (x, z) from dish `id` (0 for the one serving the desk) for `c`: a RESULT_ code, which the asker is also told. */
  fire(c: Client, id: number, x: number, z: number): number {
    const { world, records, coverage, items } = this.ctx;
    const hf = world.hf;
    if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x >= hf.sizeX || z >= hf.sizeZ) return this.answer(c, id, RESULT_INVALID, "That place is not on the map.", 0);
    const rec = records.byPid.get(c.pid);
    if (!rec || !this.alive(c, rec)) return this.answer(c, id, RESULT_DENIED, "Only a living survivor calls a strike.", 0);
    const desk = this.operating(c);
    const at = desk >= 0 ? this.deskAt(desk) : null;
    if (!at) return this.answer(c, id, RESULT_DENIED, "Sit at a desk to call a strike.", 0);
    const serving = rec.team === 0 ? 0 : coverage.linkOf(rec.team, at.x, at.z);
    if (serving === 0) return this.answer(c, id, RESULT_FAR, "The desk has no signal.", 0);
    if (id === 0) id = serving;
    const dish = this.ctx.dish(id);
    if (!dish || !world.trust.sameTribe(rec.team, dish.team)) return this.answer(c, id, RESULT_DENIED, "That uplink is not your tribe's.", 0);
    if (!coverage.linked(id)) return this.answer(c, id, RESULT_FAR, "That uplink gives no signal.");
    const data: EventData = { pid: c.pid, device: id, team: rec.team, x, z };
    const why = coverage.ask("ion", data);
    if (why !== "") return this.answer(c, id, RESULT_DENIED, why);
    const g = this.grant(data);
    if (g.range > 0 && Math.hypot(x - dish.x, z - dish.z) > g.range) return this.answer(c, id, RESULT_FAR, "That place is beyond the uplink's strike range.");
    if (this.pending.has(id)) return this.answer(c, id, RESULT_BUSY, "That uplink's strike is on its way.");
    const tick = world.tick;
    const wait = dish.rec.own(ION_WAIT);
    if (!g.admin && wait.ready > tick) return this.answer(c, id, RESULT_COOLDOWN, "That uplink fired lately.");
    if (this.charge === 0 || !items.burnItem(dish.rec, this.charge, g.charges)) return this.answer(c, id, RESULT_SHORT, g.charges === 1 ? "That uplink holds no ion charge." : `That uplink needs ${g.charges} ion charges.`);
    const was = wait.ready;
    const ready = g.admin ? was : Math.max(1, tick + Math.round(g.cooldown * TICK_RATE));
    const until = tick + Math.max(1, Math.round(g.warning * TICK_RATE));
    Object.assign(wait, { ready, until, x, z, by: c.pid, was, charges: g.charges });
    records.dirty.add(dish.rec.pid);
    const meet = this.find(x, z, rec);
    const p: Pending = {
      id: (this.serial = (this.serial + 1) & 0xffff), dish: id, by: c.pid, team: rec.team, desk, deskKind: this.deskKind(desk), x, z, y: meet.y, from: tick, until,
      radius: g.radius, damage: g.damage, ready, was, admin: g.admin, told: new Set(), toldAt: tick,
      impact: { structureDamage: g.structureDamage, shieldDamage: g.shieldDamage, deathName: g.namesCaller ? this.ctx.tribeName(rec.team) : "" },
      warnReach: g.warnReach, charges: g.charges,
    };
    this.pending.set(id, p);
    this.stats.fired++;
    this.answer(c, id, RESULT_OK, "", ready);
    this.tellWarn(p, true);
    this.ctx.log(rec.team, `${rec.name || "A survivor"} called an ion strike from ${dish.name || "a tek uplink"} on ${Math.round(x)}, ${Math.round(z)}.`);
    return RESULT_OK;
  }

  /** Each tick: strikes in warning are looked at, called off, or land. Nothing while none is. */
  step(): void {
    if (this.found.size > 0) this.giveBackFound();
    if (this.pending.size === 0) return;
    const tick = this.ctx.world.tick;
    let lands = 0;
    for (const p of [...this.pending.values()]) {
      const why = this.calledOff(p);
      if (why !== "") this.off(p, why);
      else if (tick >= p.until && lands < ION_LANDS_PER_TICK) {
        lands++;
        this.land(p);
      }
      else if (tick - p.toldAt >= RETELL_TICKS) {
        p.toldAt = tick;
        this.tellWarn(p);
      }
    }
  }

  /** Why strike `p` may not land, or "". */
  private calledOff(p: Pending): string {
    const { records, world } = this.ctx;
    const dish = this.ctx.dish(p.dish);
    if (!dish) return "its uplink was broken";
    if (this.deskKind(p.desk) !== p.deskKind) return "its desk was broken";
    const rec = records.byPid.get(p.by);
    if (!rec || !world.trust.sameTribe(rec.team, dish.team)) return "its caller left the tribe";
    return "";
  }

  /** Strike `p` comes down: on the first shell over the place that stops it, else as a blast where the beam meets the world. */
  private land(p: Pending): void {
    const { world, records, game } = this.ctx;
    this.pending.delete(p.dish);
    const by = records.byPid.get(p.by)!;
    this.clear(p);
    const struck = this.landAt(by, p.x, p.z, p.radius, p.damage, p.impact);
    const m = this.meet;
    // Those told of its warning, and any near now, are told it fell.
    const to = this.audience(p.x, m.y, p.z, p.warnReach, p.told);
    const w = game.begin(S_ION);
    writeStrike(w, p.id, p.x, m.y, p.z, world.tick, p.radius, m.shell >= 0);
    for (const k of to) game.endOwn(k);
    for (const team of struck) this.ctx.log(team, `An enemy ion strike hit ${Math.round(p.x)}, ${Math.round(p.z)}.`);
  }

  /** A strike of `by`'s comes down on (x, z) now, as a landing does: where it meets is `meet`. Returns the tribes it harmed. */
  landAt(by: EntityRecord, x: number, z: number, radius: number, damage: number, impact?: IonImpact): Set<number> {
    const m = this.find(x, z, by);
    const src = this.source(by, x, z, damage);
    if (impact) Object.assign(src, impact);
    const struck = this.strike(src, x, m.y, z, radius, m, by);
    this.stats.landed++;
    if (m.shell >= 0) this.stats.shielded++;
    return struck;
  }

  /**
   * One strike of `src` at (x, y, z) as `m` found it: a shell takes it whole; else a blast of `radius`, told as a blast.
   * Returns the tribes other than the caller's whose pieces or bodies it harmed. The bench calls it as a landing does.
   */
  strike(src: Source, x: number, y: number, z: number, radius: number, m: IonMeet, by: EntityRecord): Set<number> {
    const { world, combat } = this.ctx;
    const harmed = new Set<number>();
    // Nobody near sees who called it: the blast is told with no name.
    if (m.shell >= 0) {
      // A shell the rules spare from the caller (another tribe's, on PvE) stops the beam and takes nothing.
      if (combat.harms(src.by, combat.fields.table.owner[m.shell]!, src.type)) combat.strikeField(m.shell, src, 1, true, x, y, z);
      this.ctx.boom(x, y, z, radius, null, this.charge, SURFACE_BUILT, MADE_UNKNOWN, 0, 1, 0);
      return harmed;
    }
    this.ctx.boom(x, y, z, radius, null, this.charge, m.surface, m.made, m.nx, m.ny, m.nz);
    // Whose pieces stand within reach, and how they stood, to tell the tribes it harmed.
    const structs = world.structs, trust = world.trust, found = this.inReach;
    const n = structs.query(x - radius, z - radius, x + radius, z + radius, found, y - radius, y + radius);
    if (this.hpBefore.length < n) [this.hpBefore, this.teamBefore] = [new Float32Array(n * 2), new Float64Array(n * 2)];
    for (let k = 0; k < n; k++) {
      const ref = found.refs[k]!, t = structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff, team = t.owner[slot]!;
      this.hpBefore[k] = team !== 0 && !trust.sameTribe(team, by.team) ? t.hp[slot]! : -1;
      this.teamBefore[k] = team;
    }
    this.harmed = harmed;
    this.striker = by.team;
    combat.blast(src, x, y + 0.05, z, radius);
    this.harmed = null;
    for (let k = 0; k < n; k++) {
      const was = this.hpBefore[k]!, ref = found.refs[k]!;
      if (was < 0) continue;
      const t = structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff;
      if (t.kind[slot] === 0 || t.hp[slot]! < was) harmed.add(this.teamBefore[k]!);
    }
    return harmed;
  }

  /** The pieces in a strike's reach, and each one's tribe and health before it, -1 for the caller's tribe's and nobody's. */
  private readonly inReach = new Found(256);
  private hpBefore = new Float32Array(256);
  private teamBefore = new Float64Array(256);
  /** While a strike lands: the tribes it harmed, and the caller's. */
  private harmed: Set<number> | null = null;
  private striker = 0;

  /** What strikes for caller `by` at (x, z): energy to bodies and shells, as an explosive to what is built. */
  source(by: EntityRecord, x: number, z: number, damage: number): Source {
    return { by, x, z, item: this.charge, base: damage, type: DMG_ENERGY, built: DMG_EXPLOSIVE, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0, ranged: true, unseen: true };
  }

  /**
   * Where a beam down on (x, z) meets the world for a strike of `by`: the first shell over the place that stops what comes
   * in and `by` does not pass, else the first structure or the ground, or the water over it. The result is kept, not new.
   */
  find(x: number, z: number, by: EntityRecord): IonMeet {
    const { world, combat } = this.ctx;
    const m = this.meet, hf = world.hf;
    const ground = hf.heightAt(x, z);
    const top = Math.max(ground, world.structs.topIn(x, z, x, z)) + OVER;
    const kind = castWorld(this.built, x, top, z, 0, -1, 0, top - ground + 1);
    let y = kind === HIT_NONE ? ground : top - rayHit.t;
    [m.nx, m.ny, m.nz] = kind === HIT_NONE ? [0, 1, 0] : [rayHit.nx, rayHit.ny, rayHit.nz];
    m.surface = kind === HIT_STRUCTURE ? SURFACE_BUILT : SURFACE_GROUND;
    m.made = kind === HIT_STRUCTURE ? (this.madeOf[world.structs.chunks[Math.floor(rayHit.ref / 65536)]?.kind[rayHit.ref & 0xffff] ?? 0] ?? MADE_UNKNOWN) : MADE_UNKNOWN;
    // From the sky the water first met is the surface, unless a dry shell opens it: then that shell's foot.
    const water = hf.waterTop(x, hf.waterAt(x, z) - WET_SKIN, z);
    if (water > y) {
      y = water;
      [m.nx, m.ny, m.nz, m.surface, m.made] = [0, 1, 0, SURFACE_WATER, MADE_UNKNOWN];
    }
    m.shell = -1;
    const table = combat.fields.table;
    if (table.rows > 0) {
      const from = ground + SHELL_TOP, pass = combat.passOf(by);
      const t = table.ray(pass, x, from, z, 0, -1, 0, from - y, world.tick, null, FIELD_STOP_IN, 0);
      if (t < from - y && table.hit >= 0) {
        m.shell = table.hit;
        y = from - t;
        [m.nx, m.ny, m.nz, m.surface, m.made] = [0, 1, 0, SURFACE_BUILT, MADE_UNKNOWN];
      }
    }
    m.y = y;
    return m;
  }

  /** Strike `p` is called off for `why`: its charge goes back to its dish, or to its caller where the dish is gone, and the wait with it. */
  private off(p: Pending, why: string): void {
    const { game } = this.ctx;
    this.pending.delete(p.dish);
    this.stats.off++;
    const dish = this.ctx.dish(p.dish);
    const back = this.giveBack(p.dish, p.by, p.ready, p.was, p.charges);
    const w = game.begin(S_ION);
    writeOff(w, p.id, this.ctx.world.tick);
    for (const k of p.told) if (k.active && !k.closed) game.endOwn(k);
    this.ctx.log(p.team, `The ion strike on ${Math.round(p.x)}, ${Math.round(p.z)} was called off: ${why}. ${back}`);
    if (dish && !this.ctx.world.trust.sameTribe(p.team, dish.team)) this.ctx.log(dish.team, `The ion strike on ${Math.round(p.x)}, ${Math.round(p.z)} was called off: ${why}. ${back}`);
  }

  /** The charge and the wait of a strike that does not land go back; returns what became of the charge, in words. */
  private giveBack(id: number, by: number, ready: number, was: number, charges: number): string {
    const { records, items } = this.ctx;
    const dish = this.ctx.dish(id);
    let atDish = 0, toCaller = 0;
    if (dish) {
      const wait = dish.rec.own(ION_WAIT);
      if (wait.ready === ready) wait.ready = was;
      wait.until = 0;
      records.dirty.add(dish.rec.pid);
      atDish = items.mint(dish.rec, this.charge, charges, 0, 0, -1, "ion", 0, charges);
    }
    if (atDish < charges) {
      const caller = records.byPid.get(by);
      const rest = charges - atDish;
      if (caller && !caller.dead) toCaller = items.mint(caller, this.charge, rest, 0, 0, -1, "ion", 0, rest);
    }
    if (charges === 1) return atDish ? "Its charge is back in the uplink." : toCaller ? "Its charge went back to its caller." : "Its charge was lost.";
    return `Of its ${charges} charges, ${atDish} went back to the uplink, ${toCaller} to its caller and ${charges - atDish - toCaller} were lost.`;
  }

  /** Strikes a load found in warning are called off: nothing of them is held, so none lands blind. */
  private giveBackFound(): void {
    for (const id of this.found) {
      const dish = this.ctx.dish(id);
      const wait = dish?.rec.part(ION_WAIT);
      if (!dish || !wait || wait.until === 0 || this.pending.has(id)) continue;
      const [x, z] = [wait.x, wait.z];
      const back = this.giveBack(id, wait.by, wait.ready, wait.was, wait.charges);
      this.stats.off++;
      this.ctx.log(dish.team, `The ion strike on ${Math.round(x)}, ${Math.round(z)} was called off: the server restarted. ${back}`);
    }
    this.found.clear();
  }

  /** The strike landed: its dish holds no strike in warning any more. */
  private clear(p: Pending): void {
    const dish = this.ctx.dish(p.dish);
    if (!dish) return;
    dish.rec.own(ION_WAIT).until = 0;
    this.ctx.records.dirty.add(dish.rec.pid);
  }

  /** Each body or eye hears the warning once, including any tribe named at firing. */
  private tellWarn(p: Pending, first = false): void {
    const { game } = this.ctx;
    const fresh = this.audience(p.x, p.y, p.z, p.warnReach, null).filter((k) => !p.told.has(k));
    if (fresh.length === 0) return;
    const w = game.begin(S_ION);
    writeWarn(w, p.id, p.x, p.y, p.z, p.from, p.until - p.from, p.radius);
    for (const k of fresh) {
      game.endOwn(k);
      p.told.add(k);
    }
    const tribe = p.impact.deathName;
    if (first || tribe) {
      const text = `An ion strike${tribe ? ` from ${tribe}` : ""} is coming down at ${Math.round(p.x)}, ${Math.round(p.z)}.`;
      for (const k of fresh) game.sendText(k, TEXT_NOTICE, text);
    }
  }

  /** A body within reach, an eye over the strike or a connection that already saw it. */
  private audience(x: number, y: number, z: number, reach: number, also: ReadonlySet<Client> | null): Client[] {
    const { game, world } = this.ctx;
    const ents = world.ents;
    const out: Client[] = [];
    for (const c of game.clients) {
      if (!c?.active || c.closed) continue;
      const bx = c.ent >= 0 ? ents.x[c.ent]! : c.body.x, bz = c.ent >= 0 ? ents.z[c.ent]! : c.body.z;
      if (also?.has(c) || (bx - x) * (bx - x) + (bz - z) * (bz - z) <= reach * reach || game.eyes.shows(c, x, y + EYE_UP, z)) out.push(c);
    }
    return out;
  }

  /** Tells `c` what became of its asking, and returns `code`. A refusal is a notice too, until the desk has a screen for it. */
  private answer(c: Client, dish: number, code: number, why: string, ready = this.readyOf(dish)): number {
    const game = this.ctx.game;
    if (!c.active || c.closed) return code;
    writeAnswer(game.begin(S_ION), dish, code, ready, why);
    game.endOwn(c);
    if (why !== "") game.sendText(c, TEXT_NOTICE, why);
    return code;
  }

  /** What the module filled, held to sense, or the defaults. */
  private grant(data: EventData): Grant {
    const n = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
    return {
      cooldown: n(data.cooldown, ION_COOLDOWN, 0, 604800),
      warning: n(data.warning, ION_WARNING, 0, 600),
      radius: n(data.radius, ION_RADIUS, 1, 60),
      damage: n(data.damage, ION_DAMAGE, 0, 1e6),
      warnReach: n(data.warnReach, 1000, 0, 100000),
      range: n(data.range, 0, 0, 100000),
      charges: Math.floor(n(data.charges, 1, 1, 100)),
      structureDamage: n(data.structureDamage, 1, 0, 100),
      shieldDamage: n(data.shieldDamage, 1, 0, 100),
      namesCaller: data.namesCaller === true,
      admin: data.admin === true,
    };
  }

  /** Whether `c`'s survivor is in the world, alive and on its feet. */
  private alive(c: Client, rec: EntityRecord): boolean {
    return c.active && !c.closed && c.state === SESSION_ALIVE && c.ent >= 0 && !rec.out && !rec.dead && !this.ctx.isDown(c.ent);
  }

  /** Where the desk at `ref` stands, or null once it is gone. */
  private deskAt(ref: number): { x: number; z: number } | null {
    const t = this.ctx.world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 0xffff;
    return t && slot < t.high && t.kind[slot] !== 0 ? { x: t.x[slot]!, z: t.z[slot]! } : null;
  }

  /** The kind at a desk's ref, 0 where nothing stands. */
  private deskKind(ref: number): number {
    const t = ref >= 0 ? this.ctx.world.structs.chunks[Math.floor(ref / 65536)] : undefined, slot = ref & 0xffff;
    return t && slot < t.high ? t.kind[slot]! : 0;
  }
}
