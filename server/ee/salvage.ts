// A manual pack-up works only on the rows shown in its preview.
import { CHUNK_SIZE, STRUCT_UNITS } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_DAMAGED, RESULT_FAR, RESULT_FULL, RESULT_OK, RESULT_WAIT, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { JET_GREAVES, stanceEye } from "../../shared/sim/character.ts";
import { F_ALIVE, F_PROP } from "../../shared/sim/entities.ts";
import { CLS_SQUARE, key0, key1, keyDir, keyLvl, keyM0, keyM1, keyM2, keyM3 } from "../../shared/world/lattice/module.ts";
import { pieceBook } from "../../shared/world/plan.ts";
import { floorTop, ROLE_CEILING, ROLE_FOUNDATION, ROLE_THING, units } from "../../shared/world/snap.ts";
import { Found } from "../../shared/world/structures.ts";
import { ACT_REACH, NO_PIN, STRUCT_DEMOLISH, STRUCT_PICKUP, STRUCT_USE, cost, refundOf } from "../../shared/world/upkeep.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { EE } from "./ee.ts";
import type { HomeSite } from "./homestead.ts";
import { fits, kilograms } from "./loads.ts";
import type { ProductionContext, ProductionStep } from "./production.ts";
import { STORAGE_NEAR } from "./storage.ts";

interface Piece {
  ref: number;
  mod: number;
  pid: number;
  x: number;
  y: number;
  z: number;
  kind: number;
  loose: boolean;
}

export interface SalvagePlan {
  x: number;
  z: number;
  fr: number;
  count: number;
  team: number;
  rows: Piece[];
  keyed: number;
  interior?: true;
  /** Of an interior plan: pieces of his house he takes down to set up again (the Tek hall), not only its partitions. */
  rebuild?: true;
  site?: HomeSite;
  author?: number;
}

const MAX_PIECES = 512;
export const CHANGED = "The base changed. Check it again before packing";
const FULL = "Make room in your pack before packing more";
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });

export class Salvage {
  private readonly found = new Found();
  private readonly falling = new Uint32Array(1);

  private readonly ctx: ProductionContext;

  constructor(ctx: ProductionContext) {
    this.ctx = ctx;
  }

