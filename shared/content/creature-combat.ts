// Validation of the ground creature contracts, before any controller or contact evaluator sees them.
import type { CreatureAttackDef, CreatureGroundActions, CreatureHarvestFacet, CreatureWieldDef, Def, SpeciesDef, WieldCut, WieldCutDef, WieldMoves } from "./defs.ts";
import { DAMAGE_TYPES } from "../sim/damage.ts";
import { wieldMovesFaults } from "./kinds/wield-faults.ts";

export function groundActionsOf(d: SpeciesDef): CreatureGroundActions | undefined {
  const secondary = d.bite?.secondary;
  const c: CreatureGroundActions | undefined = d.combat ?? (secondary && { secondary, ai: secondary.rear && { rear: secondary.rear } });
  // A flyer with moves fights by them too: its step is then shared/sim/soar-late.ts.
  return c && d.fly?.soar ? { ...c, soar: d.fly.soar } : c;
}

/** A species' wield as the registry keeps it (Registry.wield): its item's content index, and its attacks as ground actions. */
export interface WieldFacet {
  readonly item: number;
  readonly def: CreatureWieldDef;
  readonly actions: CreatureGroundActions;
}

/** A cut as an attack: its ticks and its blow are its timing's, and its socket the grip's. */
export function cutOf(w: CreatureWieldDef, c: WieldCutDef): WieldCut {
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
    if (a.leaderOnly !== undefined && typeof a.leaderOnly !== "boolean") errors.push(`${d.id}: attack.leaderOnly must be boolean`);
    if (a.waterOnly !== undefined && typeof a.waterOnly !== "boolean") errors.push(`${d.id}: attack.waterOnly must be boolean`);
    if (a.braced !== undefined && typeof a.braced !== "boolean") errors.push(`${d.id}: attack.braced must be boolean`);
    if (a.fells !== undefined && typeof a.fells !== "boolean") errors.push(`${d.id}: attack.fells must be boolean`);
    if (a.alternateClip !== undefined && !a.alternateClip) errors.push(`${d.id}: alternate attack clip must be named`);
    finite("attack.radius", a.radius, 0.01, 8); finite("attack.reach", a.reach, a.radius, 32);
    finite("attack.damage", a.damage, 0, 1e6); finite("attack.stamina", a.stamina, 0, 1e6);
    finite("attack.ticks", a.ticks, 2, 250, true); finite("attack.lands", a.lands, 1, a.ticks - 1, true);
    finite("attack.through", a.through, a.lands, a.ticks - 1, true);
    if (!DAMAGE_TYPES.includes(a.type)) errors.push(`${d.id}: attack damage type is unknown`);
    if (a.leap !== undefined) {
      finite("attack.leap", a.leap, 1, a.lands - 1, true);
      if ((a !== d.combat?.primary && !a.impale) || a.braced || !d.jumpSpeed) errors.push(d.id + ": only a mobile primary or grab can leap");
    }
    if (a.cooldown !== undefined) finite("attack.cooldown", a.cooldown, 0, 1023, true);
    if (a.knockback !== undefined) finite("attack.knockback", a.knockback, 0, 20);
    if (a.torpor !== undefined) finite("attack.torpor", a.torpor, 0, 100);
    if (a.pierce !== undefined) finite("attack.pierce", a.pierce, 0, 1);
    if (a.siege !== undefined) finite("attack.siege", a.siege, 0, 100);
    if (a.spit) {
      const b = a.spit;
      if (a.socket !== "mouth" || b.element !== "poison" || b.count !== 1 || b.release !== a.lands || a.through !== a.lands) {
        errors.push(`${d.id}: spit needs a single mouth release on its contact tick`);
      }
      finite("spit.speed", b.speed, 1, 200);
      finite("spit.interval", b.interval, 1, 250, true);
      finite("spit.gravity", b.gravity, 0, 100);
      finite("spit.radius", b.radius, .01, 8);
      finite("spit.reach", b.reach, 1, 100);
      finite("spit.splash", b.splash, 0, 10);
      if (b.corrosion !== undefined) finite("spit.corrosion", b.corrosion, 1, 65535, true);
    }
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
    if (d.class !== "creature" || (d.fly && !d.fly.soar) || d.vehicle) errors.push(`${d.id}: combat is for a ground creature`);
    if (c.primary) attack(c.primary);
    else if (d.combat) errors.push(`${d.id}: combat needs a primary attack`);
    if (c.secondary) attack(c.secondary);
    if ((c.pack || c.secondary?.leaderOnly) && c.modes) errors.push(`${d.id}: a pack leader cannot switch modes`);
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
  if (d.wields !== undefined) wieldFaults(d, defs, errors, attack, ai);
  if (d.camera) {
    finite("camera.height", d.camera.height, 0.1, 16); finite("camera.distance", d.camera.distance, 1, 32);
    if (d.camera.forward !== undefined) finite("camera.forward", d.camera.forward, -16, 16);
    if (d.camera.avoidBody !== undefined && typeof d.camera.avoidBody !== "boolean") errors.push(`${d.id}: camera.avoidBody must be a boolean`);
  }
  return errors;
}

/** One wield at most: the pose word says only whether it holds one (HOLD_WIELD in shared/sim/creature-actions.ts). */
function wieldFaults(d: SpeciesDef, defs: readonly Def[], errors: string[], attack: (a: CreatureAttackDef | undefined) => void, ai: (c: CreatureGroundActions) => void): void {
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
    // Moves stand in for the first attack, and their sweep for the second.
    if (!w.moves || w.primary) attack(w.primary);
    if (!w.moves?.sweep || w.secondary) attack(w.secondary);
    for (const a of [w.primary, w.secondary]) {
      if (a && (a.alternateClip || a.bones || a.impale)) errors.push(`${d.id}: a wielded attack moves the whole body, with one clip and no impale`);
      if (a && a.socket !== w.socket) errors.push(`${d.id}: a wielded attack's socket is the grip's`);
    }
    const faults = w.moves ? wieldMovesFaults(d, w, attack) : [];
    errors.push(...faults);
    // The AI is checked against the attacks the moves stand in for, once they can be read.
    ai(w.moves && faults.length === 0 ? wieldOf(d, new Map())!.actions : { primary: w.primary, secondary: w.secondary, ...(w.ai ? { ai: w.ai } : {}) });
  }
}
