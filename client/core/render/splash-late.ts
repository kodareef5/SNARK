// Water thrown up as meshes and the baked splashes' cards, kept out of the script a page waits for before its first
// frame: their shader texts, their twins and their two passes, 80 KB of source that no first frame draws with. Until
// this has come a hit is drawn by its particles alone, whole. The page fetches this file at boot without waiting for
// it; tests and tools import it up front. Loading it hands the passes to every scene and the texts to the program table.

import { LATE } from "./programs.ts";
import { Scene } from "./scene.ts";
import { FLIPBOOK_FRAGMENT, FLIPBOOK_VERTEX, SplashFlipbook } from "./splash-flipbook.ts";
import { SPLASH_FRAGMENT, SPLASH_VERTEX, SplashMeshes } from "./splash-meshes.ts";

LATE.splash = { vertex: SPLASH_VERTEX, fragment: SPLASH_FRAGMENT };
LATE.flipbook = { vertex: FLIPBOOK_VERTEX, fragment: FLIPBOOK_FRAGMENT };
Scene.splash = { SplashMeshes, SplashFlipbook };
