// The bases' code, fetched after the first frame (base-load.ts asks for it): trims, meshing, rooms and plates.

import { BASES_CODE } from "./base-load.ts";
import { Trims, borderBit } from "./trims.ts";
import { GeneratorRotors } from "./generator-rotor.ts";
import { BaseMeshes } from "./base-mesh.ts";
import { BasePlates } from "./base-occluders.ts";
import { RoomFinder, Rooms } from "./rooms.ts";

BASES_CODE.late = { Trims, borderBit, GeneratorRotors, BaseMeshes, BasePlates, RoomFinder, Rooms };
