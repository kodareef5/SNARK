// Server feeds: a map's or the cluster's news, sent to a Discord channel through a webhook an admin pasted on the Discord
// admin page (server/admin/discord-routes.ts). Each world sends its own news to every feed whose maps include it. A world
// that goes quiet is reported by one other world: the one that marks it quiet in the store.

import { EVERY_MAP, type FeedMaps, type Topic } from "../../shared/discord-feeds.ts";
import { TEXT_GLOBAL } from "../../shared/net/protocol.ts";
import type { Bus } from "../events/bus.ts";
import type { DiscordStore, Feed } from "./store.ts";
import { SUPPRESS_NOTIFICATIONS, postName, type Sent, type Sink, type WebhookSender } from "./webhook.ts";

/** A world that has written no announcement for this long, and said no stop, has gone quiet. */
export const QUIET_MS = 60_000;
/** How often a world reads the feeds again, which another world may have changed. */
const READ_MS = 1000;
/** How often a world looks for quiet worlds. */
const LISTEN_MS = 5000;
/** A world that has not announced for this long is left off the page's list of maps, unless a feed names it. */
const GONE_MS = 7 * 86_400_000;

/** What the feeds ask of the world they run in. */
export interface FeedWorld {
  readonly here: number;
  readonly cluster: boolean;
  /** The name this world goes by. */
  name(): string;
  /** Every world of the cluster as it last said: its id, name and the wall time it said it, 0 once it said it stopped. */
  announcements(): readonly { world: number; name: string; at: number }[];
  /** The wall clock the announcements are written by. */
  wall(): number;
  /** The name of a record, or "". */
  nameOf(pid: number): string;
  /** The content id of a record's kind, or "". */
  kindOf(pid: number): string;
  /** Whether a record is a survivor. */
  survivor(pid: number): boolean;
  /** Whether a record is in a tribe. */
  inTribe(pid: number): boolean;
  /** A content id as players read it: "Rex". */
  label(id: string): string;
  /** A map event kind's label. */
  eventLabel(kind: string): string;
  /** A supply drop's tier and class names, or null once it is gone. */
  drop(id: number): { tier: string; cls: string } | null;
  /** Whether a command `byPid` ran is an admin's act, as the admin journal keeps it, and not one everyone may run. */
  adminCommand(name: string, byPid: number): boolean;
}

export interface FeedOptions {
  store: DiscordStore;
  sender: WebhookSender;
  world: FeedWorld;
  log: (line: string) => void;
  now?: () => number;
}

