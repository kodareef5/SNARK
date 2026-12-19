// Sir. EE's numbers, the order of his jobs and the marks a replay holds him to. A server reads SirEE.ini in its config
// folder again within a second of a save, so he is tuned while he plays, with no build and no restart.

export const TUNE_FILE = "SirEE.ini";

/** Each number: its value unless the file says, then the least and the most it takes. Shares run from 0 to 1. */
const NUMBERS = {
  // He eats from the pack under the first share of food, up to the second.
  EatBelow: [0.6, 0, 1], EatTo: [0.85, 0, 1],
  // He drinks from a skin under the first share of water, and standing in water up to the second.
  SipBelow: [0.55, 0, 1], DrinkTo: [0.95, 0, 1],
  // Under this share of health he eats what heals.
  HealBelow: [0.8, 0, 1],
  // A player's own order, or a need set to critical, is interrupted at this share.
  Critical: [0.1, 0, 1],
  // On autopilot he sets out for water or food under these shares, with none carried.
  SeekWaterBelow: [0.4, 0, 1], SeekFoodBelow: [0.35, 0, 1],
  // Water FarWaterMetres off raises SeekWaterBelow by SeekWaterFar, and nearer water by less.
  SeekWaterFar: [0.3, 0, 1], FarWaterMetres: [1200, 1, 100000],
  // The farthest he goes for water on autopilot, and on a player's own order.
  WaterRangeMetres: [8000, 0, 100000], OrderRangeMetres: [250, 0, 100000],
  // Berries he picks when he has no food.
  Berries: [40, 1, 1000],
  // The parts of his stat points that go to weight, health and stamina.
  StatWeight: [0.5, 0, 1], StatHealth: [0.3, 0, 1], StatStamina: [0.2, 0, 1],
  // Metres he runs from a threat, the open ground a heading needs, and how far a box may be to shelter behind.
  FleeMetres: [60, 10, 500], FleeRoomMetres: [15, 1, 100], RefugeMetres: [150, 0, 1000],
  // Metres he goes from a threat that sits on his work, to gather clear of it.
  AwayMetres: [120, 30, 1000],
  // Metres from home he goes for a pack of ore when nothing else is to do.
  PatchMetres: [600, 50, 3000],
  // Forges a finished home keeps burning. Each makes a charcoal in half a minute, and ammunition waits on charcoal.
  Forges: [4, 0, 12],
  // Auto turrets his home works toward, standing and in store together, and the advanced rounds he keeps in the
  // ammunition box by them, which feeds them of itself.
  Turrets: [4, 0, 100], AmmoBoxRounds: [2000, 0, 30000],
  // Ore a finished home holds before he stops going out for more. Four forges smelt some 35000 in a day.
  OreKeep: [30000, 0, 10000000],
  // With this much wood, thatch or stone at home he gathers no more of it on his own account. A full store of wood
  // leaves no room for what the stations make.
  StockCeiling: [20000, 0, 10000000],
  // On his own account he goes only for supply drops of the best this many tiers his level opens: at level 80 the
  // meridian, red and yellow ones, and at level 10 the white, which is all there is for him.
  DropTiers: [3, 1, 10],
  // With no prey in sight each leg of his search ends ScoutMetres farther from home than the last, up to ScoutFarMetres.
  ScoutMetres: [150, 20, 5000], ScoutFarMetres: [600, 20, 5000],
  // Prey he knows of is worth a longer way than a look for prey: he goes this far from home to it. On Miami the
  // trilobites, which alone give chitin and pearls, stood on beaches some 700 m from two homes that looked no farther than 600.
  PreyFarMetres: [2500, 20, 10000],
  // Where his suit flies him (flies, ee.ts) he goes this far instead. A Miami home at level 105 had one lone trike
  // within 2500 m, and that one beside a rex: its builds waited on cementing paste for eight and a half hours with no
  // keratin brought in. At 6000 m the first three trips brought 750, 3000 and 1901, each in under twelve minutes.
  PreyFlyMetres: [6000, 20, 10000],
  // After a round of legs that found no prey, other work goes first for this many seconds.
  ScoutRestSeconds: [240, 0, 86400],
  // The most units he queues by hand at once, and the most runs of ore one smelt is loaded with.
  HandBatch: [20, 1, 100],
  SmeltRuns: [25, 1, 25],
  // The furthest he goes to gather while his own hands work through a queue.
  CraftRoamMetres: [60, 12, 200],
  // A station's craft of this many seconds or more is left to run while he does other work.
  LeaveCraftSeconds: [20, 5, 600],
  // Seconds between his calls to the tribe.
  CallSeconds: [30, 0, 86400],
  // With water farther than this he builds his home beside the water.
  HomeByWaterBeyond: [150, 0, 100000],
  // Metres around he looks for ground that takes the whole house.
  SurveyMetres: [140, 14, 140],
  // A door whose floor is this far above the ground in front gets a ramp. The first floor is laid no higher.
  RampOverMetres: [0.25, 0.05, 0.5],
  // Seconds a place that failed him is left alone, a food or drink he was refused, and a job a threat was on the way to.
  BarSeconds: [300, 0, 86400], RefusedSeconds: [60, 0, 86400], DangerRetrySeconds: [15, 1, 3600],
} as const satisfies Record<string, readonly [value: number, least: number, most: number]>;

