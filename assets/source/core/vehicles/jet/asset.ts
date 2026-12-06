// The XF-51 Wraith (content/vehicles/jet.ts), from mgg8's CC0 fighter model (ref/SOURCES.md), reshaped, repainted and renamed.
//
//   blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
//       --python assets/source/core/vehicles/jet/convert.py -- assets/raw/mgg8/f-35b/f-35b_lightning_ii__raf_617_squadron.glb
//   python3 assets/source/core/vehicles/jet/paint.py
//   bun run art -- core:jet
//
// The art build reads the bundled, rigged jet.glb. convert.py rebuilds it from the CC0 source, measures the rig
// and lays out the paint. The paint uses colour region 0, the panel lines region 1 and the burner a glow material.
import rig from "../../../../../content/vehicles/jet-rig.json" with { type: "json" };
import type { CreatureAsset, MaterialSpec } from "../../../../../tools/art/spec.ts";

const order = Object.keys(rig.pivots);
const PAINT: MaterialSpec = { base: "tex/paint_base.png", normal: "tex/paint_normal.png", packed: "tex/paint_packed.png", regions: { mask: "tex/paint_mask.png" }, height: "tex/paint_height.png" };

export function jetAsset(scripts?: readonly string[]): CreatureAsset {
  return {
    kind: "creature", source: scripts ? { scripts } : { glb: "jet.glb" }, scale: 1,
    modelCredit: "mgg8 · CC0",
    skeleton: { id: "core:jet", root: "chassis", bones: order.length, order },
    zones: [], clips: [], feet: [], gaits: {},
    sockets: Object.entries(rig.anchors).map(([name, p]) => ({ name, bone: "chassis", offset: [p[0]!, p[1]!, p[2]!] })),
    regions: [{ name: "Paint", sample: 86 }, { name: "Panel lines", sample: 83 }],
    materials: {
      paint: PAINT,
      // The pilot sees through the smoked canopy in cockpit view.
      glass: { base: "tex/glass_base.png", packed: "tex/glass_packed.png", flat: [40, 46, 54] },
      // Cyan-white lines of light, and the burner's core; as bright as a lamp by day, held to their colour by night.
      glow: { base: "tex/glow_base.png", packed: "tex/glow_packed.png", emissive: 2.4, flat: [190, 245, 255], flare: true },
    },
    preserveBones: ["stabilator_left", "stabilator_right"], holdParts: true,
    flat: 2,
    budgets: { triangles: [18000, 9000, 2600, 1000, 480], texture: { top: 1024, megabytes: 12 } },
  };
}

export default jetAsset();
