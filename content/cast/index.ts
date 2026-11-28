// Cast's catalogue, whole: what server/cast runs and the admin page shows (shared/cast/catalogue.ts says what each part is).

import type { Catalogue } from "../../shared/cast/catalogue.ts";
import { MIXES } from "./mixes.ts";
import { ARCHETYPES, FACTIONS, LOOKS, NAMES, SEXES } from "./people.ts";
import { REACTIONS, SCENES } from "./scenes.ts";
import { EXCHANGES } from "./talk.ts";
import { VESSEL_ARCHETYPES, VESSEL_LOOKS } from "./vessels.ts";
import { WORK_ARCHETYPES, WORK_EXCHANGES, WORK_LOOKS, WORK_REACTIONS, WORK_SCENES } from "./work.ts";

export const CAST_CATALOGUE: Catalogue = {
  archetypes: [...ARCHETYPES, ...WORK_ARCHETYPES, ...VESSEL_ARCHETYPES], looks: [...LOOKS, ...WORK_LOOKS, ...VESSEL_LOOKS], scenes: [...SCENES, ...WORK_SCENES], reactions: [...REACTIONS, ...WORK_REACTIONS],
  names: NAMES, sexes: SEXES, exchanges: { ...EXCHANGES, ...WORK_EXCHANGES }, mixes: MIXES, factions: FACTIONS,
};
