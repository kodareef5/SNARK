import { takeKey, type TakeSource } from "../../../shared/debug.ts";
import type { SoundEvent } from "../sound/sounds.ts";
import { wrapText } from "../ui/nodes.ts";
import { AudioHistory, BUSES } from "./audio.ts";
import { previewTake } from "./audio-preview.ts";
import type { DebugBar } from "./debug.ts";
import type { Draw } from "./draw.ts";
import { D_BUTTON, D_DIM, D_HEAD, D_MONO, D_MONO_DIM, D_MONO_WARN, D_TAB_ON, D_WELL } from "./styles.ts";
import { TAB_ACT, type Press, type Tab } from "./tab.ts";
import { clock } from "./words.ts";

const LOOKING = "Looking up source…";
const CONTROL = TAB_ACT, SELECT = TAB_ACT + 1, LISTEN = TAB_ACT + 2;
const RECENT = 0, PLAYING = 1, PROBLEMS = 2, FILTER = 3, FREEZE = 4, CLEAR = 5;
const PREVIEW = 6, PITCH = 7, PREVIOUS = 8, NEXT = 9, COPY = 10, SOURCE = 11, STOP = 12;

function where(s: TakeSource): string {
  const cut = s.start !== undefined || s.end !== undefined ? ` · ${s.start ?? 0}–${s.end ?? "end"} s` : "";
  return `${s.sheet} · ${s.file}${cut}${s.voice ? " · " + s.voice : ""}`;
}

export class AudioTab extends AudioHistory implements Tab {
  readonly name = "Audio";
  readonly page = "debug-audio";
  private view = RECENT;
  private filter = "";
  private list: SoundEvent[] = [];
  private data = { recent: [] as SoundEvent[], playing: [] as SoundEvent[] };
  private frozen = false;
  private chosen: SoundEvent | null = null;
  private take = -1;
  private source = "";
  private lookup = "";
  private revision = 0;
  private request = 0;
  private bus = -1;
  private message = "";

  private stop(): void {
    this.request++;
    if (this.bus >= 0) this.bar.port?.preview?.stop();
    this.bus = -1;
    this.message = "";
  }

  private reset(): void {
    this.stop();
    this.revision++;
    this.lookup = this.source = "";
  }

  leave(): void {
    this.reset();
    this.chosen = null;
    this.frozen = false;
    this.list = [];
    this.data = { recent: [], playing: [] };
  }

  private blocked(bus: number): string {
    const { sound, sounds, ui } = this.bar.app;
    if (!sounds || !this.bar.port?.preview) return "Preview unavailable";
    if (ui.settings.muted || sounds.packet.volume <= 0) return "Unmute the game to preview";
    if (!sound?.running) return "Audio is suspended";
    return sounds.packet.buses[bus]! > 0 ? "" : `Turn up ${BUSES[bus]} to preview`;
  }

  check(): void {
    if (this.bus < 0) return;
    const why = this.blocked(this.bus);
    if (why || !this.bar.holdsPointer) {
      this.stop();
      this.message = why;
      this.bar.touch();
    }
  }

  private play(speed: number): void {
    this.stop();
    const d = this.bar, s = d.app.sounds, preview = d.port?.preview;
    const t = this.chosen && s && previewTake(s, this.chosen, this.take, speed);
    if (!t || !preview) { this.message = "Take unavailable"; return; }
    this.message = this.blocked(t.bus);
    if (this.message) return;
    this.bus = t.bus;
    const request = this.request;
    this.message = "Loading preview…";
    const finish = (message: string) => {
      if (request !== this.request) return;
      this.message = message;
      this.bus = -1;
      d.touch();
    };
    void preview.play(t, () => {
      if (request !== this.request) return;
      this.message = `Previewing #${this.take + 1} at ${speed.toFixed(2)}×`;
      d.touch();
    }).then(() => finish(""), () => finish("Preview failed · check the take and audio device"));
  }

  private reference(): string {
    const s = this.bar.app.sounds, e = this.chosen;
    const t = e && s && previewTake(s, e, this.take, 1);
    return e && t ? takeKey(e.id, this.take, t.hash) : "";
  }

