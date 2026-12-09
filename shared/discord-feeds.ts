// What a server feed may send to a Discord channel, and what the Discord admin page reads and sends
// (server/admin/discord-routes.ts, client/admin/discord.ts).

export const TOPICS = ["server", "silence", "players", "travel", "events", "drops", "deaths", "tames", "chat", "admin"] as const;
export type Topic = (typeof TOPICS)[number];

/** The topics a new feed starts with. */
export const TOPICS_ON: readonly Topic[] = ["server", "silence", "players", "travel", "events"];

export const TOPIC_WORDS: Readonly<Record<Topic, string>> = {
  server: "This world starts and stops",
  silence: "Another world goes quiet, and comes back",
  players: "Survivors join and leave",
  travel: "Survivors arrive from another world",
  events: "Map events begin and end",
  drops: "Supply drops land",
  deaths: "Survivors die",
  tames: "Tribes tame creatures",
  chat: "Global chat",
  admin: "Admin commands, for a staff channel",
};

/** Every map of the cluster, now and later. */
export const EVERY_MAP = "*";
export type FeedMaps = typeof EVERY_MAP | number[];

export const FEED_NAME_MAX = 40;
export const FEEDS_MOST = 50;

export const DISCORD_GETS: readonly string[] = ["/admin/discord/state", "/admin/discord/signin"];
/** The paths that take a POST, which the front passes on (server/front.ts). */
export const DISCORD_POSTS: readonly string[] = ["/admin/discord/save", "/admin/discord/test", "/admin/discord/remove"];
export const DISCORD_PATHS: readonly string[] = [...DISCORD_GETS, ...DISCORD_POSTS];

/** A feed as the page shows it. */
export interface FeedRow {
  id: number;
  name: string;
  /** The webhook masked as `…/webhooks/1234…/****`, or "" for none. */
  webhook: string;
  maps: FeedMaps;
  topics: Topic[];
  by: string;
  /** Wall milliseconds. */
  made: number;
  /** Why Discord turned the webhook off, or "". */
  fault: string;
  /** Whether the viewer may change, test or remove it on the world that answered. */
  may: boolean;
}

/** GET /admin/discord/state. */
export interface FeedsState {
  /** The world that answered, and whether it is in a cluster. */
  world: number;
  cluster: boolean;
  /** The viewer's rank there (shared/ranks.ts). */
  rank: number;
  /** Whether the viewer may make feeds of this world alone, and feeds of more than this world. */
  own: boolean;
  wide: boolean;
  /** The cluster's worlds by id, or this world alone. */
  worlds: { id: number; name: string }[];
  feeds: FeedRow[];
}

/** POST /admin/discord/save. */
export interface FeedChange {
  /** null for a new feed. */
  id: number | null;
  name: string;
  /** A Discord webhook URL; "" keeps the feed's own. */
  webhook: string;
  maps: FeedMaps;
  topics: Topic[];
}

/** What a POST answers: `why` says what was done or why not, and `state` is the feeds after it. */
export interface FeedAnswer {
  ok: boolean;
  why: string;
  id?: number;
  state?: FeedsState;
}

export function isTopic(word: unknown): word is Topic {
  return typeof word === "string" && (TOPICS as readonly string[]).includes(word);
}
