// The screens, in the order they are asked: the first open modal screen is the one built, and a key goes to the open
// screens in this order. A new screen is a file of its own (screen.ts) and one line here.

import type { ScreenRow } from "./screen.ts";
import { AirRadio } from "./air-support.ts";
import { ChoosingBase } from "./choosing-base.ts";
import { CreatorBase } from "./creator-base.ts";
import { PanelWaiting } from "../device-panel-load.ts";
import { EmoteBase } from "./emote-base.ts";
import { FieldDock } from "./field-dock.ts";
import { HammerBase } from "./hammer-base.ts";
import { MapBase } from "./map-base.ts";
import { MenuScreen } from "./menu-screen.ts";
import { NamePrompt } from "./tame.ts";
import { StructBase } from "./structure-base.ts";
import { TalkPanel } from "./talk.ts";
import { TravelBase } from "./travel-base.ts";

export function screenRows(character: ScreenRow, inventory: ScreenRow): readonly ScreenRow[] {
  return [
    () => new NamePrompt(),
    () => new MenuScreen(),
    () => new CreatorBase(),
    () => new ChoosingBase(),
    character,
    () => new EmoteBase(),
    () => new TalkPanel(),
    () => new MapBase(),
    () => new TravelBase(),
    inventory,
    () => new StructBase(),
    () => new PanelWaiting(),
    () => new HammerBase(),
    () => new AirRadio(),
    () => new FieldDock(),
  ];
}
