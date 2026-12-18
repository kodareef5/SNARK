// A file holds a creature or a family of variants with its eggs, saddles and recipes.
// A new creature is a file here and a line below. A modelled one names a mesh and a skeleton, which its asset folder
// makes (assets/source/README.md).
//
// Stats are [base, gain per wild level, gain per level an owner gives]. The last is the raw gain times the reference
// game's default multiplier for the stat (shared/sim/genome.ts TAMED_GAIN): health 27% x 0.2 = 0.054, melee
// 10% x 0.17 = 0.017. A server's PerLevelStatsMultiplier settings scale each from there.
//
// `keeps: 4` is the reference game's: food keeps four times as long in a creature as in a survivor's hands.

import type { Def } from "../../shared/content/defs.ts";
import { ANGLERFISH } from "./anglerfish.ts";
import { ARGENTAVIS } from "./argentavis.ts";
import { CASTOROIDES } from "./castoroides.ts";
import { CARBONEMYS } from "./carbonemys.ts";
import { REX } from "./rex.ts";
import { DAEODON } from "./daeodon.ts";
import { DODO } from "./dodo.ts";
import { GREAT_WHITE_SHARK } from "./great_white_shark.ts";
import { WYVERNS } from "./wyvern.ts";
import { GRIFFIN } from "./griffin.ts";
import { GRAZER } from "./grazer.ts";
import { GRAYZER } from "./grayzer.ts";
import { PARASAUR } from "./parasaur.ts";
import { PTERANODON } from "./pteranodon.ts";
import { PITBULL } from "./pitbull.ts";
import { RAPTOR } from "./raptor.ts";
import { TRIKE } from "./trike.ts";
import { TEK_SADDLES } from "../items/tek-saddles.ts";
import { STEGO } from "./stego.ts";
import { BRACHIO } from "./brachio.ts";
import { SPINO } from "./spino.ts";
import { TRILOBITE } from "./trilobite.ts";
import { TEK_ANKY } from "./tek_anky.ts";
import { TEK_PARASAUR } from "./tek_parasaur.ts";
import { TEK_STEGO } from "./tek_stego.ts";
import { TEK_TRIKE } from "./tek_trike.ts";

export const CREATURES: readonly Def[] = [...DODO, ...GRAZER, ...GRAYZER, ...PARASAUR, ...PTERANODON, ...RAPTOR, ...TRIKE, ...STEGO, ...CARBONEMYS, ...CASTOROIDES, ...DAEODON, ...REX, ...SPINO, ...BRACHIO, ...TRILOBITE, ...PITBULL, ...TEK_PARASAUR, ...GREAT_WHITE_SHARK, ...ANGLERFISH, ...ARGENTAVIS, ...TEK_SADDLES, ...TEK_ANKY, ...TEK_STEGO, ...TEK_TRIKE, ...GRIFFIN, ...WYVERNS];
