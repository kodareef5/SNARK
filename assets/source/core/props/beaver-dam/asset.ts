import { join } from "node:path";
import { shared, type PiecesAsset } from "../../../../../tools/art/spec.ts";
import organics from "../../items/resource-organics/asset.ts";

const materials: NonNullable<PiecesAsset["materials"]> = organics.materials;
const timber = (surface: "bark" | "end_grain") =>
  shared(join(import.meta.dir, "../../items/resource-organics"), "core:resource-organics/" + surface, materials[surface]!);

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: [{ id: "core:beaver_dam", object: "beaver_dam" }],
  materials: { bark: timber("bark"), end_grain: timber("end_grain") },
  budgets: { triangles: [1120, 480, 212, 96], texture: { top: 256, megabytes: 1 } },
} satisfies PiecesAsset;
