import { expect, test } from "bun:test";
import { GamepadInput, padAxis, type PadTarget } from "../../client/core/gamepad.ts";
import { Controls } from "../../client/core/controls.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_RELOAD, BTN_ROLL, BTN_BRAKE, BTN_SECONDARY } from "../../shared/sim/character.ts";

function rig() {
  const controls = new Controls(), driver = new GamepadInput(), actions: string[] = [];
  const pad = { connected: true, mapping: "standard", axes: [0,0,0,0], buttons: Array.from({length:17},()=>({ pressed:false, value:0 })) };
  const target: PadTarget = {
    inMenu:false, inspecting:false, patrol:false, get flying() { return controls.onFlyer; }, get swimming() { return controls.onSwimmer; },
    key(code,down) { actions.push(`${code}:${down}`); controls.key(code,down,1); if (code === "KeyH") Object.assign(target, { inMenu:down, inspecting:down }); },
    mouse(button,down) { controls.mouseButton(button,down,1); },
    move(x,z) { controls.padMove(x,z); }, look(x,y) { controls.look(x,y); },
    navigate(direction,press) { actions.push(`nav:${direction}:${press}`); }, adjust:()=>false, used() {},
  };
  let now=0;
  return { controls, target, pad, actions, step:(ms=16)=>driver.update([pad],now+=ms,target), disconnect:()=>driver.update([],now+=16,target) };
}

test("standard pads apply dead zones, bounded analogue movement and edge-triggered actions",()=>{
  for (const n of [0,.17,-.18,NaN,Infinity]) expect(padAxis(n)).toBe(0);
  expect(padAxis(2)).toBe(1); expect(padAxis(-2)).toBe(-1);
  const r=rig(); r.pad.axes=[.5,-1,.5,0]; r.pad.buttons[7]!.value=1;
  r.step(); r.step();
  expect(r.controls.moveX).toBeCloseTo((.5-.18)/.82); expect(r.controls.moveZ).toBe(1);
  expect(r.controls.buttons & BTN_PRIMARY).toBe(BTN_PRIMARY); expect(r.controls.yaw).toBeLessThan(0);
  r.pad.buttons[5]!.pressed=true; r.step(); r.step();
  expect(r.actions).toEqual(["KeyG:true"]);
  r.pad.mapping=""; r.step();
  expect([r.controls.moveX,r.controls.moveZ,r.controls.buttons]).toEqual([0,0,0]);
});

test("disconnect releases only controller-owned inputs and a held menu selection",()=>{
  const r=rig(); r.controls.key("Space",true); r.controls.mouseButton(0,true);
  r.pad.buttons[0]!.pressed=true; r.pad.buttons[7]!.pressed=true; r.step(); r.disconnect();
  expect(r.controls.buttons & (BTN_JUMP|BTN_PRIMARY)).toBe(BTN_JUMP|BTN_PRIMARY);
  r.controls.release(); Object.assign(r.target,{inMenu:true}); r.pad.buttons[7]!.pressed=false;
  r.pad.buttons[0]!.pressed=false; r.step(); r.pad.buttons[0]!.pressed=true; r.step(); r.disconnect();
  expect(r.actions.slice(-2)).toEqual(["nav:0:1","nav:0:2"]);
});

test("opening a menu stops attacks; a held trigger cannot resume until released and pressed again",()=>{
  const r=rig(); r.pad.buttons[7]!.pressed=true; r.step();
  Object.assign(r.target,{inMenu:true}); r.step(); expect(r.controls.buttons).toBe(0);
  r.pad.buttons[13]!.pressed=true; r.step(); r.step(); expect(r.actions).toEqual(["nav:1:0"]);
  Object.assign(r.target,{inMenu:false}); r.step(); expect(r.controls.buttons).toBe(0);
  r.pad.buttons[7]!.pressed=false; r.step(); r.pad.buttons[7]!.pressed=true; r.step();
  expect(r.controls.buttons & BTN_PRIMARY).toBe(BTN_PRIMARY);
  r.disconnect(); r.step(); expect(r.controls.buttons).toBe(0);
  r.pad.buttons[7]!.pressed=false; r.step(); r.pad.buttons[7]!.pressed=true; r.step();
  expect(r.controls.buttons & BTN_PRIMARY).toBe(BTN_PRIMARY);
});

