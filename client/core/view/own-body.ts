// The own body as the scene draws it: the survivor as its prediction has it, or the mount or vehicle it steers. A row of
// the app's frame, after the sight has said whether the view is at the eye and before the camera is placed
// (director.ts).

import { chainedEmote } from "../../../shared/anim/emote.ts";
import { atDoor, DOOR_SLOT, seatIndexOf } from "../../../shared/sim/seats.ts";
import { soarPitch } from "../../../shared/sim/soar.ts";
import { HOLD_WIELD, creatureHold } from "../../../shared/sim/creature-actions.ts";
import { handleGen, handleIndex } from "../../../shared/ids.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { TAU } from "../../../shared/math/scalar.ts";
import { MODE_SWIM, MODE_WALK, MF_DOWN, glidePhase, suitCoasting } from "../../../shared/sim/character.ts";
import { GEAR_COUNT, GEAR_HELD, GEAR_WORN, WORN_FIELDS, carriageRate } from "../../../shared/sim/entities.ts";
import { CUE_TAKEOFF, TURN_STEPS, predictedStride, turnSteps } from "../../../shared/anim/pose.ts";
import { ARMOR_SLOTS, WARDROBE_SLOTS } from "../../../shared/sim/items.ts";
import { LOOK_BEARD_LENGTH, LOOK_BYTES, LOOK_HAIR_LENGTH } from "../../../shared/anim/look.ts";
import { lengthAt } from "../../../shared/people/hair.ts";
import { FISTS, HOLD_CARRY, poseHold } from "../../../shared/sim/weapon.ts";
import { wieldBits } from "../../../shared/sim/wield.ts";
import type { AppFrame } from "../frame.ts";
import { bodySeed } from "../render/scene.ts";
import { JACKED_OUT, JACK_HAUL, JACK_HELD, JACK_WIND, jackSettleFrom, reactAge, reactStart, reactFrames, seatMoveOf } from "../../../shared/anim/reactions.ts";
import type { Director } from "./director.ts";

const grown = new Uint8Array(LOOK_BYTES);

