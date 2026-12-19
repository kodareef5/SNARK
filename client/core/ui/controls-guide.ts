// The controls guide describes each action in the context where it works.
// A key that has a row in the key table is described on its row (keys.ts). Written here are the rest: the keys that
// move the body and its held buttons (controls.ts), the mouse, the interface's own keys (ui/ui.ts), and the pad.
import { KEY_ROWS } from "../keys.ts";
export const CONTROL_GROUPS=["Move","Combat","World","Build","Flight","Menus","Skate"] as const;
export interface Binding { title: string; detail: string; group: number }
const b=(group:number,title:string,detail=""):Binding=>({group,title,detail});
const choice=(n:number,ee=""):Binding=>b(5,`Choice ${n}`,ee ? `Open Sir. EE with F2 then 2. Press ${n} to ${ee}` : "Choose this number in the field menu.");
const FIELD_KEYS: Readonly<Record<string,Binding>>={
  KeyF:b(5,"Tame inventory","Open the inventory of the tame you look at or ride. On a Parasaur, Watch tribes sets it on watch; hold E for the same choice on its wheel."),
  Backslash:b(5,"Tribe","Open the roster, alliances and log. Tab or arrows move, Enter selects or saves, and Escape backs out."),
  F2:b(5,"Field menus","Use arrows and Enter or a number key. Press 2 for Sir. EE to travel or work."),
  Comma:b(5,"Field menus","Opens the same menu as F2. Press 2 for Sir. EE."),
  Digit1:choice(1,"stop, resume or call him. WASD or Space takes control too."),
  Digit2:choice(2,"gather one material or everything nearby."),
  Digit3:choice(3,"make tools, food or other recipes."),
  Digit4:choice(4,"build a home, finish a plan or make repairs."),
  Digit5:choice(5,"store supplies, sort boxes or keep items stocked."),
  Digit6:choice(6,"travel home, to a landmark, a pin or the spot you aim at."),
  Digit7:choice(7,"view the queue or open Options when it is empty."),
  Digit8:choice(8,"open Options when work is queued. Set home, flight and spending here."),
  Digit9:choice(9),Digit0:choice(0),
  F3:b(5,"Diagnostics","Show frame rate and coordinates. Shift+F3 opens the debug drawer."),
  F4:b(5,"Action menus","Choose a family and command with the arrows and Enter, or with digits: 1 whistles, 2 field kit, 3 gestures, 4 moves, then a digit in the tray. With a bonded dog, 1 then 7 opens Tricks. Choose 1 for Shake a paw, 2 for Stand up, 3 for Play dead or 4 for Roll over. Escape returns. Semicolon does the same."),
  Semicolon:b(5,"Action menus","As F4, where the F keys need Fn: ; then 1 opens the whistles, ; then 2 the field kit."),
};
const KEYS: Readonly<Record<string,Binding>>={
  ...FIELD_KEYS,
  KeyW:b(0,"Forward","In a Meridian coast, dive: trade height for speed."),KeyA:b(0,"Strafe left","In a Meridian coast, bend its way left."),KeyS:b(0,"Back","Under a glider, flare: it slows to a stop and sinks more gently. In a Meridian coast, pull up: trade speed for height, which stalls when slow."),KeyD:b(0,"Strafe right","In a Meridian coast, bend its way right."),ShiftLeft:b(0,"Sprint","Hold while moving. Sprint stands up from crouch. Overweight in Meridian greaves, hold it while moving to walk on suit power. With Meridian greaves and a cuirass, press it in the air and hold to boost where you look; let go and the suit glides on its line: W dives, S pulls up, A and D bend it. Under a glider, hold to dive. At the wheel of a thruster car (the Zephyr), boost: its tail nozzles fire, and fire again once its cooldown has run."),
  Space:b(0,"Jump","From crouch or prone, press to stand. With a Meridian cuirass, hold to climb, add Sprint to hover level, which also brakes a boost or a coast, or double-tap Jump to burst upward. Carrying a glider and out of the cuirass, press in the air to throw it open, and again to fold it. Riding a creature with a sword in its jaws, cut."),KeyC:b(0,"Crouch / glider / surge / guard","On a great white, hold to surge along your look. Pull up at speed to breach, aim in the air, and point down for a clean entry. On foot, press again to stand. Carrying a glider, press in the air to throw it open, and again to fold it. Riding a creature with a sword in its jaws, hold to guard; raised just before a blow lands, the guard parries it."),KeyX:b(0,"Prone","Press again to stand."),
  Mouse0:b(1,"Attack","Hold to use the equipped weapon. While building, place the preview. With a soul ball in hand, click one of your tribe's creatures to keep it in the ball, and click again to let it out where you look. A survivor comes to life with one in its first hotbar slot (key 1) that holds a saddled pteranodon of its own, unless the server gives none. Riding a creature with a sword in its jaws, cut, as Space does: a press just after a cut lands starts the next cut early."),Mouse2:b(1,"Aim / alternate attack","On an Anky, bite instead of swinging the club. On an Allosaurus pack leader, gash prey. Use crouch to call the pack. On a swimming Baryonyx, spin to stun nearby swimmers. On a Yutyrannus, roar to frighten enemies. Use crouch for a courage roar that strengthens allied tames. On a Daeodon, press to start or stop healing nearby allies at the cost of food. Riding a creature with a sword in its jaws, its second attack, as Q is: for a sweep hold it, look up or down for the height, and let go as the blade glints for a perfect sweep, which throws a crescent."),MouseMove:b(0,"Look","Move the mouse to aim and steer the camera."),
  KeyR:b(1,"Reload / change throw / radio","With a sports ball in hand, cycle through its throw styles. With a full soul ball of a creature you may play as, switch its throw between loose and play. Playing as it, near your body, return it to its ball. Riding a creature with a sword in its jaws, toss the sword to its other side. At the wheel of a car or a boat, or with a radio in hand, tune to the next station, and after the last, off."),KeyG:b(1,"Melee / lower bow","Airborne with Meridian gloves, cuirass and an empty hand, hold to wind a punch and let go to lunge along your aim: the longer it is held, the faster and harder."),KeyN:b(0,"Movement modifier","Used by movement and mount abilities."),
  KeyI:b(2,"Inventory","Shift+I opens Craft."),KeyP:b(2,"Survivor","Stats and level. Shift+P opens Engrams."),KeyM:b(2,"Map"),KeyL:b(2,"Minimap","Toggle visibility."),KeyH:b(2,"Inspect HUD / horn","Hold for values, the heading in degrees and minimap controls. Release to return to play. At the wheel of a car or a boat, sounds its horn."),
  KeyO:b(2,"Settings","Shift+O opens the shop, where the server has one."),Escape:b(5,"Release mouse / menu","Press once to leave build mode and free the mouse. Press again to open the menu, or click the world to look around."),Tab:b(2,"Console"),Slash:b(2,"Command"),Backquote:b(2,"Console"),Enter:b(2,"Chat"),
  KeyZ:b(2,"Emotes","Gestures, dances and moves for two: 1-9 plays one, the arrows turn the pages. A move for two goes to whoever you look at, and begins when they answer with it back."),
};
const FLIGHT: Readonly<Record<string,Binding>>={Space:b(4,"Take off / land","A press toggles the flying mount's wing state. A griffin runs to take off, and alights where it comes down."),KeyC:b(4,"Roll / pounce","Hold while riding a flyer to roll. A griffin has no roll: on the ground it pounces, a leap that strikes where it lands, once every 5 s."),KeyX:b(4,"Brake","Hold while riding a flyer."),KeyN:b(4,"Flight modifier"),ShiftLeft:b(4,"Fast flight / stoop","Hold while moving. On a griffin, with the look well below level, it folds its wings and stoops: it gains speed down the look, and a strike then or just after hits harder the faster it came. Look up or let go to pull out."),KeyG:b(4,"Strike","On a griffin, as the left button: its beak on the ground, high, level or low by where you look, and its rake in the air."),KeyQ:b(4,"Talons","On a griffin on the ground, as the right button: a talon swipe, left and right in turn."),KeyA:b(4,"Slide left","On a griffin in the air."),KeyD:b(4,"Slide right","On a griffin in the air."),KeyE:b(4,"Dismount")};
/** On a skateboard (hud/skate.ts lists every trick while H is held). */
const SKATE: Readonly<Record<string,Binding>>={
  KeyW:b(6,"Push","Hold to push. In the air, with a trick key, picks the trick: pressed for it, not held from the push."),KeyS:b(6,"Brake","At rest, press again to step back. In the air, with a trick key, picks the trick."),
  KeyA:b(6,"Carve / spin","On the ground, turns. In the air, spins: a tap turns 180, holding turns more."),KeyD:b(6,"Carve / spin","On the ground, turns. In the air, spins: a tap turns 180, holding turns more."),
  Space:b(6,"Crouch / ollie","Hold to crouch and let go to pop: held longer, higher. Tap just before landing for a Perfect."),ShiftLeft:b(6,"Catch an edge","Hold coming down onto an edge: along it grinds, across it slides."),
  KeyR:b(6,"Flip","Tap to pop and flip, or press while crouched or airborne. A fresh direction picks it: A kickflip, D heelflip, W impossible, S pop shove-it, the diagonals the varials."),Mouse0:b(6,"Flip","As R."),
  KeyC:b(6,"Grab","Hold while crouched or airborne. Release before landing for full points. A direction picks it: A melon, D indy, W nosegrab, S tailgrab."),Mouse2:b(6,"Grab","As C."),
  KeyX:b(6,"Manual","Hold rolling. W pressed with it puts the weight on the nose."),KeyQ:b(6,"Revert","Just after landing, turns the board half round and keeps the line going."),
  KeyG:b(6,"Special","In the air with the special meter full: a Christ air, or a 540 McTwist with A or D."),KeyH:b(6,"Trick list","Hold for every trick, its keys and its points."),
  KeyE:b(6,"Step off"),KeyF:b(6,"Pick up","Slow or stopped, steps off and puts the board in the bag."),
};
const MENUS: Readonly<Record<string,Binding>>={BracketLeft:b(5,"Previous tab","In a menu with tabs across its top: Inventory, Craft, Survivor, Engrams, Tribe, Map, Settings. The first goes round to the last."),BracketRight:b(5,"Next tab","Through the tabs across a menu's top, and from the last round to the first. A tab's own key goes straight to it."),Tab:b(5,"Next control","Shift + Tab moves backward."),Enter:b(5,"Select"),Space:b(5,"Select"),ArrowUp:b(5,"Previous control"),ArrowDown:b(5,"Next control"),ArrowLeft:b(5,"Decrease / previous"),ArrowRight:b(5,"Increase / next"),Escape:b(5,"Back","Close one layer at a time."),
  KeyE:b(5,"Use / learn / craft one","Over a stack, use or wear it. Over an engram, learn it; over a recipe, make one."),KeyA:b(5,"Craft all","Over a recipe on Hand crafting or at a station: as many as the materials allow.")};
