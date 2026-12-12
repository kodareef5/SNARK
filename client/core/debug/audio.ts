import { LEVEL_WARN } from "../../../shared/debug.ts";
import type { SoundEvent, Sounds } from "../sound/sounds.ts";
import type { DebugBar } from "./debug.ts";
import { SOURCE_GAME } from "./log.ts";
import { CAPTURE_MS } from "./ring.ts";

export const BUSES = ["effects", "ambience", "music", "interface", "radio"];
const KEPT = 1024;

export class AudioHistory {
  private events: SoundEvent[] = [];
  private count = 0;
  private since = 0;
  private warnAt = -Infinity;
  private readonly voices = new Map<number, SoundEvent>();
  private sounds: Sounds | null = null;

  protected readonly bar: DebugBar;
  constructor(bar: DebugBar) {
    this.bar = bar;
  }

  bind(s: Sounds | null): void {
    if (s === this.sounds) return;
    if (this.sounds?.observe === this.observe) this.sounds.observe = null;
    this.voices.clear();
    this.sounds = s;
    if (s) {
      this.since = this.bar.app.nowMs;
      s.observe = this.observe;
    }
  }

  protected clear(): void {
    this.count = this.events.length = 0;
    this.since = this.bar.app.nowMs;
  }

  private readonly observe = (e: SoundEvent): void => {
    const i = this.count++ % KEPT;
    if (this.events.length === KEPT) this.since = this.events[i]!.at;
    this.events[i] = e;
    if (e.serial) {
      const live = this.sounds!.mixer.serial;
      if (this.voices.size >= live.length * 2) {
        for (const serial of this.voices.keys()) if (!live.includes(serial)) this.voices.delete(serial);
      }
      this.voices.set(e.serial, e);
    }
    if ((e.status === "failed" || e.status === "missing") && e.at >= this.warnAt) {
      this.warnAt = e.at + 5000;
      this.bar.line(SOURCE_GAME, LEVEL_WARN, `Audio ${e.status} · ${e.id || e.cue} ${e.reason ?? ""}`.trim());
    }
  };

  protected recent(from: number, to: number): SoundEvent[] {
    const rows: SoundEvent[] = [];
    for (let back = 1; back <= this.events.length; back++) {
      const e = this.events[(this.count - back) % KEPT]!;
      if (e.at < from) break;
      if (e.at <= to) rows.push(e);
    }
    return rows;
  }

  protected playing(): SoundEvent[] {
    const rows: SoundEvent[] = [], s = this.sounds;
    if (s) for (let v = 0; v < s.mixer.serial.length; v++) {
      const serial = s.mixer.serial[v]!;
      if (!serial) continue;
      const start = this.voices.get(serial), live = s.playing(v);
      if (live) rows.push(start ? { ...start, gain: live.gain, distance: live.distance, status: live.status } : live);
    }
    return rows.sort((a, b) => b.at - a.at);
  }

  protected snapshot(now: number) {
    return { recent: this.recent(now - CAPTURE_MS, now), playing: this.playing() };
  }

  record(from: number, to: number) {
    const s = this.sounds;
    if (!s) return undefined;
    const { mixer, library, packet } = s;
    const events = this.recent(from, to).reverse().map(e => ({
      ...e, at: Math.round(e.at - from), take: e.take + 1,
    }));
    const start = this.count > KEPT && events.length ? events[0]!.at : Math.round(this.since - from);
    return {
      window: { from: Math.max(0, Math.min(start, Math.round(to - from))), to: Math.round(to - from) },
      voices: mixer.playing, ...mixer.stats, used: library.used, budget: library.budget, flying: library.flying,
      failed: library.stats.failed, dead: library.stats.dead, master: packet.volume,
      buses: BUSES.map((name, i) => ({ name, level: packet.buses[i] })), events,
    };
  }
}
