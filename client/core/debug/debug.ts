// The debug bar: a strip at the screen's foot that pulls up into a drawer of tabs (Shift+F3), in the manner of a web
// framework's debug bar. While it is on it keeps the last minutes of each frame's times by part, lag events, the socket's
// counts, the page's and the server's log lines, and pictures; F8 saves them for a reader to open with tools/reports.ts.
// The app fetches this file once Settings.debug is first on. Turned off, it lets go of every hook and costs nothing.

import type { App } from "../app.ts";
import { CODE_FAMILIES, LEVEL_ERROR, LEVEL_INFO, LEVEL_WARN, type CodeNames, type DebugAnswer, type ServerState } from "../../../shared/debug.ts";
import { TEXT_NOTICE } from "../../../shared/net/protocol.ts";
import { RequestLog } from "../assets/requests.ts";
import type { Residency } from "../assets/residency.ts";
import { PASSES, type PassCpu } from "../passes.ts";
import type { FramePacket } from "../render/packet.ts";
import type { UiFrame, UiImage } from "../ui/nodes.ts";
import { Draw, KEY_DEBUG } from "./draw.ts";
import { CAUSE_NONE, CAUSE_OTHER, CAUSE_OUTSIDE, EV_ASSET, EV_CORRECTION, EV_ERROR, EV_GAP, EV_GOVERNOR, EV_JUMP, EV_TASK, EV_TICK, GAP_MS, LagEvents, Rises, type FrameFacts, type LagEvent } from "./events.ts";
import { LogRing, SOURCE_GAME, SOURCE_PAGE, SOURCE_SERVER } from "./log.ts";
import { NetLog, bodyClass } from "./net.ts";
import type { DebugPort, LongFrame, PageLine } from "./port.ts";
import { C, CAPTURE_MS, CELLS, FLAG_AFTER_SHOT, FLAG_SHOT, LATE, PerfRing } from "./ring.ts";

/** The share of late frames past which the page counts as missing its frames, and pictures come less often. */
const BUSY_SHARE = 0.1;
import { FrameSampler, type FrameExtra } from "./sample.ts";
import { FULL_QUALITY, FULL_WIDE, captureHead, saveCapture } from "./save.ts";
import { ShotRing, takePicture, type ShotPose } from "./shots.ts";
import { LANE_FRAME, MOST_SLOTS, SpanFrame, SpanRing } from "./spans.ts";
import { D_BAR, D_BADGE, D_BAD, D_DRAWER, D_FAINT, D_GOOD, D_NUM, D_NUM_DIM, D_TAB, D_TAB_ON, D_WARN, FILL_RULE } from "./styles.ts";
import { ACT_DRAWER, ACT_OPEN, ACT_PLAY, ACT_SAVE, ACT_ZIP, ACT_TAB, TAB_ACT, type Tab } from "./tab.ts";
import { AudioTab } from "./tab-audio.ts";
import { AssetsTab } from "./tab-assets.ts";
import { BreachTab } from "./tab-breach.ts";
import { FrameTab } from "./tab-frame.ts";
import { LogTab } from "./tab-log.ts";
import { NetworkTab } from "./tab-network.ts";
import { ServerTab } from "./tab-server.ts";
import { ShotsTab } from "./tab-shots.ts";
import { TimelineTab } from "./tab-timeline.ts";
import { ms, rate } from "./words.ts";
import { textWidth } from "../ui/nodes.ts";

/** The bar's height, in canvas units. */
export const BAR_H = 22;
/** The interface's images from here on are the bar's: its charts, then its pictures. */
export const IMAGE_DEBUG = 1000;
/** The drawer's least height, and the HUD's least room over it. */
const DRAWER_LEAST = 180, HUD_LEAST = 400;
/** How often the bar and the drawer are laid out again, in ms, and how often the server is asked: with its tabs open, and otherwise. */
const REFRESH_MS = 250, POLL_OPEN_MS = 1000, POLL_MS = 4000;
/** The counters whose rises are events (Rises). */
const R_CORRECTIONS = 0, R_JUMPS = 1, R_FAILED = 2, R_SNAPSHOTS = 3, R_GL = 4, R_FAULTS = 5;

export class DebugBar {
  readonly app: App;
  /** The browser's part, once the shell has fetched it; null in a test without one. */
  port: DebugPort | null = null;
  readonly spans = new SpanRing();
  readonly net: NetLog;
  readonly log = new LogRing();
  /** The pictures, once there is a port to take them. */
  shots: ShotRing | null = null;
  readonly perf = new PerfRing();
  readonly events = new LagEvents();
  readonly draw = new Draw();
  readonly audio = new AudioTab(this);
  readonly tabs: Tab[];
  /** The tab shown, the drawer open, and whether the pointer is the drawer's rather than the game's. */
  tab = 0;
  open = false;
  focused = false;
  scroll = 0;
  private pageEnd = 0;
  private pageBottom = 0;
  private pageVisit = {};
  private initialScroll = 0;
  private readonly scrolled = (offset: number) => {
    if (offset !== this.scroll) { this.scroll = offset; this.touch(); }
  };

