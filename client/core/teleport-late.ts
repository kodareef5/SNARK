// The teleport show's code, kept out of the first frame: fetched the first time a session is told of a teleport
// (teleport-load.ts). Tests and tools that draw one import it up front. Loading it hands the show to the frame part.

import { TELEPORT_CODE } from "./teleport/part.ts";
import { TeleportView } from "./teleport/view.ts";

TELEPORT_CODE.make = () => new TeleportView();
