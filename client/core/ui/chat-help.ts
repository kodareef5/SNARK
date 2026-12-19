// What `/help` says in the chat box, a line a notice. Fetched as a draft first begins with a slash, or at `/help` (chat.ts).

import { chatHelp } from "./chat.ts";

export const HELP: readonly string[] = [
  "Enter opens chat. Tab changes the channel (Global, Local, Tribe, Alliance).",
  "Face the rungs of a ladder. Move forward to climb or backward to descend. Release to hang, turn away to let go.",
  "A line that begins with / is a command: /who, /pos, /time, /help give. The ` key opens the console.",
  "I opens the inventory, Shift+I Craft, P Survivor, Shift+P Engrams, \\ Tribe, M the corner map (Shift+M the whole map), O Settings, Shift+O the shop where the server has one (or /shop).",
  "In the inventory, over a stack or on the chosen one: E use or wear (a saddle fits the open tame), T across (Shift+T half, Ctrl+T one), Q or O drop, 1-0 or Shift+1-0 hotbar; Ctrl+1-0 empties that hotbar slot. Drag a stack, or double-click to send it across. E or a drag off a worn slot takes it off.",
  "Sort orders a side of the inventory by name, type, weight, spoil time or quality. Take all and Store all move what that side's search finds.",
  "On Engrams and Hand crafting the arrows pick a tile (up from the top row, the search). Enter or a double-click learns or makes one; E does it over a tile and A makes all. At a station E over a recipe queues one, A all.",
  "Riding, F opens the creature's inventory and its sheet. On a sheet, + spends a point; click a tame's name to rename it.",
  "Hold E on your creature (or hold a finger on it) for its wheel: ride, inventory, follow, wander, stance, mating, rename. 1-9 picks a cell; Escape or E shuts it.",
  "Hold E on your Parasaur for its wheel or press F for its inventory. Choose Watch tribes. Choose Watch tribes and wild to include wild creatures.",
  "With a menu open, [ and ] step through the tabs across its top.",
  "V changes the view and F3 shows diagnostics.",
  "F2 or , opens the field menus, F4 or ; the actions: 1 whistles, 2 kit, 3 gestures, 4 moves. In a tray a digit picks, arrows browse, Enter chooses, Escape goes back.",
  "With a bonded dog, press F4, 1, 7 for Tricks. Press 1 to shake a paw, 2 to stand up, 3 to play dead or 4 to roll over.",
  "F2 then Enter builds a piece you carry, even one in the bag. X stops building.",
  "F2 then 2 opens Sir. EE. Tap him or hold H and click. Menu jobs learn recipes unless you choose Never spend. WASD or Space pauses. Resume continues the job. Optional chat shortcuts include /ee gather all, /ee store, /ee sort, /ee go <pin>, /ee home, /ee then repair, /ee queue, /ee unstick, /ee stop and /ee resume.",
  "Building: the wheel or Left/Right chooses the piece on the strip, Shift with them the group. R turns, Shift+R back. G makes one, Shift+G five, hold G all; Backspace stops.",
  "Hold N (or the middle button) to raise the helmet's visor: the wheel zooms it, a tap of N changes its view (plain, night, heat).",
  "In Tribe, Tab and arrows reach every action. Enter chooses or saves a field. Escape backs out.",
  "E talks to a person in the street: 1 to 4 answer, and E or Escape says goodbye.",
  "E at a greatsword's hilt drags it, slowly; E lets go. Riding a creature bigger than a dodo, E with its mouth at the hilt drags it, and a Rex at the grip lifts it in its jaws to fight.",
  "Riding a griffin, Space takes off and lands: it runs to take off, and comes down where you let it. W flies along the look, A and D slide sideways, Shift flies fast and X brakes to a hover. With no key held it glides. Shift with the look well below level is a stoop: it folds its wings and gains speed, and pulls out when you look up. The left button or G strikes: its beak on the ground, high, level or low by where you look, and its rake in the air, which from a stoop hits harder the faster it came. The right button or Q is a talon swipe on the ground, and C a pounce. The prompt lists the moves it has.",
  "With a greatsword in your mount's jaws, Space or the left button cuts, and a press just after a cut lands starts the next of three. Q or the right button held winds a sweep: look up or down for its height, and let go as the blade glints for a perfect sweep, which throws a crescent. R tosses the sword to the other side. C held guards, and raised just before a blow lands it parries. E drops the sword. The prompt lists the moves your mount has.",
  "Carrying too much, you stand still. In Meridian greaves, hold Shift while moving to walk on suit power; stand to recharge it.",
];

chatHelp.code = HELP;