  restartPage(offset = 0): void {
    this.initialScroll = this.scroll = offset;
    this.pageVisit = {};
    this.touch();
  }
  /** CSS pixels to a canvas unit, for charts painted at their size. */
  unit = 1;
  /** The server's latest answer for an admin, the one before it, and when it came on the page's clock. */
  server: ServerState | null = null;
  serverBefore: ServerState | null = null;
  serverAt = -Infinity;
  /** The protocol's names, once the server has said them. */
  names: CodeNames | null = null;
  /**
   * The moment chosen on the timeline, on the frame's clock, or -1; the event chosen with it, if one was; and the frame the
   * Frame tab shows for it, while the span ring held one.
   */
  chosenAt = -1;
  chosenEvent: LagEvent | null = null;
  chosenSpans: SpanFrame | null = null;
  /** When the bar last began to record, on the frame's clock: a capture reaches back no further. */
  recordingFrom = Infinity;
  /** The asset request log, attached to the residency while the bar records, and the residency it is attached to. */
  requests: RequestLog | null = null;
  private requestsOf: Residency | null = null;
  /** What the last save said, for the bar; words waiting for the next frame's picture to save with. */
  saved = "";
  private saving: { words: string; local: boolean } | null = null;
  private writing = false;

  private hooked = false;
  private stopped = false;
  private lastImage = IMAGE_DEBUG - 1;
  private readonly sampler = new FrameSampler();
  /** The share of late frames lately, and the share past which the page counts as missing its frames. */
  private lateShare = 0;
  private readonly extra: FrameExtra = { build: 0, scene: 0, gpu: -1, glDraws: 0, longMs: 0, longTasks: 0, shotMs: 0, flags: 0, heap: 0 };
  private readonly rises = new Rises();
  private readonly passMs = new Float64Array(PASSES.length);
  private readonly long = new Float64Array(2);
  private readonly pageLines: PageLine[] = [];
  private readonly longFrames: LongFrame[] = [];
  private readonly span = new SpanFrame();
  private cpu: PassCpu | null = null;
  private gpuMode = 0;
  private level = 0;
  private snapshotAt = -1;
  private heapIn = 0;
  private afterShot = false;
  private faultsTold = 0;
  private serverLongTold = -1;
  private since = 0;
  private polling = false;
  private askedAt = -Infinity;
  private namesAt = -Infinity;
  private naming = false;
  private admin = false;
  private pollGeneration = 0;
  /** The frame's room under the HUD before the bar took its own, and the drawer's height this frame. */
  private inset = 0;
  private drawerH = 0;
  private madeAt = -Infinity;
  private dirty = true;
  private madeW = 0;
  private madeH = 0;
  /** What the bar's own work took, over the frames since it was last shown. */
  private cost = 0;
  private costFrames = 0;
  costMs = 0;

  constructor(app: App) {
    this.app = app;
    this.net = new NetLog({ now: () => app.nowMs }, bodyClass(app.session.registry));
    this.admin = app.session.admin;
    this.tabs = [new TimelineTab(), new FrameTab(), new NetworkTab(), new LogTab(), new ShotsTab(), new AssetsTab(), new ServerTab(), new BreachTab(), this.audio];
    void app.debugPort?.().then((port) => this.attach(port), () => {});
  }

  /** The browser's part: pictures, the GPU's clock, the page's lines. */
  attach(port: DebugPort): void {
    if (this.stopped || !this.app.ui.settings.debug) return port.stop?.(false);
    this.port = port;
    this.shots = new ShotRing(port);
    if (this.hooked) this.startPort(port);
    this.touch();
  }

  /** The browser can arrive several frames after the game's probes started. */
  private startPort(port: DebugPort): void {
    port.start?.();
    this.cpu = port.passCpu(true);
    this.gpuMode = /apple/i.test(port.page().card) ? 1 : 2;
    this.rises.rise(R_GL, port.glErrors());
  }

  /** How the GPU is timed: "passes" for a timer query per pass, "frame" for one query over the whole frame, "" while it is not timed. */
  get gpuTimed(): "" | "frame" | "passes" {
    return this.gpuMode === 1 ? "frame" : this.gpuMode === 2 ? "passes" : "";
  }

  private start(): void {
    const app = this.app;
    this.recordingFrom = app.nowMs;
    this.level = app.governor.level;
    this.hooked = true;
    app.probe = this.spans;
    app.session.tap = this.net;
    if (this.port) this.startPort(this.port);
  }

  /** Closing the drawer still records. Turning off debug ends this recording. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.audio.leave();
    this.audio.bind(null);
    this.saving = null;
    const app = this.app;
    if (app.probe === this.spans) app.probe = null;
    if (app.session.tap === this.net) app.session.tap = null;
    if (this.hooked && this.port) {
      this.port.passCpu(false);
      this.port.gpu(0, this.passMs);
    }
    this.hooked = false;
    this.gpuMode = 0;
    this.port?.stop?.(this.writing);
    this.shots?.clear();
    for (let i = IMAGE_DEBUG; i <= this.lastImage; i++) app.ui.frame.images[i] = null;
    this.watchRequests(null);
    this.open = this.focused = false;
    this.draw.begin();
  }

  /** Attaches a new request log to the residency `r` and detaches the last one's; null only detaches. */
  private watchRequests(r: Residency | null): void {
    if (this.requestsOf) this.requestsOf.log = null;
    this.requestsOf = r;
    this.requests = r ? new RequestLog(r["state"].length) : null;
    if (r) r.log = this.requests;
  }

  /** The request log of the residency `r`, or null where the bar's log is not attached to it. */
  requestLog(r: Residency): RequestLog | null {
    return r === this.requestsOf ? this.requests : null;
  }

