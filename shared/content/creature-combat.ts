// Validation of the ground creature contracts, before any controller or contact evaluator sees them.
import type { SwordTiming } from "../anim/wielded.ts";
import type { CreatureAttackDef, CreatureGroundActions, CreatureHarvestFacet, CreatureWieldDef, Def, SpeciesDef, WieldCut, WieldCutDef, WieldMoveDef, WieldMoves, WieldMovesDef } from "./defs.ts";
import { DAMAGE_TYPES } from "../sim/damage.ts";

export function groundActionsOf(d: SpeciesDef): CreatureGroundActions | undefined {
  const secondary = d.bite?.secondary;
  return d.combat ?? (secondary && { secondary, ai: secondary.rear && { rear: secondary.rear } });
}

/** A species' wield as the registry keeps it (Registry.wield): its item's content index, and its attacks as ground actions. */
export interface WieldFacet {
  readonly item: number;
  readonly def: CreatureWieldDef;
  readonly actions: CreatureGroundActions;
}

/** A cut as an attack: its ticks and its blow are its timing's, and its socket the grip's. */
function cutOf(w: CreatureWieldDef, c: WieldCutDef): WieldCut {
  const t = c.timing;
  return { ...c, socket: w.socket, ticks: t.frames, lands: t.hit?.[0] ?? 0, through: t.hit?.[1] ?? 0 };
}

/** With moves, primary is the first cut and secondary the sweep's, so the jaws never bite while they hold the item (usesBite). */
export function wieldOf(d: SpeciesDef, index: ReadonlyMap<string, number>): WieldFacet | null {
  const w = d.wields?.[0];
  if (!w) return null;
  const actions: CreatureGroundActions = { primary: w.primary, secondary: w.secondary, ...(w.ai ? { ai: w.ai } : {}) };
  if (!w.moves) return { item: index.get(w.item) ?? 0, def: w, actions };
  const { sweep, ...m } = w.moves;
  const wield: WieldMoves = { ...m, string: m.string.map(c => cutOf(w, c)), ...(sweep ? { sweep: { ...sweep, cut: cutOf(w, sweep.cut) } } : {}) };
  return { item: index.get(w.item) ?? 0, def: w, actions: { ...actions, primary: wield.string[0]!, secondary: wield.sweep?.cut ?? w.secondary, wield } };
}

