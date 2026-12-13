// Touch contacts keep their original controls until release or cancellation.

/** What the layer drives: the app's own key, mouse, move and look. */
export interface TouchTarget {
  key(code: string, down: boolean): void;
  mouse(button: number, down: boolean): void;
  cancelPrimary?(): void;
  /** A quiet tap outside a field panel can dismiss it before it reaches the world. */
  tapWorld?(finger: number, x: number, y: number): boolean;
  /** -1..1 each: right, forward. */
  move(x: number, z: number): void;
  /** In CSS pixels, as a mouse moves. */
  look(dx: number, dy: number): void;
  /** A finger held still on the view for LONG_MS, at (x, y) in units. */
  longPress?(x: number, y: number): void;
}

/** The zones' keys, then a key to a button: KEY_TOUCH_BUTTON + its number. */
export const KEY_ZONE_MOVE = 5600;
export const KEY_ZONE_LOOK = 5601;
export const KEY_TOUCH_BUTTON = 5610;
export const T_ATTACK = 0, T_JUMP = 1, T_AIM = 2, T_STANCE = 3, T_RELOAD = 4, T_USE = 5, T_VISOR = 6, T_BAG = 7, T_CHARACTER = 8, T_MAP = 9;
export const T_PULSE = 10;
/** More opens the second page of the touch controls. */
export const T_MORE = 11, T_MELEE = 12, T_VIEW = 13, T_ORBIT = 14, T_FOLLOW = 15, T_STAY = 16, T_SIC = 17;
/** Building and placing: turn the piece, the next snap (held: free placement), up and down, and leave off. */
export const T_ROTATE = 18, T_SNAP = 19, T_RAISE = 20, T_LOWER = 21, T_CANCEL = 22;
/** Flying and driving: down, a roll or a flight mode, a brake or a recovery, and a way of going held on (precise, agile). */
export const T_DOWN = 23, T_ROLL = 24, T_HOLD = 25, T_SHIFT = 26;
/** The chat box, from the bar, and the microphone beside it: held to talk, or pressed on and off where the player set the talk key so. */
export const T_CHAT = 27, T_MIC = 28;
/** The whistles to the one creature looked at, where the second page's would otherwise call every creature that hears. */
export const T_FOLLOW_ONE = 29, T_STAY_ONE = 30;
/** Buttons have a bit each in what a frame showed, so there are at most 32. */
export const T_PACK = 31;
export const T_COUNT = 32;

/** CSS pixels from the stick's middle to its rim, the still middle, and the share of the way out at which it sprints. */
export const STICK_REACH = 35;
export const STICK_DEAD = 5;
export const SPRINT_AT = 0.92;
/** A finger's pixel turns the view this many times a mouse's: a thumb has a third of a mouse's travel. */
export const LOOK_GAIN = 2.2;
/** A press held this long is a long press. */
export const LONG_MS = 400;
const TAP_MS = 330;
const LOOK_SLOP_PX = 9;

/** What a tap of a button presses for a moment. */
const TAPS: Readonly<Record<number, string>> = {
  [T_VISOR]: "KeyN", [T_BAG]: "KeyI", [T_CHARACTER]: "KeyP", [T_MAP]: "KeyM", [T_CANCEL]: "Escape", [T_CHAT]: "Enter",
  [T_VIEW]: "KeyV", [T_ORBIT]: "KeyK", [T_FOLLOW]: "KeyJ", [T_STAY]: "KeyU", [T_STAY_ONE]: "KeyY", [T_SIC]: "Period", [T_ROTATE]: "KeyE", [T_RAISE]: "ArrowUp", [T_LOWER]: "ArrowDown",
};
/** What a button holds down while a finger is on it. The same key means what the body's state makes of it: R reloads on foot and yaws a helicopter. */
const HELD: Readonly<Record<number, string>> = { [T_FOLLOW_ONE]: "KeyT", [T_PACK]: "KeyF", [T_JUMP]: "Space", [T_RELOAD]: "KeyR", [T_USE]: "KeyE", [T_MELEE]: "KeyG", [T_SNAP]: "KeyQ", [T_DOWN]: "ControlLeft", [T_ROLL]: "KeyC", [T_HOLD]: "KeyX", [T_MIC]: "KeyB" };

/** The key a button stands for, held or tapped; undefined for one that is no key's (the attack, the aim, the pages). */
export function touchKey(button: number): string | undefined {
  return HELD[button] ?? TAPS[button];
}

