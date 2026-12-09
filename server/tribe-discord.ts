// Each world sends its own tribe log lines to the tribe's Discord webhook, through the webhook sender
// (server/discord/webhook.ts).

import type { Bus } from "./events/bus.ts";
import { postName, type Sent, type Sink, type WebhookSender } from "./discord/webhook.ts";
import type { TribeStore } from "./tribe-store.ts";
import type { Tribes } from "./tribes.ts";

interface DiscordOptions {
  store: TribeStore;
  tribes: Tribes;
  sender: WebhookSender;
  enabled: () => boolean;
  prefix: () => string;
}

export class TribeDiscord {
  private readonly o: DiscordOptions;
  private readonly sinks = new Map<number, Sink>();

  constructor(bus: Bus, o: DiscordOptions) {
    this.o = o;
    bus.on("tribe-discord", "tribe.log", ({ data }) => {
      if (!data.source) this.enqueue(Number(data.team), String(data.text));
    });
  }

  enqueue(team: number, line: string): void {
    if (this.o.enabled()) this.o.sender.add(this.sink(team), `${this.o.prefix()} ${line}`);
  }

  /** Sends a test line at once. */
  test(team: number): Promise<Sent> {
    return this.o.sender.post(this.sink(team), { content: `${this.o.prefix()} This is a test of the tribe log.` });
  }

  forget(team: number): void {
    this.o.sender.forget(`tribe ${team}`);
    this.sinks.delete(team);
  }

  clear(): void {
    this.o.sender.forgetAll("tribe ");
    this.sinks.clear();
  }

  private sink(team: number): Sink {
    let sink = this.sinks.get(team);
    if (sink) return sink;
    const { store, tribes, enabled, prefix } = this.o;
    sink = {
      key: `tribe ${team}`,
      flags: 0,
      hook: () => {
        const tribe = enabled() ? store.hook(team) : null;
        return tribe?.webhook ? { url: tribe.webhook, username: postName(tribe.name, "Tribe log") } : null;
      },
      dropped: (n) => `${prefix()} ${n} tribe log lines were dropped.`,
      refused: (url, status, words) => {
        if (!store.clearHook(team, url)) return false;
        this.sinks.delete(team);
        const line = status === 400 ? `Discord refused the tribe log's posts (${words}); it is off.` : "Discord refused the tribe log's webhook; it is off.";
        tribes.writeLog(team, line, "discord");
        return true;
      },
    };
    this.sinks.set(team, sink);
    return sink;
  }
}
