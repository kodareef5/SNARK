// The vitals: health, stamina, food, water, oxygen and torpor while they matter, and the weight carried.

import { JET_CAPACITY, MF_LADEN, STAMINA_UNITS } from "../../../shared/sim/character.ts";
import { SUIT_STEP_DEFAULT } from "../../../shared/sim/suit-params.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_TORPOR, V_WATER } from "../../../shared/sim/vitals.ts";
import { K_BUTTON, K_PANEL, fitText, lineHeight, textWidth, type UiFrame } from "../ui/nodes.ts";
import { S_HUD_HIT, S_HUD_COUNT, S_HUD_KEY, S_ICE, S_KEY_SMALL, S_LABEL, S_WARNING, S_WARNING_LEFT } from "../ui/style.ts";
import { filledVital } from "../ui/vitals.ts";
import { kilograms } from "../ui/item-words.ts";
import { glass } from "../ui/skin.ts";

import { band, type HudWidget } from "./widget.ts";

/** Per vital: its optional label, then its filled icon. */
export const KEY_VITAL = 80;
/** From one vital to the next in their row by touch: an icon and the room a finger's press of it takes. */
export const VITAL_PITCH = 32;
/** Eight keys a vital: its picture, bar, fill, number and mark. The eight after the seven vitals are the body's chip. */
const KEY_VITAL_ART = 9300;
export const KEY_BODY_CHIP = KEY_VITAL_ART + 56;
/** The line under the row that says the survivor is carrying too much, and what to do. */
export const KEY_OVERWEIGHT = KEY_VITAL_ART + 64;
/** The bar of the tame ridden: its glass, name and level, then four keys for each of its health, stamina, food and weight. */
export const KEY_MOUNT = KEY_VITAL_ART + 70;
const MOUNT_BARS = ["health", "stamina", "food", "weight"] as const;
/** The share of its capacity from which a survivor is heavy: slower, and no sprint (server/survival.ts HEAVY). */
export const HEAVY_SHARE = 0.85;
/** Ticks the body's chip stays alert after its health falls. */
const BODY_ALERT_TICKS = 4 * 30;

export interface Vital {
  id: string;
  label: string;
  /** 0..1. */
  fraction: number;
  previous?: number;
  recoveringUntil?: number;
}

export interface VitalsModel {
  /** Stamina comes from the predicted body, the others from vitals evaluated at the server's tick. */
  vitals: Vital[];
  vitalTick: number;
  /** While a tame is played (client/core/play.ts) the vitals are its; the survivor's health share stands beside them. -1 when not. */
  bodyHealth: number;
  /** The tick the body's chip stops showing that its health fell. */
  bodyAlertUntil: number;
  /** Kilograms carried and the most before it cannot move; 0 for the most when unknown or a tame is played. */
  kg: number;
  most: number;
  /** Over its capacity in greaves that walk it on the suit's reserve (MF_LADEN), and whether that reserve can pay. */
  hauls: boolean;
  haulReady: boolean;
  /** The tame ridden (session.mount), its bars as shares, or null on foot. */
  mount: { name: string; level: number; health: number; stamina: number; food: number; weight: number } | null;
}