export function creatureCombatFaults(d: SpeciesDef, defs: readonly Def[]): string[] {
  const errors: string[] = [];
  const finite = (name: string, v: number | undefined, min: number, max: number, whole = false): void => {
    if (!Number.isFinite(v) || v! < min || v! > max || (whole && !Number.isInteger(v))) errors.push(`${d.id}: ${name} must be ${whole ? "an integer " : ""}from ${min} to ${max}`);
  };
  const item = (id: string): void => { if (!defs.some(x => x.id === id && x.type === "item")) errors.push(`${d.id}: combat item ${id} is missing`); };
  const harvest = (h: CreatureHarvestFacet | undefined): void => {
    if (!h) return;
    finite("harvest.power", h.power, 0, 1000);
    finite("harvest.damage", h.damage, 0.001, 1000);
    if (!Array.isArray(h.materials) || !h.materials.length || h.materials.some(x => typeof x !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(x))) errors.push(`${d.id}: harvest materials must be nonempty material names`);
    for (const y of h.yields ?? []) { item(y.item); finite("harvest yield multiplier", y.mult, 0, 1000); }
  };
  const slow = (s: { multiplier: number; seconds: number } | undefined): void => {
    if (!s) return;
    finite("slow.multiplier", s.multiplier, 0.05, 1); finite("slow.seconds", s.seconds, 0.1, 60);
  };
  const attack = (a: CreatureAttackDef | undefined): void => {
    if (!a) { errors.push(`${d.id}: an attack is missing`); return; }
    if (!a.name || !a.clip || !a.socket) errors.push(`${d.id}: an attack needs its name, clip and socket`);
    if (a.bones && (!Array.isArray(a.bones) || a.bones.length === 0 || a.bones.length > 64 || a.bones.some(x => typeof x !== "string" || !x) || new Set(a.bones).size !== a.bones.length)) errors.push(`${d.id}: attack bones must be distinct named joints`);
    if (a.braced !== undefined && typeof a.braced !== "boolean") errors.push(`${d.id}: attack.braced must be boolean`);
    if (a.alternateClip !== undefined && !a.alternateClip) errors.push(`${d.id}: alternate attack clip must be named`);
    finite("attack.radius", a.radius, 0.01, 8); finite("attack.reach", a.reach, a.radius, 32);
    finite("attack.damage", a.damage, 0, 1e6); finite("attack.stamina", a.stamina, 0, 1e6);
    finite("attack.ticks", a.ticks, 2, 250, true); finite("attack.lands", a.lands, 1, a.ticks - 1, true);
    finite("attack.through", a.through, a.lands, a.ticks - 1, true);
    if (!DAMAGE_TYPES.includes(a.type)) errors.push(`${d.id}: attack damage type is unknown`);
    if (a.cooldown !== undefined) finite("attack.cooldown", a.cooldown, 0, 1023, true);
    if (a.knockback !== undefined) finite("attack.knockback", a.knockback, 0, 20);
    if (a.pierce !== undefined) finite("attack.pierce", a.pierce, 0, 1);
    slow(a.slow); harvest(a.harvest);
    if (a.impale) {
      if (!a.impale.socket) errors.push(`${d.id}: impale needs an attachment socket`);
      finite("impale.maxDrag", a.impale.maxDrag, 1, 1e5);
      finite("impale.maxHealthFraction", a.impale.maxHealthFraction, 0.01, 1);
      finite("impale.seconds", a.impale.seconds, 0.1, 8);
      finite("impale.staminaPerSecond", a.impale.staminaPerSecond, 0.01, 1e5);
      finite("impale.damagePerSecond", a.impale.damagePerSecond, 0, 1e5);
    }
  };
  const ai = (c: CreatureGroundActions): void => {
    if (c.ai?.primary) {
      if (!c.primary) errors.push(`${d.id}: primary AI needs a primary contact`);
      finite("ai.primary.bearing", c.ai.primary.bearing, 0, 180);
      finite("ai.primary.distance", c.ai.primary.distance, .1, c.primary?.reach ?? 32);
      finite("ai.primary.arc", c.ai.primary.arc, 1, 90);
    }
    if (c.ai?.rear) {
      if (!c.secondary) errors.push(`${d.id}: rear AI needs a secondary attack`);
      finite("ai.rear.minDistance", c.ai.rear.minDistance, 0, c.secondary?.reach ?? 32);
      finite("ai.rear.maxDistance", c.ai.rear.maxDistance, c.ai.rear.minDistance + .01, c.secondary?.reach ?? 32);
      finite("ai.rear.arc", c.ai.rear.arc, 1, 90);
    }
  };
  const c = groundActionsOf(d);
  if (c) {
    if (d.class !== "creature" || d.fly || d.vehicle) errors.push(`${d.id}: combat is for a ground creature`);
    if (c.primary) attack(c.primary);
    else if (d.combat) errors.push(`${d.id}: combat needs a primary attack`);
    if (c.secondary) attack(c.secondary);
    if (c.secondary && c.charge) errors.push(`${d.id}: secondary is either an attack or a charge`);
    if (c.charge) {
      const q = c.charge;
      finite("charge.windup", q.windup, 2, 250, true); finite("charge.minWindup", q.minWindup, 1, q.windup, true);
      finite("charge.duration", q.duration, 1, 250, true); finite("charge.recovery", q.recovery, 1, 250, true);
      finite("charge.cooldown", q.cooldown, 1, 1023, true); finite("charge.speed", q.speed, 1, 30);
      finite("charge.turn", q.turn, 1, 180); finite("charge.stamina", q.stamina, 0, 1e5);
      finite("charge.staminaPerSecond", q.staminaPerSecond, 0, 1e5); attack(q.attack);
    }
    ai(c);
    if (c.ai?.charge) {
      if (!c.charge) errors.push(`${d.id}: charge AI needs a charge ability`);
      finite("ai.charge.minDistance", c.ai.charge.minDistance, 1, 64);
      finite("ai.charge.maxDistance", c.ai.charge.maxDistance, c.ai.charge.minDistance + .1, 64);
    }
    if (c.modes) {
      if (c.modes.length < 2 || c.modes.length > 3) errors.push(`${d.id}: combat needs two or three modes`);
      finite("combat.switchTicks", c.switchTicks, 2, 250, true);
      for (const m of c.modes) {
        if (!m.name || !m.clip) errors.push(`${d.id}: a mode needs its name and plate clip`);
        finite("mode.damageTaken", m.damageTaken, 0.05, 2);
        if (m.pierce !== undefined) finite("mode.pierce", m.pierce, 0, 1);
        harvest(m.harvest); slow(m.slow);
      }
    }
    for (const w of c.weight ?? []) { item(w.item); finite("weight multiplier", w.mult, 0, 1); }
    if (c.rivalry) {
      finite("rivalry.distance", c.rivalry.distance, 1, 100); finite("rivalry.minThreatDrag", c.rivalry.minThreatDrag, 1, 1e5);
      finite("rivalry.damage", c.rivalry.damage, 1, 2); finite("rivalry.resistance", c.rivalry.resistance, 0.1, 1); finite("rivalry.health", c.rivalry.health, 1, 2);
      if (c.rivalry.signalRegion !== undefined) finite("rivalry.signalRegion", c.rivalry.signalRegion, 0, 5, true);
    }
  }
  if (d.wields !== undefined) wieldFaults(d, defs, errors, attack, ai, finite);
  if (d.camera) {
    finite("camera.height", d.camera.height, 0.1, 16); finite("camera.distance", d.camera.distance, 1, 32);
    if (d.camera.forward !== undefined) finite("camera.forward", d.camera.forward, -16, 16);
    if (d.camera.avoidBody !== undefined && typeof d.camera.avoidBody !== "boolean") errors.push(`${d.id}: camera.avoidBody must be a boolean`);
  }
  return errors;
}