/** Replay targets have no effect on live play. */
const MARKS = {
  // A first box by this second, and no pause this long.
  FirstBoxSeconds: 180, LongestPauseSeconds: 20,
  // The most of his time in pauses of five seconds and more.
  StillShare: 0.02,
  Deaths: 0,
  // Food and water never under these shares.
  LeastFood: 0.25, LeastWater: 0.25,
  // Seconds of the run with a stat point unspent.
  PointsUnspentSeconds: 60,
} as const;

export type Knob = keyof typeof NUMBERS;
export type Mark = keyof typeof MARKS;

export interface Tune extends Readonly<Record<Knob, number>> {
  readonly marks: Readonly<Record<Mark, number>>;
  /** Rises with each read that changed him. */
  readonly version: number;
  /** Reads the file's text over the built-in values; null is no file. Returns a line for each thing it refused. */
  read(text: string | null): string[];
  /** The score of a job: the file's for its key, or for the part of its key before a dash, else the job's own. */
  score(key: string, own: number): number;
}

const named = <T extends string>(names: readonly T[]): Map<string, T> => new Map(names.map(n => [n.toLowerCase(), n]));
const KNOBS = named(Object.keys(NUMBERS) as Knob[]), MARK_NAMES = named(Object.keys(MARKS) as Mark[]);

export function tuneOf(text: string | null = null): Tune {
  const values = {} as Record<Knob, number>, marks = {} as Record<Mark, number>;
  let jobs = new Map<string, number>(), last: string | null | undefined, version = 0;
  const tune = {
    marks,
    get version() { return version; },
    read(text: string | null): string[] {
      if (text === last) return [];
      last = text;
      version++;
      for (const [, name] of KNOBS) values[name] = NUMBERS[name][0];
      for (const [, name] of MARK_NAMES) marks[name] = MARKS[name];
      jobs = new Map();
      const refused: string[] = [];
      if (text === null) return refused;
      let section = "";
      for (const [i, raw] of text.split(/\r?\n/).entries()) {
        const line = raw.trim(), eq = line.indexOf("=");
        if (line === "" || line.startsWith(";")) continue;
        if (line.startsWith("[")) {
          section = line.replace(/[\[\]]/g, "").trim().toLowerCase();
          continue;
        }
        const name = line.slice(0, Math.max(0, eq)).trim(), key = name.toLowerCase(), word = line.slice(eq + 1).trim();
        const where = `${TUNE_FILE}:${i + 1} ${name || line}`, n = eq > 0 && word !== "" ? Number(word) : NaN;
        if (!Number.isFinite(n)) refused.push(`${where} is not a Name=number line`);
        else if (section === "jobs") jobs.set(key, n);
        else if (section === "expect") {
          const mark = MARK_NAMES.get(key);
          if (mark) marks[mark] = n;
          else refused.push(`${where} is not a mark: ${[...MARK_NAMES.values()].join(", ")}`);
        } else {
          const knob = KNOBS.get(key);
          if (!knob) refused.push(`${where} is not one of his numbers`);
          else if (n < NUMBERS[knob][1] || n > NUMBERS[knob][2]) refused.push(`${where} must be from ${NUMBERS[knob][1]} to ${NUMBERS[knob][2]}`);
          else values[knob] = n;
        }
      }
      return refused;
    },
    score(key: string, own: number): number {
      const k = key.toLowerCase();
      return jobs.get(k) ?? jobs.get(k.split("-")[0]!) ?? own;
    },
  };
  for (const [, name] of KNOBS) Object.defineProperty(tune, name, { get: () => values[name], enumerable: true });
  tune.read(text);
  return tune as typeof tune & Record<Knob, number>;
}

/** The file with every number at its built-in value, for a config folder. */
export function tuneText(): string {
  const lines = [`; Sir. EE's numbers. A running server reads this file again within a second of a save.`, `; A line that is left out takes the value written here.`, ``, `[Numbers]`];
  for (const [name, [value]] of Object.entries(NUMBERS)) lines.push(`${name}=${value}`);
  lines.push(``, `; A job's score, by its key or the part of its key before a dash (stock, hunt). The highest score that can start goes first.`, `; Keys: empty, storage, extra-vault, pick, hatchet, repair, wood, stone, metal, compound, vault, outpost, meals, vessel,`, `; hunt, scout, crystal, station, works, project, salvage, stock, home. An empty section leaves his own order.`, `[Jobs]`);
  lines.push(``, `; Replay targets have no effect on live play.`, `[Expect]`);
  for (const [name, value] of Object.entries(MARKS)) lines.push(`${name}=${value}`);
  return lines.join("\n") + "\n";
}
