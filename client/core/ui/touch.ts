// The touch layout draws the movement pad, view contact and field controls.
//
// Nothing imports this module's values but a page that is touched: the interface holds it as `Ui.layer`, which the
// shell fetches when a finger is first used, so a page played with a mouse or a pad never downloads the layout or the
// sheet's stand-in (D871). Import its types freely; import a value from here and every page pays for it.

export { installMobileArt } from "./mobile-art.ts";
export { protectPlay, TouchBack } from "../touch-guard.ts";

import { gunName } from "../../../shared/admin-gun.ts";
import type { HudModel } from "../hud.ts";
import { KEY_TOUCH_BUTTON, KEY_ZONE_LOOK, KEY_ZONE_MOVE, T_AIM, T_ATTACK, T_CANCEL, T_DOWN, T_FOLLOW, T_FOLLOW_ONE, T_HOLD, T_JUMP, T_LOWER, T_MELEE, T_MIC, T_MORE, T_ORBIT, T_PACK, T_PULSE, T_RAISE, T_RELOAD, T_ROLL, T_ROTATE, T_SHIFT, T_SIC, T_SNAP, T_STANCE, T_STAY, T_STAY_ONE, T_USE, T_VIEW, T_VISOR, type TouchPlay } from "../touch.ts";
import { usePrompt } from "./use-prompt.ts";
import { K_HOLD, K_IMAGE, fitText, textWidth, type UiFrame, type UiNode } from "./nodes.ts";
import { S_KEY, S_LABEL, S_PROMPT } from "./style.ts";
import { BODY, ICON, ICON_COLUMNS, ICON_Y, IMAGE_TOUCH, I_AIM, I_ANCHOR, I_ATTACK, I_BAG, I_BRAKE, I_CANCEL, I_CREATURE, I_CROUCH, I_DOWN, I_JUMP, I_LEFT, I_LIGHTS, I_MELEE, I_MIC, I_MORE, I_ORBIT, I_PLACE, I_PROPELLER, I_RELOAD, I_RIGHT, I_ROTATE, I_ROTOR, I_SNAP, I_SPRINT, I_UP, I_VARIANT, I_VIEW, I_WHISTLE, I_WINGS, PART, PILL_BODY, PILL_CAP, PILL_H, PILL_W, PILL_Y, P_KNOB, P_RING, P_ROUND, TOUCH_HEIGHT, TOUCH_URL, TOUCH_WIDTH, touchPixels } from "./touch-art.ts";

import * as touchDock from "./touch-dock.ts";
export { touchDock };

/** Each button reserves four pictures. The lit prompt needs six. */
const KEY_TOUCH_ART = 3300000, KEY_TOUCH_PROMPT = KEY_TOUCH_ART + 800;
/** The share of the canvas's width the move zone takes, from the left. */
export const MOVE_SHARE = 0.5;
const MARGIN = 12;
/** Sizes, in units: the buttons across and the height of a pill. */
const ATTACK = 76, BUTTON = 56, SMALL = 48, PILL = 44;
const GAP = 8;
/**
 * The cluster is an arc about Attack, which stands in the corner: a thumb pivots there and its tip sweeps the rest.
 * Each is a distance from Attack's middle and an angle from straight right, turning up and over to the left. The
 * distances leave a finger's gap between neighbours, and between their boxes, which is what a press is tested against.
 */
const ARC = 88, OUTER = 156;
/** The places on the arcs, by angle: three on the near one, four on the far one. Which button has which is the situation's. */
const NEAR = [95, 140, 185] as const, FAR = [100, 125, 153, 176] as const;
/** From one place to the next along the foot of the cluster, where a canvas too short for the far arc's top puts its two highest. */
const ALONG = SMALL + GAP;
/** What the body is doing, which decides the cluster. */
export type Situation = "foot" | "flyer" | "swimmer" | "building" | "placing";
/** How far left of the canvas's right margin the cluster reaches, and how far above its foot. */
const CLUSTER_W = ATTACK / 2 + OUTER + SMALL / 2, CLUSTER_H = ATTACK / 2 + OUTER + SMALL / 2;
const RADIANS = Math.PI / 180;