export function ownBody(d: Director, f: AppFrame): void {
  const session = f.session, c = f.controls, r = f.remote, reg = f.reg, alive = f.alive, car = f.car, passenger = f.passenger;
  const body = (f.body = d.own);
  body.kind = session.ownKind;
  body.x = f.bx;
  body.y = f.by;
  body.z = f.bz;
  body.yaw = atDoor(session.own.seatSlot) || chainedEmote(r.ownEmote) ? session.own.yaw * TAU / 65536 : c.yaw;
  body.turntable = false;
  const word = session.own.react, move = passenger ? seatMoveOf(word) : 0;
  const previousTick = body.tick;
  body.tick = move ? session.renderClock : session.tickClock;
  if (move === JACK_WIND && reactFrames(word)) {
    // The hand travels with the painted door, then catches the owner's clock as it reaches into the cabin.
    const t = Math.max(0, Math.min(1, (reactAge(word, r.tick) / (reactFrames(word) - 1) - .33) / .24));
    body.tick = r.tick + (body.tick - r.tick) * t * t * (3 - 2 * t);
  }
  if (move === JACK_HAUL && jackSettleFrom(word) < 0) {
    const age = reactAge(word, body.tick), start = body.tick - age, index = seatIndexOf(session.own.seatSlot);
    const same = word === body.state.react && body.attachment?.host === session.own.seat - 1 && body.attachment.generation === session.own.seatGen;
    let lag = same ? Math.max(0, d.haulLag - f.dt * TICK_RATE / 1000) : 0;
    for (let i = 0; i < r.count; i++) {
      if (r.seat[i] !== session.own.seat || r.seatGen[i] !== session.own.seatGen) continue;
      const other = r.react[i]!, slot = r.seatSlot[i]!, kind = seatMoveOf(other);
      if (r.tick <= start && kind === JACK_HELD && slot === index + 1 ||
          kind === JACKED_OUT && slot === DOOR_SLOT + index && reactStart(other) === reactStart(word)) {
        lag = Math.max(0, body.tick - r.tick);
        break;
      }
    }
    // The hands follow the displayed driver until release, then regain the cockpit clock.
    d.haulLag = lag;
    body.tick = Math.max(same ? Math.min(previousTick, body.tick) : start, body.tick - Math.min(age, lag));
  } else d.haulLag = 0;
  body.firstPerson = !(f.third && !d.view.atEye) && !f.chase;
  body.id = handleIndex(session.ownHandle);
  body.generation = handleGen(session.ownHandle);
  body.vehicle = undefined;
  body.cockpitActor = car && !f.third ? handleIndex(session.ownHandle) : undefined;
  if (passenger) {
    const at = (body.attachment = d.attachment);
    at.host = session.own.seat - 1; at.slot = session.own.seatSlot; at.generation = session.own.seatGen;
  } else body.attachment = undefined;
  // Drawn with its hair and beard as grown by now.
  const look = session.ownLook;
  if (look) {
    grown.set(look);
    grown[LOOK_HAIR_LENGTH] = lengthAt(look[LOOK_HAIR_LENGTH]!, session.ownHairFrom, body.tick, session.hairRate);
    grown[LOOK_BEARD_LENGTH] = lengthAt(look[LOOK_BEARD_LENGTH]!, session.ownHairFrom, body.tick, session.hairRate);
  }
  body.look = look ? grown : null;
  const inv = session.inventory;
  body.gear.fill(0);
  body.armorDye?.fill(0);
  if (inv && inv.hotbar >= 0) {
    if (session.held >= 0 && session.weaponsAllowed) body.gear[GEAR_HELD] = inv.item[inv.hotbar + session.held]!;
    for (let k = 0; k < ARMOR_SLOTS; k++) body.gear[GEAR_WORN + k] = inv.item[inv.armor + k]!;
    if (body.armorDye && inv.dye) for (let k = 0; k < ARMOR_SLOTS; k++) body.armorDye[k] = inv.dyeOf(inv.armor + k);
  }
  f.scene.characters.ownSawEmpty = !!inv && reg.ids[body.gear[GEAR_HELD]!] === "core:tek_chainsaw" &&
    !inv.loaded[inv.hotbar + session.held] && !inv.total(reg.index.get("core:element")!);
  // What it wears in its wardrobe, as its own inventory has it now.
  body.dressed = false;
  if (inv && inv.hotbar >= 0 && body.wardrobe) {
    for (let k = 0; k < WARDROBE_SLOTS; k++) {
      const s = inv.wardrobe + k, item = inv.item[s]!;
      body.wardrobe[k * WORN_FIELDS] = item;
      body.wardrobe[k * WORN_FIELDS + 1] = item === 0 ? 0 : inv.editionOf(s);
      body.wardrobe[k * WORN_FIELDS + 2] = item === 0 ? 0 : inv.dyeOf(s);
      if (item !== 0) body.dressed = true;
    }
  }
  body.state.mode = session.own.mode;
  body.state.grounded = session.own.grounded;
  f.scene.characters.eye.verticalSpeed = session.own.vy;
  body.state.stance = session.own.stance;
  body.state.setMotion(session.own.vx, session.own.vz, body.yaw, c.pitch);
  body.state.setJet(session.own.jetThrust, session.own.jetGear);
  body.state.setGlide(session.own.glide !== 0, glidePhase(session.own.vx, session.own.vy, session.own.vz));
  const moves = session.registry.tamedMove[session.own.kind];
  body.state.setCoast(moves != null && suitCoasting(session.own, moves));
  // The action comes from the prediction, so a swing shows the moment it is asked for. Arms full hold what is in them.
  body.state.setAction(session.own.act, f.holding >= 0 ? HOLD_CARRY : poseHold(reg.weapon[session.own.held] ?? FISTS), session.simTick - session.own.actTicks, session.own.sportGrip, session.own.sportPower);
  const gun = session.adminGun;
  f.scene.characters.ownTool = gun?.mode && alive && !passenger && session.driving < 0 && f.holding < 0 ? gun.look.pose(gun.mode, f, body) : null;
  body.state.setWind(session.own.jetCharge, session.simTick);
  body.state.seed = bodySeed(body.id);
  body.state.stride = session.driving < 0 && (!session.own.seat || atDoor(session.own.seatSlot)) ? predictedStride(session.ownStride, body.state) : -1;
  body.state.unpackEmote(r.ownEmote);
  // A blow it reels from is in its predicted body, as the server last set it.
  body.state.react = session.own.react;
  if (atDoor(session.own.seatSlot)) session.doorApproach(body.state);
  // While riding, the mount is the body it predicts, drawn from the prediction and always from outside.
  // Its own body is then one more remote body, where the server has it on the seat.
  const riding = (f.riding = alive && session.driving >= 0);
  if (riding) {
    body.kind = session.bodyKind;
    // Drawn between its last two ticks, as its place is, the short way round.
    const tickYaw = (session.own.yaw / 65536) * TAU, turned = ((session.own.yaw - session.ownPrev.yaw + 32768) & 65535) - 32768;
    body.yaw = car ? f.carYaw : tickYaw - (turned * (1 - session.alpha) / 65536) * TAU;
    if (car) body.vehicle = f.vehiclePose;
    body.firstPerson = false;
    body.id = session.driving;
    body.generation = 0;
    body.look = null;
    body.gear.fill(0);
    body.dressed = false;
    body.state.stance = 0;
    // Posed from what the server poses it from: the look as the input carries it, and a flyer's climb.
    const pitch = moves?.breach && session.own.mode !== MODE_SWIM ? session.own.tilt : Math.round(c.pitch * 65536 / TAU);
    const tilt = reg.groundActions[session.bodyKind]?.soar ? soarPitch(session.own, pitch) : pitch;
    body.state.setMotion(session.own.vx, session.own.vz, car ? body.yaw : tickYaw, tilt * TAU / 65536, session.own.vy, moves?.aquatic, session.own.tilt);
    // A mount that does not strafe shows its turn as the server packs it: a step a tick toward how fast it turned.
    const rate = carriageRate(reg.move[session.bodyKind]);
    if (rate > 0) {
      const ticks = session.simTick - d.turnTick;
      if (ticks !== 0) {
        const kept = d.turnTick >= 0 && ticks > 0 && ticks <= 2 * TURN_STEPS;
        d.turnSteps = turnSteps(session.ownTurn, rate, kept ? d.turnSteps : 0, kept ? ticks : 1);
        d.turnTick = session.simTick;
      }
      body.state.setTurn(d.turnSteps);
    } else d.turnTick = -1;
    const hold = session.mountHold === HOLD_WIELD ? HOLD_WIELD : reg.combat[session.bodyKind] ? creatureHold(session.own) : 0;
    body.state.setAction(session.own.act, hold, session.simTick - session.own.actTicks);
    // A wielder with moves carries its wield word where its look would be, as the server's pose of it does.
    if (hold === HOLD_WIELD && reg.wield[session.bodyKind]?.actions.wield) body.state.pitch = wieldBits(session.own.creatureSide, session.own.creaturePower);
    body.state.seed = bodySeed(body.id);
    body.state.ridden = true;
    // The mount's colours, its saddle and its cues come from its remote copy.
    body.colors.fill(0);
    body.state.unpackCue(0);
    for (let i = 0; i < r.count; i++) {
      if (r.id[i] !== session.driving) continue;
      if (body.vehicle) {
        body.vehicle.doors = r.vehicleDoors[i]!;
        body.vehicle.missingPanels = r.vehicleMissingPanels[i]!;
        body.vehicle.lightMode = r.vehicleLightMode[i]!;
      }
      body.generation = r.gen[i]!;
      for (let k = 0; k < 6; k++) body.colors[k] = r.colors[i * 6 + k]!;
      for (let k = 0; k < GEAR_COUNT; k++) body.gear[k] = r.gear[i * GEAR_COUNT + k]!;
      body.state.unpackCue(r.cue[i]!);
    }
    if (moves?.breach && body.state.mode === MODE_WALK && !body.state.grounded && session.breachLaunchMount === body.id && session.simTick - session.breachLaunchTick < 32) {
      body.state.cue = CUE_TAKEOFF;
      body.state.cueStart = session.breachLaunchTick & 255;
    }
  }
  if (!riding) d.turnTick = -1;
  body.down = !riding && (session.own.mflags & MF_DOWN) !== 0;
  f.scene.own = (alive && session.ownHandle !== 0 && session.driving < 0) || riding ? body : null;
  // The interpolated snapshot can still contain the body after local control switches back to it.
  f.scene.skip = f.scene.own?.id ?? -1;
}
