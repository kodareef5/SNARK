// The screens, in the order they are asked: the first open modal screen is the one built, and a key goes to the open
// screens in this order. A new screen is a file of its own (screen.ts) and one line here.

import { LateScreen, type ScreenRow } from "./screen.ts";
import { AirRadio } from "./air-support.ts";
import { ChoosingBase } from "./choosing-base.ts";
import { CreatorBase } from "./creator-base.ts";
import { PANEL_BANDS, PANEL_CODE } from "../device-panel-load.ts";
import { SKY_BANDS, SKY_CODE } from "../sky-load.ts";
import { TERMINAL_BANDS, TERMINAL_CODE, terminalWanted } from "../terminal-load.ts";
import { WHEEL_BANDS, WHEEL_CODE } from "../tame-wheel-load.ts";
import { EeBase } from "./ee-base.ts";
import { EmoteBase } from "./emote-base.ts";
import { FieldDock } from "./field-dock.ts";
import { HammerBase } from "./hammer-base.ts";
import { MapBase } from "./map-base.ts";
import { MenuScreen } from "./menu-screen.ts";
import { NamePrompt } from "./tame.ts";
import { StructBase } from "./structure-base.ts";
import { StripBase } from "./strip-base.ts";
import { TalkPanel } from "./talk.ts";
import { TravelBase } from "./travel-base.ts";
import { ShopBase } from "./shop-base.ts";
import { TribeBase } from "./tribe-base.ts";

/** These screens join the list when the interface has a player session. */
export const SESSION_SCREENS: readonly ScreenRow[] = [() => new TribeBase(), () => new ShopBase()];

export function screenRows(character: ScreenRow, inventory: ScreenRow): readonly ScreenRow[] {
  return [
    () => new NamePrompt(),
    () => new MenuScreen(),
    () => new CreatorBase(),
    () => new ChoosingBase(),
    character,
    () => new EmoteBase(),
    () => new EeBase(),
    () => new TalkPanel(),
    () => new MapBase(),
    () => new TravelBase(),
    () => new LateScreen("terminal", TERMINAL_BANDS, TERMINAL_CODE, terminalWanted),
    inventory,
    () => new StructBase(),
    () => new LateScreen("tame-wheel", WHEEL_BANDS, WHEEL_CODE),
    () => new LateScreen("device", PANEL_BANDS, PANEL_CODE),
    () => new HammerBase(),
    () => new StripBase(),
    () => new AirRadio(),
    () => new FieldDock(),
    () => new LateScreen("sky", SKY_BANDS, SKY_CODE),
  ];
}
