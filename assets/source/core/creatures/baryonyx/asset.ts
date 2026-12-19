import { BARYONYX_REGIONS } from "../../../../../content/creatures/baryonyx.ts";
import { theropod } from "../theropod.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

export default theropod("baryonyx", BARYONYX_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })), rider, steps);
