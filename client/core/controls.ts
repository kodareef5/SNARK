// Turns keys and mouse into the input sample the session consumes. The shell forwards raw events.

import { BTN_BRAKE, BTN_BURST, BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_ROLL, BTN_SECONDARY, BTN_SPRINT, BTN_USE } from "../../shared/sim/character.ts";

/** Radians of turn per pixel of mouse movement. */
export const LOOK_SPEED = 0.0025;
const PITCH_LIMIT = 1.5;

const BINDINGS: Record<string, number> = { Space: BTN_JUMP, ShiftLeft: BTN_SPRINT, KeyE: BTN_USE, KeyR: BTN_RELOAD, KeyG: BTN_MELEE, KeyN: BTN_MOD };
const BOARD_BINDINGS: Record<string, number> = { ...BINDINGS, ShiftRight: BTN_SPRINT, KeyX: BTN_PRONE, KeyC: BTN_CROUCH, KeyQ: BTN_MOD };
const DECK_BINDINGS: Record<string, number> = { ...BINDINGS, KeyC: BTN_CROUCH, KeyX: BTN_PRONE };
const SWIM_BINDINGS: Record<string, number> = { ...BINDINGS, KeyC: BTN_ROLL };
/** A flyer takes off or lands with Space and rolls or brakes while C or X is held. */
const FLYER_BINDINGS: Record<string, number> = { ...BINDINGS, Space: 0, KeyC: BTN_ROLL, KeyX: BTN_BRAKE };
/** A flyer with moves (shared/sim/soar.ts): G strikes as the left button does and Q as the right, and C on the ground pounces. */
const SOAR_BINDINGS: Record<string, number> = { ...FLYER_BINDINGS, KeyG: BTN_PRIMARY, KeyQ: BTN_SECONDARY };
const HELICOPTER_BINDINGS: Record<string, number> = { Space: BTN_JUMP, ControlLeft: BTN_CROUCH, ControlRight: BTN_CROUCH, ShiftLeft: BTN_SPRINT, ShiftRight: BTN_SPRINT, KeyE: BTN_USE, KeyQ: BTN_PRIMARY, KeyR: BTN_SECONDARY, KeyX: BTN_PRONE, KeyC: 0 };
/**
 * Flying a jet (planning/workstreams/jet.md): W/S throttle and A/D roll, the mouse aims, Shift lights the afterburner,
 * Ctrl the airbrake and wheel brakes, Space and C climb and sink in VTOL, and N swings the nozzle to VTOL and back. The
 * mouse buttons fire: the cannon, and the missile lock held and let go.
 */
const JET_BINDINGS: Record<string, number> = { Space: BTN_JUMP, KeyC: BTN_CROUCH, ControlLeft: BTN_PRONE, ControlRight: BTN_PRONE, ShiftLeft: BTN_SPRINT, ShiftRight: BTN_SPRINT, KeyE: BTN_USE, KeyN: 0 };
/** At the wheel of a car with thrusters: Shift boosts (sprint's bit), and Q flips, as does G, a pad's right bumper. */
const THRUSTER_BINDINGS: Record<string, number> = { ...BINDINGS, ShiftRight: BTN_SPRINT, KeyQ: BTN_BURST, KeyG: BTN_BURST };
/** Riding a creature with a sword in its jaws (shared/sim/wield-late.ts): Space cuts, Q is the second attack, and C held guards. R tosses. */
export const WIELD_BINDINGS: Record<string, number> = { ...BINDINGS, Space: BTN_PRIMARY, KeyQ: BTN_SECONDARY, KeyC: BTN_CROUCH };
const MOVE_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD"]);
/** A press toggles the stance. */
const STANCE_KEYS: Record<string, number> = { KeyC: BTN_CROUCH, KeyX: BTN_PRONE };
/** Ticks a press of the glider's key is held for the step to sample. */
const GLIDE_PULSE = 2;
/** On a board, ticks every press is held for at least, so a tap of the pop or a trick key between two ticks is still seen. */
const SKATE_PULSE = 2;
const MOUSE: readonly number[] = [BTN_PRIMARY, 0, BTN_SECONDARY];