  preview(c: Client): SalvagePlan | string {
    const { world, records, build, fixtures } = this.ctx, { ents, structs, reg } = world;
    const me = records.byPid.get(c.pid), e = c.ent;
    if (!me || c.state !== SESSION_ALIVE || e < 0 || me.out) return "You need a living survivor";
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    const n = structs.query(x - ACT_REACH, z - ACT_REACH, x + ACT_REACH, z + ACT_REACH, this.found);
    const near = new Set<number>(), below = new Set<number>();
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, fr = structs.frameAt(ref);
      if (!fr) continue;
      const t = structs.chunks[ref >>> 16]!, s = ref & 65535;
      if (!world.trust.sameTribe(me.team, t.owner[s]!)) continue;
      if (Math.hypot(t.x[s]! - x, t.z[s]! - z, t.y[s]! - y) <= ACT_REACH) near.add(fr);
      if (Math.abs(floorTop(structs, reg, ref, units(x), units(z)) / STRUCT_UNITS - y) < .25) below.add(fr);
    }
    const choices = below.size ? below : near;
    if (!choices.size) return "Stand on or next to a base of yours";
    if (choices.size > 1) return "Stand on the floor of just one base";
    const fr = [...choices][0]!, frame = structs.frames.get(fr)!;
    if (frame.carrier || frame.mount) return "Only a base on land can be packed";
    if (!world.trust.sameTribe(me.team, frame.team)) return "Choose your own base";
    const large = `Choose a base within ${STORAGE_NEAR} m and up to ${MAX_PIECES} pieces`;
    if (frame.live > MAX_PIECES) return large;
    const rows: Piece[] = [];
    let best = Infinity, bx = x, bz = z;
    const add = (ref: number, loose: boolean): string | undefined => {
      const t = structs.chunks[ref >>> 16]!, s = ref & 65535, kind = t.kind[s]!;
      if (!world.trust.sameTribe(me.team, t.owner[s]!)) return "Another tribe has a piece on this base";
      if (!reg.pieceItem[kind]) return "A piece here cannot be packed";
      const d = Math.hypot(t.x[s]! - x, t.z[s]! - z, t.y[s]! - y);
      if (d > STORAGE_NEAR || rows.length >= MAX_PIECES) return large;
      if (!loose && d < best) {
        best = d;
        bx = t.x[s]!;
        bz = t.z[s]!;
      }
      const pid = fixtures.find(ref)?.pid ?? 0;
      rows.push({ ref, mod: t.mod[s]!, pid, x: t.x[s]!, y: t.y[s]!, z: t.z[s]!, kind, loose });
    };
    const keyed = structs.rowsOf(fr, this.found);
    for (let i = 0; i < keyed; i++) {
      const why = add(this.found.refs[i]!, false);
      if (why) return why;
    }
    // A box has no frame key. Only the actual floor or wall holding it identifies its base.
    build.support.forget();
    const r = STORAGE_NEAR + ACT_REACH;
    const things = structs.query(x - r, z - r, x + r, z + r, this.found);
    for (let i = 0; i < things; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535;
      if (!t.owner[s] || structs.frameAt(ref) || reg.role[t.kind[s]!] !== ROLE_THING) continue;
      const under = build.support.node(ref)?.under;
      if (!under?.some(floor => structs.frameAt(floor) === fr)) continue;
      if (under.some(floor => structs.frameAt(floor) !== fr)) return "A fixture rests on more than one base";
      const why = add(ref, true);
      if (why) return why;
    }
    return { x: bx, z: bz, fr, team: me.team, count: rows.length, rows, keyed };
  }

  // Only a partition between two covered cells qualifies, even if the caller supplied an exterior pid.
  private partition(ref: number, fr: number): boolean {
    const { structs, reg } = this.ctx.world, book = pieceBook(reg);
    const t = structs.chunks[ref >>> 16]!, s = ref & 65535;
    const form = book.name[t.kind[s]!];
    if (form !== "wall" && form !== "door" && form !== "doorframe") return false;
    const a = t.k0![s]!, b = t.k1![s]!, dir = keyDir(b), level = keyLvl(b);
    if (keyM1(a) || keyM2(a) || dir !== 0 && dir !== 3 || level !== 0 && level !== 4) return false;
    for (const side of [0, 2]) {
      const x = keyM0(a) - (dir === 3 ? side : 0), z = keyM3(b) - (dir === 0 ? side : 0);
      for (const y of [0, 8]) {
        const kind = reg.index.get(y ? "core:ceiling_stone" : "core:foundation_stone")!;
        const cell = structs.refAt(fr, key0(CLS_SQUARE, x, 0, 0), key1(z, y, 0, reg.forms.layer[kind]!, 0, 0));
        if (cell < 0 || reg.role[structs.chunks[cell >>> 16]!.kind[cell & 65535]!] !== (y ? ROLE_CEILING : ROLE_FOUNDATION)) return false;
      }
    }
    return true;
  }

  interior(c: Client, site: HomeSite, pids: readonly number[]): SalvagePlan | string {
    const { records, world, fixtures, build } = this.ctx, { structs, ents, reg } = world;
    const me = records.byPid.get(c.pid), fr = site.fr, frame = fr && structs.frames.get(fr);
    if (!me || c.ent < 0 || me.out || me.dead || c.state !== SESSION_ALIVE || c.open) return "Stand ready near your home";
    if (me.part(EE)?.site !== site || !site.progressive || site.starter || !site.finished || site.finished === "wood" ||
        !site.parts || !fr || !frame ||
        frame.carrier || frame.mount || frame.team !== me.team || !me.team || frame.live > MAX_PIECES) return "Choose your finished Sir. EE home";
    if (!pids.length || pids.length > frame.live || new Set(pids).size !== pids.length) return "No spare partitions to clear";
    const rows: Piece[] = [], x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    for (const pid of pids) {
      const rec = records.byPid.get(pid), ref = rec?.at ?? -1;
      if (!rec || !site.parts.includes(pid) || ref < 0 || fixtures.find(ref) !== rec || rec.team !== me.team ||
          structs.frameAt(ref) !== fr || !build.keeps(c, ref) || !this.partition(ref, fr)) return "Choose only Sir. EE's interior partitions";
      const t = structs.chunks[ref >>> 16]!, s = ref & 65535, kind = t.kind[s]!;
      if (!reg.pieceItem[kind] || t.owner[s] !== me.team || t.hp[s] !== reg.maxHp[kind] ||
          rec.inv?.used() || rec.pin >= 0 || rec.lock || build.inUse(ref)) return "Check damaged, locked or occupied partitions";
      const row = { ref, pid, kind, x: t.x[s]!, y: t.y[s]!, z: t.z[s]!, mod: t.mod[s]!, loose: false };
      if (Math.hypot(x - row.x, z - row.z, ents.y[c.ent]! - row.y) > STORAGE_NEAR) return "Stand closer to the house";
      if (this.occupied(c, row, true)) return "Clear the area around the partitions first";
      rows.push(row);
    }
    const selected = new Set(rows.map(p => p.ref)), falling = new Uint32Array(rows.length + 1);
    for (const p of rows) {
      const n = build.support.wouldFall(p.ref, falling);
      for (let i = 0; i < n; i++) if (!selected.has(falling[i]!)) return "Another piece depends on this support";
    }
    return { x, z, fr, team: me.team, count: rows.length, rows, keyed: frame.live, interior: true, site, author: me.pid };
  }

  /**
   * Pieces of his own home that he takes down to build again in Tek (Homestead.takeDown): his parts, whole, in the house's
   * frame, and none that another piece outside them hangs on. He walks to each as he goes, so he may start from afar.
   */
  rebuild(c: Client, site: HomeSite, pids: readonly number[]): SalvagePlan | string {
    const { records, world, fixtures, build } = this.ctx, { structs, ents, reg } = world;
    const me = records.byPid.get(c.pid), fr = site.fr, frame = fr && structs.frames.get(fr);
    if (!me || c.ent < 0 || me.out || me.dead || c.state !== SESSION_ALIVE) return "Stand ready near your home";
    if (me.part(EE)?.site !== site || !site.progressive || site.starter || site.finished !== "metal" || !site.parts || !fr || !frame ||
        frame.carrier || frame.mount || frame.team !== me.team || !me.team || frame.live > MAX_PIECES) return "Choose your finished Sir. EE home";
    if (!pids.length || pids.length > frame.live || new Set(pids).size !== pids.length) return "Nothing to take down";
    const rows: Piece[] = [];
    for (const pid of pids) {
      const rec = records.byPid.get(pid), ref = rec?.at ?? -1;
      if (!rec || !site.parts.includes(pid) || ref < 0 || fixtures.find(ref) !== rec || rec.team !== me.team ||
          structs.frameAt(ref) !== fr || !build.keeps(c, ref)) return "Choose only pieces of Sir. EE's home";
      const t = structs.chunks[ref >>> 16]!, s = ref & 65535, kind = t.kind[s]!;
      if (!reg.pieceItem[kind] || t.owner[s] !== me.team || t.hp[s] !== reg.maxHp[kind] ||
          rec.inv?.used() || rec.pin >= 0 || rec.lock || build.inUse(ref)) return "Check damaged, locked or occupied pieces";
      rows.push({ ref, pid, kind, x: t.x[s]!, y: t.y[s]!, z: t.z[s]!, mod: t.mod[s]!, loose: false });
    }
    const selected = new Set(rows.map(p => p.ref)), falling = new Uint32Array(rows.length + 64);
    for (const p of rows) {
      const n = build.support.wouldFall(p.ref, falling);
      for (let i = 0; i < n; i++) if (!selected.has(falling[i]!)) return "Another piece depends on this support";
    }
    return { x: ents.x[c.ent]!, z: ents.z[c.ent]!, fr, team: me.team, count: rows.length, rows, keyed: frame.live, interior: true, rebuild: true, site, author: me.pid };
  }

  private occupied(c: Client, p: Piece, interior = false): boolean {
    const { ents, reg, dims, structs } = this.ctx.world;
    const role = reg.role[p.kind]!, floor = role === ROLE_FOUNDATION || role === ROLE_CEILING;
    if (!interior && !floor && !reg.isBed[p.kind] && !reg.seat[p.kind]) return false;
    const cx = Math.floor(p.x / CHUNK_SIZE), cz = Math.floor(p.z / CHUNK_SIZE);
    for (let z = Math.max(0, cz - 1); z <= Math.min(dims.chunksZ - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(dims.chunksX - 1, cx + 1); x++) {
        for (let e = ents.chunkHead[z * dims.chunksX + x]!; e >= 0; e = ents.next[e]!) {
          if (e === c.ent || (ents.flags[e]! & (F_ALIVE | F_PROP)) !== F_ALIVE) continue;
          if (interior) {
            const k = ents.kind[e]!, dy = ents.y[e]! - p.y;
            if (dy < reg.halfY[p.kind]! && dy + reg.bodyHeight[k]! > -reg.halfY[p.kind]! &&
                Math.hypot(ents.x[e]! - p.x, ents.z[e]! - p.z) < reg.bodyRadius[k]! + Math.hypot(reg.halfX[p.kind]!, reg.halfZ[p.kind]!)) return true;
          } else if (floor) {
            const top = floorTop(structs, reg, p.ref, units(ents.x[e]!), units(ents.z[e]!)) / STRUCT_UNITS;
            if (Math.abs(ents.y[e]! - top) < .45) return true;
          } else if (Math.hypot(ents.x[e]! - p.x, ents.y[e]! - p.y, ents.z[e]! - p.z) < 2) return true;
        }
      }
    }
    return false;
  }

  private act(c: Client, ref: number, action: number): number {
    const w = new BitWriter(8);
    w.u32(ref);
    w.u8(action);
    if (action === STRUCT_USE) w.u16(NO_PIN);
    return this.ctx.build.act(c, new BitReader(w.bytes()));
  }

  private heavy(c: Client, me: EntityRecord, kg: number): boolean {
    const { items, world } = this.ctx;
    return !(world.ents.jetGear[c.ent]! & JET_GREAVES) && items.inv(me).weight(items.table) + kg >= (me.carryWeight?.[1] ?? Infinity);
  }

  private empty(c: Client, me: EntityRecord, box: EntityRecord, plan: SalvagePlan): ProductionStep {
    const { items, stores, containers, move, led, world } = this.ctx, { ents, reg } = world;
    const inv = items.inv(box), slot = inv.item.findIndex(item => item !== 0);
    if (slot < 0) return { kind: "wait", words: "Checking storage" };
    const item = inv.item[slot]!, count = inv.count[slot]!;
    if (this.heavy(c, me, count * items.table.weight[item]!)) return blocked("Lighten your pack to carry these supplies");
    let code: number, waiting: ProductionStep | null = null;
    try {
      if (stores.isBox(box.kind)) {
        const open = stores.open(c, plan, box);
        if (open) return open;
        if (waiting = stores.settle(c, box)) return waiting;
        code = stores.move(c, box, slot, item, count, true);
      } else {
        const { x, z } = box, y = box.y - reg.halfY[box.kind]!;
        if (Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!) > 2.5) {
          return { kind: "go", x, y, z, reach: 1.5, words: "Going to collect supplies" };
        }
        led.face(c, x, box.y, z);
        if (c.open !== box.pid && this.act(c, box.at, STRUCT_USE) !== RESULT_OK || containers.openOf(c) !== box) return blocked("I can't open this station");
        if (waiting = stores.settle(c, box)) return waiting;
        code = move(c, BOX_OPEN, slot, BOX_SELF, MOVE_AUTO, count, item);
      }
    } finally {
      if (!waiting && c.open === box.pid) containers.close(c);
    }
    if (code === RESULT_FULL) return blocked(FULL);
    if (code !== RESULT_OK) return blocked("I can't take those supplies");
    return { kind: "wait", words: "Collecting supplies" };
  }

  step(c: Client, plan: SalvagePlan): ProductionStep {
    const { world, records, build, items, fixtures, led } = this.ctx, { ents, structs, reg } = world;
    const me = records.byPid.get(c.pid), frame = structs.frames.get(plan.fr);
    if (!me || c.state !== SESSION_ALIVE || c.ent < 0 || me.out) return blocked("You need a living survivor");
    if (!frame || frame.carrier || frame.mount || frame.live !== plan.keyed || frame.team !== plan.team || me.team !== plan.team) return blocked(CHANGED);
    if (!plan.rows.length) return blocked(CHANGED);
    if (plan.interior && (plan.author !== c.pid || !plan.site || plan.site.fr !== plan.fr || me.part(EE)?.site !== plan.site)) return blocked(CHANGED);
    if (c.open) return blocked("Close your other inventory first");
    if (build.collapse.busy && frame.chunks.some(chunk => build.collapse.chunks.has(chunk))) {
      return { kind: "wait", words: "Waiting for loose pieces to settle" };
    }
    let supplies: EntityRecord | undefined;
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!, eye = ents.y[c.ent]! + stanceEye(reg.move[ents.kind[c.ent]!]!, ents.stance[c.ent]!);
    const distance = (p: Piece) => Math.hypot(p.x - x, p.y - eye, p.z - z);
    for (const p of plan.rows) {
      const t = structs.chunks[p.ref >>> 16], s = p.ref & 65535;
      const box = fixtures.find(p.ref);
      if (!t || t.owner[s] !== plan.team || structs.frameAt(p.ref) !== (p.loose ? 0 : plan.fr) || p.pid && box?.pid !== p.pid) return blocked(CHANGED);
      if (plan.interior && (!box || !plan.site?.parts?.includes(p.pid) || box.team !== me.team || box.at !== p.ref ||
          box.pin >= 0 || box.lock || box.inv?.used() || !build.keeps(c, p.ref) || t.hp[s] !== reg.maxHp[t.kind[s]!] ||
          !plan.rebuild && !this.partition(p.ref, plan.fr))) return blocked(CHANGED);
      // A door can swing on the way in. Its fixture stays bound through the swing.
      if (t.mod[s] !== p.mod && (!p.pid || !reg.opens[p.kind] || t.kind[s] !== p.kind && t.kind[s] !== reg.opens[p.kind])) return blocked(CHANGED);
      if (!p.pid && reg.opens[p.kind]) p.pid = fixtures.ensure(p.ref).pid;
      if (box && build.inUse(p.ref)) return blocked("Finish using the base and put out fires first");
      if (box?.inv?.used()) supplies ??= box;
    }
    if (supplies) return this.empty(c, me, supplies, plan);
    // Start high and stay near. A support check can put a dependent ahead of its host.
    plan.rows.sort((a, b) => Number(b.loose) - Number(a.loose) || b.y - a.y || distance(a) - distance(b));
    let p = plan.rows[0]!;
    for (let tries = 0; build.support.wouldFall(p.ref, this.falling); tries++) {
      const first = plan.rows.find(row => row.ref === this.falling[0]);
      if (!first || tries >= 4) return blocked("Another piece depends on this support");
      p = first;
    }
    if (this.occupied(c, p, plan.interior)) return blocked("Someone is on that piece. Clear the area first");
    const kind = structs.chunks[p.ref >>> 16]!.kind[p.ref & 65535]!;
    const reach = ACT_REACH + Math.hypot(reg.halfX[kind]!, reg.halfY[kind]!, reg.halfZ[kind]!);
    if (distance(p) > reach) {
      const gap = Math.hypot(p.x - x, p.z - z);
      if (gap < .75 || Math.abs(p.y - eye) > reach) return blocked("Get closer to the upper floor first");
      return { kind: "go", x: p.x, y: NaN, z: p.z, reach: Math.min(2.5, gap / 2), words: "Approaching the next piece" };
    }
    const item = reg.pieceItem[kind]!;
    led.face(c, p.x, p.y, p.z);
    if (this.heavy(c, me, items.table.weight[item]!)) return blocked("Lighten your pack before continuing");
    let code = this.act(c, p.ref, STRUCT_PICKUP);
    if (code === RESULT_WAIT || !plan.interior && code === RESULT_DAMAGED) {
      if (!refundOf(reg, kind) || !cost.n) return blocked("This piece would return no materials");
      const refund = new Map<number, number>();
      for (let i = 0; i < cost.n; i++) refund.set(cost.item[i]!, cost.count[i]!);
      if (!fits(items.inv(me), items.table, refund)) return blocked(FULL);
      if (this.heavy(c, me, kilograms(items.table, refund))) return blocked("Lighten your pack to carry the materials");
      code = this.act(c, p.ref, STRUCT_DEMOLISH);
    }
    if (code === RESULT_FULL) return blocked(FULL);
    if (code === RESULT_FAR) return blocked("Move closer to the piece");
    if (code !== RESULT_OK) return blocked("I can't take this piece down");
    plan.rows.splice(plan.rows.indexOf(p), 1);
    if (!p.loose) plan.keyed--;
    const progress = plan.count - plan.rows.length;
    if (plan.interior && plan.site?.parts) {
      plan.site.parts = plan.site.parts.filter(pid => pid !== p.pid);
      const what = plan.rebuild ? "old pieces" : "partitions";
      return plan.rows.length ? { kind: "wait", words: `${plan.rebuild ? "Taking down" : "Clearing"} ${what} · ${progress}/${plan.count}`, progress }
        : { kind: "done", words: `${plan.rebuild ? "Took down" : "Cleared"} ${plan.count} ${what}` };
    }
    return plan.rows.length ? { kind: "wait", words: `Packing base · ${progress}/${plan.count}`, progress }
      : { kind: "done", words: `Packed ${plan.count} pieces` };
  }
}