/** The phone's upper instruments share safe insets and 44 CSS pixel targets. */
export interface TouchPlan {
  drawBelt: typeof touchDock.drawBelt;
  vitalsX: number; vitalsY: number; vitalPitch: number; topEnd: number;
  toolsX: number; toolsY: number; toolSize: number; under: number; stackY: number;
  map: number; mapX: number; mapY: number; mic: boolean;
}
const plan: TouchPlan = {
  drawBelt: touchDock.drawBelt,
  vitalsX: 0, vitalsY: 0, vitalPitch: 0, topEnd: 0, toolsX: 0, toolsY: 0,
  toolSize: 0, under: 0, stackY: 0, map: 64, mapX: 0, mapY: 0, mic: false,
};

export const vitalsPlan = plan;

/** The plan for this canvas. The same object each time. */
export function touchPlan(f: UiFrame, _muted: boolean, mic = false): TouchPlan {
  const px = 1 / f.unit, width = f.width / px, height = f.height / px;
  const portrait = height > width, short = !portrait && height <= 510;
  const gutter = (width <= 600 ? 9 : 20) * px;
  const left = Math.max(f.left, gutter), top = Math.max(f.top, (short ? 7 : 16) * px);
  plan.mic = mic;
  plan.vitalPitch = (width <= 600 ? 25 : 27) * px;
  plan.vitalsX = left + 3 * px;
  plan.vitalsY = top + 10.5 * px;
  plan.topEnd = left + 4 * plan.vitalPitch + 8 * px;
  plan.toolSize = 44 * px;
  plan.toolsX = left;
  plan.toolsY = top + (short ? 39 : 44) * px;
  plan.under = plan.toolsY + plan.toolSize;
  plan.stackY = plan.under;
  plan.map = (portrait ? 45 : short ? 48 : Math.min(83, Math.max(55, width * .072))) * px;
  plan.mapX = f.width - Math.max(f.right, gutter) - plan.map;
  plan.mapY = top;
  return plan;
}

function art(f: UiFrame, key: number, x: number, y: number, w: number, h: number, sx: number, sy: number, sw: number, sh: number): UiNode {
  f.images[IMAGE_TOUCH] ??= TOUCH_URL ? { width: TOUCH_WIDTH, height: TOUCH_HEIGHT, data: new Uint8ClampedArray(0), version: 0, url: TOUCH_URL, smooth: true } : touchPixels();
  const n = f.add(key, K_IMAGE, x, y, w, h, S_LABEL);
  n.image = IMAGE_TOUCH;
  n.sx = sx; n.sy = sy; n.sw = sw; n.sh = sh;
  return n;
}

/** A part of the sheet drawn so that its body is `d` across, about `cx`, `cy`. */
function part(f: UiFrame, key: number, which: number, cx: number, cy: number, d: number): UiNode {
  const cell = d / BODY;
  return art(f, key, cx - cell / 2, cy - cell / 2, cell, cell, which * PART, 0, PART, PART);
}

/** A button `d` across about `cx`, `cy`: its glass, lit while held, its glyph, and what a finger presses. Returns its bit. */
function button(f: UiFrame, t: TouchPlay, b: number, cx: number, cy: number, d: number, glass: number, icon: number, label: string, lit = false, caption = false): number {
  part(f, KEY_TOUCH_ART + b * 4, glass + (lit || t.held(b) ? 1 : 0), cx, cy, d);
  if (TOUCH_URL && !caption) art(f, KEY_TOUCH_ART + b * 4 + 1, cx - d * 0.44, cy - d * 0.44, d * 0.88, d * 0.88, (icon % ICON_COLUMNS) * ICON, ICON_Y + Math.floor(icon / ICON_COLUMNS) * ICON, ICON, ICON);
  const n = f.add(KEY_TOUCH_BUTTON + b, K_HOLD, cx - d / 2, cy - d / 2, d, d, S_KEY);
  // Without the painted sheet a button says what it is.
  if (!TOUCH_URL || caption) n.text = fitText(label, d, S_KEY);
  n.label = label; n.interactive = true;
  return 1 << b;
}

/**
 * The sheet's pill with its body at `x`, `y`, `w` by `h`, lit or at rest, as three pictures from `key`: the ends keep
 * their shape and the middle stretches. The slices meet on whole pixels, or a seam shows between them.
 */
