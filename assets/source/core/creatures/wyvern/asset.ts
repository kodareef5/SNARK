import type { CreatureAsset, SocketSpec, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { bakeWyvern } from "../../../../../tools/wyvern/pack.ts";
import { wyvernRegions } from "../../../../../content/creatures/wyvern.ts";
import rig from "./rig.json";

const feet = ["foot_l", "wingpalm_l", "foot_r", "wingpalm_r"];
function contacts(phases: number[], stance: number) {
  return phases.map((plant, i) => ({ foot: feet[i]!, plant, lift: (plant + stance) % 1 }));
}

export default {
  kind: "creature", source: { native: bakeWyvern }, scale: 1,
  skeleton: { id: "wyvern", root: "root", bones: rig.names.length }, jointMotion: true,
  zones: rig.zones as unknown as ZoneSpec[], sockets: rig.sockets as unknown as SocketSpec[], feet,
  breath: ["nose_l", "nose_r"],
  ground: { maxTilt: 30, maxStep: .33, probe: 1.6, legs: ["l", "r"].flatMap(s => [
    { upper: "wingarm_" + s, lower: "wingfore_" + s, end: "wingpalm_" + s, socket: "fore_sole_" + s },
    { upper: "shin_" + s, lower: "hock_" + s, end: "foot_" + s, socket: "hind_sole_" + s },
  ]) },
  gaits: {
    walk: { stride: 2.18, speed: 2.2, footfalls: contacts([0, .25, .5, .75], .59) },
    run: { stride: 4, speed: 6.4, footfalls: contacts([0, 9/22, 3/22, 12/22], .28) },
    strut: { stride: 2.18 }, swim: { stride: 5.25, stated: "One paddling cycle at 2.5 m/s." },
    fly: { stride: 12, stated: "Forty ticks at 9 m/s." }, fly_fast: { stride: 17.4, stated: "Twenty-nine ticks at 18 m/s." },
  },
  clips: rig.clips.map(({ name, loop }) => ({ name, source: name, loop })),
  regions: wyvernRegions("fire").map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { scales: {
    base: "tex/base.png", normal: "tex/normal.png", packed: "tex/surface.png",
    regions: { mask: "tex/mask.png", mask2: "tex/mask2.png" },
    hurt: "tex/hurt.png", decay: "tex/decay.png", emissive: 1.65, glowRegion: 5,
  } },
  flat: 2, budgets: { triangles: [40000, 14400, 5000, 1600, 600], texture: { top: 2048, megabytes: 35, layer: 512 } },
} satisfies CreatureAsset;
