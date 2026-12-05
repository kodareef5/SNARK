// What the title fetches ahead for a world (client/entry/preload.ts): the files the world's page waits for before its first
// frame, then the ground round where the player will stand. A guess spends a budget; a world the player chose owes the
// rest (startup-budget.ts).

import { readHead, type MapHead, type MapPart } from "../../shared/world/mapfile.ts";
import { firstFrameParts, partDistance, soonParts } from "./map-first.ts";
import type { StartupQueue, StopSignal } from "./startup-budget.ts";

const UTF8 = new (globalThis as unknown as { TextDecoder: new () => { decode(bytes: Uint8Array): string } }).TextDecoder();

const KIB = 1024;
const MIB = 1024 * KIB;
const CORE_ASSET = /^assets\/[\w.-]+\.[0-9a-f]{16}\.(?:snpk|json|bin)$/;
const MAP_HEAD = /^map\/head\.[0-9a-f]{16}\.part$/;
const LANDMARK_BOOT = /^[\w.-]+\.[0-9a-f]{16}\.snpk$/;
/** A file of the game's page: a path under the world's address with no step up and nothing hidden. */
const GAME_FILE = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/;

interface EntryMedia {
  boot?: string;
  content?: string;
  sky?: string;
  game?: unknown;
  bytes?: Record<string, number>;
}

export type Say = (message: string) => void;

interface Ask {
  path: string;
  rank: number;
  wireLimit: number;
  decodedLimit: number;
  keep?: boolean;
}

/** What a title fetches ahead for one world, at the world's own addresses so the world's page finds it cached. */
export class WorldWarmup<Signal extends StopSignal = StopSignal> {
  readonly queue: StartupQueue<Signal>;
  readonly base: string;
  /** The player chose this world, so what its page waits for is no longer a guess. */
  chosen = false;
  /** The page is going to this world's page, which wants what is still coming. */
  entering = false;

  constructor(base: string, queue: StartupQueue<Signal>) {
    this.base = base;
    this.queue = queue;
  }

  /** A file the world's page waits for, owed once the world is chosen. */
  private ask(file: Ask, signal: Signal) {
    const { path, ...rest } = file;
    return this.queue.ask({ ...rest, url: this.base + path, owed: this.chosen }, signal);
  }

  private async json<T>(path: string, signal: Signal, wire = 16 * KIB, decoded = wire): Promise<T | null> {
    const got = await this.ask({ path, rank: 90, wireLimit: wire, decodedLimit: decoded, keep: true }, signal);
    if (!got?.data) return null;
    try {
      return JSON.parse(UTF8.decode(got.data)) as T;
    } catch {
      return null;
    }
  }

  private async head(signal: Signal): Promise<MapHead | null> {
    const named = await this.json<{ head?: string }>("map.json", signal);
    if (!named?.head || !MAP_HEAD.test(named.head)) return null;
    const got = await this.ask({ path: named.head, rank: 80, wireLimit: MIB, decodedLimit: 4 * MIB, keep: true }, signal);
    if (!got?.data) return null;
    try {
      return readHead(got.data);
    } catch {
      return null;
    }
  }

  /** The game page's script, manifest, curves, worker and HUD files, in the order the build lists them, then the boot pack, content and sky. */
  private async media(signal: Signal): Promise<void> {
    const media = await this.json<EntryMedia>("entry-media.json", signal);
    if (!media) return;
    const decodedOf = (path: string): number | null => {
      const n = media.bytes?.[path];
      return n === undefined ? 8 * MIB : Number.isSafeInteger(n) && n > 0 && n <= 8 * MIB ? n : null;
    };
    const game = (Array.isArray(media.game) ? media.game : []).filter((p): p is string =>
      typeof p === "string" && GAME_FILE.test(p) && !p.split("/").some((s) => s.startsWith("."))).slice(0, 32);
    await Promise.all([
      ...game.map((path, i) => {
        const decoded = decodedOf(path);
        return decoded === null ? null : this.ask({ path, rank: 79 - Math.min(i, 8), wireLimit: Math.min(decoded, 2 * MIB), decodedLimit: decoded }, signal);
      }),
      ...[media.boot, media.content, media.sky].map((path, i) => {
        const decoded = path && CORE_ASSET.test(path) ? decodedOf(path) : null;
        return decoded === null ? null : this.ask({ path: path!, rank: i === 0 ? 70 : 50, wireLimit: i === 0 ? 768 * KIB : 384 * KIB, decodedLimit: decoded }, signal);
      }),
    ]);
  }

  /** Each landmark the head places: its manifest, then the boot file the page joins to the core's before it draws. */
  private async landmarks(head: MapHead, signal: Signal): Promise<void> {
    await Promise.all((head.landmarks ?? []).slice(0, 16).map(async ({ name }) => {
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) return;
      const m = await this.json<{ boot?: unknown; files?: { name?: unknown }[] }>(`assets/landmarks/${name}.json`, signal, 128 * KIB, 512 * KIB);
      const boot = Number.isSafeInteger(m?.boot) && Array.isArray(m?.files) ? m.files[m.boot as number]?.name : undefined;
      if (typeof boot !== "string" || !LANDMARK_BOOT.test(boot)) return;
      await this.ask({ path: `assets/landmarks/${boot}`, rank: 60, wireLimit: 512 * KIB, decodedLimit: 2 * MIB }, signal);
    }));
  }

  private part(p: MapPart, signal: Signal, soon = false) {
    if (p.length <= 0 || p.length > 32 * MIB) return Promise.resolve(null);
    const land = p.kind === "land";
    const wireLimit = Math.min(p.length, land || p.kind === "overview" ? 2 * MIB : 512 * KIB);
    const rank = land ? 65 : soon ? 20 : p.kind === "overview" ? 40 : 30;
    // The landmarks' definitions are owed with the rest the first frame waits for; the ground round a spawn stays a guess.
    return this.queue.ask({ url: this.base + "map/" + p.name, rank, wireLimit, decodedLimit: p.length, owed: land && this.chosen }, signal);
  }

  async launch(signal: Signal): Promise<void> {
    await Promise.all([this.media(signal), this.head(signal).then((head) => {
      const definitions = head?.parts.find((p) => p.kind === "land");
      return head ? Promise.all([definitions ? this.part(definitions, signal) : null, this.landmarks(head, signal)]) : null;
    })]);
  }

  async spawn(x: number, z: number, signal: Signal, say?: Say): Promise<void> {
    const head = await this.head(signal);
    if (!head || !Number.isFinite(x) || !Number.isFinite(z) || signal.aborted) return;
    const needed = firstFrameParts(head, x, z);
    const definitions = needed.find((p) => p.kind === "land");
    if (definitions) void this.part(definitions, signal);
    const parts = needed.filter((p) => p.kind === "overview" || p.kind === "ground");
    parts.sort((a, b) => partDistance(head, a, x, z) - partDistance(head, b, x, z));
    const first = parts.slice(0, 24);
    const warmed = await Promise.all(first.map((p) => this.part(p, signal)));
    if (!signal.aborted && first.length > 0 && first.length === parts.length && warmed.every(Boolean)) say?.("Spawn terrain ready");
    // The overviews the page asks for after its first frame and its late code, if the budget has room.
    if (!signal.aborted) await Promise.all(soonParts(head, x, z).map((p) => this.part(p, signal, true)));
  }
}
