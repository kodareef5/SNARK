import { CUE_ROAR, CUE_STARTLE } from "../shared/anim/pose.ts";
import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { EVENT_ROAR, ROAR_TARGETS, S_EVENT, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_SECONDARY, MF_DOWN, MF_OUT, MF_ROOTED, MODE_WALK, STAMINA_UNITS } from "../shared/sim/character.ts";
import { F_ALIVE, F_AWAKE, F_GROUNDED, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { castWorld, HIT_NONE } from "../shared/world/ray.ts";
import type { Buffs } from "./buffs.ts";
import type { Combat } from "./combat.ts";
import type { Creatures } from "./creatures.ts";
import type { Client, GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Rules } from "./settings/rules.ts";
import type { ServerWorld } from "./world.ts";

interface RoarContext {
  world: ServerWorld;
  game: GameServer;
  rules: Rules;
  records: Records;
  creatures: Creatures;
  buffs: Buffs;
  combat: Combat;
  visible(c: Client, e: number): boolean;
}

const AWAKE = F_ALIVE | F_AWAKE;
interface Listener { e: number; rec: EntityRecord; distance: number }

export class YutyrannusRoars {
  private readonly ctx: RoarContext;
  private readonly kind: number;
  private readonly courage: number;
  private readonly fear: number;
  private readonly next = new WeakMap<EntityRecord, number>();
  private readonly immune = new WeakMap<EntityRecord, number>();
  private readonly shown = new Uint32Array(ROAR_TARGETS);

  constructor(ctx: RoarContext) {
    this.ctx = ctx;
    const index = ctx.world.reg.index;
    this.kind = index.get("core:yutyrannus") ?? -1;
    this.courage = index.get("core:courage") ?? -1;
    this.fear = index.get("core:fear") ?? -1;
    ctx.game.players.onMountInput.on((e, c) => {
      const { ents } = ctx.world;
      if (ents.kind[e] === this.kind && ents.driven[e] && (c.pressed & (BTN_CROUCH | BTN_SECONDARY))) {
        this.use(e, !!(c.pressed & BTN_CROUCH), c);
      }
    });
  }

  step(): void {
    const { world, creatures, rules } = this.ctx, { ents, tick } = world;
    if (this.kind < 0 || tick % (TICK_RATE / 2)) return;
    const radius = rules.num("YutyrannusRoarRadius");
    for (let i = 0; i < creatures.awakeCount; i++) {
      const e = creatures.awake[i]!;
      if (ents.kind[e] !== this.kind || ents.team[e] || ents.driven[e] || ents.grown[e]) continue;
      const prey = creatures.mind.targetOf(e);
      if (prey >= 0 && Math.hypot(ents.x[e]! - ents.x[prey]!, ents.z[e]! - ents.z[prey]!) <= radius) this.use(e, false);
    }
  }

  private use(e: number, rally: boolean, rider?: Client): void {
    const { world, game, creatures, records, rules, buffs } = this.ctx, { ents, tick } = world;
    if ((ents.flags[e]! & (AWAKE | F_GROUNDED | F_HELD | F_PROP | F_PLAYER)) !== (AWAKE | F_GROUNDED) ||
      ents.mode[e] !== MODE_WALK || ents.act[e] !== ACT_NONE || (ents.mflags[e]! & (MF_DOWN | MF_ROOTED | MF_OUT)) || creatures.mouthFull(e)) return;
    const source = records.byPid.get(ents.pid[e]!);
    if (!source || source.dead || source.out || (rider && !source.team)) return;
    const seconds = rules.num(rally ? "YutyrannusCourageSeconds" : "YutyrannusFearSeconds");
    const wait = (this.next.get(source) ?? 0) - tick;
    const cost = rider ? Math.round(rules.num("YutyrannusRoarStamina") * STAMINA_UNITS) : 0;
    if (!seconds || wait > 0 || cost > ents.stamina[e]!) {
      if (rider) game.sendText(rider, TEXT_NOTICE, !seconds ? "This roar is disabled." :
        wait > 0 ? `Roar ready in ${Math.ceil(wait / TICK_RATE)}s.` : "Too tired to roar.");
      return;
    }
    const radius = rules.num("YutyrannusRoarRadius"), targets = this.listeners(source, e, radius, rally);
    if (!rider && !targets.length) return;
    this.next.set(source, tick + Math.ceil(rules.num("YutyrannusRoarCooldown") * TICK_RATE));
    ents.stamina[e] = ents.stamina[e]! - cost;
    creatures.cue(e, CUE_ROAR, false);
    const duration = Math.max(1, Math.round(seconds * TICK_RATE));
    const immuneUntil = tick + duration + Math.round(rules.num("YutyrannusFearImmunity") * TICK_RATE);
    for (const { rec, e: target } of targets) {
      if (rally) {
        if (buffs.take(rec, this.fear)) creatures.mind.rally(target);
        buffs.give(rec, this.courage, source.pid, seconds);
      } else {
        buffs.give(rec, this.fear, source.pid, seconds);
        this.immune.set(rec, immuneUntil);
        ents.act[target] = ACT_NONE;
        ents.actTicks[target] = 0;
        ents.pose(target, tick);
        if (ents.driven[target]) creatures.cue(target, CUE_STARTLE, false);
        else creatures.mind.frighten(target, ents.x[e]!, ents.z[e]!, duration);
      }
    }
    this.tell(e, radius, targets, rally ? seconds : -seconds);
  }

  private listeners(source: EntityRecord, e: number, radius: number, rally: boolean): Listener[] {
    const { world, records, rules, combat, buffs } = this.ctx, { dims, ents, reg, tick } = world;
    const x = ents.x[e]!, y = ents.y[e]! + reg.move[this.kind]!.eyeHeight, z = ents.z[e]!;
    const maxDrag = rules.num("YutyrannusFearMaxDrag"), found: Listener[] = [];
    const x0 = Math.max(0, Math.floor((x - radius) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((x + radius) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((z - radius) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((z + radius) / CHUNK_SIZE));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      for (let other = ents.chunkHead[cz * dims.chunksX + cx]!; other >= 0; other = ents.next[other]!) {
        if (other === e || (ents.flags[other]! & (AWAKE | F_HELD | F_PLAYER | F_PROP)) !== AWAKE || (!ents.team[other] && ents.grown[other])) continue;
        const dx = ents.x[other]! - x, dz = ents.z[other]! - z;
        if (dx * dx + dz * dz > radius * radius) continue;
        const kind = ents.kind[other]!, def = reg.defs[kind];
        if (def?.type !== "species" || def.class !== "creature" || def.still || def.boss) continue;
        const rec = records.byPid.get(ents.pid[other]!);
        if (!rec?.genome || rec.out || rec.dead) continue;
        if (rally) {
          if (world.trust.isTarget(source.team, rec.team)) continue;
        } else if ((!source.team && !rec.team) || def.size === "apex" || reg.drag[kind]! > maxDrag ||
          !combat.creatureHostile(source, rec) || tick < (this.immune.get(rec) ?? 0) || buffs.has(rec, this.courage) || buffs.has(rec, this.fear)) continue;
        const dy = ents.y[other]! + reg.bodyHeight[kind]! * .5 - y, distance = Math.hypot(dx, dy, dz);
        if (distance <= radius) found.push({ e: other, rec, distance });
      }
    }
    // Cast to the nearest first so a crowded pen needs only thirty clear rays.
    if (found.length > ROAR_TARGETS) found.sort((a, b) => a.distance - b.distance || a.rec.pid - b.rec.pid);
    let count = 0;
    for (const listener of found) {
      const { e: other, distance } = listener;
      const dx = ents.x[other]! - x, dz = ents.z[other]! - z, dy = ents.y[other]! + reg.bodyHeight[listener.rec.kind]! * .5 - y;
      if (distance > .001 && castWorld(world, x, y, z, dx / distance, dy / distance, dz / distance, distance) !== HIT_NONE) continue;
      found[count++] = listener;
      if (count === ROAR_TARGETS) break;
    }
    found.length = count;
    return found;
  }

  private tell(e: number, radius: number, targets: Listener[], seconds: number): void {
    const { world, game, visible } = this.ctx, { ents } = world;
    for (const c of game.clients) {
      if (!c?.active || c.closed || c.ent < 0 || Math.hypot(c.body.x - ents.x[e]!, c.body.y - ents.y[e]!, c.body.z - ents.z[e]!) > 115 || !visible(c, e)) continue;
      let n = 0;
      for (const target of targets) if (visible(c, target.e)) this.shown[n++] = ents.handleOf(target.e);
      const w = game.begin(S_EVENT);
      w.u8(EVENT_ROAR); w.u32(ents.handleOf(e)); w.f32(radius); w.u8(n);
      for (let i = 0; i < n; i++) w.u32(this.shown[i]!);
      w.f32(seconds);
      game.endOwn(c);
    }
  }
}