  /** The drawer's height for a frame `f`: what leaves the HUD its least room, within a share of the screen. */
  private drawerOf(f: UiFrame): number {
    return Math.round(Math.max(DRAWER_LEAST, Math.min(f.height * 0.42, f.height - f.top - this.inset - BAR_H - HUD_LEAST)));
  }

  /** Takes the bar's room at the foot of the interface, and the drawer's while it is open, before the HUD is built. */
  reserve(f: UiFrame): void {
    this.inset = f.bottom;
    this.drawerH = this.open ? this.drawerOf(f) : 0;
    f.bottom += BAR_H + this.drawerH;
  }

  /** The image slot `slot` of the interface's table, showing `image`. Returns its index for a picture node. */
  imageOf(slot: number, image: UiImage): number {
    const images = this.app.ui.frame.images, at = IMAGE_DEBUG + slot;
    this.lastImage = Math.max(this.lastImage, at);
    if (images[at] !== image) images[at] = image;
    return at;
  }

  // ---- After each frame is drawn -------------------------------------------------------------------------------------

  /**
   * After the frame is drawn, on a canvas of `width` by `height` device pixels: a picture where one is due, the frame's
   * times and record, and what happened since the last.
   */
  drawn(p: FramePacket, ours: number, width: number, height: number, upload: number, build: number): void {
    const app = this.app;
    if (this.stopped || !app.ui.settings.debug) return this.stop();
    this.syncAdmin();
    this.audio.check();
    if (!this.hooked) return this.start();
    const port = this.port, t0 = this.spans.now(), nowMs = app.nowMs, e = this.extra;
    e.flags = this.afterShot ? FLAG_AFTER_SHOT : 0;
    this.afterShot = false;
    e.shotMs = 0;
    const shots = this.shots, save = this.saving;
    const full = save && port ? takePicture(port, FULL_WIDE, FULL_QUALITY) : null;
    if (full) {
      e.shotMs = full.ms;
      e.flags |= FLAG_SHOT;
      this.afterShot = true;
    } else if (shots && !shots.making && shots.due(nowMs, this.lateShare > BUSY_SHARE)) {
      e.shotMs = shots.take(nowMs, this.spans.rows, this.pose(p));
      e.flags |= FLAG_SHOT;
      this.afterShot = true;
    }
    // The card by pass, but whole on an Apple GPU, where a query between passes ends Metal's render pass.
    let gpu = -1;
    if (port) {
      if (port.gpu(this.gpuMode, this.passMs)) {
        gpu = 0;
        for (let i = 0; i < this.passMs.length; i++) gpu += this.passMs[i]!;
        this.spans.card(this.passMs, this.gpuMode);
      }
      port.longTasks(this.long);
      if (this.heapIn-- <= 0) {
        e.heap = port.heap();
        this.heapIn = 60;
      }
    }
    this.spans.close(app.shellMarks, this.cpu, nowMs);
    const row = this.spans.row(0);
    e.build = build;
    e.scene = row >= 0 ? this.sceneMs(row) : 0;
    e.gpu = gpu;
    e.glDraws = port ? port.glDraws() : 0;
    e.longTasks = this.long[0]!;
    e.longMs = this.long[1]!;
    this.sampler.sample(this.perf, app, p, ours, upload, e);
    this.watch(nowMs);
    // Snapshot the record after its last frame and its page errors have arrived.
    if (save && full) {
      this.saving = null;
      this.writing = true;
      const f = app.ui.frame;
      const head = captureHead(this, p, [width, height], [Math.round(f.width * f.unit), Math.round(f.height * f.unit)], this.pose(p));
      void saveCapture(this, save.words, save.local, full.picture, head).then(
        (said) => this.said(said),
        (err) => this.said(`not saved: ${err instanceof Error ? err.message : String(err)}`),
      ).finally(() => { this.writing = false; });
    }
    this.cost += this.spans.now() - t0;
    this.costFrames++;
  }

  /** Where a picture of the frame `p` is taken from: the survivor's feet, the camera and its turn, the hour, what it drew. */
  private pose(p: FramePacket): ShotPose {
    const app = this.app, own = app.session.own, cam = app.cam, r2 = (v: number): number => Math.round(v * 100) / 100;
    return {
      place: [r2(own.x), r2(own.y), r2(own.z)], camera: [r2(cam.x), r2(cam.y), r2(cam.z)], yaw: Math.round(cam.yaw * 1000) / 1000, pitch: Math.round(cam.pitch * 1000) / 1000,
      hour: Math.round(app.sky.hour * 1000) / 1000, frameMs: r2(app["interval"]), draws: p.drawCount, triangles: Math.round(p.triangles),
    };
  }

  /** The scene's build in the row, where the app timed it. */
  private sceneMs(row: number): number {
    const slot = this.sceneSlot >= 0 ? this.sceneSlot : (this.sceneSlot = this.spans.names.indexOf("build"));
    return slot < 0 ? 0 : this.spans.ms[row * MOST_SLOTS + slot]!;
  }

  private sceneSlot = -1;