export function pill(f: UiFrame, key: number, x: number, y: number, w: number, h: number, lit: boolean): void {
  const cell = h / BODY, k = cell / PILL_H, edge = ((PILL_W - PILL_BODY) / 2) * k, cap = PILL_CAP * k;
  const x0 = f.snap(x - edge), x1 = f.snap(x - edge + cap), x2 = f.snap(x + w + edge - cap), x3 = f.snap(x + w + edge), y0 = y + h / 2 - cell / 2;
  // Pressed, the lit pill glows through the one at rest, so the words on it can still be read.
  for (let pass = 0; pass <= (lit ? 1 : 0); pass++) {
    const sx0 = pass * PILL_W, k0 = key + pass * 3, alpha = pass ? 0.5 : 1;
    art(f, k0, x0, y0, x1 - x0, cell, sx0, PILL_Y, PILL_CAP, PILL_H).alpha = alpha;
    art(f, k0 + 1, x1, y0, Math.max(1, x2 - x1), cell, sx0 + PILL_CAP, PILL_Y, PILL_W - PILL_CAP * 2, PILL_H).alpha = alpha;
    art(f, k0 + 2, x2, y0, x3 - x2, cell, sx0 + PILL_W - PILL_CAP, PILL_Y, PILL_CAP, PILL_H).alpha = alpha;
  }
}

/** Chat opens below the vitals and above the phone keyboard. */
export function chatTop(f: UiFrame, touch: TouchPlan): { top: number; bottom: number } {
  // On its side a phone's keyboard leaves less than half the screen, and the box may cover the vitals to keep in it;
  // upright there is room under them.
  const bottom = Math.min(touch.under + 113, f.top + (f.height - f.top - f.bottom) * .43);
  return { top: Math.max(f.top, bottom - 113), bottom };
}

/** The two zones, under everything else the HUD draws: call before it. While `building` a fixed stick's ring stays over the build strip. */
export function touchZones(f: UiFrame, t: TouchPlay, building = false): void {
  if (!t.floatingPad) {
    const portrait = f.height > f.width;
    const radius = t.padRadius / f.unit;
    t.stickX = Math.min(f.width * MOVE_SHARE - radius, f.left + (portrait ? 84 : 128) / f.unit);
    t.stickY = f.height - f.bottom - (portrait ? 128 : 84) / f.unit;
    // Upright the build strip runs under the stick; on its side it starts right of it. A held stick does not move.
    if (portrait && building && !t.stick) t.stickY = Math.min(t.stickY, touchDock.stripRow(f, t.padRadius).y - radius - 4 / f.unit);
  }
  const split = Math.round(f.width * MOVE_SHARE);
  const move = f.add(KEY_ZONE_MOVE, K_HOLD, 0, 0, split, f.height, S_KEY);
  move.label = "Move"; move.interactive = true;
  const look = f.add(KEY_ZONE_LOOK, K_HOLD, split, 0, f.width - split, f.height, S_KEY);
  look.label = "Tap to use the held item, drag to look"; look.interactive = true;
}

/** Voice keeps its own hold target below the vital signs. */
export function touchBar(f: UiFrame, t: TouchPlay, mic: boolean): number {
  if (!mic) return 0;
  const { toolsX, toolsY: y, toolSize: side } = touchPlan(f, false, mic);
  const x = toolsX + 2 * side, size = 23 / f.unit;
  if (TOUCH_URL) {
    const icon = art(f, KEY_TOUCH_ART + T_MIC * 4, x + (side - size) / 2, y + (side - size) / 2, size, size,
      I_MIC % ICON_COLUMNS * ICON, ICON_Y + Math.floor(I_MIC / ICON_COLUMNS) * ICON, ICON, ICON);
    icon.alpha = t.held(T_MIC) ? 1 : .76;
  }
  const hit = f.add(KEY_TOUCH_BUTTON + T_MIC, K_HOLD, x, y, side, side, S_KEY);
  hit.interactive = true; hit.label = "Talk";
  if (!TOUCH_URL) hit.text = "Mic";
  return 1 << T_MIC;
}

