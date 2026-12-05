// The bases' code, fetched after the first frame (base-load.ts asks for it): base meshing, the rooms and the plates.

import { BASES_CODE } from "./base-load.ts";
import { BaseMeshes } from "./base-mesh.ts";
import { BasePlates } from "./base-occluders.ts";
import { RoomFinder, Rooms } from "./rooms.ts";

BASES_CODE.late = { BaseMeshes, BasePlates, RoomFinder, Rooms };