/** What the key rows say of each key (keys.ts KEY_ROWS), by tab then code: the first row that has words for a key gives them. */
let rowWords: Map<string, Binding>[] | null = null;
function fromRows(code:string,sheet:number):Binding|undefined {
  if(!rowWords) {
    rowWords=CONTROL_GROUPS.map(()=>new Map());
    for(const row of KEY_ROWS)for(const w of row.guide??[]) {
      const at=rowWords[w.sheet??0]!;
      if(!at.has(w.code))at.set(w.code,b(w.group,w.title,w.detail));
    }
  }
  return rowWords[sheet]!.get(code);
}
/** The words for `code` on tab `group`: a row's where a row has the key, else those written here. */
export function keyBinding(code:string,group:number):Binding|undefined {
  if(group===3 || group===4) { const own=fromRows(code,group)??(group===4?FLIGHT[code]:undefined); if(own)return own; }
  if(group===6)return SKATE[code]??fromRows(code,0)??KEYS[code];
  if(group===5)return fromRows(code,5)??MENUS[code]??FIELD_KEYS[code];
  return fromRows(code,0)??KEYS[code];
}
const PAD_MENU:Readonly<Record<number,Binding>>={0:b(5,"Select / drag","Hold to pick up an inventory stack; release over its destination."),1:b(5,"Back"),9:b(5,"Menu / back"),12:b(5,"Previous control"),13:b(5,"Next control"),14:b(5,"Decrease / previous"),15:b(5,"Increase / next"),10:b(5,"Navigate","Left stick: move focus. Horizontal movement adjusts the focused slider.")};
const PAD_DEFAULT:Readonly<Record<number,Binding>>={0:b(0,"Jump","Riding a creature with a sword in its jaws, cut."),1:b(2,"Inventory","Hold LB / L1 first for the orbit camera."),2:b(1,"Reload","Tap to reload or change a ball’s throw style. Hold to open the owned creature's inventory. Riding a creature with a sword in its jaws, tap to toss the sword to its other side."),3:b(2,"Use / ride","Tap to interact, or to get in or out of a seat or saddle. Hold on a structure to open its actions."),
    4:b(2,"Hotbar modifier","Hold with the D-pad for slots 5–8; with X / □ for 9; with Y / △ for 0. With RB / R1, switch view; with B / ○, the orbit camera. Riding a creature with a sword in its jaws it is no modifier: hold it to guard."),5:b(1,"Melee / lower bow","At the wheel of a thruster car, flip, with the left stick held for its direction."),6:b(1,"Aim / alternate attack","At the wheel, brake and reverse. On an Anky, bite instead of swinging the club. On an Allosaurus pack leader, gash prey. Use crouch to call the pack. On a swimming Baryonyx, spin to stun nearby swimmers. On a Yutyrannus, roar to frighten enemies. Use crouch for a courage roar that strengthens allied tames. On a Daeodon, press to start or stop healing nearby allies at the cost of food. Riding a creature with a sword in its jaws, its second attack: for a sweep hold it, look up or down for the height, and let go."),7:b(1,"Attack","At the wheel, accelerate. Riding a creature with a sword in its jaws, cut: a press just after a cut lands starts the next cut early."),
    8:b(2,"Map / inspect","Tap to open the map. Hold to inspect the HUD; release to return to play."),9:b(5,"Menu"),10:b(0,"Move / sprint","Move with the left stick. Hold its button to sprint, or to boost a thruster car."),11:b(0,"Look / crouch / prone","Look with the right stick. On a great white, hold its button to surge. On foot, tap to crouch or hold to go prone. At the wheel of a patrol vehicle, press it to change the lights."),
    12:b(2,"Hotbar 1 / 5","Hold LB / L1 for slot 5."),15:b(2,"Hotbar 2 / 6","Hold LB / L1 for slot 6."),13:b(2,"Hotbar 3 / 7","Hold LB / L1 for slot 7."),14:b(2,"Hotbar 4 / 8","Hold LB / L1 for slot 8.") };
