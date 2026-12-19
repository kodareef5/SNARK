// The server accepts or refuses each order before this screen leaves the field.

import { TICK_RATE } from "../../../shared/coords.ts";
import { EE_DEFAULTS, EE_OP_ORDER, EE_OP_CALL, EE_OP_DISMISS, EE_OP_STOP, type CareMode, type EePad, type EeSwitch } from "../../../shared/net/ee.ts";
import { CMD_EE, EE_END_ARRIVED, RESULT_OK, TEXT_NOTICE } from "../../../shared/net/protocol.ts";
import { eeChart, eePlaces } from "../../../shared/world/ee-places.ts";
import { eeNews } from "../hud/ee-late.ts";
import { PIN_TINT, PIN_WORDS, type PinView } from "../pins.ts";
import type { ClientSession } from "../session.ts";
import { expeditions, row, workMenu, type WorkPage, type Choice, type Section } from "./ee-work.ts";
import { EE_ROW_STOP, EeBase, KEY_EE_SCREEN } from "./ee-base.ts";
import { K_PANEL, fitText, textWidth, wrapText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { panelClearance } from "./panel-page.ts";
import type { ScreenCtx } from "./screen.ts";
import { STYLES, S_HUD_COUNT, S_HUD_HIT, S_MARK_SELF, S_MENU_NOTE, S_MENU_WARN } from "./style.ts";

export { EE_ROW_STOP, KEY_EE_SCREEN };
export const KEY_EE_TITLE = KEY_EE_SCREEN + 1, KEY_EE_CLOSE = KEY_EE_SCREEN + 2, KEY_EE_SAYS = KEY_EE_SCREEN + 3;
export const KEY_EE_BODY = KEY_EE_SCREEN + 5, KEY_EE_HINT = KEY_EE_SCREEN + 6;
const KEY_EE_ICON = KEY_EE_SCREEN + 7;
// Each row owns a button, a note at +20 and a pin colour at +40.
export const KEY_EE_ROW = KEY_EE_SCREEN + 10, KEY_EE_PLACE = KEY_EE_SCREEN + 100;
export const KEY_EE_BACK = KEY_EE_SCREEN + 200;
export const EE_ROW_MANUAL = 5;
export const EE_ROW_GATHER = 0, EE_ROW_MAKE = 1, EE_ROW_BUILD = 2, EE_ROW_STORE = 3, EE_ROW_GO = 4;
export const EE_SAID_TICKS = 6 * TICK_RATE;
const LABELS: Record<EeSwitch, string> = {
  inventory: "Use pack supplies", stores: "Use tribe stores", berries: "Forage for berries", hunt: "Hunt for supplies",
  gather: "Gather resources", stock: "Stock storage", tools: "Make tools", mend: "Mend tools and gear", process: "Process materials", drops: "Short drop hunts", collect: "Collect new cars",
  build: "Build a home", expand: "Expand home", upgrade: "Upgrade materials", repair: "Repair home",
  suit: "Tek suit flight", car: "Tribe cars", ride: "Ground tames", fly: "Flying tames", teleport: "Use trusted pads",
};
const NEED: Record<CareMode, string> = { auto: "As needed", critical: "When critical", off: "Off" };
const NO_WORDS = "Sir. EE cannot do that now";
const WIDE = 408, PITCH = 48, ROW = 46, HEAD = 102;

// A screen gains these fields after the stand-in has already been constructed.
class Orders {
  asked = 0;
  mark = 0;
  shuts = false;
  said = "";
  saidAt = 0;
  owed = false;
  first = 0;
  pages: WorkPage[] = [];
  hoverRows: number[] = [];
  per = 6;
}

const kept = new WeakMap<EeBase, Orders>();

function moreOf(screen: EeBase): Orders {
  let m = kept.get(screen);
  if (!m) kept.set(screen, (m = new Orders()));
  return m;
}

const metres = (d: number): string => (d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`);
const ago = (seconds: number): string => (seconds < 60 ? `${Math.floor(seconds)} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`);
const stored = (count: number): string => `${count.toLocaleString("en-US")} stored`;

export function eeDoing(s: ClientSession, touch: boolean): [string, string] {
  const told = s.ee, bits = told?.bits ?? 0, { job, work, pilot } = eeNews(told);
  const over = touch ? "Move or tap Stop to take over" : "Press WASD or Space to take over";
  if (pilot?.active) return [told?.doing || work?.note || "Checking supplies", work?.approval ? "Review engrams to unlock more work" : over];
  if ((bits & 2) !== 0) {
    const words = told!.doing;
    if (work?.queue[0]?.includes("/")) return [words, work.queue[0]];
    if (job?.runs) return [words, `${stored(job.stored)} · ${over}`];
    return [words === "" ? "Sir. EE is in control" : words.startsWith("To ") ? `Leading you to ${words.slice(3)}` : words, over];
  }
  const since = told ? Math.max(0, (s.tickClock - told.at) / TICK_RATE) : 0;
  if (work?.approval) return [work.approval, "Choose Review engrams to continue."];
  if ((bits >> 2) === EE_END_ARRIVED && since < 10) return [work?.note || "You’ve arrived", "You’re in control"];
  if (work?.note && !work.queue.length) return [work.note, "You’re in control"];
  if (work?.queue.length && work.note) return [work.note, "Resume · " + work.queue[0]];
  if (told?.why && job?.why !== told.why) return [`Stopped ${ago(since)} ago · ${told.why}`, "You’re in control"];
  if (job && !job.runs) return [`Stopped ${ago(job.ago + since)} ago · ${job.why}`, `${job.trips} ${job.trips === 1 ? "trip" : "trips"}, ${stored(job.stored)}`];
  return [(bits & 1) !== 0 ? "At your service" : "Set permissions or choose a manual order", over];
}

const lines: string[] = [];
type MenuRow = Choice & { slot?: number };

function indexFor(rows: MenuRow[], slot: number): number {
  return rows.findIndex((r, i) => (r.slot ?? i) === slot);
}

export class EeScreen extends EeBase {
  override close(): void {
    super.close();
    kept.delete(this);
  }

  private send(s: ClientSession, op: number, shuts = false, request = ""): void {
    const m = moreOf(this);
    // One tap can start a run. Repeated taps must not restart it while the answer is in flight.
    if (m.asked && op !== EE_OP_STOP) return;
    m.asked = s.command(CMD_EE, (w) => {
      w.bits(op, 4);
      if (op === EE_OP_ORDER) w.string(request);
    });
    m.mark = s.logVersion;
    m.shuts = shuts;
    m.said = m.asked ? "" : "Order not sent. Check your connection.";
    m.saidAt = s.tickClock;
    m.owed = false;
  }

  result(seq: number, code: number, c: ScreenCtx): void {
    const m = kept.get(this);
    if (!m || !seq || seq !== m.asked) return;
    m.asked = 0;
    if (code === RESULT_OK) {
      if (m.shuts) this.close();
      return;
    }
    m.said = NO_WORDS;
    m.saidAt = c.session?.tickClock ?? 0;
    m.owed = true;
    c.hear("error");
  }

  private push(page: WorkPage): void {
    const m = moreOf(this), parent = m.pages.at(-1);
    if (parent) {
      parent.row = this.row;
      parent.page = this.list;
    } else m.first = this.row;
    m.pages.push(page);
    m.said = "";
    m.owed = false;
    this.list = this.row = 0;
  }

  private back(): void {
    const m = moreOf(this);
    m.pages.pop();
    const parent = m.pages.at(-1);
    this.list = parent?.page ?? -1;
    this.row = parent?.row ?? m.first;
    m.said = "";
    m.owed = false;
  }

  private turn(by: number): void {
    const m = moreOf(this), n = m.pages.at(-1)?.choices.length ?? 0;
    const page = Math.max(0, Math.min(Math.ceil(n / m.per) - 1, this.list + by));
    if (page === this.list) return;
    this.list = page;
    this.row = 0;
  }

  private travel(c: ScreenCtx, s: ClientSession, send: (text: string) => void): void {
    const far = (p: Pick<PinView, "x" | "z">) => Math.hypot(p.x - s.own.x, p.z - s.own.z);
    const go = (where: string) => send((c.settings.eeWalk ? "walk " : "go ") + where);
    const home = eeNews(s.ee).home, choices: Choice[] = [];
    const landmarks = s.world ? [...eePlaces(s.world), ...eeChart(s.world, s.chartPlaces).sort((a, b) => far(a) - far(b))] : [];
    for (const place of landmarks) {
      choices.push(row(place.label, metres(far(place)), () => {
        const foot = row("Walk", "Stay on foot", () => send("walk " + place.key));
        const auto = row("Automatic", "Use allowed transport", () => send("go " + place.key));
        this.push({
          title: place.label.length > 19 ? "Choose travel mode" : place.label,
          lines: [place.label + " · " + metres(far(place)), place.shore ? "Stop on dry land near the ship." : "Sir. EE checks the route as you go."],
          choices: c.settings.eeWalk ? [foot, auto] : [auto, foot],
        });
      }, true, place.tint));
    }
    // A removed pin keeps its digit until the next visit.
    for (const p of [...s.pins].sort((a, b) => far(a) - far(b) || a.id - b.id)) {
      const kind = PIN_WORDS[p.kind] ?? "Pin";
      const pin = row(p.label || `${kind} pin`, "", () => go("#" + p.id), true, PIN_TINT[p.kind] ?? -1);
      choices.push({
        ...pin,
        get on() { return s.pins.some(q => q.id === p.id); },
        get note() { return this.on ? (p.label ? kind + " · " : "") + metres(far(p)) : "Pin removed"; },
      });
    }
    this.push({
      title: "Take me to…",
      lines: [c.settings.eeWalk ? "Walk to your destination" : "Use allowed transport or walk", "He finds food and water and avoids danger."],
      above: home ? row("Home", metres(far(home)), () => go("home")) : undefined,
      below: row("Where I look", "Within 300 m", () => go("look")),
      choices,
    });
  }

  private jobs(c: ScreenCtx, s: ClientSession, append = false): Choice[] {
    const send = (text: string) => this.send(s, EE_OP_ORDER, true, (append ? "then " : "") + text);
    const menu = (section: Section) => {
      if (c.registry) workMenu(s, c.registry, section, page => this.push(page), send, append ? undefined : interior => this.packup(s, interior));
    };
    const home = eeNews(s.ee).home, pins = s.pins.length;
    const places = s.world?.tideEyes?.length ? "Obelisks · Places · Pins" : s.chartPlaces?.length ? "Places · Pins · Where I look"
      : pins ? `${pins} ${pins === 1 ? "pin" : "pins"} · ${home ? "Home · " : ""}Where I look` : home ? "Home or where I look" : "Where I look";
    return [
      row("Gather…", "Everything or one resource", () => menu("gather")),
      row("Make…", "Tools · Recipes", () => menu("make")),
      row("Build…", "Home · Plans · Repair", () => menu("build")),
      row("Store…", "Empty pack · Sort · Stock", () => menu("store")),
      row("Take me to…", places, () => this.travel(c, s, send)),
    ];
  }

  private packup(s: ClientSession, interior: boolean): void {
    const command = interior ? "interior" : "packup";
    const title = interior ? "Clear interior" : "Pack up base";
    const m = moreOf(this);
    if (m.asked) return;
    const latest = () => eeNews(s.ee).pilot?.packup;
    const previous = latest()?.token;
    const cancel = row("Cancel", "Keep this base", () => this.back());
    const page: WorkPage = { title: title + "?", lines: ["Checking the nearby base…", "Review before removing anything."], choices: [cancel] };
    const stop = (reason: string) => {
      page.lines = [reason, "Open " + title + " again to retry."];
      page.choices = [row("Back", "Return to Build", () => this.back())];
      delete page.above;
      delete page.refresh;
    };
    page.refresh = () => {
      if (m.asked) return;
      if (m.said) return stop(m.said);
      const preview = latest();
      if (!preview || preview.token === previous) return;
      if (!!preview.interior !== interior) return stop("The selected job changed.");
      if (preview.error) return stop(preview.error);
      const { count, x, z, token } = preview;
      // Never replace the base under a finger or key after showing the review.
      const current = () => latest()?.token === token;
      page.lines = [`${count} ${count === 1 ? "piece" : "pieces"} · X ${Math.round(x)} · Z ${Math.round(z)}`, "Pick up or demolish for partial materials."];
      page.above = cancel;
      page.choices = [
        interior ? row("Old walls & doors", "Keep storage", () => {}, false) : row("Storage → pack", "Stops if full", () => {}, false),
        row(interior ? "Clear interior" : "Pack up now", "Cannot undo", () => {
          if (!current() || m.asked) return;
          this.send(s, EE_OP_ORDER, true, command + " confirm " + token);
          stop("That preview has been used.");
        }),
      ];
      page.refresh = () => { if (!current()) stop("The preview has expired."); };
    };
    this.push(page);
    this.send(s, EE_OP_ORDER, false, command + " preview");
  }

  private queue(c: ScreenCtx, s: ClientSession, list: string[]): void {
    const send = (text: string) => this.send(s, EE_OP_ORDER, true, text);
    const choices = [row("Add a job…", "After current work", () => this.push({
      title: "Add to queue", append: true, lines: ["Choose a job to do later.", "Current work stays first."], choices: this.jobs(c, s, true),
    }))];
    list.forEach((text, i) => choices.push(row(text, i ? "Waiting" : "First", () => this.push({
      title: "Remove order?", lines: [text, "Other work stays in the queue."],
      choices: [row("Remove", "Order " + (i + 1), () => {
        if (eeNews(s.ee).work?.queue[i] === text) send("cancel " + (i + 1));
        else this.push({ title: "Queue changed", lines: ["That order moved or finished.", "Reopen the queue to try again."], choices: [row("Close", "", () => this.close())] });
      })],
    }))));
    choices.push(row("Clear queue…", "Stop all work", () => this.push({
      title: "Clear queue?", lines: ["This discards all saved orders.", "Choose Stop to pause work."],
      choices: [row("Keep my orders", "", () => this.back()), row("Discard all orders", "", () => send("cancel"))],
    })));
    this.push({ title: "Queue", lines: ["Tap an order to remove it.", "New jobs here run after the last order."], choices });
  }

  private options(c: ScreenCtx, s: ClientSession): void {
    const { work, home } = eeNews(s.ee), out = !!((s.ee?.bits ?? 0) & 1);
    const send = (text: string) => this.send(s, EE_OP_ORDER, true, text);
    const policy = work?.engram ?? "default";
    const travel = () => c.settings.eeWalk ? "Walk only" : "Automatic";
    const route = row("Manual trips", travel(), () => {
      c.settings.eeWalk = !c.settings.eeWalk;
      route.note = travel();
      c.settings.changed();
      c.hear("toggle");
    });
    const choices = [
      row("Home is here", home ? "Move home here" : "Set home", () => send("home here")),
      work?.carrier ? row("Release carrier", work.carrier, () => send("carrier off")) : row("Assign carrier", "Aim at tame or vehicle", () => send("carrier")),
      route,
      row("Engram points…", policy === "default" ? "Menu + autopilot" : policy === "ask" ? "Menu orders" : policy === "auto" ? "Automatic" : "Never", () => this.push({
        title: "Engram points", lines: ["Menu and autopilot recipes are learned", "as needed unless you restrict spending."],
        choices: [
          row("Menu + autopilot", "Default · Ask for chat", () => send("engram default")),
          row("Menu orders", "Ask on autopilot", () => send("engram ask")),
          row("Automatic", "Chat and autopilot", () => send("engram auto")),
          row("Never spend", "Use known recipes", () => send("engram never")),
          row("Mind wipe…", "Reset points", () => this.push({
            title: "Reset points?", lines: ["Forget engrams and reset spent stats.", "You can reset once every 24 hours."],
            choices: [row("Keep my points", "Go back", () => this.back()), row("Confirm mind wipe", "Reset now", () => send("wipe confirm"))],
          })),
        ],
      })),
    ];
    if ((s.ee?.bits ?? 0) & 2) choices.push(row("Unstick", "Try another route", () => send("unstick")));
    choices.push(out ? row("Dismiss him", "Stop and send away", () => this.send(s, EE_OP_DISMISS, true))
      : row("Call him", "Companion only", () => this.send(s, EE_OP_CALL, true)));
    this.push({ title: "Options", lines: ["Home guides gathering and repairs.", "Aim at a tame or vehicle to assign it."], choices });
  }

  private approval(s: ClientSession, message: string): Choice {
    return row("Review engrams…", "Approval needed", () => {
      const details: string[] = [];
      wrapText(message, 220 * STYLES[S_HUD_HIT]!.font / 20, S_HUD_HIT, details);
      const long = details.length > 2;
      this.push({
        title: "Spend points?", lines: [long ? "Review the cost below." : message, "This uses your survivor’s points."],
        choices: [
          row("Approve", "Learn and continue", () => {
            if (eeNews(s.ee).work?.approval === message) this.send(s, EE_OP_ORDER, true, "approve");
            else this.back();
          }),
          row("Go back", "Keep points", () => this.back()),
          ...long ? details.map(line => row(line, "", () => {}, false)) : [],
        ],
      });
    });
  }

  private permissions(s: ClientSession, title: string, lines: [string, string], keys: EeSwitch[], care = false): void {
    const policy = () => eeNews(s.ee).pilot?.policy ?? EE_DEFAULTS;
    const set = (key: string, value: string) => this.send(s, EE_OP_ORDER, false, "auto " + key + " " + value);
    const choices: Choice[] = [];
    if (care) for (const key of ["food", "water"] as const) {
      const name = key === "food" ? "Eat" : "Drink";
      choices.push({
        ...row(name + "…", "", () => this.push({
          title: name, lines: ["Choose when Sir. EE should act.", "You can change this during a trip."],
          choices: (["auto", "critical", "off"] as const).map(value => ({
            ...row(NEED[value], "", () => {
              set(key, value);
              this.back();
            }),
            get note() { return policy()[key] === value ? "Selected" : ""; },
          })),
        })),
        get note() { return NEED[policy()[key]]; },
      });
    }
    for (const key of keys) {
      choices.push({
        ...row(LABELS[key], "", () => set(key, policy()[key] ? "off" : "on")),
        get note() { return policy()[key] ? "On" : "Off"; },
      });
    }
    if (keys.includes("teleport")) choices.push(row("Teleporters…", "Mark safe or avoid", () => this.pads(s)));
    this.push({ title, lines, choices });
  }

  private collection(s: ClientSession): void {
    const title = (key: string) => key.split(":").at(-1)!.replaceAll("_", " ");
    const send = (key: string) => {
      this.list = this.row = 0;
      this.send(s, EE_OP_ORDER, false, key);
    };
    const options = () => {
      const book = eeNews(s.ee).pilot?.guide?.collection;
      if (!book) return [row("Checking collection…", "", () => {}, false)];
      const rows: Choice[] = [];
      if (book.wish) rows.push(row(title(book.wish), "Clear request", () => send("fetch cancel")));
      for (const k of book.rows) {
        const status = k.level ? k.car ? "Collected" : "Best L" + k.level : k.seen ? "Seen" : "Wanted";
        rows.push(row(title(k.kind), status, () => this.push({
          title: title(k.kind), lines: [status, k.car ? "Turn on Collect new cars, or fetch it." : "Looks during normal trips."],
          choices: [row("Fetch this one", "Prioritize", () => { this.back(); send("fetch " + k.kind); })],
        })));
      }
      if (book.page) rows.push(row("Previous kinds", "", () => send("collection " + book.page)));
      if (book.page + 1 < book.pages) rows.push(row("More kinds", (book.page + 1) + " / " + book.pages, () => send("collection " + (book.page + 2))));
      return rows;
    };
    this.push({ title: "Collection", lines: ["Best catches and cars collected.", "Tap a kind to request it."], get choices() { return options(); } });
  }

  private pads(s: ClientSession): void {
    const send = (words: string) => this.send(s, EE_OP_ORDER, false, words);
    const refresh = (page: number) => {
      this.list = this.row = 0;
      send("pads " + (page + 1));
    };
    const mark = (d: EePad) => {
      const rate = (state: string) => {
        send("pad " + d.pid + " " + state);
        this.back();
      };
      this.push({
        title: "Teleporter", lines: [d.name, (d.tribe ? "Tribe" : "Public") + " · " + (d.ready ? "Ready" : "Unavailable") + " · #" + d.pid],
        choices: [
          row("Mark safe", "Allow this pad", () => rate("safe")),
          row("Avoid", "Exclude this pad", () => rate("avoid")),
          row("Clear mark", "Leave unrated", () => rate("clear")),
        ],
      });
    };
    const options = () => {
      const dir = eeNews(s.ee).pilot?.directory, rows: Choice[] = [];
      if (!dir?.rows.length) rows.push(row(dir ? "No accessible pads" : "Checking pads…", "", () => {}, false));
      for (const d of dir?.rows ?? []) {
        const where = d.here ? "Here" : d.metres === undefined ? d.tribe ? "Tribe" : "Public" : metres(d.metres);
        const note = d.mark === "safe" ? "Safe" : d.mark === "avoid" ? "Avoid" : "Unrated";
        rows.push(row(d.name, where + " · " + note, () => mark(d)));
      }
      if (dir?.page) rows.push(row("Previous pads", "", () => refresh(dir.page - 1)));
      if (dir && dir.page + 1 < dir.pages) rows.push(row("More pads", "", () => refresh(dir.page + 1)));
      rows.push(row("Refresh", "Check access", () => refresh(dir?.page ?? 0)));
      return rows;
    };
    this.push({ title: "Teleporters", lines: ["Mark both ends safe to allow travel.", "Sir. EE checks the route before use."], get choices() { return options(); } });
    refresh(0);
  }

  private manual(c: ScreenCtx, s: ClientSession): void {
    const choices = this.jobs(c, s);
    choices.push(row("Chat commands…", "Shortcuts", () => this.push({
      title: "Chat commands", lines: ["Chat shortcuts are optional.", "Choose a job below to try it."],
      choices: ["gather all", "gather wood 100", "store", "sort", "home"].map(text => row("/ee " + text, "Start", () => this.send(s, EE_OP_ORDER, true, text))),
    })));
    choices.push(row("Expeditions…", "Patrol · Drops · Cars", () => {
      expeditions(s, page => this.push(page), (text, stay) => this.send(s, EE_OP_ORDER, !stay, text));
    }));
    this.push({ title: "Manual orders", lines: ["Choose a job or a destination.", "A new order pauses autopilot."], choices });
  }

  private rows(c: ScreenCtx, s: ClientSession): MenuRow[] {
    const m = moreOf(this), page = m.pages.at(-1);
    if (page) {
      const rows = page.choices.slice(this.list * m.per, (this.list + 1) * m.per);
      if (page.above) rows.unshift(page.above);
      if (page.below) rows.push(page.below);
      return rows;
    }
    const bits = s.ee?.bits ?? 0, { work, pilot } = eeNews(s.ee), list = work?.queue ?? [];
    const policy = pilot?.policy ?? EE_DEFAULTS;
    const modes = [policy.suit && "Suit", policy.car && "Cars", policy.ride && "Ride", policy.fly && "Fly"].filter(Boolean);
    const start = policy.build ? (policy.stock ? "Build + stock" : "Stock off") : (policy.stock ? "Building off" : "Build + stock off");
    const rows: MenuRow[] = [
      pilot?.active ? row("Pause autopilot", "Take control", () => this.send(s, EE_OP_ORDER, false, "auto off"))
        : bits & 2 ? row("Stop", "Take control", () => this.send(s, EE_OP_STOP))
        : row("Start autopilot", start, () => this.send(s, EE_OP_ORDER, true, "auto")),
      row("Survival…", "Food · Water", () => this.permissions(s, "Survival",
        ["Set when to eat and drink.", "Choose where to get supplies."], ["inventory", "stores", "berries", "hunt"], true)),
      row("Gathering & supplies…", policy.stock ? "Tools · Stock" : "Stock off", () => this.permissions(s, "Gathering & supplies",
        ["Choose the work Sir. EE can do.", "Manual orders are separate."], ["gather", "stock", "tools", "mend", "process", "drops", "collect"])),
      row("Building…", policy.build ? pilot?.stage || "On" : "Off", () => this.permissions(s, "Building",
        ["Build a home and add storage.", "Choose what to do after the first home."], ["build", "expand", "upgrade", "repair"])),
      row("Travel…", modes.join(" · ") || (policy.teleport ? "Walk · Safe pads" : "Walk only"), () => this.permissions(s, "Travel",
        ["Choose how to travel.", "Mark safe stops under Teleporters."], ["suit", "car", "ride", "fly", "teleport"])),
      row("Manual orders…", "Jobs · Destinations", () => this.manual(c, s)),
      row("Options…", "Home · Carrier · Engrams", () => this.options(c, s)),
    ];
    const guide = pilot?.guide;
    if (guide?.collection) rows.push(row("Collection…", "Animals · Cars", () => this.collection(s)));
    if (guide) rows.push(row("Projects and route…", guide.project, () => {
      const set = (words: string) => this.send(s, EE_OP_ORDER, false, words);
      const choices: Choice[] = [
        row("Lane and map", guide.view === "all" ? "On" : "Show", () => set("view all")),
        row("Map only", guide.view === "map" ? "On" : "Show", () => set("view map")),
        row("Hide route", guide.view === "off" ? "On" : "Hide", () => set("view off")),
      ];
      const plan = guide.plan;
      const info = (text: string, value: number | string) => row(text, String(value), () => {}, false);
      guide.projects.forEach((g, index) => {
        const d = plan?.details.find(p => p.index === index);
        const active = g.title === guide.project && index === 0;
        choices.push(row(g.title, g.priority || (active ? "Active" : "Normal"), () => {
          const actions: Choice[] = [];
          if (d) {
            if (d.blocker) actions.push(info("Waiting on", d.blocker));
            if (active && plan?.minutes) actions.push(info("Trip estimate", "~" + plan.minutes + " min"));
            if (d.site) actions.push(info("Location", Math.round(d.site.x) + ", " + Math.round(d.site.z)));
            for (const part of d.supplies) actions.push(row(part.name, part.available + " / " + part.required, () => this.push({
              title: part.name, lines: [g.title, "Reserved stock is part of what's available."],
              choices: [info("Required", part.required), info("Available", part.available),
                info("Reserved", part.reserved), info("Incoming", part.incoming)],
            })));
          }
          actions.push(row("Put first", "", () => set("first " + g.key)), row("Pause", "", () => set("pause " + g.key)),
            row("Normal", "Resume", () => set("normal " + g.key)));
          this.push({ title: g.title, lines: d ? [d.milestone, d.benefit] :
            ["Change this project's priority.", "Care and safety always come first."], choices: actions });
        }));
      });
      if (plan?.recent.length) choices.push(row("Recent improvements…", String(plan.recent.length), () => this.push({
        title: "Recent improvements", lines: [guide.project, guide.next], choices: plan.recent.map((text, i) => info(text, i + 1)),
      })));
      choices.push(row("Explore here", "Survey", () => set("explore here")),
        row("Settle here", "Survey", () => set("settle here")), row("Cancel survey", "", () => set("cancel survey")),
        row("Avoid here", "80 m", () => set("avoid here")), row("Allow here", "Clear zone", () => set("allow here")),
        row("Keep an item…", "Commands", () => this.push({ title: "Keep an item",
          lines: ["Protect an item from unloading.", "Use its name or its full item ID."],
          choices: [row("/ee protect <item>", "Keep", () => {}, false), row("/ee release <item>", "Allow unloading", () => {}, false)] })));
      this.push({ title: "Projects and route", lines: [plan?.now || guide.reason, plan?.waiting ? "Waiting on " + plan.waiting : guide.next || guide.progress], choices });
    }));
    if (work?.approval) rows.push(this.approval(s, work.approval));
    else if (list.length && !(bits & 2) && !pilot?.active) rows.push(row("Resume", list[0]!, () => this.send(s, EE_OP_ORDER, true, "resume")));
    if (list.length) rows.push(row("Queue (" + list.length + ")…", "Add or remove jobs", () => this.queue(c, s, list)));
    const failures = pilot?.failures;
    if (failures?.length) rows.push(row("Recent failures…", String(failures.length), () => {
      const choices: Choice[] = [];
      for (const [i, reason] of failures.entries()) {
        const detail: string[] = [];
        wrapText((i + 1) + ". " + reason, 220 * STYLES[S_HUD_HIT]!.font / 20, S_HUD_HIT, detail);
        for (const line of detail) choices.push(row(line, "", () => {}, false));
      }
      this.push({ title: "Recent failures", lines: ["Why Sir. EE changed plans", "Use Back to adjust permissions."], choices });
    }));
    if ((!policy.build || !policy.stock) && (pilot?.active || !(bits & 2))) {
      // Keep existing shortcuts through 9, including Resume and Review engrams.
      rows.forEach((r, i) => { r.slot = i < 9 ? i : i + 1; });
      rows.splice(1, 0, {
        ...row("Home + storage", pilot?.active ? "Turn on" : "Enable + start", () => this.send(s, EE_OP_ORDER, true, "auto home")),
        slot: 9,
      });
    }
    return rows;
  }

  override key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.open || !s) return false;
    const digit = /^Digit\d$/.test(code) ? (Number(code[5]) + 9) % 10 : -1;
    const up = code === "ArrowUp", arrow = up || code === "ArrowDown", enter = code === "Enter" || code === "NumpadEnter";
    const side = this.list >= 0 && (code === "ArrowLeft" || code === "ArrowRight"), leave = code === "Escape" || code === "Backspace";
    if (digit < 0 && !arrow && !enter && !side && !leave) return false;
    if (!down || (repeat && !arrow)) return true;
    const rows = this.rows(c, s);
    if (leave) {
      if (this.list < 0) this.close();
      else {
        this.back();
        c.hear("back");
      }
    } else if (side) this.turn(code === "ArrowLeft" ? -1 : 1);
    else if (arrow) {
      for (let i = 0; i < rows.length; i++) {
        this.row = (this.row + (up ? rows.length - 1 : 1)) % rows.length;
        if (rows[this.row]!.on) break;
      }
    } else {
      const at = digit < 0 ? this.row : indexFor(rows, digit), choice = rows[at];
      if (!choice?.on) return true;
      this.row = at;
      c.hear("click");
      choice.run();
    }
    return true;
  }

  override pointer(kind: number, key: number, _x: number, _y: number, button: number, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.open || !s) return false;
    const slot = key - (this.list < 0 ? KEY_EE_ROW : KEY_EE_PLACE);
    if (kind === 2) {
      const i = moreOf(this).hoverRows[slot];
      if (i !== undefined && c.frame.find(key)?.interactive) this.row = i;
      return true;
    }
    if (kind !== 0 || button !== 0) return true;
    if (key === KEY_EE_CLOSE) this.close();
    else if (this.list >= 0 && key === KEY_EE_BACK) this.back();
    else if (this.list >= 0 && (key === KEY_EE_BACK + 1 || key === KEY_EE_BACK + 3)) this.turn(key - KEY_EE_BACK - 2);
    else {
      const rows = this.rows(c, s), i = indexFor(rows, slot), choice = rows[i];
      if (choice?.on) {
        this.row = i;
        choice.run();
      }
    }
    return true;
  }

  override build(f: UiFrame, c: ScreenCtx): void {
    const s = c.session;
    if (!s) return;
    const m = moreOf(this), start = f.count, touch = c.inputDevice === 2, listed = this.list >= 0;
    const tall = (f.height - f.top - panelClearance(f, touch)) * f.unit, narrow = (f.width - f.left - f.right) * f.unit < 640;
    const main = listed ? null : this.rows(c, s);
    const above = Math.max(12, Math.min(narrow ? 190 : 84, tall - HEAD - Math.max(8, main?.length ?? 0) * PITCH - (touch ? 18 : 44)));
    const { x, y, w, u } = panelBox(f, WIDE, true, above);
    const pad = 16 * u, inner = w - 2 * pad, right = x + w - 14 * u;
    const head = panelField(f, KEY_EE_SCREEN, x, y, w, HEAD * u, true);
    head.panelClass += " ee-panel";
    head.interactive = true;
    head.label = "Sir. EE";
    const page = m.pages.at(-1);
    page?.refresh?.();
    const later = page && !page.append && m.pages.some(p => p.append);
    const title = (later ? "Then · " : "") + (page?.title ?? "Sir. EE");
    const portrait = !listed && f.picture(KEY_EE_ICON, x + pad, y + 5 * u, 44 * u, 44 * u, S_MARK_SELF, "ui:glass-ee");
    const inset = portrait ? 50 * u : 0;
    panelWords(f, KEY_EE_TITLE, x + pad + inset, y + 10 * u, inner - inset - 60 * u, title, "title");
    const close = panelButton(f, KEY_EE_CLOSE, right - 52 * u, y + 6 * u, 52 * u, 44 * u, "Close");
    close.panelClass = "panel-label station-link ee-info";
    close.label = "Close Sir. EE menu";

    // A notice can arrive before or after the command result.
    if (m.owed) {
      const fresh = s.logVersion - m.mark;
      for (let i = s.log.length - 1; i >= Math.max(0, s.log.length - fresh); i--) {
        if (s.log[i]!.channel !== TEXT_NOTICE) continue;
        m.said = s.log[i]!.text;
        m.owed = false;
        break;
      }
    }
    const refused = m.said !== "" && s.tickClock - m.saidAt < EE_SAID_TICKS;
    if (!refused) m.owed = false;
    let [first, second] = eeDoing(s, touch);
    if (refused || m.asked) {
      first = refused ? m.said : "Waiting for Sir. EE…";
      second = "";
    } else if (page) [first, second] = page.lines;
    const space = inner * f.unit * STYLES[S_MENU_NOTE]!.font / 14;
    lines.length = 0;
    wrapText(first, space, S_MENU_NOTE, lines);
    if (lines.length > 2) lines[1] = lines.slice(1).join(" ");
    else if (lines.length < 2) lines[1] = second;
    for (let k = 0; k < 2; k++) {
      const line = f.text(KEY_EE_SAYS + k, x + pad, y + (52 + 20 * k) * u, inner, refused ? S_MENU_WARN : S_MENU_NOTE, fitText(lines[k]!, space, S_MENU_NOTE));
      line.h = 20 * u;
      line.panelClass = (refused ? "panel-label station-short" : k === 0 ? "panel-label" : "panel-muted") + " ee-info";
      if (k === 0) line.label = first;
    }

    const body = panelField(f, KEY_EE_BODY, x, y + HEAD * u, w, 0);
    body.panelClass += " ee-panel";
    body.interactive = true;
    body.label = page?.title ?? "Orders";
    let top = body.y + 8 * u;
    if (page) {
      const fixed = Number(!!page.above) + Number(!!page.below);
      const room = Math.floor((tall - above - HEAD - 8 - (touch ? 62 : 88)) / PITCH);
      m.per = Math.max(1, Math.min(9, room) - fixed);
      this.list = Math.min(this.list, Math.max(0, Math.ceil((page?.choices.length ?? 0) / m.per) - 1));
    }
    const rows = main ?? this.rows(c, s), from = listed ? KEY_EE_PLACE : KEY_EE_ROW, across = w - 28 * u;
    if (this.row >= rows.length) this.row = rows.length - 1;
    m.hoverRows.length = 0;
    rows.forEach((r, i) => {
      const slot = r.slot ?? i;
      m.hoverRows[slot] = i;
      const b = panelButton(f, from + slot, x + 14 * u, top, across, ROW * u, "", r.on, !touch && i === this.row);
      b.panelClass += " panel-menu-row";
      if (!listed && i === EE_ROW_STOP && (((s.ee?.bits ?? 0) & 2) || eeNews(s.ee).pilot?.active)) b.panelClass += " ee-stop";
      // The shell sets the action and note in CSS pixels at any canvas scale.
      const words = (touch || !r.on || slot >= 10 ? "" : `${(slot + 1) % 10}   `) + r.text;
      const space = across * f.unit - 36, scale = STYLES[S_HUD_HIT]!.font / 20;
      const notePx = Math.min(textWidth(r.note, S_HUD_COUNT) * 13 / STYLES[S_HUD_COUNT]!.font + 3, Math.max(64, space - textWidth(words, S_HUD_HIT) / scale));
      b.text = fitText(words, (space - notePx) * scale, S_HUD_HIT);
      b.label = r.text + (r.note ? ` · ${r.note}` : "");
      if (r.note) {
        const note = f.text(from + 20 + slot, right - (12 + notePx) * u, top + 12 * u, notePx * u, S_HUD_COUNT, fitText(r.note, notePx * STYLES[S_HUD_COUNT]!.font / 13, S_HUD_COUNT));
        note.h = 22 * u;
        note.panelClass = "panel-muted ee-note";
      }
      if (r.tint >= 0) f.add(from + 40 + slot, K_PANEL, x + 20 * u, top + 12 * u, 4 * u, 22 * u, S_MARK_SELF).tint = r.tint;
      top += PITCH * u;
    });
    const pages = Math.max(1, Math.ceil((page?.choices.length ?? 0) / m.per));
    if (listed) {
      panelButton(f, KEY_EE_BACK, x + 14 * u, top + 4 * u, 96 * u, 44 * u, touch ? "Back" : "Esc  Back").label = "Back to orders";
      if (pages > 1) {
        panelButton(f, KEY_EE_BACK + 1, right - 148 * u, top + 4 * u, 44 * u, 44 * u, "‹", this.list > 0).label = "Previous page";
        f.text(KEY_EE_BACK + 2, right - 104 * u, top + 15 * u, 60 * u, S_HUD_HIT, `${this.list + 1} / ${pages}`).panelClass = "panel-muted ee-info";
        panelButton(f, KEY_EE_BACK + 3, right - 44 * u, top + 4 * u, 44 * u, 44 * u, "›", this.list < pages - 1).label = "Next page";
      }
      top += 52 * u;
    }
    if (!touch) {
      const hint = "↑ ↓ Select   ·   Enter or number key   ·   " + (listed && pages > 1 ? "← → Pages" : listed ? "Esc Back" : "Esc Close");
      panelWords(f, KEY_EE_HINT, x + pad, top + 4 * u, inner, fitText(hint, space, S_MENU_NOTE), "muted").panelClass += " ee-info";
      top += 26 * u;
    }
    body.h = top + 10 * u - body.y;
    finishPanel(f, listed ? "ee-places" : "ee", "Sir. EE", start, body.y + body.h, touch);
    f.panelPage!.nonmodal = true;
  }
}