export const VITALS: HudWidget<VitalsModel> = {
  name: "vitals",
  bands: [band(KEY_VITAL, 14), band(KEY_VITAL_ART, 90)],
  press(key, m, settings) {
    if (key < KEY_VITAL || key >= KEY_VITAL + m.vitals.length * 2) return false;
    settings.vitalLabels = !settings.vitalLabels;
    settings.changed();
    return true;
  },
  make: () => ({
    vitalTick: 0,
    bodyHealth: -1,
    bodyAlertUntil: 0,
    kg: 0,
    most: 0,
    hauls: false,
    haulReady: true,
    mount: null,
    vitals: [
      { id: "health", label: "Health", fraction: 1 },
      { id: "stamina", label: "Stamina", fraction: 1 },
      { id: "food", label: "Food", fraction: 1 },
      { id: "water", label: "Water", fraction: 1 },
      { id: "oxygen", label: "Oxygen", fraction: 1 },
      { id: "torpor", label: "Torpor", fraction: 0 },
      { id: "weight", label: "Weight", fraction: 0 },
    ],
  }),
  fill(model, c) {
    const session = c.session, b = session.own;
    model.vitals[1]!.fraction = b.staminaMax > 0 ? b.stamina / (b.staminaMax * STAMINA_UNITS) : 0;
    const play = session.play, was = model.bodyHealth;
    if (session.hasVitals) {
      const v = session.vitals;
      const tick = session.serverTick;
      const fraction = (i: number): number => (v.max[i]! > 0 ? v.at(i, tick) / v.max[i]! : 1);
      model.vitals[0]!.fraction = fraction(V_HEALTH);
      model.vitals[2]!.fraction = fraction(V_FOOD);
      model.vitals[3]!.fraction = fraction(V_WATER);
      model.vitals[4]!.fraction = fraction(V_OXYGEN);
      model.vitals[5]!.fraction = v.max[V_TORPOR]! > 0 ? v.at(V_TORPOR, tick) / v.max[V_TORPOR]! : 0;
    }
    model.bodyHealth = !play.on ? -1 : session.hasVitals ? model.vitals[0]!.fraction : Math.max(0, was);
    if (play.on) {
      if (was >= 0 && model.bodyHealth < was - 0.001) model.bodyAlertUntil = session.serverTick + BODY_ALERT_TICKS;
      model.vitals[0]!.fraction = play.health;
      model.vitals[2]!.fraction = play.food;
      model.vitals[5]!.fraction = play.torpor;
    }
    // The weight is the survivor's own: a tame played shows none. Its share may pass 1, and the row tells it so.
    const carry = session.carryWeight;
    model.most = !play.on && carry && carry[1] > 0 ? carry[1] : 0;
    model.kg = model.most > 0 ? carry![0] : 0;
    model.vitals[6]!.fraction = model.most > 0 ? model.kg / model.most : 0;
    // Riding, the body's stamina is the mount's.
    const ride = play.on ? null : session.mount;
    model.mount = ride ? { name: ride.name, level: ride.level, health: ride.health, stamina: model.vitals[1]!.fraction, food: ride.food, weight: ride.weight } : null;
    model.hauls = (b.mflags & MF_LADEN) !== 0;
    const suit = session.registry.tamedMove[b.kind]?.suit ?? SUIT_STEP_DEFAULT;
    model.haulReady = b.jetSpent + suit.haulCost <= JET_CAPACITY;
    // Bars that change hands between the two bodies are no recovery.
    if ((was >= 0) !== play.on) for (const vital of model.vitals) vital.previous = undefined;
    for (const vital of model.vitals) {
      const previous = vital.previous;
      if (previous !== undefined && vital.fraction !== previous) {
        const better = vital.id === "weight" ? false : vital.id === "torpor" ? vital.fraction < previous : vital.fraction > previous;
        vital.recoveringUntil = better && vital.fraction > 0 && vital.fraction < .9999 ? session.serverTick + 45 : 0;
      }
      vital.previous = vital.fraction;
    }
    model.vitalTick = session.serverTick;
  },
  build(f, m, at) {
    const { options, controls, inspect, touch, left, mapX } = at;
    const show = options.vitalLabels || inspect;
    const x0 = touch?.vitalsX ?? left, y = touch?.vitalsY ?? f.top + 12;
    const room = (options.minimap ? mapX : at.right) - x0 - 7;
    const compact = !!touch || room < 270;
    const small = touch?.vitalPitch ?? Math.min(30, Math.max(21, Math.floor(room / 7)));
    const primary = compact ? small : Math.min(106, Math.floor((room - 5 * small) / 2));
    const playing = m.bodyHealth >= 0;
    // A tame played is told by its health, stamina, food and torpor alone. By touch the weight shows once it is heavy.
    const hidden = (v: Vital): boolean => (v.id === "oxygen" && (playing || v.fraction >= 1)) || (v.id === "water" && playing) || (v.id === "torpor" && v.fraction <= 0) ||
      (v.id === "weight" && (m.most <= 0 || (!!touch && v.fraction < HEAVY_SHARE)));
    // Glass behind the row, as far as the last vital shown, so it reads against a bright sky.
    let width = 0;
    for (let i = 0; i < m.vitals.length; i++) if (!hidden(m.vitals[i]!)) width += i < 2 ? primary : small;
    if (playing) width += small + 4;
    const size = touch ? 19 / f.unit : Math.min(22, small - 5);
    // Carrying more than it can, a line says why it stands still and what moves it: in the row's glass, or by touch in
    // a glass of its own beside the row, where the tools below leave no room.
    const over = !playing && m.most > 0 && m.kg >= m.most;
    const words = !over ? "" : touch ? (!m.hauls ? "Overweight: drop something" : m.haulReady ? "Overweight: hold Sprint to walk" : "Suit spent: stand to recharge") :
      !m.hauls ? "Overweight: drop something to move" : m.haulReady ? "Overweight: hold Shift to walk on suit power" : "Overweight: the suit is spent, stand still to recharge";
    const rowW = touch ? width + 6 / f.unit : Math.max(width + 10, over ? 270 : 0), rowH = touch ? (47 + (show ? 6 : 0)) / f.unit : size + 15 + (show ? 12 : 0) + (over ? 16 : 0);
    if (touch) glass(f, KEY_VITAL_ART + 7, touch.toolsX, at.mapY, rowW, rowH, .34);
    else glass(f, KEY_VITAL_ART + 7, x0 - 6, y - 6, rowW, rowH, .62);
    let x = x0;
    for (let i = 0; i < m.vitals.length; i++) {
      const v = m.vitals[i]!;
      if (hidden(v)) continue;
      const slot = i < 2 ? primary : small;
      const fraction = Math.max(0, Math.min(1, v.fraction));
      const percent = Math.round(fraction * 100);
      const key = KEY_VITAL_ART + i * 8;
      const hitKey = KEY_VITAL + i * 2 + 1;
      const rising = v.id === "torpor" || v.id === "weight";
      const depleted = rising ? fraction >= 1 : fraction <= 0;
      const low = v.id === "weight" ? fraction >= HEAVY_SHARE : v.id === "torpor" ? fraction >= .8 : fraction < .2;
      const recovering = (v.recoveringUntil ?? 0) > m.vitalTick;
      const ink = depleted ? 0xff91a2 : recovering ? 0x91edcc : low ? 0xffd28c : i === 0 ? 0xe2f3ff : 0x91d4ee;
      const wide = i < 2 && !compact;
      const pos = wide ? x + 1 : x + (slot - size) / 2;
      const label = v.id === "weight" ? `Weight ${kilograms(m.kg)} of ${kilograms(m.most)} kg` : `${v.label} ${percent}%`;
      const flag = depleted ? "×" : recovering ? "↗" : low ? "!" : "";
      const icon = f.picture(key, pos, y, size, size, S_HUD_KEY, "ui:glass-" + v.id);
      if (icon) {
        if (touch) icon.alpha = .85;
        const hit = f.add(hitKey, K_BUTTON, x, y - 4, slot, size + 11, S_HUD_HIT);
        hit.label = label; hit.value = fraction; hit.interactive = controls && !touch;
      } else filledVital(f, hitKey, i, pos, y, size, fraction, v.label, controls && !touch, false).label = label;
      const barX = touch ? pos : wide ? pos + size + 5 : x + 4;
      const barW = touch ? size : wide ? slot - size - 13 : slot - 8;
      const barY = y + size + (touch ? 5 / f.unit : wide ? -2 : 3);
      f.add(key + 1, K_PANEL, barX, barY, barW, 2, S_ICE).alpha = .25;
      if (fraction > 0) f.add(key + 2, K_PANEL, barX, barY, barW * fraction, 2, S_ICE).tint = ink;
      if (wide) f.text(key + 3, barX, y + 1, barW, S_HUD_COUNT, String(percent));
      if (flag) f.text(key + 4, pos + size - 2, y - 5, 12, S_WARNING, flag);
      if (show) f.text(KEY_VITAL + i * 2, x, barY + 3, slot, S_KEY_SMALL, compact ? String(percent) : v.label);
      x += slot;
    }
    if (playing) bodyChip(f, m, x + 4, y, small, size, !!touch, show);
    // Where the row's glass ends, or the overweight line's beside it by touch: the mount's bar stands after it.
    let end = touch ? touch.toolsX + rowW : x0 - 6 + rowW;
    if (over && touch) {
      const pad = 8 / f.unit, gx = end + 4 / f.unit, gw = Math.min(textWidth(words, S_WARNING_LEFT) + 2 * pad, at.mapX - 6 / f.unit - gx);
      glass(f, KEY_OVERWEIGHT + 1, gx, at.mapY, gw, rowH, .34);
      f.text(KEY_OVERWEIGHT, gx + pad, at.mapY + (rowH - lineHeight(S_WARNING_LEFT)) / 2, gw - 2 * pad, S_WARNING_LEFT, words);
      end = gx + gw;
    } else if (over) f.text(KEY_OVERWEIGHT, x0, y + size + 7 + (show ? 12 : 0), rowW - 12, S_WARNING_LEFT, words);
    // On desktop it stops short of the compass's glass, which stands in the middle (client/core/hud/compass.ts).
    const reach = touch ? at.mapX - 6 / f.unit : options.compass ? Math.min(x0 + room, f.width / 2 - 109) : x0 + room;
    if (m.mount && !mountBar(f, m.mount, end + (touch ? 4 / f.unit : 6), touch ? at.mapY : y - 6, rowH, y, small, size, reach, !!touch) && !touch) {
      // With no room beside the row, it stands under it.
      const gy = y - 6 + rowH + 4;
      mountBar(f, m.mount, x0 - 6, gy, size + 15, gy + 6, small, size, x0 + room, false);
    }
  },
};

