// The sample lobbies the site shows for ?test (site/page/lobby.ts): made-up worlds as a list would send them, to
// judge the look by. Each row goes through the checks a real listing does, so a sample shows only what a list can say.
// To change what a sample shows, edit VARIED, ONE or FULL below, or the word lists MANY and the crowd are made from.
import { Rng } from "../../shared/rng.ts";

/** `2000` is a crowd of worlds made from a seed, and `stale` the varied lobby as a list that stopped answering left it. */
export const SAMPLES = ["varied", "one", "many", "2000", "full", "empty", "stale", "down", "loading"] as const;
export type Sample = (typeof SAMPLES)[number];

/** A sample row before its times are set: `listed` is how long ago the list first listed it, in ms; 0 is a list that does not say. A row with no `address` is at its `host` under example.org. */
type Row = Record<string, unknown> & { host: string; listed?: number };

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** A day's peaks shaped like an evening crowd, oldest hour first: rising to `top`, with this hour at `last` or more. */
const DAY_SHAPE = [0.35, 0.3, 0.22, 0.15, 0.1, 0.08, 0.1, 0.15, 0.22, 0.3, 0.38, 0.45, 0.5, 0.55, 0.6, 0.7, 0.8, 0.92, 1, 0.95, 0.85, 0.7, 0.55, 0.45];
const day = (top: number, last = 0): number[] => DAY_SHAPE.map((share, hour) => Math.max(Math.round(share * top), hour === DAY_SHAPE.length - 1 ? last : 0));

/** The limits a listing may reach (shared/listing.ts): a name of 80 characters, a blurb of 300, twelve tags. */
const NAME_80 = "TheLongestWorldNameAnyoneEverTypedIntoASettingsFileWithoutASingleSpace".padEnd(80, "!");
const ABOUT_300 = `${"A blurb at its limit of three hundred characters, to see how a wall of words sits in a row and in the open details. ".repeat(3)}`.slice(0, 299) + ".";
const TWELVE_TAGS = {
  rates: "3x", region: "eu-west-central-frankfurt-am-main-hessen", slots: 70, wipe: "never", taming: "5x", harvest: "2.5x",
  breeding: "10x", mods: "none", language: "english and german", "a-tag-name-at-its-limit1": "yes", voice: "proximity", difficulty: 5,
};

/** The release before `release`, for a world that is behind. */
function releaseBefore(release: string): string {
  const [major = 0, minor = 0, patch = 0] = release.split(".").map(Number);
  return patch > 0 ? `${major}.${minor}.${patch - 1}` : minor > 0 ? `${major}.${minor - 1}.0` : `${Math.max(0, major - 1)}.0.0`;
}

/** The varied lobby: each row stretches something a listing holds. `behind` is a release older than the newest. */
const VARIED = (behind: string): Row[] => [
  {
    host: "official-miami", name: "SNARK Official · Miami", featured: true, players: 31, max: 40, listed: 41 * DAY,
    about: "The keeper's own world. Fresh every season, plain rates.", discord: "https://discord.gg/snark",
    tags: { rates: "1x", region: "us-east", wipe: "seasonal" }, peaks: day(38, 31),
  },
  {
    host: "official-vegas", name: "SNARK Official · Las Vegas", map: "Las Vegas", mapId: "core:las-vegas", featured: true, pve: true, players: 12, max: 40,
    listed: 12 * DAY, about: "Build on the Strip. Nobody can knock it down.", tags: { rates: "1x", region: "us-west" }, peaks: day(19, 12),
  },
  // Every field at its limit, behind the newest release, with hours the list did not hear.
  {
    host: "long", name: NAME_80, map: "San Francisco Bay Area With Every Bridge And Both Sides Of The Golden Gate Strip", mapId: "core:san-francisco", password: true,
    players: 22, max: 70, version: behind, listed: 200 * DAY, about: ABOUT_300, discord: "https://discord.gg/long-name-invite", tags: TWELVE_TAGS,
    peaks: [18, 22, -1, -1, -1, 9, 12, -1, 15, 19, 26, -1, -1, -1, -1, 8, 14, 17, -1, 30, 41, 33, -1, 22],
  },
  { host: "reef", name: "Reef", pve: true, players: 9, max: 10, listed: 3 * HOUR, about: "Tames kept safe.", tags: { rates: "3x" }, peaks: [4, 7, 9] },
  { host: "packed", name: "Packed House", map: "Tampa", mapId: "core:tampa", players: 50, max: 50, listed: 30 * DAY, about: "Always full.", tags: { rates: "5x", region: "eu" }, peaks: day(50, 50).map((n) => Math.max(n, 44)) },
  // A new world: one hour of history.
  { host: "fresh", name: "Just Started", players: 2, max: 20, listed: 20 * MINUTE, peaks: [2] },
  { host: "friends", name: "Friends Only", map: "Los Angeles", mapId: "core:los-angeles", pve: true, password: true, players: 4, max: 8, listed: 6 * DAY, about: "Ask in the Discord for the password.", discord: "https://discord.com/invite/friends", peaks: day(6, 4) },
  { host: "tokyo", name: "恐竜サバイバル 東京", map: "Miami", players: 7, max: 30, listed: 2 * DAY, about: "初心者歓迎。", tags: { language: "日本語" }, peaks: day(11, 7) },
  // The most a listing can claim. A count is the world's own word, so this one leads the unfeatured and never takes Play.
  { host: "loud", name: "Ten Thousand Strong", players: 9999, max: 10000, listed: 5 * HOUR, about: "Says it is nearly full. Nobody checks.", peaks: [120, 4000, 9999, 9999, 9999] },
  // A list that says only what it must: no blurb, no tags, no release, no history.
  { host: "quiet", name: "Quiet Shore", map: "Los Angeles", mapId: "", version: "", players: 0, max: 20 },
  { host: "away", name: "Away", online: false },
];