  /** What happened this frame that is worth a line or an event: late frames, counters that rose, the page's lines, the server. */
  private watch(nowMs: number): void {
    const app = this.app, s = app.session, st = s.stats, ev = this.events, perf = this.perf;
    const k = perf.row(0), interval = k >= 0 ? perf.cells[k * CELLS + C.interval]! : 0;
    const facts = this.facts;
    facts.at = nowMs;
    facts.interval = interval;
    facts.target = perf.target;
    facts.upload = k >= 0 ? perf.cells[k * CELLS + C.upload]! : 0;
    facts.frame = this.spans.rows - 2;
    // A picture taken after this draw can only have slowed the next interval.
    facts.shot = (this.extra.flags & FLAG_AFTER_SHOT) !== 0;
    // The share of late frames among the last sixty or so, which says whether a picture would cost a frame (shots.ts).
    if (interval > 0) this.lateShare += ((interval > LATE * perf.target ? 1 : 0) - this.lateShare) / 60;
    const made = ev.frame(facts, this.cause, this.causeSlot);
    if (made) {
      // The frame the long interval followed is the one before this.
      const spans = made.spans ?? (made.spans = new Float32Array(MOST_SLOTS * 2));
      const row = this.spans.row(1);
      if (row >= 0) for (let slot = 0; slot < MOST_SLOTS; slot++) {
        spans[slot] = this.spans.start[row * MOST_SLOTS + slot]!;
        spans[MOST_SLOTS + slot] = this.spans.ms[row * MOST_SLOTS + slot]!;
      }
      this.shots?.ask("event");
    }
    let n = this.rises.rise(R_CORRECTIONS, st.corrections);
    if (n > 0) ev.note(nowMs, EV_CORRECTION, n, "the server moved the body the page had predicted");
    n = this.rises.rise(R_JUMPS, st.clockJumps);
    if (n > 0) ev.note(nowMs, EV_JUMP, n, "the input clock jumped");
    if (this.rises.rise(R_SNAPSHOTS, st.snapshots) > 0) {
      if (this.snapshotAt >= 0 && nowMs - this.snapshotAt > GAP_MS) ev.note(nowMs, EV_GAP, nowMs - this.snapshotAt, "no snapshot came for a while");
      this.snapshotAt = nowMs;
    }
    const r = app.scene?.assets.residency ?? null;
    // The request log stays attached while the bar records. A new scene's residency gets a new log.
    if (r !== this.requestsOf) this.watchRequests(r);
    if (r && (n = this.rises.rise(R_FAILED, r.stats.failed + r.stats.dead)) > 0) ev.note(nowMs, EV_ASSET, n, `${r.stats.lastStatus ? `HTTP ${r.stats.lastStatus}` : "no answer"}`);
    const g = app.governor;
    if (g.level !== this.level) {
      const word = g.level > this.level ? "down" : "up";
      ev.note(nowMs, EV_GOVERNOR, g.level, `stepped ${word} to ${g.level}${g.level > 0 ? `: ${g.name}` : ""}`);
      this.line(SOURCE_GAME, LEVEL_INFO, `governor stepped ${word} to level ${g.level}${g.level > 0 ? ` (${g.name})` : ""}`);
      this.level = g.level;
    }
    const port = this.port;
    if (port) {
      port.longFrames(this.longFrames);
      if (this.long[0]! > 0) ev.note(nowMs, EV_TASK, this.long[1]!, this.longCause());
      this.longFrames.length = 0;
      if ((n = this.rises.rise(R_GL, port.glErrors())) > 0) {
        const text = `${n} WebGL ${n === 1 ? "error" : "errors"}`;
        this.line(SOURCE_GAME, LEVEL_ERROR, text);
        ev.note(nowMs, EV_ERROR, n, text);
      }
      port.lines(this.pageLines);
      for (const line of this.pageLines) {
        this.log.add(port.origin + line.at, SOURCE_PAGE, line.level, line.text);
        if (line.level >= LEVEL_ERROR) ev.note(line.at, EV_ERROR, 1, line.text.slice(0, 160));
      }
      this.pageLines.length = 0;
    }
    if (app.faults.size > this.faultsTold) {
      let i = 0;
      for (const [name, text] of app.faults) if (i++ >= this.faultsTold) this.line(SOURCE_GAME, LEVEL_ERROR, `the frame's part "${name}" threw: ${text}`);
      this.faultsTold = app.faults.size;
    }
    if ((n = this.rises.rise(R_FAULTS, s.stats.undecodable)) > 0) this.line(SOURCE_GAME, LEVEL_WARN, `${n} snapshot${n === 1 ? "" : "s"} could not be read`);
    this.poll(nowMs);
  }

  /** What the browser said of its long frames since the last, as an event's cause. */
  private longCause(): string {
    const out = this.longFrames;
    let worst: LongFrame | null = null;
    for (const f of out) if (!worst || f.ms > worst.ms) worst = f;
    return worst ? `script ${ms(worst.script)}, layout ${ms(worst.layout)}${worst.source ? ` (${worst.source})` : ""}` : "the main thread was busy";
  }

  /** A line of the game's own, now. */
  line(source: number, level: number, text: string): void {
    this.log.add((this.port?.origin ?? 0) + this.app.nowMs, source, level, text);
  }

