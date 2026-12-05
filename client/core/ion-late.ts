// The ion strikes' code, kept out of the script a page waits for before its first frame: the scene's pass and what
// hears them. It is fetched the first time a session is told of a strike (ion-part.ts); tests and tools that draw one
// import it up front. Loading it hands the pass to every scene.

import type { IonCode } from "./ion-part.ts";
import { IonPass } from "./render/passes/ion.ts";
import { Scene } from "./render/scene.ts";
import { IonHearing } from "./sound/ion.ts";

const CODE: IonCode = { Pass: IonPass, hearing: (from) => new IonHearing(from) };

Scene.ion = CODE;
