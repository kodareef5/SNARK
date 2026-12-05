// Eyes away from their bodies: a drone flown (server/air-flight.ts), later a view from the sky. Each is a source that
// claims a session while its eye is away; one source holds a session at a time. The registry alone sets the three hooks
// the tick reads (Players.remoteInput, Players.remoteEye, Replication.cameraChunk) and answers them from the holder.

import type { Client } from "./game.ts";
import type { Players, RemoteEye } from "./players.ts";
import type { Replication } from "./replication.ts";

/** A feature that moves a session's eye. */
export interface EyeSource {
  /** Told a session that asks for another source while this one holds it. */
  readonly name: string;
  /** The chunk the eye is over: the centre of what the session is sent. */
  chunk(c: Client): number;
  /** Where the eye is and how it is turned. */
  eye(c: Client): RemoteEye;
  /** Whether the session's input of `tick` works the eye, its body then held still. */
  input(c: Client, tick: number): boolean;
  /** The body's own square of chunks stays sent and current while the eye is away. */
  readonly keepBody: boolean;
  /** It looks straight down: a stranger under a roof or in a stranger's shield is not sent (server/may-see.ts). */
  readonly sky?: boolean;
  /** The far feed and the field rows centre on the eye, not the body. */
  readonly feeds?: boolean;
  /** What is under the eye's middle is told, as a body's look is (server/overhead.ts). */
  readonly details?: boolean;
}

export class RemoteEyes {
  private readonly held = new Map<Client, EyeSource>();

  constructor(players: Players, replication: Replication) {
    players.remoteInput = (c, tick) => this.held.get(c)?.input(c, tick) ?? false;
    players.remoteEye = (c) => this.held.get(c)?.eye(c) ?? null;
    replication.cameraChunk = (c) => this.held.get(c)?.chunk(c);
    replication.keepsBody = (c) => this.held.get(c)?.keepBody ?? false;
  }

  /** Gives `c`'s eye to `source`. Returns null, or the name of the source that holds it already. */
  claim(c: Client, source: EyeSource): string | null {
    const holder = this.held.get(c);
    if (holder && holder !== source) return holder.name;
    this.held.set(c, source);
    return null;
  }

  /** `source` lets `c`'s eye go back to its body; a source that does not hold it changes nothing. */
  release(c: Client, source: EyeSource): void {
    if (this.held.get(c) === source) this.held.delete(c);
  }

  /** The source holding `c`'s eye, or null while it is its body's. */
  holder(c: Client): EyeSource | null {
    return this.held.get(c) ?? null;
  }

  /** Whether `c`'s eye is away from its body. */
  away(c: Client): boolean {
    return this.held.has(c);
  }

  /** The chunk `c`'s eye is over: its source's, else its body's. */
  focusChunk(c: Client): number {
    return this.held.get(c)?.chunk(c) ?? c.chunk;
  }

  /** Where the feeds that follow an eye (the far feed, field rows) centre for `c`: its eye where its source says so, else its body. */
  feedAt(c: Client): { readonly x: number; readonly z: number } {
    const s = this.held.get(c);
    return s?.feeds ? s.eye(c) : c.body;
  }

  /** The sessions whose eyes are away now. */
  sessions(): IterableIterator<Client> {
    return this.held.keys();
  }

  /** A session gone: whatever held it lets go. */
  forget(c: Client): void {
    this.held.delete(c);
  }
}
