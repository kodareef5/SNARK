// The ragdolls' code, fetched after the first frame (ragdoll-load.ts asks for it): the bodies of the dead and the knocked
// down as the server's ragdolls, and the view of the own body down.

import { Corpses } from "./ragdoll.ts";
import { RAGDOLL_CODE } from "./ragdoll-load.ts";
import { FallenView } from "./view/fallen.ts";

RAGDOLL_CODE.make = (mortal, survivor, solid) => new Corpses(mortal, undefined, survivor, solid);
RAGDOLL_CODE.view = () => new FallenView();
