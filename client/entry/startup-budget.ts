import { guessTime, StartupQueue, type ConnectionHint } from "../core/startup-budget.ts";

type BrowserConnection = ConnectionHint & { addEventListener?(event: "change", changed: () => void): void };
type WarmFetch = RequestInit & { priority: "low" | "auto" };

export function connectionHint(): BrowserConnection | undefined {
  return (navigator as Navigator & { connection?: BrowserConnection }).connection;
}

export function startupQueue(bytes: number): StartupQueue<AbortSignal> {
  return new StartupQueue({
    fetch(url, stop, owed) {
      // A file the chosen world's page will wait for may take a slow link longer, and outlives this page as it enters.
      const clock = new AbortController();
      const signal = AbortSignal.any([stop, clock.signal]);
      let timer = setTimeout(() => clock.abort(), owed ? 60000 : guessTime(0));
      const opts: WarmFetch = { signal, priority: owed ? "auto" : "low", redirect: "error", keepalive: owed };
      return fetch(url, opts).catch((e: unknown) => {
        if (!owed || signal.aborted) throw e;
        return fetch(url, { ...opts, keepalive: false });
      }).then((reply) => {
        if (!owed) {
          clearTimeout(timer);
          timer = setTimeout(() => clock.abort(), guessTime(Number(reply.headers.get("content-length"))));
        }
        return reply;
      });
    },
    stop: () => new AbortController(),
  }, bytes);
}
