import { DIREWOLF_REGIONS } from "../../../../../content/creatures/direwolf.ts";
import { woodland } from "../woodland.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

export default woodland("direwolf", steps,
  DIREWOLF_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  [1.1, .02, 1.99, .134, .131, .086, 3.2],
  [0, -.16, .23], [0, -.078, .455], [8700, 3100, 1200, 490, 172, 68], rider);