  /**
   * Finds the cause of the frame before the latest, into `found`: the slot that took most ms by itself and those ms, then
   * the page's ms and the interval. The slot is CAUSE_OUTSIDE where the page's code took under half the interval.
   */
  private findCause(): void {
    const out = this.found, row = this.spans.row(1);
    out[0] = CAUSE_NONE;
    out[1] = out[2] = out[3] = 0;
    if (row < 0) return;
    const f = this.spans.read(row, this.span), names = this.spans.names, parents = this.spans.parents;
    const own = this.selfMs;
    own.fill(0);
    for (let s = 0; s < names.length; s++) if (!Number.isNaN(f.start[s]!)) own[s]! += f.ms[s]!;
    for (let s = 0; s < names.length; s++) if (!Number.isNaN(f.start[s]!) && parents[s]! >= 0) own[parents[s]!]! -= f.ms[s]!;
    let best = -1;
    for (let s = 0; s < names.length; s++) if (parents[s]! >= 0 && this.spans.lane(s) === LANE_FRAME && (best < 0 || own[s]! > own[best]!)) best = s;
    if (best < 0) return;
    const frame = f.ms[LANE_FRAME]!, perf = this.perf, k = perf.row(0), interval = k >= 0 ? perf.cells[k * CELLS + C.interval]! : 0;
    // Most of the time between frames outside the page's own code: the card or the browser held it.
    const outside = interval > 0 && frame < interval * 0.5;
    out[0] = outside ? CAUSE_OUTSIDE : best;
    out[1] = outside ? interval - frame : own[best]!;
    out[2] = frame;
    out[3] = interval;
  }

  /** A lag event's cause in words: the slot that took most of the frame by itself, with its path. */
  readonly cause = (): string => {
    this.findCause();
    const found = this.found, slot = found[0]!;
    if (slot === CAUSE_NONE) return "";
    return slot === CAUSE_OUTSIDE ? `outside the page's code: it took ${ms(found[2]!)} of ${ms(found[3]!)}` : `${this.pathOf(slot)} ${ms(found[1]!)}`;
  };

  /** The same cause as numbers, for an event's count by cause (events.ts CauseSlot). It makes nothing. */
  readonly causeSlot = (out: Float64Array): void => {
    this.findCause();
    out[0] = this.found[0]!;
    out[1] = this.found[1]!;
  };

  /** A cause's name: a slot's path, or what a CAUSE_ stands for. */
  readonly causeName = (cause: number): string => (cause >= 0 ? this.pathOf(cause) : cause === CAUSE_OUTSIDE ? "outside the page's code" : cause === CAUSE_OTHER ? "other causes" : "unknown");

  private readonly found = new Float64Array(4);
  private readonly facts: FrameFacts = { at: 0, interval: 0, target: 0, upload: 0, frame: 0, shot: false };
  private readonly selfMs = new Float64Array(MOST_SLOTS);
  private readonly netRates = new Float64Array(4);

  /** A slot's name with its parents', from the frame down: "app › build › draw › near store". */
  pathOf(slot: number): string {
    const parts: string[] = [];
    for (let s = slot; s >= 0 && this.spans.parents[s]! >= 0; s = this.spans.parents[s]!) parts.unshift(this.spans.names[s]!);
    return parts.join(" › ");
  }

  // ---- The server ----------------------------------------------------------------------------------------------------

