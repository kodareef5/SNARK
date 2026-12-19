import { YUTYRANNUS_REGIONS } from "../../../../../content/creatures/yutyrannus.ts";
import { theropod } from "../theropod.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

export default theropod("yutyrannus", YUTYRANNUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })), rider, steps);
