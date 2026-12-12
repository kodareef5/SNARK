// The page asks for this module with the sound catalogue. Tests and tools that listen import it up front.

import { cueKey } from "../../shared/sound/cues.ts";
import { GameApp } from "./game-app.ts";
import { soundCommand } from "./sound/command.ts";
import { Sounds } from "./sound/sounds.ts";
import { hearSession, soundView } from "./sound/view.ts";

const CODE = { Sounds, hearSession, soundView, soundCommand, cueKey };
export type SoundCode = typeof CODE;

GameApp.late = CODE;
