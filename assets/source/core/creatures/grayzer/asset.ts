import { GRAYZER_PAINT } from "../../../../../content/creatures/grayzer.ts";
import type { CreatureAsset, ZoneSpec, Vec3 } from "../../../../../tools/art/spec.ts";
import { bakeGrayzer } from "../../../../../tools/grayzer/pack.ts";
import rig from "./rig.json" with { type: "json" };
const parts = ["hind", "fore"];
const legs = ["l","r"].flatMap(s => parts.map(k => ({
  upper: k+"_upper_"+s, lower: k+"_lower_"+s, end: k+"_ankle_"+s, socket: k+"_foot_"+s,
})));
const contacts = (stance: number) => legs.map(({socket}, i) => ({foot: socket, plant: i/4, lift: (i/4+stance)%1}));
export default {
  kind: "creature", source: { native: bakeGrayzer }, scale: 1,
  skeleton: { id: "grayzer", root: "root", bones: rig.names.length }, jointMotion: true,
  zones: rig.zones as unknown as ZoneSpec[],
  sockets: rig.sockets.map(s=>({...s,offset:s.offset as unknown as Vec3})), feet: legs.map(l=>l.socket),
  ground: { maxTilt: 2, maxStep: 1, probe: 3, legs },
  gaits: {
    walk: { stride: 4.8, speed: 2.4, footfalls: contacts(.68) },
    run: { stride: 5.6, speed: 4, footfalls: contacts(.59) },
    swim: { stride: 4.4, stated: "A 66 frame hydraulic paddle at two metres per second." },
  },
  clips: rig.clips.map(({name,loop})=>({name,source:name,loop})),
  regions: GRAYZER_PAINT.map(r=>({ name:r.name, sample:r.colors[0]![0] })),
  materials: { plates: {
    base:"tex/base.png",normal:"tex/normal.png",packed:"tex/surface.png",
    regions: {mask:"tex/mask.png",mask2:"tex/mask2.png"},
    hurt:"tex/hurt.png",decay:"tex/decay.png",emissive:2.2,glowRegion:5,
  }},
  flat: 2, budgets: { triangles:[62000,22800,5600,1600,490],texture:{top:2048,megabytes:28,layer:256}},
} satisfies CreatureAsset;