/** Px the fixed stick's ring reaches past the knob's travel. */
export const PAD_RIM = 19;

export class TouchPlay {
  /** The finger on each zone, as the shell numbers it plus one; 0 for none. */
  private moveFinger = 0;
  private moveSince = 0;
  private moveStartX = 0;
  private moveStartY = 0;
  private moveOnPad = false;
  private stickMoved = false;
  floatingPad = false;
  padTravel = STICK_REACH;
  get padRadius(): number { return this.padTravel + PAD_RIM; }
  onPad(x: number, y: number, unit: number): boolean {
    return Math.hypot(x - this.stickX, y - this.stickY) * unit <= this.padRadius;
  }
  private clock = 0;
  private lookFinger = 0;
  /** Where the stick's middle is and where its knob is from there, in units. */
  stickX = 0;
  stickY = 0;
  knobX = 0;
  knobY = 0;
  actionX = 0;
  actionY = 0;
  looking = false;
  private primaryPulse = false;
  worldAction = true;
  tools = false;
  width = Infinity;
  height = Infinity;
  get action(): boolean { return this.lookFinger !== 0; }
  get lingering(): boolean { return this.clock - this.lookSince >= TAP_MS; }
  get pendingPrimary(): boolean { return this.primaryPulse; }
  get primary(): boolean { return this.primaryPulse || this.held(T_ATTACK); }

  contactScale(action: boolean): number {
    const age = this.clock - (action ? this.lookSince : this.moveSince);
    const remaining = Math.max(0, 1 - Math.max(0, age) / 120);
    return 1 - .16 * remaining * remaining * remaining;
  }
  /** A long press picks a built piece under the contact. */
  private lookSince = 0;
  private lookLong = false;
  /** Where the finger on the whistle to one was last. With a piece in hand it is the forms' button: held, its drag chooses on their wheel. */
  private formX = 0;
  private formY = 0;
  private sprinting = false;
  /** Per button: the finger on it, when it went down, and whether its long press has fired. */
  private readonly finger = new Int32Array(T_COUNT);
  private readonly since = new Float64Array(T_COUNT);
  private readonly long = new Uint8Array(T_COUNT);
  /** Where each button's finger went down. On Attack and on the second attack, where it was last: its drag turns the view. */
  private readonly tapX = new Float64Array(T_COUNT);
  private readonly tapY = new Float64Array(T_COUNT);
  private readonly slid = new Uint8Array(T_COUNT);
  /** Aim stays on from one press to the next, and so do the cluster's second page and the way of going that Shift holds. */
  aiming = false;
  /**
   * The mouse button the aim toggle holds: the secondary (2), or with no weapon to aim and a helmet's visor to raise, the
   * middle (1), which holds the visor up (client/core/visor.ts). The layout sets it; a toggle keeps the one it began with.
   */
  aimButton = 2;
  private aimedWith = 2;
  more = false;
  shifted = false;
  /** Whether the stick's rim sprints: on foot and on a mount, not at a wheel or a helm, where Shift means something else. */
  rim = true;
  /**
   * In the air in a working cuirass, where Shift alone boosts: the rim then sends it only while Jump is held, which hovers.
   * The Shift button boosts.
   */
  aloft = false;
  private atRim = false;

  get stick(): boolean { return this.moveFinger !== 0 && this.moveOnPad; }
  held(button: number): boolean { return this.finger[button] !== 0; }

