// Cast's catalogue, whole: what server/cast runs and the admin page shows (shared/cast/catalogue.ts says what each part is).

import type { Catalogue } from "../../shared/cast/catalogue.ts";
import { MIXES } from "./mixes.ts";
import { ARCHETYPES, FACTIONS, LOOKS, NAMES, SEXES } from "./people.ts";
import { REACTIONS, SCENES } from "./scenes.ts";
import { EXCHANGES } from "./talk.ts";

export const CAST_CATALOGUE: Catalogue = { archetypes: ARCHETYPES, looks: LOOKS, scenes: SCENES, reactions: REACTIONS, names: NAMES, sexes: SEXES, exchanges: EXCHANGES, mixes: MIXES, factions: FACTIONS };
