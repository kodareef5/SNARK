// The splash mesh pass loads after the first frame.

import { LATE } from "./programs.ts";
import { Scene } from "./scene.ts";
import { SPLASH_FRAGMENT, SPLASH_VERTEX, SplashMeshes } from "./splash-meshes.ts";

LATE.splash = { vertex: SPLASH_VERTEX, fragment: SPLASH_FRAGMENT };
Scene.splash = { SplashMeshes };
