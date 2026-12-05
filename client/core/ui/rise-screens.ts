// The creator and the places to rise at, fetched as soon as the session is in the creator or dead (screens-load.ts).

import { ChoosingScreen } from "./choosing.ts";
import { CreatorScreen } from "./creator.ts";
import { riseScreens } from "./screens-load.ts";

export const RISE_SCREENS = { ChoosingScreen, CreatorScreen };

riseScreens.code = RISE_SCREENS;