/** One wield at most: the pose word says only whether it holds one (HOLD_WIELD in shared/sim/creature-actions.ts). */
function wieldFaults(d: SpeciesDef, defs: readonly Def[], errors: string[], attack: (a: CreatureAttackDef | undefined) => void, ai: (c: CreatureGroundActions) => void, finite: Finite): void {
  const list = d.wields;
  if (!Array.isArray(list) || list.length > 1) { errors.push(`${d.id}: wields lists at most one item`); return; }
  // A swimmer's and a flyer's poses read the look bits a wielder's word takes (EntityStore.pose).
  if (d.class !== "creature" || d.fly || d.vehicle || d.aquatic) errors.push(`${d.id}: wields is for a ground creature`);
  if (d.combat?.modes || d.combat?.charge) errors.push(`${d.id}: a creature that wields has no plate modes and no charge`);
  const unit = (name: string, v: readonly number[] | undefined): number[] | null => {
    const ok = Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.hypot(...v) > .5 && Math.hypot(...v) < 2;
    if (!ok) errors.push(`${d.id}: wields ${name} must be a direction [x, y, z] of about unit length`);
    return ok ? v.map(x => x / Math.hypot(...v)) : null;
  };
  for (const w of list) {
    const item = defs.find(x => x.id === w.item);
    if (item?.type !== "item" || !item.heavy) errors.push(`${d.id}: wields item ${w.item} must be a heavy item`);
    else if (!item.heavy.blade) errors.push(`${d.id}: ${w.item} needs its heavy.blade to be wielded`);
    if (typeof w.socket !== "string" || !w.socket) errors.push(`${d.id}: wields needs the socket its grip sits at`);
    const along = unit("along", w.along), spine = unit("spine", w.spine);
    if (along && spine && Math.abs(along[0]! * spine[0]! + along[1]! * spine[1]! + along[2]! * spine[2]!) > .05) errors.push(`${d.id}: wields along and spine must be square to each other`);
    if (w.hold && (!w.hold.clip || !Array.isArray(w.hold.bones) || w.hold.bones.length === 0 || w.hold.bones.some((x: unknown) => typeof x !== "string" || !x))) errors.push(`${d.id}: wields hold needs its clip and the bones it closes`);
    attack(w.primary);
    attack(w.secondary);
    for (const a of [w.primary, w.secondary]) {
      if (a && (a.alternateClip || a.bones || a.impale)) errors.push(`${d.id}: a wielded attack moves the whole body, with one clip and no impale`);
      if (a && a.socket !== w.socket) errors.push(`${d.id}: a wielded attack's socket is the grip's`);
    }
    ai({ primary: w.primary, secondary: w.secondary, ...(w.ai ? { ai: w.ai } : {}) });
    if (w.moves) movesFaults(d, w, w.moves, errors, attack, finite);
  }
}

type Finite = (name: string, v: number | undefined, min: number, max: number, whole?: boolean) => void;

