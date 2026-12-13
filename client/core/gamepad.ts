// Standard gamepads use survival-game face buttons, explicit tap/hold actions and source-owned release.
export interface PadSample {
  readonly id?: string;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  /** Its motors, where it has them (Gamepad.vibrationActuator). */
  readonly vibrationActuator?: { playEffect?(type: "dual-rumble", params: { duration: number; strongMagnitude: number; weakMagnitude: number }): Promise<unknown> } | null;
}
/** What the motors feel (view/shake.ts Shake): the hardest knock since the last frame and a hum held now, each 0 to 1. */
export interface PadFelt { felt: number; hum: number }
export interface PadTarget {
  readonly inMenu: boolean;
  readonly inspecting: boolean;
  readonly flying: boolean;
  readonly swimming?: boolean;
  readonly patrol: boolean;
  readonly drivingCar?: boolean;
  readonly skating?: boolean;
  /** It rides a creature with a sword in its jaws: LB holds the guard, and is no modifier. */
  readonly wielding?: boolean;
  readonly jet?: boolean;
  readonly airRadio?: boolean;
  readonly airMarking?: boolean;
  /** A sight that zooms is raised (a scope, a glass, a visor): the d-pad's up and down step it (`zoom`), not the hotbar. */
  readonly zooming?: boolean;
  /** With `alt`, a scope's zero in place of its zoom (LB held). */
  zoom?(notches: number, alt?: boolean): void;
  /** A piece is in hand, on foot: the build buttons apply (PAD_BUILD), and RB and LB turn the piece (`rotate`). */
  readonly building?: boolean;
  rotate?(by: number): void;
  /** What the motors are asked for, read and cleared each frame, and whether they may play it: the view's shake is on. */
  readonly felt?: PadFelt | null;
  readonly rumble?: boolean;
  key(code: string, down: boolean): void;
  mouse(button: number, down: boolean): void;
  move(x: number, z: number): void;
  look(x: number, y: number): void;
  /** Press: 0 moves focus, 1 selects/picks up, 2 releases an inventory drag. */
  navigate(direction: number, press: number): void;
  adjust(direction: number): boolean;
  used(): void;
}
export const PAD_KEYS: Readonly<Record<number,string>> = {0:"Space",1:"KeyI",3:"KeyE",5:"KeyG",9:"Escape",10:"ShiftLeft"};
export const PAD_TAPS: Readonly<Record<number,string>> = {2:"KeyR",8:"KeyM",11:"KeyC"};
export const PAD_HOLDS: Readonly<Record<number,string>> = {2:"KeyF",8:"KeyH",11:"KeyX"};
export const PAD_HOLD_MS=350;
/** Milliseconds each burst of a hum lasts: one is asked for before the last ends. */
const HUM_MS=120;
export const PAD_DEAD_ZONE=.18;
/** With a piece in hand: B puts it away, X uses, Y is the next form, and the d-pad lifts it and takes the next snap. */
export const PAD_BUILD: Readonly<Record<number, string>> = { 1: "KeyX", 2: "KeyE", 3: "KeyT", 12: "ArrowUp", 13: "ArrowDown", 14: "KeyQ" };
const SKATE_KEYS: Readonly<Record<number, string>> = { 0: "Space", 2: "KeyQ", 3: "KeyE", 4: "KeyX", 5: "KeyC", 6: "KeyG", 7: "KeyR", 10: "ShiftLeft" };
const JET_KEYS: Readonly<Record<number, string>> = { 2: "ControlLeft", 5: "KeyC", 11: "KeyN" };
/** Sword play: RT cuts and LT is the second attack, as they attack and aim. X tosses, as it reloads, and Y drops, as it uses. */
const WIELD_KEYS: Readonly<Record<number, string>> = { 4: "KeyC" };
const PAD_SLOTS:Readonly<Record<number,number>>={12:0,15:1,13:2,14:3};
export function padAxis(value: number): number {
  if(!Number.isFinite(value))return 0;
  const v=Math.min(1,Math.abs(value));
  return v<=PAD_DEAD_ZONE?0:Math.sign(value)*(v-PAD_DEAD_ZONE)/(1-PAD_DEAD_ZONE);
}