/** Text a player wrote, on one line, with Discord's markdown shown as typed. */
export function plain(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\*_~`|[\]<]/g, "\\$&").replace(/^\s*([#>-])/, "\\$1");
}

const article = (word: string): string => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function covers(maps: FeedMaps, world: number): boolean {
  return maps === EVERY_MAP || maps.includes(world);
}

/** Whether a feed's lines name their map: it covers more than one. */
function named(maps: FeedMaps, cluster: boolean): boolean {
  return maps === EVERY_MAP ? cluster : maps.length > 1;
}

const DIED: Readonly<Record<string, string>> = {
  starved: "starved",
  thirst: "died of thirst",
  drowned: "drowned",
  fall: "died in a fall",
  killed: "was killed",
};

interface Said {
  /** The world the line is about, which decides the feeds it goes to. This world unless said. */
  about?: number;
  /** The line names its world already, so it has no [Map] in front. */
  own?: boolean;
  /** The line gathers names: "Joined" makes "Joined: Ada, Bo.". */
  group?: string;
}

export class DiscordFeeds {
  private readonly o: FeedOptions;
  private readonly now: () => number;
  private list: Feed[] = [];
  private readonly byId = new Map<number, Feed>();
  private readonly sinks = new Map<number, Sink>();
  private revision = -2;
  private readAt = -Infinity;
  private listenAt = -Infinity;
  /** Worlds seen running since this one started: only those are said to go quiet. */
  private readonly heard = new Set<number>();

  constructor(bus: Bus, o: FeedOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
    const w = o.world;
    const on = (event: string, fn: (data: Record<string, unknown>) => void): void => bus.on("discord-feeds", event, (e) => {
      if (this.list.length) fn(e.data as Record<string, unknown>);
    });
    // Read before the first tick's news, so the start is told.
    this.read();
    on("server.start", () => {
      o.store.started(w.here, w.wall());
      this.say("server", `${plain(w.name())} is up.`, { own: true });
    });
    on("server.stop", () => this.say("server", `${plain(w.name())} is stopping.`, { own: true }));
    on("session.join", (d) => this.say("players", plain(String(d.name)), { group: d.isNew ? "New survivor" : "Joined" }));
    on("session.leave", (d) => {
      const name = w.nameOf(Number(d.pid));
      if (name) this.say("players", plain(name), { group: "Left" });
    });
    on("transfer.done", (d) => {
      if (d.op === "survivor") this.say("travel", `${plain(String(d.what))} travelled to ${plain(w.name())}.`, { own: true });
    });
    on("mapevent.started", (d) => this.say("events", `The map event ${plain(w.eventLabel(String(d.kind)))} began.`));
    on("mapevent.ended", (d) => this.say("events", `The map event ${plain(w.eventLabel(String(d.kind)))} ended: ${plain(String(d.why))}.`));
    on("supply.landed", (d) => {
      const drop = w.drop(Number(d.id));
      this.say("drops", drop ? `${cap(article(plain(drop.tier)))} supply drop landed: ${plain(drop.cls)}.` : "A supply drop landed.");
    });
    on("death", (d) => {
      const victim = Number(d.victim);
      if (!w.survivor(victim)) return;
      const name = plain(w.nameOf(victim));
      const killer = Number(d.killer);
      if (killer && w.survivor(killer)) this.say("deaths", `${name} was killed by ${plain(w.nameOf(killer))}.`);
      else if (killer) this.say("deaths", `${name} was killed by ${article(plain(w.label(w.kindOf(killer))))}.`);
      else this.say("deaths", `${name} ${DIED[String(d.cause)] ?? "died"}.`);
    });
    on("tame.done", (d) => {
      const what = article(plain(w.label(String(d.kind))));
      const by = Number(d.byPid);
      const tamer = by ? plain(w.nameOf(by)) : "";
      this.say("tames", !tamer ? `Someone tamed ${what}.` : w.inTribe(by) ? `${tamer}'s tribe tamed ${what}.` : `${tamer} tamed ${what}.`);
    });
    on("chat.said", (d) => {
      const name = w.nameOf(Number(d.pid));
      if (Number(d.channel) === TEXT_GLOBAL && name) this.say("chat", `${plain(name)}: ${plain(String(d.text))}`);
    });
    on("command.ran", (d) => {
      const by = Number(d.byPid);
      if (!w.adminCommand(String(d.name), by)) return;
      this.say("admin", `${by ? plain(w.nameOf(by)) : "(operator)"}: ${plain(String(d.line))}`);
    });
  }

  get store(): DiscordStore {
    return this.o.store;
  }

  get here(): number {
    return this.o.world.here;
  }

  get cluster(): boolean {
    return this.o.world.cluster;
  }

  /** Every feed, as this world last read them. */
  feeds(): readonly Feed[] {
    return this.list;
  }

  /** The worlds a feed may name: the cluster's, or this one alone. */
  worlds(): { id: number; name: string }[] {
    const w = this.o.world;
    if (!w.cluster) return [{ id: w.here, name: w.name() }];
    const named = new Set(this.list.flatMap((f) => (f.maps === EVERY_MAP ? [] : f.maps)));
    const now = w.wall();
    return w.announcements()
      .filter((a) => a.world === w.here || named.has(a.world) || a.at <= 0 || now - a.at < GONE_MS)
      .map((a) => ({ id: a.world, name: a.world === w.here ? w.name() : a.name || `world ${a.world}` }));
  }

  /** Reads the feeds again now: this world changed them. */
  reload(): void {
    this.revision = -2;
    this.read();
  }

  /** Between ticks: reads the feeds when another world changed them, and looks for quiet worlds. */
  idle(): void {
    const now = this.now();
    if (now - this.readAt >= READ_MS) this.read();
    if (now - this.listenAt >= LISTEN_MS) this.listen();
  }

  /** Sends one line to feed `id` at once, and answers what Discord said. */
  test(id: number): Promise<Sent> {
    const feed = this.byId.get(id);
    if (!feed?.webhook) return Promise.resolve({ ok: false, status: 0, why: "The feed has no webhook." });
    return this.o.sender.post(this.sink(id), { content: `This is a test line from ${plain(this.o.world.name())}.` });
  }

  private read(): void {
    this.readAt = this.now();
    let revision: number;
    try {
      revision = this.o.store.revision();
      if (revision === this.revision) return;
      this.list = this.o.store.feeds();
    } catch (err) {
      // A file another program holds is read again a second later.
      this.o.log(`discord: the feeds could not be read: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    this.revision = revision;
    const was = new Map(this.byId);
    this.byId.clear();
    for (const f of this.list) this.byId.set(f.id, f);
    for (const [id, f] of was) {
      const now = this.byId.get(id);
      if (!now || now.webhook !== f.webhook) {
        this.o.sender.forget(`feed ${id}`);
        this.sinks.delete(id);
      }
    }
  }

  private sink(id: number): Sink {
    let sink = this.sinks.get(id);
    if (sink) return sink;
    sink = {
      key: `feed ${id}`,
      flags: SUPPRESS_NOTIFICATIONS,
      hook: () => {
        const f = this.byId.get(id);
        return f?.webhook ? { url: f.webhook, username: postName(f.name, "Server feed") } : null;
      },
      dropped: (n) => `${n} feed lines were dropped.`,
      refused: (url, status, words) => {
        if (!this.o.store.refuse(id, url, words)) return false;
        this.o.log(`discord: feed ${id} is off: Discord refused its webhook with ${status}, ${words}`);
        this.reload();
        return true;
      },
    };
    this.sinks.set(id, sink);
    return sink;
  }

  private say(topic: Topic, line: string, o: Said = {}): void {
    const w = this.o.world;
    const about = o.about ?? w.here;
    for (const f of this.list) {
      if (!f.webhook || !f.topics.includes(topic) || !covers(f.maps, about)) continue;
      const map = !o.own && named(f.maps, w.cluster) ? `[${plain(w.name())}] ` : "";
      if (o.group) this.o.sender.gather(this.sink(f.id), map + o.group, line);
      else this.o.sender.add(this.sink(f.id), map + line);
    }
  }

  /** Says once, across the cluster, that a world it heard went quiet, and that a quiet one came back. */
  private listen(): void {
    this.listenAt = this.now();
    const w = this.o.world;
    if (!w.cluster || !this.list.some((f) => f.webhook && f.topics.includes("silence"))) return;
    try {
      const now = w.wall();
      const quiet = this.o.store.quietWorlds();
      for (const a of w.announcements()) {
        if (a.world === w.here || a.at <= 0) continue;
        const told = this.list.some((f) => f.webhook && f.topics.includes("silence") && covers(f.maps, a.world));
        const name = plain(a.name || `world ${a.world}`);
        if (now - a.at < QUIET_MS) {
          this.heard.add(a.world);
          if (told && quiet.has(a.world) && this.o.store.back(a.world, now)) this.say("silence", `${name} is back.`, { about: a.world, own: true });
        } else if (told && this.heard.has(a.world) && !quiet.has(a.world) && this.o.store.quiet(a.world, now)) {
          this.say("silence", `${name} went quiet.`, { about: a.world, own: true });
        }
      }
    } catch (err) {
      this.o.log(`discord: the cluster's worlds could not be read: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
