// The editor's code, fetched when first needed (editor-load.ts): build mode and its strip, the template hammer, and the plans.

import { pieceBook } from "../../shared/world/plan.ts";
import { Builder } from "./build.ts";
import { offerEditor } from "./editor-load.ts";
import { Hammer } from "./hammer.ts";
import { HammerPanel } from "./ui/hammer.ts";
import { StripPanel } from "./ui/strip.ts";

offerEditor({ Builder, Hammer, HammerPanel, StripPanel, pieceBook });
