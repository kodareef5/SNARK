// The screens, in the order they are asked: the first open modal screen is the one built, and a key goes to the open
// screens in this order. A new screen is a file of its own (screen.ts) and one line here.

import type { ScreenRow } from "./screen.ts";
import { AirRadio } from "./air-support.ts";
import { ChoosingBase } from "./choosing-base.ts";
import { CreatorBase } from "./creator-base.ts";
import { PanelWaiting } from "../device-panel-load.ts";
import { EmoteMenu } from "./emotes.ts";
import { FieldDock } from "./field-dock.ts";
import { HammerBase } from "./hammer-base.ts";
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
    () => new CreatorBase(),
    () => new ChoosingBase(),
    character,
    () => new EmoteMenu(),
    () => new TalkPanel(),
    () => new MapScreen(),
    () => new TravelScreen(),
    inventory,
    () => new StructMenu(),
    () => new PanelWaiting(),
    () => new HammerBase(),
    () => new AirRadio(),
    () => new FieldDock(),
  ];
}