export class GamepadInput {
  private readonly previous=new Uint8Array(17);
  /** 0 idle, 1 waiting to distinguish tap from hold, 2 hold already fired. */
  private readonly pending=new Uint8Array(17);
  private readonly since=new Float64Array(17);
  private readonly active=new Map<number,string>();
  private readonly mouse=new Set<number>();
  private last=-1;
  private repeatAt=0;
  private repeatDirection=0;
  private menu=false;
  private flying=false;
  private patrol=false;
  private drivingCar=false;
  private vehicleKeys: Readonly<Record<number, string>> | undefined;
  private building=false;
  private selecting=false;
  private menuStick = false;
  private reload=false;

  update(pads: readonly (PadSample|null)[], now: number, target: PadTarget): void {
    if(this.reload){target.key("KeyR",false);this.reload=false;}
    const pad=pads.find(p=>p?.connected && p.mapping==="standard");
    const felt=target.felt;
    if(felt){if(pad && target.rumble)this.rumble(pad,felt,now);felt.felt=felt.hum=0;}
    const dt=this.last<0?0:Math.min(50,Math.max(0,now-this.last)); this.last=now;
    // Keep previous edges through focus loss: a held trigger must be released before it can fire again.
    if(!pad){this.release(target);return;}
    // Sony standard mappings expose the touchpad as the extra button 17; button 8 is Share/Create.
    const touchpad=pad.buttons.length>17 && /054c|DualSense|DualShock|Sony/i.test(pad.id??"");
    const down=(i:number):boolean=>{const b=pad.buttons[i===8 && touchpad?17:i];return !!b && (b.pressed || b.value>.55);};
    if(target.inMenu!==this.menu){this.release(target,target.inspecting);this.menu=target.inMenu;}
    const vehicleKeys = target.jet ? JET_KEYS : target.skating ? SKATE_KEYS : target.wielding ? WIELD_KEYS : undefined;
    if (vehicleKeys !== this.vehicleKeys || !!target.drivingCar !== this.drivingCar) {
      this.drivingCar = !!target.drivingCar;
      this.release(target);
      this.vehicleKeys = vehicleKeys;
    }
    if (!!target.building !== this.building) {
      this.release(target);
      this.building = !!target.building;
    }
    if(target.flying!==this.flying || target.patrol!==this.patrol) {
      // Mounted and on-foot right-stick actions start on a fresh press.
      this.pending[11]=0;
      const key=this.active.get(11);if(key){target.key(key,false);this.active.delete(11);}
      this.flying=target.flying; this.patrol=target.patrol;
    }
    const x=padAxis(pad.axes[0]??0),z=-padAxis(pad.axes[1]??0),yaw=padAxis(pad.axes[2]??0),pitch=padAxis(pad.axes[3]??0);
    const pedal = (i: number) => Math.max(0, Math.min(1, pad.buttons[i]?.value ?? 0));
    const drive = target.drivingCar ? pedal(7) - pedal(6) : z;
    if(x||drive||yaw||pitch)target.used();
    // A stick held through a menu choice must centre before it can walk the body.
    if (!x && !z) this.menuStick = false;
    target.move(target.inMenu || this.menuStick ? 0 : x, target.inMenu || (this.menuStick && !target.drivingCar) ? 0 : drive);
    if(!target.inMenu)target.look(yaw*dt*.65,pitch*dt*.65);
    const direction=target.inMenu ? (down(12)||z>.5?-1:down(13)||z<-.5?1:down(14)||x<-.5?-2:down(15)||x>.5?2:0) : 0;
    if(direction && (direction!==this.repeatDirection || now>=this.repeatAt)) {
      if(Math.abs(direction)===1 || !target.adjust(direction/2))target.navigate(Math.sign(direction),0);
      this.repeatAt=now+180;
    }
    this.repeatDirection=direction;
    for(let i=0;i<17;i++) {
      const pressed=down(i),was=this.previous[i]===1; this.previous[i]=pressed?1:0;
      if(pressed && was && this.pending[i]===1 && now-this.since[i]!>=PAD_HOLD_MS) {
        this.pending[i]=2;
        const key=PAD_HOLDS[i]!;
        if(i===8)this.hold(i,key,target); else this.pulse(key,target);
      }
      if(pressed===was)continue;
      if(!pressed) {
        if(i===0 && this.selecting){target.navigate(0,2);this.selecting=false;}
        if(this.pending[i]===1 && !target.inMenu)this.pulse(PAD_TAPS[i]!,target);
        this.pending[i]=0;
        const key=this.active.get(i); if(key){target.key(key,false);this.active.delete(i);}
        const mouse=i===6?2:i===7?0:i===11?1:-1;if(this.mouse.delete(mouse))target.mouse(mouse,false);
        continue;
      }
      target.used();
      if(i===9){this.pulse("Escape",target);continue;}
      if(target.inMenu) {
        if (i === 0) {
          this.selecting = true;
          this.menuStick = !!(x || z);
          target.navigate(0, 1);
        } else if (i === 1) this.pulse("Escape", target);
        continue;
      }
      if (target.drivingCar && (i === 6 || i === 7)) continue;
      const vehicleKey = target.jet && down(4) ? undefined : vehicleKeys?.[i];
      if (vehicleKey) { this.hold(i, vehicleKey, target); continue; }
      if (target.building) {
        const key = PAD_BUILD[i];
        if (key) { this.hold(i, key, target); continue; }
        if (i === 4 || i === 5) { target.rotate?.(i === 5 ? 1 : -1); continue; }
        // The d-pad's right picks the built piece looked at, as the middle mouse button does.
        if (i === 15) { target.mouse(1, true); target.mouse(1, false); continue; }
      }
      const modifier=down(4) && !target.wielding;
      // A raised sight's zoom on the d-pad's up and down; LB and the right stick's press hold a helmet's visor up, as the
      // middle mouse button does (client/core/visor.ts).
      if((i===12 || i===13) && target.zooming){target.zoom?.(i===12?-1:1,modifier);continue;}
      if(modifier && i===11 && !target.flying){this.mouse.add(1);target.mouse(1,true);continue;}
      // Four directional slots, a second bank on LB, and the last pair on LB + X/Y.
      if(i>=12 && i<=15){const slot=PAD_SLOTS[i]!+(modifier?4:0);this.pulse(`Digit${slot+1}`,target);}
      else if(modifier && (i===2 || i===3))this.pulse(i===2?"Digit9":"Digit0",target);
      else if(modifier && i===5)this.pulse("KeyV",target);
      else if(modifier && i===1)this.pulse("KeyK",target);
      else if (i === 11 && target.swimming) this.hold(i, "KeyC", target);
      else if(i===11 && target.airRadio)this.pulse(target.airMarking ? "KeyQ" : "KeyJ", target);
      else if(i===11 && target.patrol)this.pulse("KeyK",target);
      else if(i===11 && target.flying)this.hold(i,modifier?"KeyX":"KeyC",target);
      else if(PAD_TAPS[i]){this.pending[i]=1;this.since[i]=now;}
      else if(i===6 || i===7){const mouse=i===6?2:0;this.mouse.add(mouse);target.mouse(mouse,true);}
      else if(PAD_KEYS[i])this.hold(i,PAD_KEYS[i]!,target);
    }
  }