  /**
   * A pointer on one of the layer's nodes: `kind` 0 down, 1 up, 2 moved or 3 cancelled, at `x`, `y` in units, by `finger`
   * (the shell's number for it), with `unit` CSS pixels to a unit. False for any other node's key.
   */
  pointer(kind: number, key: number, x: number, y: number, finger: number, nowMs: number, t: TouchTarget, unit: number): boolean {
    const who = finger + 1;
    if (key === KEY_ZONE_MOVE) {
      if (kind === 0) {
        const hit = this.floatingPad || this.onPad(x, y, unit);
        if (this.moveFinger && (this.moveOnPad || !hit)) return true;
        this.moveOnPad = hit;
        this.moveFinger = who;
        this.moveSince = nowMs;
        this.moveStartX = x;
        this.moveStartY = y;
        this.stickMoved = false;
        if (this.floatingPad) { this.stickX = x; this.stickY = y; }
        else if (hit) this.push(x, y, t, unit);
      } else if (who === this.moveFinger) {
        if (Math.hypot(x - this.moveStartX, y - this.moveStartY) * unit > STICK_DEAD) this.stickMoved = true;
        if (kind === 2 && this.moveOnPad) this.push(x, y, t, unit);
        if (kind === 1 || kind === 3) {
          if (kind === 1 && !this.stickMoved && nowMs - this.moveSince < TAP_MS) t.tapWorld?.(finger, x, y);
          this.letGo(t);
        }
      }
      return true;
    }
    if (key === KEY_ZONE_LOOK) {
      if (kind === 0 && this.lookFinger === 0) {
        this.lookFinger = who;
        this.actionX = x;
        this.actionY = y;
        this.lookSince = nowMs;
        this.looking = this.lookLong = false;
      } else if (who !== this.lookFinger) return true;
      else if (kind === 2) this.turn(x, y, t, unit);
      else if (kind === 1 || kind === 3) {
        if (kind === 1) this.turn(x, y, t, unit);
        this.lookFinger = 0;
        const inside = x >= 0 && x < this.width && y >= 0 && y < this.height;
        if (kind === 1 && inside && !this.looking && !this.lookLong && nowMs - this.lookSince < TAP_MS &&
          !t.tapWorld?.(finger, x, y) && this.worldAction && !this.held(T_ATTACK) && !this.primaryPulse) {
          this.primaryPulse = true;
          t.mouse(0, true);
        }
      }
      return true;
    }
    const b = key - KEY_TOUCH_BUTTON;
    if (b < 0 || b >= T_COUNT) return false;
    if (kind === 0 && this.finger[b] === 0) {
      this.finger[b] = who; this.since[b] = nowMs; this.long[b] = this.slid[b] = 0;
      this.tapX[b] = x; this.tapY[b] = y;
      if (b === T_ATTACK) { this.primaryPulse = false; t.mouse(0, true); }
      else if (b === T_PULSE) t.mouse(2, true);
      else if (HELD[b]) {
        t.key(HELD[b]!, true);
        if (b === T_FOLLOW_ONE) [this.formX, this.formY] = [x, y];
        if (b === T_JUMP) this.rimShift(t);
      }
    } else if (who !== this.finger[b]) return true;
    else if (kind === 2 && (b === T_ATTACK || b === T_PULSE)) {
      // The second attack's finger turns the view too: a wielder's look picks the height of the sweep it holds.
      t.look((x - this.tapX[b]!) * unit * LOOK_GAIN, (y - this.tapY[b]!) * unit * LOOK_GAIN);
      this.tapX[b] = x; this.tapY[b] = y;
    }
    else if (kind === 2 && b === T_FOLLOW_ONE) {
      t.look((x - this.formX) * unit * LOOK_GAIN, (y - this.formY) * unit * LOOK_GAIN);
      this.formX = x; this.formY = y;
    }
    else {
      if (!HELD[b] && b !== T_ATTACK && Math.hypot(x - this.tapX[b]!, y - this.tapY[b]!) * unit > LOOK_SLOP_PX) this.slid[b] = 1;
      if (kind === 1 || kind === 3) this.lift(b, t, kind === 3 || !!this.slid[b]);
    }
    return true;
  }

  /** A confirmed tap stays pressed until the simulation has sampled its next input. */
  sampled(t: TouchTarget): void {
    if (this.primaryPulse) {
      this.primaryPulse = false;
      t.mouse(0, false);
    }
  }

  /** Each frame: long presses fire, and a button no longer `shown` (bit `1 << button`) lets go of what it held. */
  frame(nowMs: number, shown: number, t: TouchTarget, zonesActive = true): void {
    this.clock = nowMs;
    if (!zonesActive) {
      if (this.moveFinger !== 0) this.letGo(t);
      this.lookFinger = 0;
      if (this.primaryPulse) {
        this.primaryPulse = false;
        this.cancelPrimary(t);
      }
    }
    for (let b = 0; b < T_COUNT; b++) {
      if (this.finger[b] === 0) continue;
      if ((shown & (1 << b)) === 0) this.lift(b, t, true);
      else if (b === T_STANCE && !this.long[b] && !this.slid[b] && nowMs - this.since[b]! >= LONG_MS) { this.long[b] = 1; t.key("KeyX", true); t.key("KeyX", false); }
    }
    if (this.lookFinger !== 0 && !this.lookLong && !this.looking && nowMs - this.lookSince >= LONG_MS) {
      this.lookLong = true;
      t.longPress?.(this.actionX, this.actionY);
    }
    if (this.aiming && (shown & (1 << T_AIM)) === 0) t.mouse(this.aimedWith, (this.aiming = false));
    if (this.shifted && (shown & (1 << T_SHIFT)) === 0) t.key("ShiftLeft", (this.shifted = false));
    if (this.more && (shown & (1 << T_MORE)) === 0) this.more = false;
    // Jump pressed or let go with the thumb at the rim, or the body taking off or landing.
    if (this.moveFinger !== 0) this.rimShift(t);
  }

