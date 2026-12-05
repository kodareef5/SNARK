// The sample lobbies the site shows for ?test (site/page/lobby.ts): made-up worlds as a list would send them, to
// judge the look by. Each row goes through the checks a real listing does, so a sample shows only what a list can say.
// To change what a sample shows, edit VARIED, ONE or FULL below, or the word lists MANY is made from.

export const SAMPLES = ["varied", "one", "many", "full", "empty", "down", "loading"] as const;
export type Sample = (typeof SAMPLES)[number];

/** A sample row before its times are set: `listed` is how long ago the list first listed it, in ms; 0 is a list that does not say. */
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
  const rows = sample === "varied" ? VARIED(behind) : sample === "many" ? MANY(behind) : sample === "one" ? ONE : sample === "full" ? FULL : [];
  return [rows.map(({ host, listed = 0, ...said }) => ({
    address: `https://${host}.example.org/`, name: host, map: "Miami", mapId: "core:miami", version: release, players: 3, max: 40, password: false, pve: false,
    about: "", discord: "", tags: {}, online: true, featured: false, peaks: [], ...said, since: listed > 0 ? now - listed : 0,
  }))];
}