const PAD_FLIGHT:Readonly<Record<number,Binding>>={11:b(4,"Look / roll / brake","Look with the right stick. Hold its button to roll, or on a griffin on the ground to pounce; hold LB / L1 first to brake."),0:b(4,"Take off / land"),10:b(4,"Fly / fast flight / stoop","Fly with the left stick. Hold its button to fly fast; on a griffin, with the look well below level, that is its stoop."),7:b(4,"Strike","A flyer's bite. On a griffin its beak on the ground, by where you look, and its rake in the air."),6:b(4,"Grab / talons","A flyer's grab. On a griffin on the ground, a talon swipe.")};
const PAD_BUILD:Readonly<Record<number,Binding>>={7:b(3,"Place preview"),1:b(3,"Put away"),5:b(3,"Rotate preview"),4:b(3,"Rotate preview back"),3:b(3,"Next form","Cycle the piece through wall, doorframe and windowframe."),2:b(3,"Use / piece menu","Tap to use. Hold on a built piece to mend it, take it back, take it down or undo your last piece."),
  14:b(3,"Next snap point","Tap to cycle snaps. Hold to toggle free placement."),12:b(3,"Raise preview"),13:b(3,"Lower preview"),15:b(3,"Pick piece","Build the piece you look at, if you carry one.")};
const PAD_SKATE:Readonly<Record<number,Binding>>={0:b(6,"Crouch / ollie","Hold to crouch and let go to pop."),7:b(6,"Flip","Tap to pop and flip. The stick picks the trick."),5:b(6,"Grab","Hold while crouched or in the air. The stick picks the grab."),
  4:b(6,"Manual","Hold rolling."),2:b(6,"Revert","Just after landing."),6:b(6,"Special","In the air with the meter full."),10:b(6,"Catch an edge","Hold coming down onto an edge."),
  3:b(6,"Step off"),8:b(6,"Trick list","Hold for every trick.")};
export function padBinding(button:number,group:number):Binding|undefined {
  if(group===5)return PAD_MENU[button];
  if(group===6)return PAD_SKATE[button]??PAD_DEFAULT[button];
  return (group===4?PAD_FLIGHT[button]:group===3?PAD_BUILD[button]:undefined)??PAD_DEFAULT[button];
}