/** The tame ridden, after the vitals: its name and level, then its health, stamina, food and weight as the row shows its own. */
function mountBar(f: UiFrame, m: NonNullable<VitalsModel["mount"]>, gx: number, gy: number, rowH: number, y: number, small: number, size: number, limit: number, touch: boolean): boolean {
  const pad = 6, room = limit - gx - 2 * pad, level = `Level ${m.level}`;
  let textW = Math.min(80, Math.max(textWidth(m.name || "Mount", S_LABEL), textWidth(level, S_LABEL)) + 6);
  // The bars close up to fit before the name and level go; by touch they keep the finger's pitch.
  const least = touch ? small : 21;
  let pitch = Math.min(small, Math.floor((room - textW) / 4));
  if (pitch < least) [textW, pitch] = [0, Math.min(small, Math.floor(room / 4))];
  if (pitch < least) return false;
  const w = 2 * pad + textW + 4 * pitch, name = fitText(m.name || "Mount", textW, S_LABEL);
  glass(f, KEY_MOUNT, gx, gy, w, rowH, touch ? .34 : .62);
  if (textW) {
    f.text(KEY_MOUNT + 1, gx + pad, y - 4, textW, S_LABEL, name);
    f.text(KEY_MOUNT + 2, gx + pad, y + 11, textW, S_LABEL, level);
  }
  MOUNT_BARS.forEach((id, i) => {
    const x = gx + pad + textW + i * pitch, v = Math.max(0, Math.min(1, m[id])), key = KEY_MOUNT + 4 + i * 4;
    const low = id === "weight" ? v >= HEAVY_SHARE : v < .2;
    const icon = f.picture(key, x + (pitch - size) / 2, y, size, size, S_HUD_KEY, "ui:glass-" + id);
    if (icon && touch) icon.alpha = .85;
    const hit = f.add(key + 1, K_BUTTON, x, y - 4, pitch, size + 11, S_HUD_HIT);
    hit.label = `${m.name || "Mount"}: ${id} ${Math.round(v * 100)}%`; hit.value = v; hit.interactive = false;
    const barY = y + size + (touch ? 5 / f.unit : 3);
    f.add(key + 2, K_PANEL, x + 4, barY, pitch - 8, 2, S_ICE).alpha = .25;
    if (v > 0) f.add(key + 3, K_PANEL, x + 4, barY, (pitch - 8) * v, 2, S_ICE).tint = low ? 0xffd28c : 0x91d4ee;
  });
  return true;
}


