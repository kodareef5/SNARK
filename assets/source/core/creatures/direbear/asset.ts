import { DIREBEAR_REGIONS } from "../../../../../content/creatures/direbear.ts";
import { woodland } from "../woodland.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

export default woodland("direbear", steps,
  DIREBEAR_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  [1.62, -.05, 2.95, .219, .213, .14, 3],
  [0, -.222, .325], [0, -.165, .59], [10400, 3800, 1380, 560, 196, 72], rider);