export class Controls {
  /** The keys the body or vehicle being driven now takes as buttons. A key one claims is no one else's (client/core/app.ts). */
  bindings(): Record<string, number> {
    if (this.fittingDeck) return DECK_BINDINGS;
    return this.wielding ? WIELD_BINDINGS : this.board ? BOARD_BINDINGS : this.flyingJet ? JET_BINDINGS : this.helicopter ? HELICOPTER_BINDINGS : this.flyer ? (this.soars ? SOAR_BINDINGS : FLYER_BINDINGS) : this.onSwimmer ? SWIM_BINDINGS : this.thrusters ? THRUSTER_BINDINGS : BINDINGS;
  }

  /** Whether what is driven now takes `code` as one of its buttons. */
  binds(code: string): boolean {
    return this.bindings()[code] !== undefined;
  }

  /** -1..1: strafe right, walk forward. */
  moveX = 0;
  moveZ = 0;
  /** Radians. Yaw 0 faces +Z. Positive pitch looks up. */
  yaw = 0;
  pitch = 0;
  buttons = 0;
  /** Buttons held only by a finger. */
  touchOnly = 0;
  /** Scales LOOK_SPEED. It is the player's sensitivity, reduced while the view is narrowed to aim. */
  zoom = 1;
  /**
   * While driving a flyer: whether it is wanted in the air. Space toggles it, as C and X toggle the stances on foot, and
   * jump is sent every tick it is on, since a flyer stays up only while its jump is held (D496).
   */
  wing = false;
  private flyer = false;
  /** The flyer driven has moves of its own, and takes G and Q too. */
  private soars = false;
  onSwimmer = false;
  swim(on: boolean): void {
    if (on === this.onSwimmer) return;
    this.onSwimmer = on;
    this.stance = 0;
    this.refresh();
  }
  private fittingDeck = false;
  /** Treat C as a momentary action. A driver who gets off should not stay crouched. */
  deck(on: boolean): void {
    if (on === this.fittingDeck) return;
    this.fittingDeck = on;
    this.stance = 0;
    this.refresh();
  }
  private wielding = false;
  get onWield(): boolean { return this.wielding; }
  /** Gives Space, Q and C a wielder's meaning while `on`, and back again once the sword is down or the rider is off. */
  wield(on: boolean): void {
    if (on === this.wielding) return;
    this.wielding = on;
    // A stance chosen before would be a guard held for good.
    this.stance = 0;
    this.refresh();
  }
  private helicopter = false;
  private board = false;
  get onBoard(): boolean { return this.board; }
  skate(on: boolean): void {
    if (on === this.board) return;
    this.board = on; this.stance = 0; this.pulses.clear(); this.refresh();
  }
  private thrusters = false;
  /**
   * On foot in the air with a glider carried (planning/workstreams/glider.md): C is the glider's key, not a stance, and no
   * stance is sent. A press is held until the step has had GLIDE_PULSE ticks to see it, so a tap that comes and goes between
   * two frames, as a touch button's and a pad's do, is not lost.
   */
  private gliding = false;
  private glideUntil = -1;
  private tick = 0;
  /** On a board: each button pressed lately, and the last tick it is held for whatever the key does. */
  private readonly pulses = new Map<number, number>();