test("A stick held to select a menu item cannot start walking as the menu closes", () => {
  const r = rig();
  Object.assign(r.target, { inMenu: true });
  r.pad.axes = [.3, -.8, 0, 0];
  r.pad.buttons[0]!.pressed = true;
  r.step();
  expect(r.actions).toEqual(["nav:-1:0", "nav:0:1"]);
  Object.assign(r.target, { inMenu: false });
  r.step();
  expect([r.controls.moveX, r.controls.moveZ, r.controls.buttons]).toEqual([0, 0, 0]);
  r.pad.buttons[0]!.pressed = false;
  r.step();
  expect(r.controls.moveZ).toBe(0);
  r.pad.axes = [0, 0, 0, 0];
  r.step();
  r.pad.axes[1] = -.8;
  r.step();
  expect(r.controls.moveZ).toBeCloseTo(padAxis(.8));
});

test("holding HUD inspection survives the transition to cursor navigation and releases on disconnect",()=>{
  const r=rig(); r.pad.buttons[8]!.pressed=true; r.step(); r.step(350); r.step();
  expect(r.target.inspecting).toBe(true); expect(r.actions).toEqual(["KeyH:true"]);
  r.disconnect(); expect(r.target.inspecting).toBe(false);
  r.pad.buttons[8]!.pressed=false; r.step(); r.pad.buttons[8]!.pressed=true; r.step();
  r.pad.buttons[8]!.pressed=false; r.step(); expect(r.target.inspecting).toBe(false);
  expect(r.actions.slice(-2)).toEqual(["KeyM:true","KeyM:false"]);
});

test("controller jump keeps the incoming flyer takeoff/landing toggle semantics through menu releases",()=>{
  const r=rig(); r.controls.fly(true,false);
  r.pad.buttons[0]!.pressed=true; r.step(); r.step();
  expect(r.controls.wing).toBe(true);
  Object.assign(r.target,{inMenu:true}); r.step();
  expect(r.controls.wing).toBe(true); // Releasing controls does not order a flying mount to land.
  r.pad.buttons[0]!.pressed=false; r.step();
  Object.assign(r.target,{inMenu:false}); r.step();
  r.pad.buttons[0]!.pressed=true; r.step(); expect(r.controls.wing).toBe(false);
  r.controls.fly(false,false); r.pad.buttons[0]!.pressed=false; r.step();
  r.pad.buttons[0]!.pressed=true; r.step(); expect(r.controls.buttons & BTN_JUMP).toBe(BTN_JUMP);
});

test("a shark rider can hold surge while rising on keyboard or pad", () => {
  const r = rig(), c = r.controls;
  c.swim(true);
  c.key("Space", true); c.key("KeyC", true);
  expect(c.buttons).toBe(BTN_JUMP | BTN_ROLL);
  c.key("KeyC", false); c.key("Space", false);
  r.pad.buttons[11]!.pressed = true; r.step();
  expect(c.buttons).toBe(BTN_ROLL);
  r.pad.buttons[11]!.pressed = false; r.step();
  expect(c.buttons).toBe(0);
  c.swim(false); c.key("KeyC", true); c.key("KeyC", false);
  expect(c.buttons).toBe(BTN_CROUCH);
});

test("ARK face buttons, contextual holds and all ten hotbar slots have distinct edges",()=>{
  const r=rig();
  const press=(i:number,ms=16)=>{r.pad.buttons[i]!.pressed=true;r.step();r.step(ms);r.pad.buttons[i]!.pressed=false;r.step();};
  press(1);press(3);press(5);
  expect(r.actions).toEqual(["KeyI:true","KeyI:false","KeyE:true","KeyE:false","KeyG:true","KeyG:false"]);
  r.actions.length=0;
  press(2);expect(r.controls.buttons & BTN_RELOAD).toBe(BTN_RELOAD);
  r.step();expect(r.controls.buttons & BTN_RELOAD).toBe(0);
  press(2,350);press(11);press(11,350);
  expect(r.actions).toEqual(["KeyR:true","KeyR:false","KeyF:true","KeyF:false","KeyC:true","KeyC:false","KeyX:true","KeyX:false"]);
  r.actions.length=0;
  for(const i of [12,15,13,14])press(i);
  r.pad.buttons[4]!.pressed=true;r.step();
  for(const i of [12,15,13,14,2,3])press(i);
  expect(r.actions.filter(a=>a.endsWith(":true"))).toEqual([1,2,3,4,5,6,7,8,9,0].map(i=>`Digit${i}:true`));
  press(5);expect(r.actions.slice(-2)).toEqual(["KeyV:true","KeyV:false"]);
});