  /** Forgets every finger, as the controls forget every key (App.blur): a menu opened, or the page lost its focus. */
  reset(): void {
    this.moveFinger = this.lookFinger = 0;
    this.knobX = this.knobY = 0;
    this.sprinting = this.aiming = this.shifted = this.more = this.primaryPulse = this.atRim = false;
    this.tools = false;
    this.finger.fill(0);
  }

  private cancelPrimary(t: TouchTarget): void {
    if (t.cancelPrimary) t.cancelPrimary();
    else t.mouse(0, false);
  }

  private lift(b: number, t: TouchTarget, gone: boolean): void {
    this.finger[b] = 0;
    if (b === T_ATTACK) {
      if (gone) this.cancelPrimary(t);
      else t.mouse(0, false);
    }
    else if (b === T_PULSE) t.mouse(2, false);
    else if (HELD[b]) {
      t.key(HELD[b]!, false);
      // Let go together, so a hover at the rim never boosts for a tick.
      if (b === T_JUMP) this.rimShift(t);
    }
    else if (gone) return;
    else if (b === T_AIM) {
      if (!this.aiming) this.aimedWith = this.aimButton;
      t.mouse(this.aimedWith, (this.aiming = !this.aiming));
    } else if (b === T_MORE) this.more = !this.more;
    else if (b === T_SHIFT) t.key("ShiftLeft", (this.shifted = !this.shifted));
    else if (TAPS[b]) { t.key(TAPS[b]!, true); t.key(TAPS[b]!, false); }
    else if (b === T_STANCE && !this.long[b]) { t.key("KeyC", true); t.key("KeyC", false); }
  }

  private push(x: number, y: number, t: TouchTarget, unit: number): void {
    const reach = this.padTravel / unit, dead = STICK_DEAD / unit;
    let dx = x - this.stickX, dy = y - this.stickY;
    const far = Math.hypot(dx, dy);
    if (far > reach) {
      if (this.floatingPad) {
        this.stickX += (dx / far) * (far - reach);
        this.stickY += (dy / far) * (far - reach);
      }
      dx = (dx / far) * reach; dy = (dy / far) * reach;
    }
    this.knobX = dx; this.knobY = dy;
    const out = Math.min(far, reach), push = out <= dead ? 0 : (out - dead) / (reach - dead);
    t.move(push > 0 ? (dx / out) * push : 0, push > 0 ? ((0 - dy) / out) * push : 0);
    this.atRim = out >= reach * SPRINT_AT;
    this.rimShift(t);
  }

  private rimShift(t: TouchTarget): void {
    const sprint = this.rim && this.atRim && (!this.aloft || this.finger[T_JUMP] !== 0);
    if (sprint !== this.sprinting) t.key("ShiftLeft", (this.sprinting = sprint));
  }

  private letGo(t: TouchTarget): void {
    this.moveFinger = 0;
    this.knobX = this.knobY = 0;
    this.atRim = false;
    if (this.moveOnPad) t.move(0, 0);
    this.moveOnPad = false;
    if (this.sprinting) t.key("ShiftLeft", (this.sprinting = false));
  }

  private turn(x: number, y: number, t: TouchTarget, unit: number): void {
    let dx = (x - this.actionX) * unit, dy = (y - this.actionY) * unit;
    if (dx === 0 && dy === 0) return;
    if (!this.looking) {
      const distance = Math.hypot(dx, dy);
      if (distance <= LOOK_SLOP_PX) return;
      const beyond = 1 - LOOK_SLOP_PX / distance;
      dx *= beyond; dy *= beyond;
      this.looking = true;
    }
    this.actionX = x; this.actionY = y;
    t.look(dx * LOOK_GAIN, dy * LOOK_GAIN);
  }
}
