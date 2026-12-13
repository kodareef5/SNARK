// The menu fetches the settings, the controls guide and the Creative tools when it first opens.

import { gunSight } from "./admin-tool.ts";
import { buildControls } from "./controls-help.ts";
import { CreativeScreen } from "./creative.ts";
import { menuPages } from "./screens-load.ts";
import { buildSettings, settingsAdjust, settingsClick, settingsPart, settingsValue } from "./settings.ts";

export const MENU_PAGES = { buildControls, CreativeScreen, gunSight, buildSettings, settingsAdjust, settingsClick, settingsPart, settingsValue };

menuPages.code = MENU_PAGES;