test("a pending hold is cancelled by menus and disconnect, without a delayed gameplay tap",()=>{
  for(const button of [2,8,11])for(const disconnect of [false,true]) {
    const r=rig();r.pad.buttons[button]!.pressed=true;r.step();
    if(disconnect)r.disconnect();else {Object.assign(r.target,{inMenu:true});r.step();}
    r.step(400);r.pad.buttons[button]!.pressed=false;r.step();
    expect(r.actions).toEqual([]);
  }
});

test("controller horizontal navigation adjusts values and repeats, while unadjustable controls move focus",()=>{
  const r=rig();Object.assign(r.target,{inMenu:true,adjust:(by:number)=>{r.actions.push(`adjust:${by}`);return true;}});
  r.pad.buttons[15]!.pressed=true;r.step();r.step();r.step(180);
  expect(r.actions).toEqual(["adjust:1","adjust:1"]);
  r.pad.buttons[15]!.pressed=false;r.step();
  Object.assign(r.target,{adjust:()=>false});r.pad.buttons[14]!.pressed=true;r.step();
  expect(r.actions.at(-1)).toBe("nav:-1:0");
});

test("flyer roll and brake remain held abilities, without on-foot stance taps",()=>{
  const r=rig();r.controls.fly(true,true);
  r.pad.buttons[11]!.pressed=true;r.step();r.step(400);
  expect(r.controls.buttons & BTN_ROLL).toBe(BTN_ROLL);
  r.pad.buttons[11]!.pressed=false;r.step();expect(r.controls.buttons & BTN_ROLL).toBe(0);
  r.pad.buttons[4]!.pressed=true;r.pad.buttons[11]!.pressed=true;r.step();
  expect(r.controls.buttons & BTN_BRAKE).toBe(BTN_BRAKE);
  r.disconnect();expect(r.controls.buttons & (BTN_ROLL|BTN_BRAKE)).toBe(0);
  expect(r.actions).toEqual(["KeyC:true","KeyC:false","KeyX:true","KeyX:false"]);
});

test("Sony touchpad mappings use the touchpad for map and leave Share/Create alone",()=>{
  const r=rig();Object.assign(r.pad,{id:"Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)"});
  r.pad.buttons.push({pressed:false,value:0});
  r.pad.buttons[8]!.pressed=true;r.step();r.pad.buttons[8]!.pressed=false;r.step();expect(r.actions).toEqual([]);
  r.pad.buttons[17]!.pressed=true;r.step();r.pad.buttons[17]!.pressed=false;r.step();
  expect(r.actions).toEqual(["KeyM:true","KeyM:false"]);
});

test("changing between foot and flyer cancels a pending stance or held flight ability",()=>{
  const r=rig();r.pad.buttons[11]!.pressed=true;r.step();r.controls.fly(true,true);r.step(400);
  r.pad.buttons[11]!.pressed=false;r.step();expect(r.actions).toEqual([]);
  r.pad.buttons[11]!.pressed=true;r.step();expect(r.controls.buttons & BTN_ROLL).toBe(BTN_ROLL);
  r.controls.fly(false,false);r.step();expect(r.actions).toEqual(["KeyC:true","KeyC:false"]);
  r.step(400);expect(r.actions).toHaveLength(2);
});

test("pressing the right stick cycles patrol lights once and leaves crouch available on foot", () => {
  const r = rig();
  Object.assign(r.target, { patrol: true });
  r.pad.buttons[11]!.pressed = true; r.step(); r.step(500);
  r.pad.buttons[11]!.pressed = false; r.step();
  expect(r.actions).toEqual(["KeyK:true", "KeyK:false"]);
  Object.assign(r.target, { patrol: false });
  r.pad.buttons[11]!.pressed = true; r.step();
  r.pad.buttons[11]!.pressed = false; r.step();
  expect(r.actions.slice(-2)).toEqual(["KeyC:true", "KeyC:false"]);
});