const ONE: Row[] = [{ host: "reef", name: "Reef", pve: true, players: 3, max: 10, listed: 5 * DAY, about: "Tames kept safe.", tags: { rates: "3x" }, peaks: day(6, 3) }];

const FULL: Row[] = [
  { host: "official-miami", name: "SNARK Official · Miami", featured: true, players: 40, max: 40, listed: 41 * DAY, about: "The keeper's own world.", peaks: day(40, 40) },
  { host: "packed", name: "Packed House", map: "Tampa", mapId: "core:tampa", players: 50, max: 50, listed: 30 * DAY, about: "Always full.", peaks: day(50, 50) },
  { host: "reef", name: "Reef", pve: true, password: true, players: 10, max: 10, listed: 5 * DAY, peaks: day(10, 10) },
];

const MANY_FIRST = ["Tide", "Neon", "Salt", "Chrome", "Amber", "Storm", "Coral", "Rust"];
const MANY_SECOND = ["Harbor", "Outpost", "Republic", "Syndicate", "Sanctuary"];
const MANY_MAPS = [["Miami", "core:miami"], ["Las Vegas", "core:las-vegas"], ["Tampa", "core:tampa"], ["Los Angeles", "core:los-angeles"], ["San Francisco", "core:san-francisco"]] as const;
const MANY_SIZES = [10, 20, 40, 70, 100];

/** Forty worlds from the word lists, each differing by its place in them. */
const MANY = (behind: string): Row[] =>
  MANY_FIRST.flatMap((first, a) => MANY_SECOND.map((second, b): Row => {
    const i = a * MANY_SECOND.length + b, max = MANY_SIZES[i % MANY_SIZES.length]!, [map, mapId] = MANY_MAPS[(a + 2 * b) % MANY_MAPS.length]!;
    const players = i % 9 === 4 ? max : (i * 7 + 3) % max;
    return {
      host: `${first}-${second}`.toLowerCase(), name: `${first} ${second}`, map, mapId, max, players, featured: i < 2, pve: i % 3 === 0, password: i % 7 === 5,
      listed: (i + 1) * 31 * HOUR, about: i % 2 ? "" : `${second} rules on ${map}. Wipes when the tide says so.`, tags: i % 4 ? { rates: `${1 + (i % 5)}x` } : {},
      ...(i % 6 === 3 ? { version: behind } : {}), peaks: day(Math.max(players, Math.round(max * 0.6)), players).map((n, hour) => (hour < 23 && (hour + i) % 11 === 0 ? -1 : n)).slice(-(1 + ((i * 5) % 24))),
    };
  }));

