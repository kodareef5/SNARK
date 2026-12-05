// The screens, in the order they are asked: the first open modal screen is the one built, and a key goes to the open
// screens in this order. A new screen is a file of its own (screen.ts) and one line here.

import type { ScreenRow } from "./screen.ts";
import { AirRadio } from "./air-support.ts";
import { ChoosingScreen } from "./choosing.ts";
import { CreatorScreen } from "./creator.ts";
import { PanelWaiting } from "../device-panel-load.ts";
import { SkyWaiting } from "../sky-load.ts";
import { TerminalWaiting } from "../terminal-load.ts";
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
    () => new TerminalWaiting(),
    inventory,
    () => new StructMenu(),
    () => new PanelWaiting(),
    () => new HammerPanel(),
    () => new AirRadio(),
    () => new FieldDock(),
    () => new SkyWaiting(),
  ];
}
