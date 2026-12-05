// The ion strikes' code, kept out of the script a page waits for before its first frame: what reads, draws and hears
// them. It is fetched the first time a session is told of a strike (ion-load.ts); tests and tools that draw one import it
// up front. Loading it hands every app's stand-in its part.

import { ION_CODE } from "./ion-load.ts";
import { IonShow } from "./ion-part.ts";

ION_CODE.make = (sounds) => new IonShow(sounds);
