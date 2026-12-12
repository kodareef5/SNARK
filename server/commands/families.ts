// The server's own commands, by family: the host registers them all, and the wiki lists them under these names.

import type { Console } from "../console.ts";
import { addAdminCommands } from "./admin.ts";
import { addClusterCommands } from "./cluster.ts";
import { addCombatCommands } from "./combat.ts";
import { addCoreCommands } from "./core.ts";
import { addCreatureCommands } from "./creatures.ts";
import { addEeCommands } from "./ee.ts";
import { addFlightCommands } from "./flight.ts";
import { addCreatureFlightCommands } from "./flight-creature.ts";
import { addGliderCommands } from "./flight-glider.ts";
import { addSkateCommands } from "./flight-skate.ts";
import { addHeliCommands } from "./flight-heli.ts";
import { addLookCommands } from "./looks.ts";
import { addPermissionsCommands } from "./permissions.ts";
import { addSettingsCommands } from "./settings.ts";
import { addShopCommands } from "./shop.ts";
import { addSocialCommands } from "./social.ts";

export const COMMAND_FAMILIES: readonly (readonly [family: string, add: (con: Console) => void])[] = [
  ["Session and world", addCoreCommands],
  ["Moving and making", addAdminCommands],
  ["Combat and equipment", addCombatCommands],
  ["Tribes and talk", addSocialCommands],
  ["Looks", addLookCommands],
  ["Creatures and breeding", addCreatureCommands],
  ["Flying bodies", addFlightCommands],
  ["Skateboards ridden by the server", addSkateCommands],
  ["Flown helicopters", addHeliCommands],
  ["Settings", addSettingsCommands],
  ["Cluster", addClusterCommands],
  ["Permissions", addPermissionsCommands],
  ["Shop", addShopCommands],
  ["Gliders", addGliderCommands],
  ["Flown creatures", addCreatureFlightCommands],
  ["Sir. EE", addEeCommands],
];
