// Codex's development and confirmation sets for a city player of either layout: the nine procedural courses (256 each), Las Vegas
// districts (128) and the wider Las Vegas cohort (768 a family). A flight counts as city-player-review.ts counts it:
// arrived with no wall and no hard landing. A wide player is told each course's kind and next stop, as practice tells it.
//   bun tools/learn/city-guard.ts --actor A.json [--set dev|confirm] [--extended] [--workers 8] [--out guard.json] [--style]
// --set confirm flies city-player-review.ts's confirmation seeds: the procedural confirm courses and San Francisco.
// --style flies the player with the view ramped across its held ticks, as weights trained since rung 4 want.
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { weightBytes } from "../../server/weight-file.ts";
import { CityPlayer, newTold, readCityNet } from "../../shared/flight/suit-city-player.ts";
import { NativeCourse } from "./native-course.ts";
import { CityCourse, CITY_FAMILIES } from "./city-course.ts";
import { DistrictCourse, DISTRICT_FAMILIES } from "./district-course.ts";
import { tellCourse } from "./city-env.ts";

const ORIGINAL = ["straight", "off", "onto", "across", "around"] as const;
const PROCEDURAL = [...ORIGINAL, ...CITY_FAMILIES] as const;
export type GuardRow = { family: string; set: "courses" | "district" | "extended"; clean: number; n: number };

/** The cohorts of city-player-review.ts: development (Las Vegas districts) or confirmation (San Francisco). */
type Cohort = "dev" | "confirm";
const proceduralSeeds = (k: number, cohort: Cohort): number[] => Array.from({ length: 256 }, (_, i) => (cohort === "dev" ? 51_000_001 : 61_000_001) + 1000 * k + i);
const districtSeeds = (k: number, extended: boolean, cohort: Cohort): number[] => extended
  ? Array.from({ length: 768 }, (_, i) => 54_000_001 + k * 10_000 + i)
  : Array.from({ length: 128 }, (_, i) => (cohort === "dev" ? 52_000_001 : 62_000_001) + i).filter((_, i) => i % 3 === k);

type Course = NativeCourse | CityCourse | DistrictCourse;

function fly(c: Course, player: CityPlayer): boolean {
  const told = newTold(), b = c.body;
  let pitch = 0;
  while (!c.done) {
    const keys = player.keys(c.world, b, tellCourse(c, told), pitch, c.ticks);
    pitch = keys.pitch;
    c.step(keys);
  }
  return c.success && c.contacts === 0 && c.hardLandings === 0;
}

/** Clean flights of one family's seeds, the share `part` of `parts` of them. */
export function guardFamily(file: string, set: GuardRow["set"], k: number, part = 0, parts = 1, style = false, cohort: Cohort = "dev"): GuardRow {
  const net = readCityNet(JSON.parse(weightBytes(file).toString("utf8")));
  if (typeof net === "string") throw Error(file + ": " + net);
  const native = new NativeCourse(), city = new CityCourse(), district = new DistrictCourse();
  if (cohort === "confirm" && set === "extended") throw Error("the extended districts are for development only");
  const seeds = (set === "courses" ? proceduralSeeds(k, cohort) : districtSeeds(k, set === "extended", cohort)).filter((_, i) => i % parts === part);
  let clean = 0;
  for (const seed of seeds) {
    let c: Course;
    if (set !== "courses") {
      district.reset(DISTRICT_FAMILIES[k]!, seed, 1, cohort === "dev" ? "dev" : "final");
      c = district;
    } else if (k < ORIGINAL.length) {
      native.reset(k, seed, k === 4);
      c = native;
    } else {
      city.reset(CITY_FAMILIES[k - ORIGINAL.length]!, seed, 1);
      c = city;
    }
    clean += Number(fly(c, new CityPlayer(net, style)));
  }
  return { family: set === "courses" ? PROCEDURAL[k]! : DISTRICT_FAMILIES[k]!, set, clean, n: seeds.length };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { actor: { type: "string" }, extended: { type: "boolean" }, workers: { type: "string" }, out: { type: "string" },
    job: { type: "string" }, style: { type: "boolean" }, set: { type: "string" } } });
  const cohort = (values.set ?? "dev") as Cohort;
  if (cohort !== "dev" && cohort !== "confirm") throw Error("--set is dev or confirm");
  if (cohort === "confirm" && values.extended) throw Error("--extended is for the development set only");
  if (values.job) {
    const [set, k, part, parts] = values.job.split(":");
    process.stdout.write(JSON.stringify(guardFamily(values.actor!, set as GuardRow["set"], Number(k), Number(part), Number(parts), values.style === true, cohort)));
    return;
  }
  if (!values.actor) throw Error("give --actor");
  const jobs: string[] = [];
  for (let k = 0; k < PROCEDURAL.length; k++) for (let p = 0; p < 2; p++) jobs.push(`courses:${k}:${p}:2`);
  for (let k = 0; k < DISTRICT_FAMILIES.length; k++) jobs.push(`district:${k}:0:1`);
  if (values.extended) for (let k = 0; k < DISTRICT_FAMILIES.length; k++) for (let p = 0; p < 4; p++) jobs.push(`extended:${k}:${p}:4`);
  const rows = new Map<string, GuardRow>(), queue = [...jobs];
  const worker = async (): Promise<void> => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const p = Bun.spawn(["bun", import.meta.path, "--actor", values.actor!, "--job", job, "--set", cohort, ...(values.style ? ["--style"] : [])], { stdout: "pipe", stderr: "inherit" });
      const text = await new Response(p.stdout).text();
      if (await p.exited !== 0) throw Error("guard job failed: " + job);
      const r = JSON.parse(text) as GuardRow, key = r.set + ":" + r.family, had = rows.get(key);
      rows.set(key, had ? { ...had, clean: had.clean + r.clean, n: had.n + r.n } : r);
    }
  };
  await Promise.all(Array.from({ length: Number(values.workers ?? 8) }, worker));
  const order = [...rows.values()].sort((a, b) => jobs.findIndex(j => j.startsWith(a.set + ":")) - jobs.findIndex(j => j.startsWith(b.set + ":")));
  for (const r of order) console.log(`${r.set.padEnd(9)} ${r.family.padEnd(16)} ${r.clean}/${r.n}`);
  if (values.out) writeFileSync(values.out, JSON.stringify(order, null, 1));
}

if (import.meta.main) await main();
