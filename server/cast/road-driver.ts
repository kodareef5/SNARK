import { readFileSync } from "node:fs";
import type { Driver } from "../../shared/driving/drive.ts";
import { trainedDrivers } from "../../shared/driving/trained-driver.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";

/** The trained road driver's weights, shared by Cast's cars and the grunts' road pilot. */
export const DRIVE_WEIGHTS = new URL("../drive-weights/ordinary.json", import.meta.url);

/** Trained drivers for Cast's cars; the weights are read when the first car asks. */
export function roadDriverFactory(world: CollisionWorld): () => Driver {
  return trainedDrivers(world, () => JSON.parse(readFileSync(DRIVE_WEIGHTS, "utf8")));
}