  /** The session's voice token, as the server's routes take it. */
  token(): string {
    const v = this.app.session.voice;
    return `${v.slot}:${Array.from(v.token, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }

  /** Drop the old session's private data before replaying a cached drawer or saving a frame. */
  private syncAdmin(): void {
    const admin = this.app.session.admin;
    if (admin === this.admin) return;
    this.admin = admin;
    this.touch();
    if (admin) return;
    this.audio.leave();
    this.pollGeneration++;
    this.polling = false;
    this.askedAt = this.serverAt = -Infinity;
    this.server = this.serverBefore = null;
    this.since = 0;
    this.serverLongTold = -1;
    this.log.dropServer();
    const ev = this.events;
    for (let i = ev.list.length - 1; i >= 0; i--) if (ev.list[i]!.kind === EV_TICK) {
      if (i >= ev.list.length - ev.fresh) ev.fresh--;
      ev.list.splice(i, 1);
    }
    if (this.chosenEvent?.kind === EV_TICK) this.choose(-1, null);
    if (this.tabs[this.tab] instanceof ServerTab) {
      this.tab = 0;
      this.restartPage();
    }
  }

  /** Retry missing protocol names at the slower polling rate. */
  private poll(nowMs: number): void {
    const port = this.port;
    if (!port) return;
    if (!this.names && !this.naming && nowMs - this.namesAt >= POLL_MS) {
      this.namesAt = nowMs;
      void this.fetchNames(port);
    }
    const shown = this.tabs[this.tab], decide = this.open && shown instanceof ServerTab;
    const wanted = this.open && (shown instanceof ServerTab || shown instanceof LogTab) ? POLL_OPEN_MS : POLL_MS;
    if (!this.admin || this.polling || nowMs - this.askedAt < wanted) return;
    this.askedAt = nowMs;
    void this.fetchServer(port, decide);
  }

  private async fetchNames(port: DebugPort): Promise<void> {
    this.naming = true;
    try {
      const a = await port.get("__debug");
      if (this.stopped || !this.app.ui.settings.debug || a.status !== 200) return;
      const { names } = JSON.parse(a.text) as { names: CodeNames };
      if (!names || !CODE_FAMILIES.every((k) => names[k] && typeof names[k] === "object")) return;
      this.net.setNames(this.names = names);
      this.touch();
    } catch {
      // A failed or malformed answer leaves the names due for another try.
    } finally {
      this.naming = false;
    }
  }

  private async fetchServer(port: DebugPort, decide: boolean): Promise<void> {
    const generation = this.pollGeneration, token = this.token();
    const fields: [string, string][] = [["token", token], ["since", String(this.since)]];
    if (decide) fields.push(["decide", "1"]);
    this.polling = true;
    try {
      const a = await port.post("__debug", fields, []);
      if (a.status === 200 && generation === this.pollGeneration && token === this.token()) this.answer(JSON.parse(a.text) as DebugAnswer);
    } catch {
      // The next poll can recover.
    } finally {
      if (generation === this.pollGeneration) this.polling = false;
    }
  }

  /** The server's answer: its new lines into the log, its long ticks as events, its state for the Server tab. */
  answer(a: DebugAnswer): void {
    if (this.stopped || !this.app.ui.settings.debug || !this.app.session.admin) return;
    if (!Array.isArray(a.lines) || !Array.isArray(a.server?.long) || !Number.isFinite(a.next)) return;
    for (const line of a.lines) this.log.add(line.at, SOURCE_SERVER, line.level, line.text, line.tick);
    this.since = a.next;
    this.serverBefore = this.server;
    this.server = a.server;
    this.serverAt = this.app.nowMs;
    const origin = this.port?.origin ?? 0;
    for (const t of a.server.long) {
      if (t.tick <= this.serverLongTold) continue;
      this.serverLongTold = t.tick;
      this.events.note(t.at - origin, EV_TICK, t.ms, `tick ${t.tick}, ${t.whose}: ${t.text}`);
    }
  }

  // ---- The interface ---------------------------------------------------------------------------------------------------

  /**
   * Chooses the moment `at` on the frame's clock (-1 lets it go), with the event `event` or none. The Frame tab shows the
   * event's frame, or the slowest frame of the second about `at` while the span ring holds it; a save names the moment
   * and the picture nearest it.
   */
  choose(at: number, event: LagEvent | null): void {
    at = event?.worstAt ?? at;
    this.chosenAt = at;
    this.chosenEvent = event;
    this.dirty = true;
    if (at < 0) return void (this.chosenSpans = null);
    const f = (this.chosenSpans ??= new SpanFrame()), spans = this.spans;
    if (event?.spans) {
      for (let s = 0; s < MOST_SLOTS; s++) {
        f.start[s] = event.spans[s]!;
        f.ms[s] = event.spans[MOST_SLOTS + s]!;
      }
      f.at = event.at;
      f.frames = 1;
      return;
    }
    // The slowest frame of the second about `at`, while the ring still holds it.
    let best = -1;
    for (let back = 0; ; back++) {
      const row = spans.row(back);
      if (row < 0 || spans.when[row]! < at - 500) break;
      if (spans.when[row]! < at + 500 && (best < 0 || spans.ms[row * MOST_SLOTS + LANE_FRAME]! > spans.ms[best * MOST_SLOTS + LANE_FRAME]!)) best = row;
    }
    if (best < 0) this.chosenSpans = null;
    else spans.read(best, f);
  }

  /** The pointer is the drawer's, not the game's. */
  get holdsPointer(): boolean {
    return this.open && this.focused && this.app.ui.settings.debug;
  }

  toggle(): void {
    if (this.open) this.close();
    else this.show(this.tab);
  }

  show(tab: number): void {
    if (this.tabs[this.tab] === this.audio) this.audio.leave();
    this.restartPage();
    this.tab = Math.max(0, Math.min(this.tabs.length - 1, tab));
    this.open = this.focused = true;
    this.dirty = true;
  }

  close(): void {
    this.audio.leave();
    this.open = this.focused = false;
    this.dirty = true;
  }

  /** Escape with the pointer locked to the game: an open drawer takes the pointer instead of the menu opening. */
  escaped(): boolean {
    if (!this.open || this.focused) return false;
    this.focused = true;
    this.restartPage();
    return true;
  }

  /** Tapping outside dismisses the focused drawer and leaves the diagnostic strip available. */
  clickWorld(): void {
    if (this.holdsPointer) this.close();
  }

  wheel(dy: number): boolean {
    if (!this.holdsPointer) return false;
    const taken = this.tabs[this.tab]!.wheel?.(this, dy) ?? false;
    if (taken) this.dirty = true;
    return taken;
  }

  /** A pointer event on the interface. True where it was on the bar or the drawer, which takes it. */
  pointer(kind: number, key: number, x: number, y: number, button: number): boolean {
    const box = this.draw.boxOf(key);
    if (!box || key < KEY_DEBUG) return false;
    const hit = this.draw.hit(key);
    if (kind === 2) {
      if (this.open && this.tabs[this.tab]!.hover?.(this, { act: hit ? hit[0] : 0, arg: hit ? hit[1] : 0, fx: (x - box.x) / box.w, fy: (y - box.y) / box.h })) this.dirty = true;
      return true;
    }
    if (kind !== 0 || button !== 0) return true;
    if (this.open && !this.focused) { this.focused = true; this.restartPage(); }
    if (!hit) return true;
    const [act, arg] = hit;
    this.dirty = true;
    if (act === ACT_TAB) {
      if (this.open && this.tab === arg) this.close();
      else this.show(arg);
    } else if (act === ACT_PLAY) {
      this.audio.leave();
      this.focused = false;
      this.restartPage();
    } else if (act === ACT_OPEN) this.toggle();
    else if (act === ACT_SAVE) this.save("");
    else if (act === ACT_ZIP) this.save("", true);
    else if (act >= TAB_ACT) this.tabs[this.tab]!.press?.(this, { act, arg, fx: (x - box.x) / box.w, fy: (y - box.y) / box.h });
    return true;
  }

  /** Something the drawer shows changed: it is laid out again this frame. */
  touch(): void {
    this.dirty = true;
  }

  /** Builds the bar, and the drawer while it is open, over the interface. */
  build(f: UiFrame): void {
    this.syncAdmin();
    const ui = this.app.ui;
    if (ui.debugAsked) {
      ui.debugAsked = false;
      this.show(this.tab);
    }
    this.unit = f.unit;
    const nowMs = this.app.nowMs;
    if (this.dirty || nowMs - this.madeAt >= REFRESH_MS || f.width !== this.madeW || f.height !== this.madeH) this.lay(f, nowMs);
    const t0 = this.spans.now(), start = f.count;
    this.draw.play(f);
    if (this.holdsPointer) {
      const tab = this.tabs[this.tab]!;
      f.diagnosticPage = {
        id: tab.page ?? "debug-" + tab.name.toLowerCase(), label: "Diagnostics · " + tab.name,
        start, end: start + this.pageEnd, bottom: this.pageBottom, clearance: this.inset + BAR_H, visit: this.pageVisit,
        scrollRequest: this.initialScroll, onScroll: tab.page ? this.scrolled : undefined,
      };
    }
    this.cost += this.spans.now() - t0;
  }

  private lay(f: UiFrame, nowMs: number): void {
    const t0 = this.spans.now(), d = this.draw;
    this.dirty = false;
    this.madeAt = nowMs;
    this.madeW = f.width;
    this.madeH = f.height;
    this.costMs = this.costFrames > 0 ? this.cost / this.costFrames : 0;
    this.cost = this.costFrames = 0;
    d.begin();
    const left = 0, width = f.width, barY = f.height - this.inset - BAR_H;
    if (this.open) {
      const h = this.drawerH || this.drawerOf(f), top = barY - h;
      d.box(left, top, width, h, D_DRAWER, -1, 1, ACT_DRAWER);
      d.box(left, top, width, 1, D_DRAWER, FILL_RULE);
      const tab=this.tabs[this.tab]!;
      tab.lay(this, d, left + f.left + 14, top + 10, width - f.left - f.right - 28, h - 16, nowMs);
      this.pageEnd=d.count;
      this.pageBottom = tab.page ? Math.max(barY, d.bottom+6) : barY;
      if (tab.page && this.holdsPointer) d.heightOfFirst(this.pageBottom-top);
    }
    this.layBar(f, barY);
    this.cost += this.spans.now() - t0;
  }

  /** The strip holds the tabs, frame readings and capture actions. */
  private layBar(f: UiFrame, y: number): void {
    const d = this.draw, admin = this.app.session.admin;
    d.box(0, y, f.width, BAR_H, D_BAR, -1, 1, ACT_DRAWER);
    let x = f.left + 8;
    d.button(x, y + 2, 22, BAR_H - 4, this.open ? D_TAB_ON : D_TAB, this.open ? "▾" : "▴", ACT_OPEN, 0, this.open ? "Close the drawer (Shift+F3)" : "Open the drawer (Shift+F3)");
    x += 26;
    let right = f.width - f.right - 6;
    if (admin) {
      d.button(right - 54, y + 2, 54, BAR_H - 4, D_TAB, "Upload", ACT_SAVE, 0, "Save a capture on the server (F8)");
      right -= 58;
    }
    d.button(right - 48, y + 2, 48, BAR_H - 4, D_TAB, "ZIP", ACT_ZIP, 0, "Download a debug ZIP");
    right -= 52;
    if (this.holdsPointer) {
      d.button(right - 42, y + 2, 42, BAR_H - 4, D_TAB, "Play", ACT_PLAY, 0, "Return control to the world");
      right -= 46;
    }
    const tabs = this.tabs.flatMap((tab, i) => {
      if (tab.shown && !tab.shown(this)) return [];
      const badge = tab.badge?.(this) ?? "";
      const width = Math.ceil(textWidth(tab.name, D_TAB)) + 18 + (badge ? Math.ceil(textWidth(badge, D_BADGE)) + 10 : 0);
      return [{ tab, i, badge, width }];
    });
    if (tabs.reduce((sum, t) => sum + t.width + 2, 0) > right - x) {
      const selected = Math.max(0, tabs.findIndex((t) => t.i === this.tab));
      const current = tabs[selected]!, prev = tabs[(selected + tabs.length - 1) % tabs.length]!, next = tabs[(selected + 1) % tabs.length]!;
      d.button(x, y + 2, 24, BAR_H - 4, D_TAB, "‹", ACT_TAB, prev.i, prev.tab.name);
      d.button(x + 26, y + 2, 90, BAR_H - 4, this.open ? D_TAB_ON : D_TAB, current.tab.name, ACT_TAB, current.i, current.tab.name);
      d.button(x + 118, y + 2, 24, BAR_H - 4, D_TAB, "›", ACT_TAB, next.i, next.tab.name);
      x += 146;
    } else {
      for (const { tab, i, badge, width } of tabs) {
        d.button(x, y + 2, width, BAR_H - 4, this.open && this.tab === i ? D_TAB_ON : D_TAB, badge ? `${tab.name}   ` : tab.name, ACT_TAB, i, tab.name);
        if (badge) {
          const bw = Math.ceil(textWidth(badge, D_BADGE)) + 8;
          d.text(x + width - bw - 5, y + 4, bw, D_BADGE, badge);
        }
        x += width + 2;
      }
    }
    // As many numbers as there is room for, the least needed left out first, set from the right in their order.
    const stats = this.stats(), wide = stats.map(([text, style]) => Math.ceil(textWidth(text, style)) + 4);
    const room = right - x - 12;
    let total = wide.reduce((a, b) => a + b + 14, 0);
    const kept = stats.map(() => true);
    for (let p = 6; p >= 0 && total > room; p--) for (let i = stats.length - 1; i >= 0 && total > room; i--) if (kept[i] && stats[i]![2] === p) {
      kept[i] = false;
      total -= wide[i]! + 14;
    }
    for (let i = stats.length - 1; i >= 0; i--) {
      if (!kept[i]) continue;
      d.text(right - wide[i]!, y + 4, wide[i]!, stats[i]![1], stats[i]![0]);
      right -= wide[i]! + 14;
    }
  }

  /**
   * The bar's numbers in the order they stand, left to right, each with its style and how much it matters (0 most): the
   * rate against the display, the frame's time, late frames, errors, the ping, the socket, the card, the server's tick,
   * what the bar costs, and what a save came to.
   */
  private stats(): [string, number, number][] {
    const out: [string, number, number][] = [], app = this.app, perf = this.perf, s = app.session;
    // The last five seconds: frames late against the display, and the rate against it.
    const now = app.nowMs, k0 = perf.row(0);
    let late = 0, frames = 0, sum = 0;
    for (let back = 0; ; back++) {
      const k = perf.row(back);
      if (k < 0 || now - perf.at[k]! > 5000) break;
      const v = perf.cells[k * CELLS + C.interval]!;
      if (v <= 0) continue;
      frames++;
      sum += v;
      if (v > 1.25 * perf.target) late++;
    }
    const fps = frames > 0 && sum > 0 ? Math.round((frames * 1000) / sum) : 0;
    out.push([`${fps} fps of ${Math.round(1000 / perf.target)}`, late > frames * 0.05 ? D_WARN : D_GOOD, 0]);
    const row = this.spans.row(0), frameMs = row >= 0 ? this.spans.ms[row * MOST_SLOTS + LANE_FRAME]! : 0;
    const gpu = k0 >= 0 ? perf.cells[k0 * CELLS + C.gpu]! : -1;
    out.push([`page ${ms(frameMs)}${gpu >= 0 ? ` · card ${ms(gpu)}` : ""}`, D_NUM, 1]);
    out.push([`${late} late`, late > 0 ? D_WARN : D_NUM_DIM, 2]);
    const errors = this.log.since(1 << SOURCE_PAGE | 1 << SOURCE_GAME | 1 << SOURCE_SERVER, LEVEL_ERROR);
    if (errors > 0) out.push([`${errors} error${errors === 1 ? "" : "s"}`, D_BAD, 0]);
    out.push([`ping ${Math.round((s.stats.rttTicks * 1000) / 30)} ms`, D_NUM_DIM, 3]);
    this.net.rates(this.netRates, 1);
    out.push([`in ${rate(this.netRates[0]!)} · out ${rate(this.netRates[1]!)}`, D_NUM_DIM, 4]);
    const r = app.scene?.assets.residency;
    if (r) out.push([`card ${Math.round(r.ledger / 1048576)} of ${Math.round(r.budget / 1048576)} MB`, r.ledger > r.budget ? D_WARN : D_NUM_DIM, 5]);
    const server = this.server;
    if (server && s.admin) {
      const p50 = server.ticks.seconds.p50, worst = server.ticks.seconds.worst, last = p50.length - 1;
      if (last >= 0) out.push([`tick ${ms(p50[last]!)} · worst ${ms(worst[last]!)}`, worst[last]! > 33.3 ? D_WARN : D_NUM_DIM, 3]);
    }
    out.push([`bar ${ms(this.costMs)}`, D_FAINT, 6]);
    if (this.saved) out.push([this.saved, this.saved.startsWith("not") ? D_WARN : D_GOOD, 1]);
    return out;
  }

  // ---- Saving ----------------------------------------------------------------------------------------------------------

  /** The next frame finishes the capture for a local ZIP or an admin's upload. */
  save(words: string, local = !this.app.session.admin): string {
    if (this.stopped || !this.app.ui.settings.debug) return "the debug bar is off";
    if (!this.port) return this.said("not saved: the browser's part of the bar has not come");
    if (!local && !this.app.session.admin) return this.said("not saved: saving is an admin's, type enablecheats first");
    if (this.saving || this.writing) return "a save is on its way";
    this.saving = { words, local };
    this.saved = "saving…";
    this.dirty = true;
    const held = Math.max(0, Math.min(CAPTURE_MS, this.app.nowMs - this.recordingFrom));
    return held >= CAPTURE_MS ? "saving the last three minutes" : `saving the ${Math.round(held / 1000)} s since the bar was turned on`;
  }

  /** What a save came to: on the bar, and in the log and the chat. */
  private said(text: string): string {
    this.saved = text;
    this.dirty = true;
    this.line(SOURCE_GAME, text.startsWith("not") ? LEVEL_WARN : LEVEL_INFO, text);
    this.app.ui.chat.print(TEXT_NOTICE, `Debug bar: ${text}.`, this.app.session.serverTick);
    return text;
  }
}
