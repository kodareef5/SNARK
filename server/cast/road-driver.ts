import { readFileSync } from "node:fs";
import type { Driver } from "../../shared/driving/drive.ts";
import { trainedDrivers } from "../../shared/driving/trained-driver.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";

/** The trained road driver's weights, which Cast's cars drive by. */
export const DRIVE_WEIGHTS = new URL("../drive-weights/ordinary.json", import.meta.url);

/** Trained drivers for Cast's cars. The file is read as the world starts, so the first car does not wait on it. */
export function roadDriverFactory(world: CollisionWorld): () => Driver {
  let file: unknown, fault = "";
  try {
    file = JSON.parse(readFileSync(DRIVE_WEIGHTS, "utf8"));
  } catch (e) {
    fault = e instanceof Error ? e.message : String(e);
  }
  return trainedDrivers(world, () => {
    if (fault) throw new Error(fault);
    return file;
  }, (why) => console.error(`The trained road driver's weights were refused (${why}): Cast's cars drive by hand.`));
}
