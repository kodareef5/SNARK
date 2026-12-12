// The screens opened in play that a player who has just joined does not see, fetched as one of them first opens
// (screens-load.ts).

import { EeScreen } from "./ee-screen.ts";
import { EmoteMenu } from "./emotes.ts";
import { NamePanel } from "./naming.ts";
import { MapScreen } from "./screens.ts";
import { playScreens } from "./screens-load.ts";
import { ShopScreen } from "./shop.ts";
import { StructMenu } from "./structure.ts";
import { TravelScreen } from "./travel.ts";
import { TribePanel } from "./tribe-panel.ts";

export const PLAY_SCREENS = { EeScreen, EmoteMenu, MapScreen, NamePanel, ShopScreen, StructMenu, TravelScreen, TribePanel };

playScreens.code = PLAY_SCREENS;