  /** Call it each frame with the tick the prediction has reached. */
  glider(on: boolean, tick: number): void {
    this.tick = tick;
    if (this.pulses.size) {
      let over = false;
      for (const [bit, until] of this.pulses) if (until < tick) { this.pulses.delete(bit); over = true; }
      if (over) this.refresh();
    }
    const over = this.glideUntil >= 0 && tick > this.glideUntil;
    if (on === this.gliding && !over) return;
    if (over || !on) this.glideUntil = -1;
    // A stance chosen on the ground is not kept through a fall.
    if (on && !this.gliding) this.stance = 0;
    this.gliding = on;
    this.refresh();
  }
  /**
   * On foot in the air in a working cuirass, where the step keeps the body standing: C and X leave the stance alone, so
   * one pressed in the air neither crouches it on landing nor swallows the next Space.
   */
  private suited = false;
  suit(on: boolean): void {
    if (on === this.suited) return;
    if (on) this.stance = 0;
    this.suited = on;
    this.refresh();
  }
  /** Direct control uses the same rotor physics with body-rate cyclic and held collective. */
  directFlight = false;

  heli(on: boolean): void {
    if (on === this.helicopter) return;
    this.helicopter = on; this.directFlight = false; this.stance = 0; this.wing = false;
    this.held.clear(); this.padHeld.clear(); this.mouse = this.padMouse = this.touchMouse = 0; this.refresh();
  }
  /** VTOL is wanted: BTN_MOD is sent every tick it is on, as a helicopter's direct flight is. */
  vtol = false;
  private flyingJet = false;
  get onJet(): boolean { return this.flyingJet; }
  /** Gives the keys a jet's meaning while `on`. `slow` says it is taken at rest or in the hover, so VTOL starts on. */
  jet(on: boolean, slow: boolean): void {
    if (on === this.flyingJet) return;
    this.flyingJet = on; this.vtol = on && slow; this.stance = 0; this.wing = false;
    this.held.clear(); this.padHeld.clear(); this.mouse = this.padMouse = 0; this.refresh();
  }
  /** At the wheel of a car with thrusters, or not. */
  thrusterCar(on: boolean): void {
    if (on === this.thrusters) return;
    this.thrusters = on; this.held.clear(); this.padHeld.clear(); this.refresh();
  }
  private readonly held = new Set<string>();
  private readonly padHeld = new Set<string>();
  private mouse = 0;
  private padMouse = 0;
  private touchMouse = 0;
  private analogX = 0;
  private analogZ = 0;
  /** The touch stick's, apart from the pad's: a pad not there sends its stick at rest every frame. */
  private touchX = 0;
  private touchZ = 0;
  /** BTN_CROUCH, BTN_PRONE or 0. The bit is sent every tick while the stance is wanted. */
  private stance = 0;
  get onFlyer(): boolean { return this.flyer; }

  /**
   * Gives Space, C and X their flying meaning while `on` (driving a flyer), and back again once off. `aloft` says whether
   * the flyer is in the air as it is taken over, so a mount found on the ground stays there until Space (ASE 312.65).
   */
  fly(on: boolean, aloft: boolean, soars = false): void {
    this.flyer = on;
    this.soars = on && soars;
    this.wing = on && aloft;
    // A stance chosen on foot would be a roll held for good.
    this.stance = 0;
    this.refresh();
  }

  /** The flyer has come down, or would not go up: jump is no longer sent, so it does not rise again by itself once able. */
  land(): void {
    if (!this.wing) return;
    this.wing = false;
    this.refresh();
  }