/** Sword play: each move's clips and timings in order, and no more than the controller's bits hold (shared/sim/wield.ts). */
function movesFaults(d: SpeciesDef, w: CreatureWieldDef, m: WieldMovesDef, errors: string[], attack: (a: CreatureAttackDef | undefined) => void, finite: Finite): void {
  const bad = (what: string): void => { errors.push(`${d.id}: wield moves: ${what}`); };
  // A move's clips and ticks. One that crosses re-grips by an odd count of half turns, after its blow and by its join.
  const move = (name: string, v: WieldMoveDef | undefined, crosses = false): SwordTiming | null => {
    const t = v?.timing, g = t?.regrip;
    if (!v?.clip || !v.alternateClip || !t) { bad(`${name} needs a clip for each side and its timing`); return null; }
    finite(`${name} frames`, t.frames, 2, 250, true);
    if (crosses !== !!t.crosses || crosses !== !!(g && g.turns & 1)) bad(`${name} ${crosses ? "ends" : "must not end"} on the other side`);
    if (g && !(g.from > (t.hit?.[1] ?? 0) && g.to > g.from && g.to <= (t.join ?? t.frames - 1))) bad(`${name} re-grips after its blow and by its join`);
    return t;
  };
  // A cut's window lies after its blow and before its join. The last cut of a string and a sweep have none.
  const cut = (name: string, c: WieldCutDef, chains: boolean): void => {
    const t = move(name, c, true), p = t?.press, join = t?.join;
    if (!t) return;
    attack(cutOf(w, c));
    if (!chains ? p || join !== undefined : !!p !== (join !== undefined)) bad(`${name} has a window and a join, or neither; the last cut none`);
    else if (p && !(p[0] > (t.hit?.[1] ?? p[0]) && p[1] >= p[0] && join! > p[1] && join! < t.frames)) bad(`${name}'s window lies after its blow and before its join`);
  };
  if (!m.rest?.clip || !m.rest.alternateClip) bad("rest needs a clip for each side");
  const string = Array.isArray(m.string) ? m.string : [];
  if (string.length < 1 || string.length > 3) bad("string has one to three cuts");
  string.forEach((c, i) => cut(`cut ${i + 1}`, c, i < string.length - 1));
  const s = m.sweep;
  if (s) {
    cut("sweep", s.cut, false);
    const full = move("wind", s.wind)?.frames ?? 0, first = move("wound", s.wound)?.glints?.[0] ?? 0;
    finite("sweep.min", s.min, 1, full, true);
    if (!(first > 0)) bad("the first glint comes after the wind-up");
    finite("sweep.glint", s.glint, 1, 250, true);
    finite("sweep.most", s.most, full + first + 1, 250, true);
    finite("sweep.look.low", s.look?.low, -90, 90); finite("sweep.look.high", s.look?.high, s.look?.low, 90);
    for (const lean of [s.lean?.low, s.lean?.high]) { finite("sweep.lean.pelvis", lean?.pelvis, -90, 90); finite("sweep.lean.neck", lean?.neck, -90, 90); }
    finite("sweep.quick", s.quick, 0, 10); finite("sweep.perfect", s.perfect, 0, 10);
    const c = s.crescent;
    if (c) {
      finite("crescent.at", c.at, 1, (s.cut?.timing?.frames ?? 2) - 1, true); finite("crescent.width", c.width, .1, 32); finite("crescent.radius", c.radius, .01, 8);
      finite("crescent.speed", c.speed, 1, 100); finite("crescent.reach", c.reach, 1, 64); finite("crescent.damage", c.damage, 0, 1e6);
      if (c.knockback !== undefined) finite("crescent.knockback", c.knockback, 0, 20);
      if (!DAMAGE_TYPES.includes(c.type)) bad("crescent damage type is unknown");
    }
  }
  if (m.toss) { move("toss", m.toss, true); finite("toss.stamina", m.toss.stamina, 0, 1e6); }
  const g = m.guard;
  if (g) {
    move("guard", g);
    finite("guard.min", g.min, 1, 250, true); finite("guard.most", g.most, g.min, 250, true);
    finite("guard.staminaPerSecond", g.staminaPerSecond, 0, 1e5); finite("guard.staminaPerDamage", g.staminaPerDamage, 0, 1e5);
    finite("guard.arc", g.arc, 1, 180); finite("guard.through", g.through, 0, 1);
    if (g.parry) { move("parry", g.parry); finite("parry.ticks", g.parry.ticks, 1, 250, true); finite("parry.cooldown", g.parry.cooldown, 0, 1023, true); }
  }
  if (!Array.isArray(m.recover) || m.recover.length !== 4) bad("recover lists lower, recoil, reel and thrown");
  else for (const r of m.recover) finite("recover.ticks", r?.ticks, 1, 250, true);
}
