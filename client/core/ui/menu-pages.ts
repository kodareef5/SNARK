// The menu's pages that only a press in it opens: the controls guide and the Creative page with its sundial. Fetched as
// the menu first opens (screens-load.ts).

import { buildControls } from "./controls-help.ts";
import { CreativeScreen } from "./creative.ts";
import { menuPages } from "./screens-load.ts";

export const MENU_PAGES = { buildControls, CreativeScreen };

menuPages.code = MENU_PAGES;