/** The drone flies forward on its own. The right thumb steers and the left toggles boost. */
export function touchDrone(f: UiFrame, t: TouchPlay): number {
  t.rim = false; t.worldAction = false;
  touchContacts(f, t, "", false);
  return button(f, t, T_SHIFT, f.left + MARGIN + BUTTON / 2, f.height - f.bottom - MARGIN - BUTTON / 2, BUTTON, P_ROUND, I_SPRINT, "Boost", t.shifted);
}

/** The fixed pad stays visible between contacts. */
function touchContacts(f: UiFrame, t: TouchPlay, item = "", showFixed = true): void {
  t.width = f.width; t.height = f.height;
  const k = KEY_TOUCH_ART + 900;
  if (t.stick || (showFixed && !t.floatingPad)) {
    const ring = 2 * t.padRadius * (t.floatingPad ? t.contactScale(false) : 1) / f.unit, knob = ring * .39;
    const base = f.picture(k, t.stickX - ring / 2, t.stickY - ring / 2, ring, ring, S_LABEL, "ui:glass-touch-move")
      ?? part(f, k, P_RING, t.stickX, t.stickY, ring * .89);
    base.alpha = t.stick ? 1 : .58;
    const x = t.stickX + t.knobX * .74, y = t.stickY + t.knobY * .74;
    const cap = f.picture(k + 1, x - knob / 2, y - knob / 2, knob, knob, S_LABEL, "ui:glass-touch-knob")
      ?? part(f, k + 1, P_KNOB, x, y, knob * .83);
    cap.alpha = t.stick ? 1 : .72;
  }
  if (t.action) {
    const ring = (t.looking ? 66 : 86) * t.contactScale(true) / f.unit, size = ring * .42;
    const circle = f.picture(k + 2, t.actionX - ring / 2, t.actionY - ring / 2, ring, ring, S_LABEL, t.looking ? "ui:glass-touch-look" : "ui:glass-touch-look-lit")
      ?? part(f, k + 2, P_RING, t.actionX, t.actionY, ring * .89);
    circle.alpha = t.looking ? .58 : t.lingering ? .43 : .95;
    const x = t.actionX - size / 2, y = t.actionY - size / 2;
    const gem = (item && f.picture(k + 3, x, y, size, size, S_LABEL, item)) ||
      f.picture(k + 3, x, y, size, size, S_LABEL, "ui:glass-emblem") ||
      part(f, k + 3, P_KNOB, t.actionX, t.actionY, size * .82);
    gem.alpha = t.looking || t.lingering ? .23 : 1;
  }
}

/**
 * The stick and the right-hand cluster, over the HUD: call after it. `hotbarRight` and `hotbarTop` say where the hotbar
 * is, which the cluster stands above where it would reach it, and `mapFoot` where the minimap ends, which the prompt's
 * pill stays below. Returns the bits of the buttons it showed.
 */