/** The survivor's own health while a tame is played: a small chip after the tame's vitals, alert for a while after it falls. */
function bodyChip(f: UiFrame, m: VitalsModel, x: number, y: number, slot: number, size: number, touch: boolean, show: boolean): void {
  const fraction = Math.max(0, Math.min(1, m.bodyHealth)), percent = Math.round(fraction * 100);
  const alert = m.bodyAlertUntil > m.vitalTick;
  const chip = size * .8, pos = x + (slot - chip) / 2, top = y + (size - chip) / 2;
  const ink = alert || fraction < .2 ? 0xff91a2 : 0xe2f3ff;
  const icon = f.picture(KEY_BODY_CHIP + 1, pos, top, chip, chip, S_HUD_KEY, "ui:glass-health");
  if (icon) icon.tint = ink;
  // Its touch area is keyed before its icon, so it lies under it.
  const hit = f.add(KEY_BODY_CHIP, K_BUTTON, x, y - 4, slot, size + 11, S_HUD_HIT);
  hit.label = `Your body: health ${percent}%${alert ? ", hurt" : ""}`; hit.value = fraction; hit.interactive = false;
  const barX = x + 4, barW = slot - 8, barY = y + size + (touch ? 5 / f.unit : 3);
  f.add(KEY_BODY_CHIP + 2, K_PANEL, barX, barY, barW, 2, S_ICE).alpha = .25;
  if (fraction > 0) f.add(KEY_BODY_CHIP + 3, K_PANEL, barX, barY, barW * fraction, 2, S_ICE).tint = ink;
  if (alert) f.text(KEY_BODY_CHIP + 4, pos + chip - 2, y - 5, 12, S_WARNING, "!");
  if (show) f.text(KEY_BODY_CHIP + 5, x, barY + 3, slot, S_KEY_SMALL, touch ? String(percent) : "Body");
}