/** How many worlds the crowd holds, and the seed they are made from: the same worlds each time. */
const CROWD = 2000, CROWD_SEED = 20261205;
const CROWD_FIRST = ["Neon", "Salt", "Chrome", "Amber", "Storm", "Coral", "Rust", "Tide", "Iron", "Velvet", "Feral", "Sunken", "Golden", "Midnight", "Savage", "Quiet", "Broken", "Electric", "Lost", "Primal", "Crimson", "Glass", "Wild", "Hollow"];
const CROWD_SECOND = ["Harbor", "Outpost", "Republic", "Syndicate", "Sanctuary", "Reef", "Boulevard", "Raptors", "Tribe", "Strip", "Bayou", "Causeway", "Arcade", "Marina", "Colony", "Motel", "Cartel", "Lagoon", "Pier", "Heights", "Wasteland", "Garage", "Dynasty", "Keys"];
const CROWD_SHORT = ["Reef", "Dust", "Rex", "Home", "42", "X", "Alpha", "Nest", "Tide", "ZZZ"];
/** Names in other scripts and with accents: a search and a narrow column must take them. */
const CROWD_ELSEWHERE = [
  "恐竜サバイバル 東京", "공룡 서바이벌 서울", "恐龙生存 上海", "Выживание · Москва", "Динозавры и неон", "البقاء في المدينة", "Επιβίωση Αθήνα", "הישרדות תל אביב", "ไดโนเสาร์ กรุงเทพ", "डायनासोर नगर",
  "Überleben Berlin", "Côte d'Azur Survie", "São Paulo Sobrevivência", "Supervivencia Ñandú", "Przetrwanie Kraków", "Hayatta Kal İstanbul", "🦖 Rex Rodeo",
];
const CROWD_SAYS = ["Fresh wipe Friday", "No offline raids", "Active admins", "Boosted weekends", "Beginner friendly", "Hardcore", "Roleplay", "Small tribes", "Solo and duo", "Events every night", "No wipes ever", "Custom drops"];
/** Maps a host made: most with an id of their own, some with none. */
const CROWD_MAPS = ["Havana", "Lisbon", "Osaka", "Reykjavik", "Lagos", "Marseille", "Valparaíso", "Proving Ground", "Skull Key", "New Orleans", "Honolulu", "Cape Town", "Rotterdam", "Busan", "Dubai Marina", "Atlantic City", "Venice Beach", "Galveston", "Nassau", "Cartagena"];
const CROWD_REGIONS = ["us-east", "us-west", "eu", "eu-west", "asia", "sa", "oce", "africa"];
const CROWD_RATES = ["1x", "2x", "3x", "5x", "10x", "25x"];
const CROWD_TAGS: readonly (readonly [name: string, values: readonly (string | number)[]])[] = [
  ["wipe", ["never", "monthly", "seasonal", "weekly"]], ["language", ["english", "deutsch", "español", "português", "français", "русский", "日本語", "한국어"]], ["mods", ["none", "quality of life", "stacks"]],
  ["taming", ["2x", "5x", "10x"]], ["harvest", ["2x", "2.5x", "4x"]], ["breeding", ["5x", "10x", "50x"]], ["voice", ["proximity", "off"]], ["raids", ["always", "weekends", "evenings"]], ["difficulty", [1, 3, 5]],
];
const CROWD_SIZES = [10, 10, 20, 20, 20, 30, 40, 40, 50, 70, 100];
/** How often each city is a world's map, in the order of MANY_MAPS. */
const CROWD_CITIES = [30, 20, 9, 16, 11];