export function touchControls(f: UiFrame, t: TouchPlay, m: HudModel, situation: Situation, hotbarRight: number, hotbarTop: number, mapFoot: number, creature = false, controlsVisible = true): number {
  const driving = m.vehicle?.active === true, v = driving ? m.vehicle! : null;
  // What a wielder's buttons say (hud/sword.ts): the cut, the second attack, the toss and the guard.
  const sword = !driving && m.sword?.on ? m.sword.touch : null;
  const says = !driving && (situation === "flyer" || situation === "foot") ? m.mountSays : null;
  const auxiliary = t.tools || driving || situation !== "foot" || sword !== null || !!says;
  // The right wheel's hub keeps its column at the edge.
  const rim = touchDock.actionRimWidth(f.unit) + touchDock.RIM_PADDING;
  const left = f.left + MARGIN, right = f.width - f.right - Math.max(MARGIN + 35, rim / f.unit);
  let bottom = f.height - f.bottom - MARGIN;
  // Above the hotbar and the line over it that says what is loaded, where the cluster would reach them.
  if (hotbarRight + GAP > right - CLUSTER_W) bottom = hotbarTop - GAP - 22;
  // And above the build strip.
  if (situation === "building") bottom = Math.min(bottom, touchDock.stripRow(f, t.padRadius).y - GAP);
  t.rim = !driving;
  t.aloft = !driving && m.jetGear !== 0 && !m.jetGrounded;
  t.worldAction = !driving && !m.adminGun;
  touchContacts(f, t, m.hotbar[m.held]?.id);
  if (!controlsVisible) return 0;
  const ax = right - ATTACK / 2, ay = bottom - ATTACK / 2;
  let shown = 0;
  // Where the far arc's top would reach the minimap (a small phone on its side), its two highest places lie along
  // the cluster's foot instead, left of the lowest.
  const low = bottom - CLUSTER_H < mapFoot + GAP, last = FAR[FAR.length - 1]! * RADIANS;
  // Upright the lower zoom buttons would cover the stick. Keep the row just above Jump.
  const zoomRow = m.zooming && situation === "foot" && !driving && !t.more && f.height > f.width;
  // A button on the near arc (`place` 0 to 2) or the far one (3 to 6), `d` across. With `caption` it shows its label, not its glyph.
  const at = (b: number, place: number, d: number, icon: number, label: string, lit = false, caption = v?.board): void => {
    const far = place >= NEAR.length, angle = (far ? FAR[place - NEAR.length]! : NEAR[place]!) * RADIANS, out = far ? OUTER : ARC;
    if (zoomRow && far) {
      const x = right - BUTTON / 2 - (place - (auxiliary ? 3 : 4)) * (BUTTON + GAP);
      shown |= button(f, t, b, x, bottom - CLUSTER_H + BUTTON / 2, d, P_ROUND, icon, label, lit, caption);
    } else if (low && (place === 3 || place === 4)) shown |= button(f, t, b, ax + OUTER * Math.cos(last) - ALONG * (place - 2), ay - OUTER * Math.sin(last), d, P_ROUND, icon, label, lit, caption);
    else shown |= button(f, t, b, ax + out * Math.cos(angle), ay - out * Math.sin(angle), d, P_ROUND, icon, label, lit, caption);
  };
  const corner = (b: number, icon: number, label: string, caption = v?.board): void => { shown |= button(f, t, b, ax, ay, ATTACK, P_ROUND, icon, label, false, caption); };
  if (m.adminGun) {
    corner(T_ATTACK, I_ATTACK, gunName(m.adminGun.mode), true);
    at(T_PULSE, 2, BUTTON, I_ROTATE, "Mode", false, true);
    at(T_RELOAD, 1, BUTTON, I_CANCEL, "Stow", false, true);
    if (t.tools) at(T_JUMP, 0, BUTTON, I_JUMP, "Jump");
    return shown;
  }
  if (v?.board) {
    // The stick picks each trick's variant as it is pressed; in the air it spins the rider.
    corner(T_JUMP, I_JUMP, "Ollie");
    at(T_RELOAD, 0, BUTTON, I_ROTATE, "Flip");
    at(T_ROLL, 1, BUTTON, I_CROUCH, "Grab");
    at(T_SHIFT, 2, BUTTON, I_SNAP, "Edge", t.shifted);
    at(T_HOLD, 3, SMALL, I_ANCHOR, "Manual");
    at(T_SNAP, 4, SMALL, I_LEFT, "Revert");
    at(T_MELEE, 5, SMALL, I_RIGHT, "Special");
    at(T_MORE, 6, SMALL, I_MORE, t.more ? "Close" : "Tricks", t.more);
  } else if (v?.jet) {
    corner(T_JUMP, I_UP, "Climb in VTOL");
    at(T_ROLL, 2, BUTTON, I_DOWN, "Descend in VTOL");
    at(T_DOWN, 1, BUTTON, I_BRAKE, "Brake");
    at(T_HOLD, 0, BUTTON, I_ROTOR, "Toggle VTOL", v.vtol);
    at(T_SHIFT, 5, SMALL, I_SPRINT, "Afterburner", t.shifted);
    at(T_VIEW, 6, SMALL, I_VIEW, "View");
  } else if (v?.rotor) {
    // A helicopter: the collective under the thumb, yaw side by side above it, and the rest about them.
    corner(T_JUMP, I_UP, "Collective up");
    at(T_DOWN, 2, BUTTON, I_DOWN, "Collective down");
    at(T_SNAP, 4, SMALL, I_LEFT, "Yaw left");
    at(T_RELOAD, 3, SMALL, I_RIGHT, "Yaw right");
    at(T_ROLL, 0, BUTTON, I_ROTOR, "Flight mode");
    at(T_HOLD, 1, BUTTON, I_ANCHOR, "Hold to recover");
    at(T_SHIFT, 5, SMALL, I_SPRINT, "Agile", t.shifted);
    at(T_VIEW, 6, SMALL, I_VIEW, "View");
  } else if (v?.boat) {
    corner(T_JUMP, I_ANCHOR, "Neutral");
    at(T_SHIFT, 1, BUTTON, I_PROPELLER, "Precision throttle", t.shifted);
    at(T_VIEW, 0, BUTTON, I_VIEW, "View");
  } else if (v) {
    corner(T_JUMP, I_BRAKE, "Brake");
    at(T_VIEW, 0, BUTTON, I_VIEW, "View");
    if (v.lightMode >= 0) at(T_ORBIT, 1, BUTTON, I_LIGHTS, "Lights");
    if (v.thrusters) {
      // A thruster car: the boost latched on like a helicopter's agile mode, and a flip whose way is the stick's.
      at(T_SHIFT, 2, BUTTON, I_SPRINT, "Boost", t.shifted);
      at(T_SNAP, 3, SMALL, I_UP, "Flip");
    }
  } else if (situation === "placing") {
    corner(T_ATTACK, I_PLACE, "Place");
    at(T_ROTATE, 0, BUTTON, I_RIGHT, "Turn right");
    at(T_SNAP, 1, BUTTON, I_LEFT, "Turn left");
    at(T_CANCEL, 2, BUTTON, I_CANCEL, "Cancel");
  } else if (situation === "building") {
    // Each button presses the key its row names (editor-keys.ts BUILD_KEYS): R, T, Q, the arrows, and Escape as a finger's cancel.
    corner(T_ATTACK, I_PLACE, "Place");
    at(T_RELOAD, 0, BUTTON, I_ROTATE, "Rotate");
    at(T_FOLLOW_ONE, 1, BUTTON, I_VARIANT, "Next form; hold and drag for the wheel of forms");
    at(T_SNAP, 2, BUTTON, I_SNAP, "Next snap point; hold for free placement");
    at(T_RAISE, 3, SMALL, I_UP, "Raise");
    at(T_LOWER, 4, SMALL, I_DOWN, "Lower");
    at(T_CANCEL, 5, SMALL, I_CANCEL, "Put away");
  } else if (m.sportStyle) {
    corner(T_ATTACK, I_ATTACK, "Hold to throw · drag to aim");
    at(T_RELOAD, 0, BUTTON, I_ROTATE, "Change throw · " + m.sportStyle);
    at(T_JUMP, 1, SMALL, I_JUMP, "Jump");
  } else if (m.playButton) {
    at(T_RELOAD, 0, BUTTON, I_ROTATE, m.playButton);
  } else if (auxiliary || m.visor) {
    if (auxiliary) {
      corner(T_ATTACK, I_ATTACK, sword?.[0] || says?.[0] || "Attack", sword !== null);
      at(T_MORE, 3, SMALL, I_MORE, t.more ? "Back" : "More", t.more);
    }
    if (t.more) {
      // The second page: a blow by hand, the view and the orbit camera, and the whistles to every creature that hears.
      at(T_MELEE, 0, BUTTON, I_MELEE, "Melee");
      at(T_VIEW, 1, BUTTON, I_VIEW, "View");
      at(T_ORBIT, 2, BUTTON, I_ORBIT, "Orbit camera");
      // To the creature looked at, where one is; else to every one that hears.
      if (creature) { at(T_FOLLOW_ONE, 4, SMALL, I_WHISTLE, "Whistle: this one follow"); at(T_STAY_ONE, 5, SMALL, I_ANCHOR, "Whistle: this one stay"); }
      else { at(T_FOLLOW, 4, SMALL, I_WHISTLE, "Whistle: all follow"); at(T_STAY, 5, SMALL, I_ANCHOR, "Whistle: all stay"); }
      at(T_SIC, 6, SMALL, I_CREATURE, "Whistle: attack this target");
    } else if (sword) {
      // A mount with a sword in its jaws: a button for each move its wield has, by the move's name. The second attack
      // is held and let go for a sweep, and its finger's drag picks the height. The guard is up while its button is held.
      if (sword[2]) at(T_RELOAD, 0, BUTTON, I_ROTATE, sword[2], false, true);
      if (sword[3]) at(T_ROLL, 1, BUTTON, I_CROUCH, sword[3], false, true);
      if (sword[1]) at(T_PULSE, 2, BUTTON, I_AIM, sword[1], false, true);
    } else {
      const flyer = situation === "flyer";
      if (auxiliary) at(T_JUMP, 0, BUTTON, flyer ? I_WINGS : I_JUMP, flyer ? "Take off or land" : "Jump");
      // A flyer with moves has no roll: on the ground its buttons are its pounce and its second attack, in the air its brake.
      if (flyer && says) {
        if (says[2]) at(T_ROLL, 1, BUTTON, I_CROUCH, says[2]);
        if (says[1]) at(T_PULSE, 2, BUTTON, I_AIM, says[1]);
        else at(T_HOLD, 2, BUTTON, I_BRAKE, "Brake");
      } else if (flyer) { at(T_ROLL, 1, BUTTON, I_ROTATE, "Roll"); at(T_HOLD, 2, BUTTON, I_BRAKE, "Brake"); }
      else if (situation === "swimmer") {
        at(T_ROLL, 1, BUTTON, I_UP, "Surge");
        if (m.sharkPulse) at(T_PULSE, 2, BUTTON, I_AIM, "Plasma pulse");
      } else {
        if (says?.[2]) at(T_ROLL, 1, BUTTON, I_CROUCH, says[2], false, true);
        else if (auxiliary) at(T_STANCE, 1, BUTTON, I_CROUCH, "Stance");
        const armed = m.ammo !== "" || m.cone >= 0 || m.scope || m.holo || m.glassHeld;
        if (says?.[1]) at(T_PULSE, 2, BUTTON, I_AIM, says[1], false, true);
        else if ((auxiliary && armed && !m.visor) || t.aiming) at(T_AIM, 2, BUTTON, I_AIM, "Aim", t.aiming);
        // More keeps its own place when a sight opens.
        if (m.zooming && (auxiliary || m.visor)) {
          at(T_RAISE, 4, BUTTON, I_UP, "Zoom in");
          at(T_LOWER, 5, BUTTON, I_DOWN, "Zoom out");
        }
        if (m.visor) at(T_VISOR, 6, BUTTON, I_VIEW, "Mode", false, true);
        else if (auxiliary && m.ammo !== "") at(T_RELOAD, 6, SMALL, I_RELOAD, "Reload");
      }
    }

  }

  const station = driving || (situation === "foot" && !sword && !t.more);
  if (station && !m.visor && !(shown & (1 << T_RELOAD)) && touchDock.tunesRadio(m))
    at(T_RELOAD, 6, BUTTON, I_ROTATE, "Station", false, true);

  // What the world offers, as a pill by the thumb: the prompt without its key.
  const offer = usePrompt(m.prompt);
  if (offer !== "") {
    // Above the cluster, or on a canvas too short for that, to its left.
    // Clear of the far arc's top, which is a little above the near one's.
    const above = bottom - CLUSTER_H - GAP - PILL, beside = right - CLUSTER_W - ALONG * 2 - GAP, high = above >= mapFoot + GAP;
    const pack = m.prompt.includes("   F  pick up"), packWidth = pack ? SMALL + GAP : 0;
    const w = Math.max(96, Math.min((high ? right : beside) - left, Math.ceil(textWidth(offer, S_PROMPT)) + 44)), x = (high ? right : beside) - w - packWidth, y = high ? above : bottom - PILL;
    const promptX = x, promptY = y;
    pill(f, KEY_TOUCH_PROMPT, promptX, promptY, w, PILL, t.held(T_USE));
    const n = f.add(KEY_TOUCH_BUTTON + T_USE, K_HOLD, promptX, promptY, w, PILL, S_PROMPT);
    n.text = fitText(offer, w - 16, S_PROMPT); n.label = offer; n.interactive = true;
    shown |= 1 << T_USE;
    if (pack) shown |= button(f, t, T_PACK, promptX + w + GAP + SMALL/2, promptY + PILL/2, SMALL, P_ROUND, I_BAG, "Pick up skateboard");
  }
  return shown;
}

export { usePrompt };