  /** Milliseconds until the last burst ends, so a hum does not cut a knock short. */
  private until=0;
  /** A knock is one burst of both motors, longer and heavier the harder it is; a hum is the heavy motor alone, renewed. */
  private rumble(pad: PadSample, felt: PadFelt, now: number): void {
    const motors=pad.vibrationActuator, hard=felt.felt;
    if(!motors?.playEffect || (hard<=0 && (felt.hum<=0 || now<this.until)))return;
    const duration=hard>0 ? Math.round(70+230*hard) : HUM_MS;
    void motors.playEffect("dual-rumble",hard>0 ? {duration,strongMagnitude:hard,weakMagnitude:Math.min(1,.25+.6*hard)} : {duration,strongMagnitude:felt.hum,weakMagnitude:0}).catch(()=>{});
    this.until=now+duration-HUM_MS/3;
  }

  private pulse(key: string, target: PadTarget): void {
    target.key(key,true);
    // Reload is a sampled button, unlike menu/slot commands and stance toggles. Keep it for one frame.
    if(key==="KeyR")this.reload=true; else target.key(key,false);
  }
  private hold(button: number, key: string, target: PadTarget): void {this.active.set(button,key);target.key(key,true);}
  private release(target: PadTarget, keepInspect=false): void {
    for(const [i,key] of this.active)if(!keepInspect || key!=="KeyH"){target.key(key,false);this.active.delete(i);}
    for(let i=0;i<17;i++)if(!keepInspect || i!==8)this.pending[i]=0;
    for(const button of this.mouse)target.mouse(button,false);
    if(this.selecting){target.navigate(0,2);this.selecting=false;}
    this.mouse.clear();this.repeatDirection=0;target.move(0,0);
  }
}