  /** Returns true if the key is bound. */
  key(code: string, down: boolean, source = 0): boolean {
    const held = source === 1 ? this.padHeld : this.held;
    const stance = this.fittingDeck || this.wielding || this.board || this.flyer || this.onSwimmer || this.helicopter || this.flyingJet ? undefined : STANCE_KEYS[code];
    if (this.helicopter && code === "KeyC") {
      if (down && !held.has(code)) this.directFlight = !this.directFlight;
    } else if (this.flyingJet && code === "KeyN") {
      if (down && !held.has(code)) this.vtol = !this.vtol;
    } else if (this.gliding && stance !== undefined) {
      // Neither stance is taken in the air under a glider, and C throws it open or folds it.
      if (down && !held.has(code) && code === "KeyC") this.glideUntil = this.tick + GLIDE_PULSE;
    } else if (this.suited && stance !== undefined) {
      // Taken as held and nothing more.
    } else if (stance !== undefined) {
      // The held set swallows key repeats, so holding the key toggles once.
      if (down && !held.has(code)) this.stance = this.stance === stance ? 0 : stance;
    } else if (this.flyer && code === "Space") {
      if (down && !held.has(code)) this.wing = !this.wing;
    } else if (!MOVE_KEYS.has(code) && this.bindings()[code] === undefined) return false;
    if (this.board && down && !held.has(code) && BOARD_BINDINGS[code]) this.pulses.set(BOARD_BINDINGS[code]!, this.tick + SKATE_PULSE);
    if (down) held.add(code);
    else held.delete(code);
    // From a stance, jump stands the body up and is not sent as a jump. Sprint stands a crouched body up.
    if (down && this.stance !== 0 && (code === "Space" || (code === "ShiftLeft" && this.stance === BTN_CROUCH))) {
      this.stance = 0;
      if (code === "Space") held.delete(code);
    }
    this.refresh();
    return true;
  }

  mouseButton(button: number, down: boolean, source = 0, singleTick = false): void {
    const bit = this.helicopter ? 0 : MOUSE[button] ?? 0;
    if (bit === 0) return;
    if (this.board && down && !singleTick) this.pulses.set(bit, this.tick + SKATE_PULSE);
    if (source === 1) this.padMouse = down ? this.padMouse | bit : this.padMouse & ~bit;
    else if (source === 2) this.touchMouse = down ? this.touchMouse | bit : this.touchMouse & ~bit;
    else this.mouse = down ? this.mouse | bit : this.mouse & ~bit;
    this.refresh();
  }

  /** In pixels. */
  look(dx: number, dy: number): void {
    // Facing +Z, right is -X, so turning right lowers yaw.
    this.yaw -= dx * LOOK_SPEED * this.zoom;
    const p = this.pitch - dy * LOOK_SPEED * this.zoom;
    this.pitch = p < -PITCH_LIMIT ? -PITCH_LIMIT : p > PITCH_LIMIT ? PITCH_LIMIT : p;
  }

  release(): void {
    this.held.clear();
    this.padHeld.clear();
    this.mouse = this.touchMouse = 0;
    this.padMouse = this.analogX = this.analogZ = this.touchX = this.touchZ = 0;
    this.refresh();
  }

  touchMove(x: number, z: number): void {
    this.touchX = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
    this.touchZ = Number.isFinite(z) ? Math.max(-1, Math.min(1, z)) : 0;
    this.refresh();
  }

  padMove(x: number, z: number): void {
    this.analogX = Number.isFinite(x) ? Math.max(-1, Math.min(1,x)) : 0;
    this.analogZ = Number.isFinite(z) ? Math.max(-1, Math.min(1,z)) : 0;
    this.refresh();
  }

  private refresh(): void {
    const k = this.held;
    this.moveX = Math.max(-1,Math.min(1,(k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0) + this.analogX + this.touchX));
    this.moveZ = Math.max(-1,Math.min(1,(k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0) + this.analogZ + this.touchZ));
    let buttons = this.mouse | this.padMouse | this.stance | (this.wing ? BTN_JUMP : 0) | (this.helicopter && this.directFlight ? BTN_MOD : 0) | (this.flyingJet && this.vtol ? BTN_MOD : 0);
    if (this.gliding && (this.glideUntil >= 0 || k.has("KeyC") || this.padHeld.has("KeyC"))) buttons |= BTN_CROUCH;
    const bindings = this.bindings();
    for (const code of k) buttons |= bindings[code] ?? 0;
    for (const code of this.padHeld) buttons |= bindings[code] ?? 0;
    if (this.board) for (const [bit, until] of this.pulses) if (until >= this.tick) buttons |= bit;
    this.touchOnly = this.touchMouse & ~buttons;
    this.buttons = buttons | this.touchMouse;
  }
}
