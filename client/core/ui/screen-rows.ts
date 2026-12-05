// The screens, in the order they are asked: the first open modal screen is the one built, and a key goes to the open
// screens in this order. A new screen is a file of its own (screen.ts) and one line here.

import { LateScreen, type ScreenRow } from "./screen.ts";
import { AirRadio } from "./air-support.ts";
import { ChoosingScreen } from "./choosing.ts";
import { CreatorScreen } from "./creator.ts";
import { PANEL_BANDS, PANEL_CODE } from "../device-panel-load.ts";
import { SKY_BANDS, SKY_CODE } from "../sky-load.ts";
import { TERMINAL_BANDS, TERMINAL_CODE, terminalWanted } from "../terminal-load.ts";
import { EmoteMenu } from "./emotes.ts";
import { FieldDock } from "./field-dock.ts";
import { HammerPanel } from "./hammer.ts";
import { MapScreen } from "./screens.ts";
import { MenuScreen } from "./menu-screen.ts";
import { NamePrompt } from "./tame.ts";
import { StructMenu } from "./structure.ts";
import { TalkPanel } from "./talk.ts";
import { TravelScreen } from "./travel.ts";

export function screenRows(character: ScreenRow, inventory: ScreenRow): readonly ScreenRow[] {
  return [
    () => new NamePrompt(),
    () => new MenuScreen(),
    () => new CreatorScreen(),
    () => new ChoosingScreen(),
    character,
    () => new EmoteMenu(),
    () => new TalkPanel(),
    () => new MapScreen(),
    () => new TravelScreen(),
    () => new LateScreen("terminal", TERMINAL_BANDS, TERMINAL_CODE, terminalWanted),
    inventory,
    () => new StructMenu(),
    () => new LateScreen("device", PANEL_BANDS, PANEL_CODE),
    () => new HammerPanel(),
    () => new AirRadio(),
    () => new FieldDock(),
    () => new LateScreen("sky", SKY_BANDS, SKY_CODE),
  ];
}
