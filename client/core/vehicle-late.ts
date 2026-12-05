// The vehicles' code, fetched after the first frame or before it for a body seated (vehicle-load.ts asks for it).

import "./vehicle-drive.ts";
import "./vehicle-ride.ts";
import "./vehicle-dash.ts";
import { VEHICLES } from "./vehicle-load.ts";

VEHICLES.here = true;