/** The crowd: mostly small or empty worlds with a few large ones, on the five cities and some maps of their hosts' making. */
function crowd(newest: string): Row[] {
  const rng = new Rng(CROWD_SEED), behind = releaseBefore(newest), older = releaseBefore(behind);
  const pick = <T>(from: readonly T[]): T => from[rng.int(from.length)]!;
  const slug = (words: string): string => words.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const taken = new Set<string>();
  return Array.from({ length: CROWD }, (_, i): Row => {
    const featured = i < 6, large = !featured && rng.float() < 0.012, roll = rng.float();
    const max = large ? 100 * (2 + rng.int(4)) : featured ? 70 : pick(CROWD_SIZES);
    const players = featured ? 8 + rng.int(50) : large ? Math.round(max * rng.range(0.55, 1)) : roll < 0.38 ? 0 : roll < 0.72 ? Math.min(max, 1 + rng.int(4)) : roll < 0.9 ? rng.int(Math.ceil(max * 0.6)) : roll < 0.96 ? Math.round(max * rng.range(0.6, 0.99)) : max;

    let city = rng.int(100), at = 0;
    while (at < CROWD_CITIES.length && city >= CROWD_CITIES[at]!) city -= CROWD_CITIES[at++]!;
    const own = at === CROWD_CITIES.length ? pick(CROWD_MAPS) : "";
    const [map, mapId] = featured ? MANY_MAPS[i % MANY_MAPS.length]! : own ? [own, own === "Proving Ground" ? "proving:1" : rng.float() < 0.25 ? "" : `community:${slug(own)}`] : MANY_MAPS[at]!;

    const pve = rng.float() < 0.35, region = pick(CROWD_REGIONS), rates = pick(CROWD_RATES), pair = `${pick(CROWD_FIRST)} ${pick(CROWD_SECOND)}`, kind = rng.float();
    const name = featured ? `SNARK Official · ${map}${i === 5 ? " II" : ""}`
      : kind < 0.5 ? pair
      : kind < 0.62 ? `[${region.toUpperCase()}] ${pair} ${rates} ${pve ? "PvE" : "PvP"}`
      : kind < 0.72 ? `${pair} ${map}`
      : kind < 0.8 ? `${pair} ${rates} ${pve ? "PvE" : "PvP"} | ${pick(CROWD_SAYS)} | ${pick(CROWD_SAYS)} | ${pick(CROWD_SAYS)} | ${region}`.slice(0, 80)
      : kind < 0.87 ? pick(CROWD_SHORT)
      : kind < 0.96 ? `${pick(CROWD_ELSEWHERE)}${rng.float() < 0.4 ? ` ${2 + rng.int(8)}` : ""}`
      : `${pair} #${1 + rng.int(40)}`;

    // A host of several worlds keeps each at a path of one name: up to five to a cluster.
    const shared = !featured && rng.float() < 0.25 ? `cluster-${1 + rng.int(120)}.example.net/${slug(map)}-${1 + rng.int(5)}` : "";
    let host = shared || `${rng.float() < 0.2 ? "play." : ""}${slug(name) || `world-${i}`}.example.${pick(["org", "net", "com"])}`;
    if (taken.has(host)) host = shared ? `${shared}-${i.toString(36)}` : `w${i.toString(36)}-${host}`;
    taken.add(host);

    const tags: Record<string, string | number> = {};
    if (rng.float() < 0.7) tags.rates = rates;
    if (rng.float() < 0.6) tags.region = region;
    for (const [tag, values] of CROWD_TAGS) if (rng.float() < 0.16) tags[tag] = pick(values);

    // From twenty minutes to five hundred days, the short as likely as the long.
    const listed = Math.round(20 * MINUTE * 36_000 ** rng.float()), hours = Math.min(DAY_SHAPE.length, Math.floor(listed / HOUR) + 1), turn = rng.int(24), gaps = rng.float() < 0.08;
    const top = Math.max(players, Math.min(max, Math.round(players * rng.range(1, 2.5)) + rng.int(4)));
    const peaks = rng.float() < 0.03 ? [] : DAY_SHAPE.map((_, hour) => {
      const last = hour === DAY_SHAPE.length - 1, n = Math.max(Math.round(DAY_SHAPE[(hour + turn) % 24]! * top), last ? players : 0);
      return gaps && !last && rng.float() < 0.3 ? -1 : n;
    }).slice(-hours);

    const about = rng.float() < 0.45 ? "" : `${pick(CROWD_SAYS)}. ${pick(CROWD_SAYS)}.${rng.float() < 0.3 ? ` ${pair} on ${map}, ${rates}, ${pve ? "tames kept safe" : "raids at all hours"}. ${pick(CROWD_SAYS)}. Ask in the Discord before you build by the water.` : ""}`;
    return {
      host, address: `https://${host}/`, name, map, mapId, max, players, featured, pve, password: !featured && rng.float() < 0.12, listed, about, tags, peaks,
      version: featured || rng.float() < 0.8 ? newest : pick([behind, behind, behind, older, ""]),
      discord: rng.float() < 0.22 ? `https://discord.gg/${(slug(pair) || "snark").slice(0, 24)}` : "",
    };
  });
}

/** The sample a page's address asks for: `?test` alone is the varied one, `?test=many` another, and a name nobody knows the varied one. Undefined without `?test`. */
export function sampleNamed(search: string): Sample | undefined {
  const asked = /[?&]test(?:=([^&]*))?(?:&|$)/.exec(search);
  if (!asked) return undefined;
  return SAMPLES.find((name) => name === asked[1]) ?? "varied";
}

/**
 * What the lists would have answered for a sample, as the lobby takes it (client/core/lobby.ts): undefined while they
 * are being asked, null for a list that gave nothing. `release` is the newest release and `now` the time, in ms.
 */
export function sampleAnswers(sample: Sample, release: string, now: number): (unknown[] | null)[] | undefined {
  if (sample === "loading") return undefined;
  if (sample === "down") return [null];
  const behind = releaseBefore(release);
  const rows = sample === "varied" || sample === "stale" ? VARIED(behind) : sample === "many" ? MANY(behind) : sample === "2000" ? crowd(release) : sample === "one" ? ONE : sample === "full" ? FULL : [];
  return [rows.map(({ host, listed = 0, ...said }) => ({
    address: `https://${host}.example.org/`, name: host, map: "Miami", mapId: "core:miami", version: release, players: 3, max: 40, password: false, pve: false,
    about: "", discord: "", tags: {}, online: true, featured: false, peaks: [], ...said, since: listed > 0 ? now - listed : 0,
  }))];
}