test("LB and the right stick's press hold a helmet's visor up as the middle mouse button does; with a sight that zooms raised the d-pad's up and down step it, and with LB its zero",()=>{
  const r=rig(), mice: string[]=[], zooms: string[]=[];
  let zooming=false;
  Object.assign(r.target,{ mouse(button: number, down: boolean){ mice.push(`m${button}:${down}`); }, zoom(n: number, alt?: boolean){ zooms.push(`${n}:${!!alt}`); } });
  Object.defineProperty(r.target,"zooming",{ get: () => zooming });
  r.pad.buttons[4]!.pressed=true; r.pad.buttons[11]!.pressed=true; r.step();
  r.pad.buttons[11]!.pressed=false; r.step(); r.pad.buttons[4]!.pressed=false; r.step();
  expect(mice).toEqual(["m1:true","m1:false"]);
  // Not zooming, the d-pad picks the hotbar; zooming, it zooms, and with LB dials the zero.
  r.pad.buttons[12]!.pressed=true; r.step(); r.pad.buttons[12]!.pressed=false; r.step();
  expect([zooms, r.actions.includes("Digit1:true")]).toEqual([[], true]);
  zooming=true;
  r.pad.buttons[12]!.pressed=true; r.step(); r.pad.buttons[12]!.pressed=false; r.step();
  r.pad.buttons[13]!.pressed=true; r.step(); r.pad.buttons[13]!.pressed=false; r.step();
  r.pad.buttons[4]!.pressed=true; r.pad.buttons[12]!.pressed=true; r.step();
  expect(zooms).toEqual(["-1:false","1:false","-1:true"]);
});

test("a jet pilot can brake, switch to VTOL and hold descent on the pad", () => {
  const r = rig();
  r.controls.jet(true, false);
  Object.assign(r.target, { jet: true });
  for (const i of [2, 5, 11]) r.pad.buttons[i]!.pressed = true;
  r.step(); r.step(400);
  expect(r.controls.buttons).toBe(BTN_PRONE | BTN_CROUCH | BTN_MOD);
  for (const i of [2, 5, 11]) r.pad.buttons[i]!.pressed = false;
  r.step();
  expect(r.controls.buttons).toBe(BTN_MOD);
  r.pad.buttons[0]!.pressed = true; r.step();
  expect(r.controls.buttons).toBe(BTN_JUMP | BTN_MOD);
});

test("a skater's buttons hold while pressed, and a tap lasts long enough for the step to see it", () => {
  const r = rig();
  r.controls.skate(true); Object.assign(r.target, { skating: true });
  const keys = [[0, "Space"], [7, "KeyR"], [6, "KeyG"], [2, "KeyQ"], [4, "KeyX"], [5, "KeyC"], [10, "ShiftLeft"]] as const;
  let tick = 0;
  for (const [i, key] of keys) {
    r.pad.buttons[i]!.pressed = true; r.step();
    expect(r.controls.buttons).toBe(r.controls.bindings()[key]!);
    r.pad.buttons[i]!.pressed = false; r.step();
    // A tap let go before two ticks have passed is still held for them.
    expect(r.controls.buttons).toBe(r.controls.bindings()[key]!);
    r.controls.glider(false, tick += 3);
    expect(r.controls.buttons).toBe(0);
  }
});

test("the driver's triggers are analog pedals and release when leaving the wheel", () => {
  const r = rig();
  r.pad.buttons[7]!.value = 1;
  r.step();
  expect(r.controls.buttons & BTN_PRIMARY).toBeTruthy();
  Object.assign(r.target, { drivingCar: true });
  r.pad.axes = [.7, 1, 0, 0];
  r.step();
  expect(r.controls.buttons & BTN_PRIMARY).toBe(0);
  expect(r.controls.moveZ).toBe(1);
  r.pad.buttons[6]!.value = .75;
  r.pad.buttons[7]!.value = .25;
  r.step();
  expect(r.controls.moveX).toBeCloseTo(padAxis(.7));
  expect(r.controls.moveZ).toBe(-.5);
  Object.assign(r.target, { inMenu: true });
  r.step();
  expect(r.controls.moveZ).toBe(0);
  Object.assign(r.target, { drivingCar: false, inMenu: false });
  r.step();
  expect(r.controls.moveZ).toBe(-1);
  expect(r.controls.buttons).toBe(0);
});

