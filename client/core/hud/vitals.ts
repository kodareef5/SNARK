// The vitals: health, stamina, food, water, and oxygen and torpor while they matter.

import { STAMINA_UNITS } from "../../../shared/sim/character.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_TORPOR, V_WATER } from "../../../shared/sim/vitals.ts";
import { K_BUTTON, K_PANEL, type UiFrame } from "../ui/nodes.ts";
import { S_HUD_HIT, S_HUD_COUNT, S_HUD_KEY, S_ICE, S_KEY_SMALL, S_WARNING } from "../ui/style.ts";
import { filledVital } from "../ui/vitals.ts";
import { glass } from "../ui/skin.ts";

import { band, type HudWidget } from "./widget.ts";

/** Per vital: its optional label, then its filled icon. */
export const KEY_VITAL = 80;
/** From one vital to the next in their row by touch: an icon and the room a finger's press of it takes. */
export const VITAL_PITCH = 32;
/** Eight keys a vital: its picture, bar, fill, number and mark. The eight after the six vitals are the body's chip. */
const KEY_VITAL_ART = 9300;
export const KEY_BODY_CHIP = KEY_VITAL_ART + 48;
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
}

export const VITALS: HudWidget<VitalsModel> = {
  name: "vitals",
  bands: [band(KEY_VITAL, 12), band(KEY_VITAL_ART, 56)],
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
    vitals: [
      { id: "health", label: "Health", fraction: 1 },
      { id: "stamina", label: "Stamina", fraction: 1 },
      { id: "food", label: "Food", fraction: 1 },
      { id: "water", label: "Water", fraction: 1 },
      { id: "oxygen", label: "Oxygen", fraction: 1 },
      { id: "torpor", label: "Torpor", fraction: 0 },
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
    // Bars that change hands between the two bodies are no recovery.
    if ((was >= 0) !== play.on) for (const vital of model.vitals) vital.previous = undefined;
    for (const vital of model.vitals) {
      const previous = vital.previous;
      if (previous !== undefined && vital.fraction !== previous) {
        const better = vital.id === "torpor" ? vital.fraction < previous : vital.fraction > previous;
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
    const small = touch?.vitalPitch ?? Math.min(30, Math.max(21, Math.floor(room / 6)));
    const primary = compact ? small : Math.min(106, Math.floor((room - 4 * small) / 2));
    const playing = m.bodyHealth >= 0;
    // A tame played is told by its health, stamina, food and torpor alone.
    const hidden = (v: Vital): boolean => (v.id === "oxygen" && (playing || v.fraction >= 1)) || (v.id === "water" && playing) || (v.id === "torpor" && v.fraction <= 0);
    // Glass behind the row, as far as the last vital shown, so it reads against a bright sky.
    let width = 0;
    for (let i = 0; i < m.vitals.length; i++) if (!hidden(m.vitals[i]!)) width += i < 2 ? primary : small;
    if (playing) width += small + 4;
    const size = touch ? 19 / f.unit : Math.min(22, small - 5);
    if (touch) {
      glass(f, KEY_VITAL_ART + 7, touch.toolsX, at.mapY, width + 6 / f.unit, (47 + (show ? 6 : 0)) / f.unit, .34);
    } else glass(f, KEY_VITAL_ART + 7, x0 - 6, y - 6, width + 10, size + 15 + (show ? 12 : 0), .62);
    let x = x0;
    for (let i = 0; i < m.vitals.length; i++) {
      const v = m.vitals[i]!;
      if (hidden(v)) continue;
      const slot = i < 2 ? primary : small;
      const fraction = Math.max(0, Math.min(1, v.fraction));
      const percent = Math.round(fraction * 100);
      const key = KEY_VITAL_ART + i * 8;
      const hitKey = KEY_VITAL + i * 2 + 1;
      const depleted = v.id === "torpor" ? fraction >= 1 : fraction <= 0;
      const low = v.id === "torpor" ? fraction >= .8 : fraction < .2;
      const recovering = (v.recoveringUntil ?? 0) > m.vitalTick;
      const ink = depleted ? 0xff91a2 : recovering ? 0x91edcc : low ? 0xffd28c : i === 0 ? 0xe2f3ff : 0x91d4ee;
      const wide = i < 2 && !compact;
      const pos = wide ? x + 1 : x + (slot - size) / 2;
      const label = `${v.label} ${percent}%`;
      const flag = depleted ? "×" : recovering ? "↗" : low ? "!" : "";
      const icon = f.picture(key, pos, y, size, size, S_HUD_KEY, "ui:glass-" + v.id);
      if (icon) {
        if (touch) icon.alpha = .85;
        const hit = f.add(hitKey, K_BUTTON, x, y - 4, slot, size + 11, S_HUD_HIT);
        hit.label = label; hit.value = fraction; hit.interactive = controls && !touch;
      } else filledVital(f, hitKey, i, pos, y, size, fraction, v.label, controls && !touch, false);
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
  },
};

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
