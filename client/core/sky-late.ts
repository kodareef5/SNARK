// The view from the sky's screen, its marks and its pins' menu, kept out of the script a page waits for before its first
// frame. It is fetched the first time a session asks for the view (sky-view.ts askSky); tests and tools import it up front.

import { SKY_CODE } from "./sky-load.ts";
import "./sky-view.ts";
import { SkyScreen } from "./ui/sky-screen.ts";

SKY_CODE.screen = () => new SkyScreen();