  private async findSource(): Promise<void> {
    const d = this.bar, key = this.reference();
    if (!key || !d.port || !d.app.session.admin || this.lookup === LOOKING) return;
    const revision = ++this.revision, token = d.token();
    this.lookup = LOOKING;
    try {
      const a = await d.port.post("__debug", [["token", token], ["take", key]], []);
      if (revision !== this.revision || !d.app.session.admin || token !== d.token()) return;
      if (a.status === 200) this.source = where(JSON.parse(a.text) as TakeSource);
    } catch {
      // The build may have no source index.
    } finally {
      if (revision === this.revision) {
        this.lookup = this.source ? "" : "Source unavailable";
        d.touch();
      }
    }
  }

  press(d: DebugBar, p: Press): void {
    const arg = p.arg;
    if (p.act === SELECT || p.act === LISTEN) {
      const e = this.list[arg];
      if (!e) return;
      this.reset();
      this.chosen = e;
      this.take = Math.max(0, e.take);
      this.frozen = true;
      if (p.act === LISTEN) this.play(1);
      d.restartPage();
      return;
    }
    if (p.act !== CONTROL) return;
    if (arg <= CLEAR) {
      this.reset();
      this.chosen = null;
      if (arg <= PROBLEMS) this.view = arg;
      if (arg === FILTER) {
        const kinds = ["", ...new Set([...this.data.recent, ...this.data.playing].map(e => e.kind))].sort();
        this.filter = kinds[(kinds.indexOf(this.filter) + 1) % kinds.length]!;
      }
      if (arg === FREEZE) this.frozen = !this.frozen;
      if (arg === CLEAR) { this.clear(); this.leave(); this.filter = ""; }
      d.restartPage();
      return;
    }
    const e = this.chosen, lib = d.app.sounds?.library;
    if (!e || !lib) return;
    if (arg === STOP) this.stop();
    if (arg === PREVIEW || arg === PITCH) this.play(arg === PITCH && e.rate > 0 ? e.rate : 1);
    if (arg === PREVIOUS || arg === NEXT) {
      this.reset();
      const n = lib.sounds[lib.index.get(e.id) ?? -1]?.takes.length ?? 0;
      if (n) this.take = (this.take + n + (arg === NEXT ? 1 : -1)) % n;
    }
    if (arg === SOURCE) void this.findSource();
    if (arg === COPY) d.app.copyText([this.reference() || e.id || e.cue, d.app.session.admin && this.source].filter(Boolean).join(" · "));
  }

  private detail(d: DebugBar, draw: Draw, x: number, y: number, w: number, e: SoundEvent): number {
    const lib = d.app.sounds?.library, s = lib?.sounds[lib.index.get(e.id) ?? -1], t = s?.takes[this.take];
    const label = (text: string, style = D_MONO_DIM) => {
      const lines: string[] = [];
      wrapText(text, w, style, lines);
      for (const line of lines) y += draw.text(x, y, w, style, line) + 2;
    };
    label(this.reference() || e.id || e.cue, D_HEAD);
    const pitch = e.rate > 0 ? `${e.rate.toFixed(2)}×` : "";
    label([e.status, e.reason, e.owner, e.cue, e.kind, BUSES[e.bus], e.loop ? "loop" : "",
      e.take >= 0 ? `original #${e.take + 1}` : "", pitch, `gain ${e.gain.toFixed(2)}`,
      e.distance < 0 ? "flat" : `${e.distance.toFixed(1)} m`, e.delay ? `+${Math.round(e.delay * 1000)} ms` : ""].filter(Boolean).join(" · "));
    const labels: string[] = [], widths: number[] = [], acts: number[] = [];
    const add = (name: string, width: number, act: number) => { labels.push(name); widths.push(width); acts.push(act); };
    if (s && t) {
      label(`Take ${this.take + 1} of ${s.takes.length} · ${(t.samples / s.rate).toFixed(2)} s · ${s.rate} Hz${t.from ? " · " + t.from : ""}`);
      add("Preview 1×", 84, PREVIEW);
      if (pitch && e.rate !== 1) add("Pitch " + pitch, 94, PITCH);
      add("Stop", 52, STOP);
      if (s.takes.length > 1) { add("‹ Take", 60, PREVIOUS); add("Take ›", 60, NEXT); }
      if (d.app.session.admin) add("Source", 62, SOURCE);
    }
    add("Copy ref", 72, COPY);
    y += draw.buttons(x, y + 4, w, labels, widths, [], CONTROL, acts, D_TAB_ON, D_BUTTON, Math.max(18, Math.ceil(30 / d.unit))) + 4;
    if (this.message) label(this.message, D_HEAD);
    if (d.app.session.admin && (this.source || this.lookup)) {
      const ref = this.source || this.lookup;
      if (w < 700) for (const part of ref.split(" · ")) label(part, D_MONO);
      else label(ref, D_MONO);
    }
    return y + 5;
  }

