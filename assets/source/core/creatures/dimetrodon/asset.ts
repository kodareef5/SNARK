import { DIMETRODON_REGIONS } from "../../../../../content/creatures/dimetrodon.ts";
import { woodland } from "../woodland.ts";
import steps from "./gaits.json";

export default woodland("dimetrodon", steps,
  DIMETRODON_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  [.342, .012, 1.51, .070, .075, .052, 2.6],
  [0, -.123, .251], [0, .061, .249], [6650, 2200, 860, 385, 130, 50]);