test("a wielder's pad: the triggers are its attacks, A cuts, X tosses, and LB holds the guard and is no modifier", () => {
  const r = rig(), b = r.pad.buttons;
  r.controls.wield(true);
  Object.assign(r.target, { wielding: true });
  r.step();
  // Each trigger is held as long as it is, so the left one winds up and lets go.
  b[7]!.value = b[6]!.value = 1; r.step();
  expect(r.controls.buttons).toBe(BTN_PRIMARY | BTN_SECONDARY);
  b[7]!.value = b[6]!.value = 0; r.step();
  expect(r.controls.buttons).toBe(0);
  b[0]!.pressed = true; r.step();
  expect(r.controls.buttons).toBe(BTN_PRIMARY);
  b[0]!.pressed = false; r.step();
  // LB is the guard while it is down. With it the d-pad still picks from the first four slots.
  b[4]!.pressed = true; r.step();
  expect(r.controls.buttons).toBe(BTN_CROUCH);
  b[12]!.pressed = true; r.step();
  expect(r.actions.slice(-2)).toEqual(["Digit1:true", "Digit1:false"]);
  b[12]!.pressed = b[4]!.pressed = false; r.step();
  expect(r.controls.buttons).toBe(0);
  // A tap of X is the toss, for a frame.
  b[2]!.pressed = true; r.step(); b[2]!.pressed = false; r.step();
  expect(r.controls.buttons).toBe(BTN_RELOAD);
  r.step();
  expect(r.controls.buttons).toBe(0);
  // With the sword down LB holds nothing and is the modifier again.
  r.controls.wield(false);
  Object.assign(r.target, { wielding: false });
  r.step();
  b[4]!.pressed = true; r.step();
  expect(r.controls.buttons).toBe(0);
  b[12]!.pressed = true; r.step();
  expect(r.actions.slice(-2)).toEqual(["Digit5:true", "Digit5:false"]);
});

/** A rig whose pad has motors, which keep what they are asked for, and whose view shakes into `felt`. */
function rumbleRig(rumble = true) {
  const r = rig(), asked: { duration: number; strongMagnitude: number; weakMagnitude: number }[] = [], felt = { felt: 0, hum: 0 };
  Object.assign(r.pad, { vibrationActuator: { playEffect: (_type: string, params: (typeof asked)[number]) => (asked.push(params), Promise.resolve()) } });
  Object.assign(r.target, { felt, rumble });
  return { ...r, asked, felt };
}

test("a knock of the view plays once on both motors, heavier the harder it is", () => {
  const r = rumbleRig();
  r.felt.felt = 0.25;
  r.step();
  r.felt.felt = 0.7;
  r.step();
  r.step();
  expect(r.asked.length).toBe(2);
  expect(r.asked[1]!.strongMagnitude).toBe(0.7);
  expect(r.asked[1]!.duration).toBeGreaterThan(r.asked[0]!.duration);
  expect(r.asked[0]!.weakMagnitude).toBeGreaterThan(r.asked[0]!.strongMagnitude);
  expect(r.felt).toEqual({ felt: 0, hum: 0 });
});

test("a hum holds the heavy motor alone, renewed in time, and waits out a knock", () => {
  const r = rumbleRig();
  r.felt.felt = 0.9;
  r.step();
  for (let k = 0; k < 30; k++) {
    r.felt.hum = 0.3;
    r.step();
  }
  const hums = r.asked.slice(1);
  expect(hums.every((a) => a.weakMagnitude === 0 && a.strongMagnitude === 0.3)).toBe(true);
  // The knock's burst, 277 ms for 0.9, nearly ends before the first hum: in 480 ms there is room for a few.
  expect(hums.length).toBeGreaterThan(0);
  expect(hums.length).toBeLessThan(6);
});

test("with the view's shake off, or no motors, nothing plays", () => {
  const off = rumbleRig(false);
  off.felt.felt = 1;
  off.felt.hum = 1;
  off.step();
  expect([off.asked, off.felt]).toEqual([[], { felt: 0, hum: 0 }]);
  const bare = rig(), felt = { felt: 1, hum: 0 };
  Object.assign(bare.target, { felt, rumble: true });
  expect(() => bare.step()).not.toThrow();
  expect(felt.felt).toBe(0);
});