  lay(d: DebugBar, draw: Draw, x: number, y: number, w: number, h: number, now: number): void {
    const bottom = y + h, native = d.holdsPointer;
    if (native && d.scroll > 0 && this.list.length) this.frozen = true;
    if (!this.frozen) this.data = this.snapshot(now);
    const all = this.view === PLAYING ? this.data.playing : this.data.recent;
    this.list = all.filter(e => (!this.filter || e.kind === this.filter) &&
      (this.view === PLAYING || (e.status === "started") === (this.view === RECENT)));
    const labels = ["Recent", "Playing", "Problems", (this.filter || "All kinds") + " ›", this.frozen ? "Resume" : "Freeze", "Clear"];
    y += draw.buttons(x, y + 2, w, labels, [66, 68, 76, 94, 68, 52],
      [this.view === RECENT, this.view === PLAYING, this.view === PROBLEMS, !!this.filter, this.frozen], CONTROL,
      [RECENT, PLAYING, PROBLEMS, FILTER, FREEZE, CLEAR], D_TAB_ON, D_BUTTON, Math.max(18, Math.ceil(30 / d.unit))) + 3;
    if (this.chosen && native) y = this.detail(d, draw, x, y, w, this.chosen);
    const s = d.app.sounds, n = this.list.length;
    const state = !d.app.sound ? "Audio unavailable" : !s ? "Waiting for the sound library" :
      !s.packet.volume ? "Muted" : !d.app.sound.running ? "Audio suspended" : `${s.mixer.playing} voices`;
    const hint = this.frozen ? "Frozen · still recording" : this.view === RECENT ? "Started on device · newest first" :
      this.view === PLAYING ? "Live mixer voices" : "Suppressed starts and load failures";
    draw.text(x, y, w, D_DIM, `${state}   ·   ${n} listed   ·   ${hint}`);
    y += 21;
    if (!n) {
      draw.text(x, y, w, D_MONO_DIM, this.filter ? "No matches. Cycle the kind filter to see more." : "No matching effects yet.");
      return;
    }
    const small = w < 640, height = Math.max(small ? 47 : 31, Math.ceil(32 / d.unit));
    const first = native ? Math.max(0, Math.floor((d.scroll - y) / height) - 2) : 0;
    const last = native ? Math.min(n, Math.ceil((d.scroll + d.app.ui.frame.height - y) / height) + 2) : Math.min(n, Math.floor((bottom - y) / height));
    for (let i = first; i < last; i++) {
      const e = this.list[i]!, at = y + i * height;
      const time = e.at < 0 ? "Earlier" : clock((d.port?.origin ?? 0) + e.at);
      const meta = `${time}  ${e.kind}  ${e.status === "started" ? e.loop ? "loop" : "" : e.status}`;
      const title = `${e.take >= 0 ? "#" + (e.take + 1) + "  " : ""}${e.id || e.cue}`;
      const room = e.take >= 0 ? w - 70 : w, y0 = at + (height - (small ? 36 : 17)) / 2;
      draw.button(x, at, room, height - 2, this.chosen === e ? D_TAB_ON : D_WELL, "", SELECT, i, `${meta} · ${title}`);
      draw.text(x + 8, y0, small ? room - 16 : 247, e.status === "started" ? D_MONO_DIM : D_MONO_WARN, meta);
      const extra = room >= 870 ? 290 : 0;
      draw.text(x + (small ? 8 : 260), y0 + (small ? 18 : 0), room - (small ? 16 : 268) - extra, D_MONO, title);
      if (extra && s) {
        const lib = s.library, t = lib.sounds[lib.index.get(e.id) ?? -1]?.takes[e.take];
        const detail = [e.cue, t?.from, e.rate > 0 ? e.rate.toFixed(2) + "×" : "", e.distance < 0 ? "flat" : e.distance.toFixed(1) + " m"];
        draw.text(x + room - extra, y0, extra - 8, D_MONO_DIM, detail.filter(Boolean).join(" · "));
      }
      if (e.take >= 0) draw.button(x + w - 66, at, 66, height - 2, D_BUTTON, "Preview", LISTEN, i, `Preview ${title} · ${time}`);
    }
    if (native) draw.extend(y + n * height);
  }
}
