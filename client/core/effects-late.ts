// The effects' code, kept out of the script a page waits for before its first frame (effects-load.ts says when it is
// asked for and what stands in until then). Tests and tools import it up front.

import "./render/own-arms.ts";
import "./hud/saw.ts";
// The small details' particles and occasions: a Details made before takes them on its next frame.
import "./details/details-late.ts";
import { EFFECTS_CODE, type SceneParts, type SceneEffects } from "./effects-load.ts";
import { Blasts } from "./render/blasts.ts";
import { DamageNumbers } from "./render/damage-numbers.ts";
import { DustColumns } from "./render/dust-columns.ts";
import { Screens } from "./render/passes/screens.ts";
import { SupplyDrops } from "./render/passes/supply-drops.ts";
import { TideEyes } from "./render/passes/tide-eyes.ts";
import { LATE } from "./render/programs.ts";
import { FACE_FRAGMENT, FACE_VERTEX } from "./render/screen-shade.ts";
import { TekReadouts } from "./render/tek-readouts.ts";
import { Healing } from "./render/healing.ts";
import { GeneratorMotes } from "./render/generator-motes.ts";
import { Splashes } from "./render/splashes.ts";
import { BreakEffects } from "./break-effects.ts";
import { Rubble } from "./render/passes/rubble.ts";
import { Falling } from "./rubble.ts";
import { HarvestContact } from "./harvest-contact.ts";
import { HarvestHud } from "./hud/harvest.ts";
import { Sentries } from "./hud/sentries.ts";
import { Shots } from "./shots.ts";
import { TreeCuts } from "./tree-cut-late.ts";
import { TreeFalls } from "./tree-fall.ts";
import { WaterHits } from "./water-bodies.ts";

function sceneEffects(s: SceneParts): SceneEffects {
  const blasts = new Blasts(s.reg, s.assets, s.put, s.details);
  blasts.hf = s.hf;
  const dust = new DustColumns();
  dust.pictures(s.pictures);
  const treeCuts = new TreeCuts(s.scene, s.reg, s.details, s.hf);
  const sentries = new Sentries(s.reg);
  blasts.more = treeCuts.light;
  return {
    blasts,
    splashes: new Splashes(s.details),
    damage: new DamageNumbers(),
    sentries,
    healing: new Healing(s.reg, sentries),
    generator: new GeneratorMotes(),
    readouts: new TekReadouts(s.reg),
    dust,
    supplyDrops: new SupplyDrops(s.reg, s.assets, s.palette, s.details),
    eyes: new TideEyes(s.assets),
    screens: new Screens(s.reg.screenFace, s.reg.seat),
    rubble: new Rubble(s.reg, s.loose),
    treeFalls: new TreeFalls(),
    treeCuts,
  };
}

LATE.screens = { vertex: FACE_VERTEX, fragment: FACE_FRAGMENT };
EFFECTS_CODE.code = { HarvestContact, HarvestHud, Shots, WaterHits, BreakEffects, Falling, sceneEffects };
