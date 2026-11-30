// grunt in Pi. Pi loads this file (package.json "pi.extensions") under Node, so it uses no Bun APIs (tools/check.ts).
//
// - The model is the Director. It sets goals and errands through seven game_ tools. It never sends controls.
// - The worker (grunt/worker.ts) runs the survivor between model turns.
// - The model is woken when: someone speaks to it, a Director goal is met or stuck, an errand ends, the survivor
//   dies or reconnects, or every goal is stuck. With no Director goal set, the worker's own goals wake it too.
// - A review wakes it after 10 minutes of quiet (5 with no goal set). It lists gains, what is stuck, and goal ideas.
// - A limiter (grunt/limiter.ts) spaces wakes and caps them per hour. Reports in between are merged into one message.
// - Goals, memory and persona are saved per character in the state folder (GRUNT_STATE).

import { serverFacts } from "./server.ts";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nearest } from "./build.ts";
import { BLUEPRINTS } from "./blueprints.ts";
import { brief, BriefDelivery, type Situation } from "./brief.ts";
import { Decider, openRouterAsk, yes } from "./decide.ts";
import { chatMoment } from "./jev.ts";
import { parseWant, say, weighs } from "./goals.ts";
import { compile } from "./layout.ts";
import { WakeLimiter } from "./limiter.ts";
import { socketLink } from "./link.ts";
import { Memory } from "./memory.ts";
import type { PiExtensionAPI, PiTool, PiToolResult, PiUi } from "./pi.ts";
import { GRUNT_VERSION } from "./protocol.ts";
import { PERSONAS, personaOf, type Persona, type PersonaInput } from "./persona.ts";
import { type Report, Runtime } from "./runtime.ts";
import { Session } from "./session.ts";
import { SKILLS } from "./skills.ts";
import { Trace } from "./trace.ts";
import { Worker } from "./worker.ts";

export const GRUNT_PACKAGE_VERSION = "0.1.0";
const SPEC = fileURLToPath(new URL("./protocol.md", import.meta.url));
/** The Director's own system prompt while a character is connected, in place of Pi's coding-assistant one. */
const DIRECTOR = readFileSync(new URL("./director.md", import.meta.url), "utf8");
const BUILDER = readFileSync(new URL("./builder.md", import.meta.url), "utf8");
/** No wake while the model has been quiet for less than this. */
const IDLE_MS = 20_000;
/** A review wakes the model when nothing else has for this long. Shorter when it has set no goal. */
const REVIEW_MS = 600_000, REVIEW_UNDIRECTED_MS = 300_000;

/** Every skill and its parameters, one line each, for game_do's description. */
const SKILL_LINES = Object.values(SKILLS).map((s) => `${s.name}(${Object.entries(s.params).map(([k, v]) => `${k}: ${v}`).join("; ")}): ${s.describe}`).join("\n");

interface Mind {
  rt: Runtime;
  session: Session;
  url: string;
  tracePath: string;
  flush: () => void;
}

const text = (t: string, details: unknown = null): PiToolResult => ({ content: [{ type: "text", text: t }], details });
const json = (v: unknown) => JSON.stringify(v);

/** A character's saved file: <state folder>/<name>.<part>.json. */
function stateFile(name: string, part: "goals" | "memory" | "persona"): string {
  const dir = process.env.GRUNT_STATE ?? join(homedir(), ".pi", "agent", "grunt", "state");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${name.replace(/[^\w-]/g, "_")}.${part}.json`);
}

function load(name: string, part: "goals" | "memory" | "persona"): unknown {
  try {
    return JSON.parse(readFileSync(stateFile(name, part), "utf8"));
  } catch {
    return undefined;
  }
}

/** The persona asked for, else the saved one, else GRUNT_PERSONA, else the default. */
function loadPersona(name: string, asked?: unknown): Persona {
  if (asked) return personaOf(asked as string | PersonaInput);
  const saved = load(name, "persona");
  return personaOf(saved ? (saved as PersonaInput) : process.env.GRUNT_PERSONA);
}

function traceFile(name: string): { path: string; sink: (line: string) => void; flush: () => void } {
  const dir = process.env.GRUNT_TRACES ?? join(homedir(), ".pi", "agent", "grunt", "traces");
  mkdirSync(dir, { recursive: true });
  // Named for the character, the time and this process, so two characters started at once never share a file.
  const path = join(dir, `${name.replace(/[^\w-]/g, "_")}-${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}.jsonl`);
  let buf: string[] = [];
  const flush = () => {
    if (!buf.length) return;
    appendFileSync(path, buf.join("\n") + "\n");
    buf = [];
  };
  return { path, sink: (line) => void buf.push(line), flush };
}

/** The OpenRouter key: OPENROUTER_API_KEY, else the one Pi is logged in with. */
function openRouterKey(): string | null {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  try {
    const auth = JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "auth.json"), "utf8")) as { openrouter?: { key?: string } };
    return auth.openrouter?.key ?? null;
  } catch {
    return null;
  }
}

/** Jev at the worker's forks, unless GRUNT_JEV=off or there is no key. */
function makeDecider(trace: Trace): Decider | null {
  const key = process.env.GRUNT_JEV === "off" ? null : openRouterKey();
  return key ? new Decider(openRouterAsk(key), { trace: (d) => trace.record("jev", d) }) : null;
}

/** Whether a report should wake the model. Routine task results and handled dangers do not. */
export function shouldWake(r: Report, rt: Runtime): boolean {
  const d = r.data ?? {};
  if (rt.belief.self?.alive === false && r.kind !== "critical" && r.kind !== "connection") return false;
  switch (r.kind) {
    case "addressed": case "overheard": case "connection": case "review": case "trapped": return true;
    // "I died" wakes. Low health does not: the worker and the reflexes handle it.
    case "critical": return d.health === undefined;
    case "danger": return d.handled !== true;
    // The worker and the reflexes handle thirst, hunger, weight and a damaged base.
    case "need": return false;
    // An errand of the Director's ended, or a reflex failed.
    case "task": return (d.by === "director" && d.skill !== "say") || (d.by === "arbiter" && d.status !== "done");
    // A Director goal was met or is stuck. With no Director goal, the worker's own goals wake it too, so it can choose.
    // Jev can send a stuck goal of the worker's own to Haiku (escalate).
    case "goal": return d.from === "director" || d.escalate === true || (!!rt.worker && !rt.worker.directed) || (d.event === "stuck" && !!rt.worker && rt.worker.list.every((c) => c.stuck));
    default: return false;
  }
}

export default function grunt(pi: PiExtensionAPI): void {
  let mind: Mind | null = null;
  let flusher: ReturnType<typeof setInterval> | null = null;
  let ui: PiUi | null = null;
  let lastError: Situation["lastError"];
  let lastSaid = -Infinity;
  let lastWake = Date.now();
  const situation = (): Situation | null => (mind ? { rt: mind.rt, lastSaid, ...(lastError ? { lastError } : {}) } : null);

  // Save goals and memory when they changed, at most once a second.
  const saved = { goals: -1, memory: -1 };
  const save = () => {
    if (!mind) return;
    const { worker, memory, name } = mind.rt;
    if (worker && worker.changed !== saved.goals) (saved.goals = worker.changed), writeFileSync(stateFile(name, "goals"), JSON.stringify(worker.toJSON(), null, 1));
    if (memory.changed !== saved.memory) (saved.memory = memory.changed), writeFileSync(stateFile(name, "memory"), JSON.stringify(memory.toJSON()));
  };

  const delivery = new BriefDelivery();
  const limiter = new WakeLimiter();
  let thinking = false;
  /** Sends the pending reports as one message, if the limiter allows a wake now. */
  const flushWakes = () => {
    const reports = mind ? limiter.take(Date.now(), thinking) : null;
    if (!mind || !reports) return;
    // The brief carries only cards that are new or changed since the last wake.
    const s = situation();
    const b = s ? delivery.next(s) : { text: "", cards: [] };
    mind.rt.trace.record("wake", { with: reports[0]!.kind, kinds: reports.map((r) => r.kind), held: limiter.held, ...(b.cards.length ? { cards: b.cards } : {}) });
    lastWake = Date.now();
    const text = reports.length === 1 ? reports[0]!.text : `${reports.length} updates:\n${reports.map((r) => `- ${r.text}`).join("\n")}`;
    thinking = true;
    pi.sendMessage({ customType: "grunt", content: `[game] ${text}${b.text ? `\n\n${b.text}` : ""}`, display: true, details: reports }, { triggerTurn: true, deliverAs: "followUp" });
  };
  const wake = (r: Report) => {
    if (!mind || !shouldWake(r, mind.rt)) return;
    // Overheard chat wakes Haiku only if Jev says a line asks for help, asks a question or greets everyone.
    // With no answer (Jev off, failing or slow), it wakes as before.
    const decider = mind.rt.decider;
    const lines = (r.data?.lines ?? []) as { from: string; text: string; channel: string }[];
    if (r.kind === "overheard" && decider && lines.length) {
      const rt = mind.rt;
      void Promise.all(lines.map((l) => decider.wait(chatMoment(l.text, l.from, l.channel)))).then((all) => {
        const needed = all.some((a) => a === undefined || ["help", "question", "greeting"].some((q) => (yes(a, q) ?? 0) >= 0.5));
        rt.trace.record("jev-pick", { moment: "chat", pick: needed ? "wake" : "skip", rules: "wake", agree: needed });
        if (needed && mind?.rt === rt) (limiter.offer(r), flushWakes());
      });
      return;
    }
    limiter.offer(r);
    flushWakes();
  };

  async function connect(url: string, name: string, owners: string[], persona?: unknown): Promise<Mind> {
    disconnect();
    const link = await socketLink(url);
    const session = new Session(link);
    const t = traceFile(name);
    const trace = new Trace(t.sink);
    const decider = makeDecider(trace);
    const rt = new Runtime({ session, owners, trace, ...(decider ? { decider } : {}), memory: Memory.from(load(name, "memory")), worker: Worker.from(load(name, "goals")), onReport: wake, lively: true, persona: loadPersona(name, persona), seed: Date.now() & 0xffff });
    link.onClose((why) => {
      if (mind?.rt !== rt) return;
      rt.halt();
      wake({ kind: "connection", text: `the game connection closed: ${why}`, t: rt.belief.now });
      mind = null;
    });
    await rt.connect(name);
    rt.run();
    flusher ??= setInterval(() => (mind?.flush(), save()), 1000);
    mind = { rt, session, url, tracePath: t.path, flush: t.flush };
    (saved.goals = -1), (saved.memory = -1);
    lastWake = Date.now();
    // Only the game tools stay active while a character is connected.
    pi.setActiveTools(pi.getActiveTools().filter((n) => n.startsWith("game_")));
    const game = session.welcome?.game;
    const world = game?.about ? `\n\nThe world, as ${game.name} describes it${game.world ? ` (this one is ${game.world})` : ""}: ${game.about}` : "";
    const facts = serverFacts(game?.settings);
    const server = facts ? `\n\nThis server:\n${facts.map((f) => `- ${f}`).join("\n")}` : "";
    const goals = rt.worker!.list.length ? ` Saved goals: ${rt.worker!.list.map((c) => `${c.id} ${say(c.want)}`).join("; ")}.` : "";
    pi.sendMessage({ customType: "grunt", content: `[game] You are connected to ${url} as ${rt.name}. The worker is already running the survivor.${goals} game_look shows the state; game_goal sets a goal.${world}${server}`, display: true }, { deliverAs: "nextTurn" });
    return mind;
  }

  function disconnect(): void {
    if (!mind) return;
    save();
    mind.rt.halt();
    mind.flush();
    try {
      mind.session.close();
    } catch {
      // already closed
    }
    mind = null;
  }

  const need = (): Mind => {
    if (!mind) throw new Error("not connected to a game: game_connect first (or /grunt connect <url> <name>)");
    return mind;
  };

  const tools: PiTool[] = [
    {
      name: "game_connect", label: "Join a game",
      description: "Join a game that speaks the grunt protocol, as a character. Afterwards the character's senses, skills and chat are yours through the other game_ tools.",
      parameters: { type: "object", properties: { url: { type: "string", description: "ws://host:port/path of the game's grunt endpoint" }, name: { type: "string", description: "the character's name" }, owners: { type: "array", items: { type: "string" }, description: "players whose instructions the character follows" }, persona: { description: `who the character is when idle: ${Object.keys(PERSONAS).join(", ")}, or {name, about, traits: {playful, social, menacing, shy, energetic, showoff}} (0 to 1)` }, again: { type: "boolean", description: "drop the connection there is and connect anew" } }, required: ["url", "name"], additionalProperties: false },
      async execute(_id, p) {
        if (mind && !p.again) return text(`Already connected to ${mind.url} as ${mind.rt.name}. Nothing changed; pass again: true to reconnect.\n${json(mind.rt.summary())}`);
        const m = await connect(String(p.url), String(p.name), Array.isArray(p.owners) ? p.owners.map(String) : [], p.persona);
        return text(`Connected as ${m.rt.name}.\n${json(m.rt.summary())}`, { trace: m.tracePath });
      },
    },
    {
      name: "game_look", label: "Look",
      description: "The survivor's state: position, vitals, inventory, what is near, the goals and what they are on, the running tasks, and what memory knows (stores and their contents, stations, dropped bags, sources).",
      promptSnippet: "game_look: state, goals, tasks and what memory knows",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      async execute() {
        const { rt, session } = need();
        const server = serverFacts(session.welcome?.game.settings);
        return text(json({ ...rt.summary(), known: rt.memory.digest(rt.belief), ...(server ? { server } : {}) }));
      },
    },
    {
      name: "game_do", label: "Do",
      description: `Run one skill now, as an errand. A body skill takes the body from the worker; the goal continues when the errand ends. You get a message when it ends. Use a goal (game_goal) for anything with several steps. The skills and their args:\n${SKILL_LINES}`,
      promptSnippet: "game_do: one errand now (follow, escort, give, fight, travel, emote, say...)",
      promptGuidelines: [
        "You are the judge for a game survivor. A worker runs the survivor: set goals with game_goal and it does the steps. Do not steer step by step and do not poll.",
        "game_look shows everything the survivor's senses reach and what its memory knows. Ids in it are what skills take as targets.",
      ],
      parameters: { type: "object", properties: { skill: { type: "string", enum: Object.keys(SKILLS) }, args: { type: "object", description: "the skill's parameters" }, resume: { type: "string", description: "a task id: run that blocked or cancelled errand again, in place of skill and args" }, replace: { type: "boolean", description: "stop your running errand for this one" }, stop: { type: "boolean", description: "stop your running errand; the worker continues the goal" } }, additionalProperties: false },
      async execute(_id, p) {
        const rt = need().rt;
        const cur = rt.current;
        if (p.stop === true) {
          const stopped = cur?.by === "director" ? rt.cancel(cur.id) : undefined;
          return text(stopped ? `stopped ${stopped.skill} ${stopped.id}` : "no errand of yours is running");
        }
        if (!p.resume && !p.skill) throw new Error("give a skill (with its args), resume: a task id, or stop: true");
        // A second body errand right after the first would cancel it. Wait for the first result.
        const body = p.skill ? SKILLS[String(p.skill)]?.body : true;
        if (body && !p.replace && cur && cur.by === "director" && rt.belief.now - cur.started < 5000) {
          throw new Error(`${cur.skill} ${cur.id} started a moment ago and is running. Wait for its result, or pass replace: true`);
        }
        const t = p.resume ? rt.retake(String(p.resume)) : rt.start(String(p.skill), (p.args ?? {}) as Record<string, unknown>);
        if (t.status !== "running") return text(`${t.skill} ${t.status}: ${t.result?.summary ?? ""}`, { task: t.id });
        return { ...text(`started ${t.skill} as ${t.id}. A message will report the result.`, { task: t.id }), terminate: true };
      },
    },
    {
      name: "game_say", label: "Say",
      description: "Say a line in the game's chat, as the character.",
      parameters: { type: "object", properties: { text: { type: "string" }, channel: { type: "string", enum: ["local", "global", "group"], description: "local (near players hear it; the answer to speech), global, or group (the tribe)" } }, required: ["text"], additionalProperties: false },
      async execute(_id, p) {
        const rt = need().rt;
        rt.start("say", { text: String(p.text), channel: p.channel ?? "local" });
        lastSaid = rt.belief.now;
        return text(`said: ${String(p.text)}`);
      },
    },
    {
      name: "game_blueprints", label: "Blueprints",
      description: "Building: with no name, the guide to designing a base (how layouts are written, costs, what to do when a build stops) and the library of blueprints; with a name, that blueprint's layout, to build as it is or change and pass to game_do build as layout.",
      parameters: { type: "object", properties: { name: { type: "string", description: "a blueprint in the library" } }, additionalProperties: false },
      async execute(_id, p) {
        // The library, and the layouts captured from bases this session.
        const library = { ...BLUEPRINTS, ...(mind?.rt.belief.layouts ?? {}) };
        if (typeof p.name === "string") {
          const l = library[p.name];
          if (!l) throw new Error(`no blueprint ${p.name}${nearest(p.name, Object.keys(library))}; the library has ${Object.keys(library).join(", ")}`);
          const c = compile(l);
          const { name: _n, about: _a, ...shape } = l;
          return text(`${p.name}: ${l.about ?? ""}\n${Object.entries(c.counts).map(([f, n]) => `${n} ${f}`).join(", ")}\n${JSON.stringify(shape)}`);
        }
        const lib = Object.entries(library).map(([name, l]) => {
          const c = compile(l);
          const storeys = Math.max(1, ...(l.rooms ?? []).map((r) => (r.level ?? 0) + (r.height ?? 1)));
          return `- ${name} (${c.bounds[2] - c.bounds[0] + 1} by ${c.bounds[3] - c.bounds[1] + 1}${storeys > 1 ? `, ${storeys} storeys` : ""}, ${c.pieces.length} pieces): ${l.about ?? ""}`;
        });
        return text(`${BUILDER}\nThe library:\n${lib.join("\n")}`);
      },
    },
    {
      name: "game_goal", label: "Goal",
      description: 'Set, push or drop a goal. The worker works the first goal in the list, step by step, and tells you when it is met or stuck. set: your goal (replaces your previous goal). push: an urgent goal that runs first; the others continue after it. drop: a goal id. Goal kinds: {"kind":"have","items":{"ingot":5}} items in the bag; {"kind":"stock","items":{"wood":200}} items in tribe storage; {"kind":"built","what":"smithy"} a structure (forge, smithy, storage_box, bed, campfire), or a blueprint name with an optional tier: {"kind":"built","what":"base_4x4","tier":"wood"}; {"kind":"know","of":"ore"} find a source; {"kind":"cleared","x":0,"z":0,"radius":30} harvest every node in a circle; {"kind":"at","x":0,"z":0} be at a place.',
      promptSnippet: "game_goal: set, push or drop a goal; the worker does the steps",
      parameters: { type: "object", properties: { set: { type: "object", description: "a goal that replaces your previous goal" }, push: { type: "object", description: "an urgent goal that runs first" }, drop: { type: "string", description: "a goal id to remove" }, why: { type: "string", description: "one short reason, kept with the goal" } }, additionalProperties: false },
      async execute(_id, p) {
        const rt = need().rt, worker = rt.worker!;
        if (typeof p.drop === "string") {
          const c = worker.drop(p.drop);
          if (!c) throw new Error(`no goal ${p.drop}: ${worker.list.map((x) => x.id).join(", ") || "the list is empty"}`);
          rt.trace.record("work", { event: "drop", goal: c.id, want: say(c.want) });
          return text(`dropped ${c.id}: ${say(c.want)}`);
        }
        if (!p.set && !p.push) throw new Error("give set, push or drop");
        const want = parseWant(p.set ?? p.push);
        // A bag goal heavier than the survivor can carry would fill the bag and stall: refuse it with the numbers.
        const cap = rt.belief.self?.vitals.weight?.[1], load = want.kind === "have" ? weighs(rt.belief, want.items) : undefined;
        if (cap && load !== undefined && load > cap * 0.9) throw new Error(`those weigh about ${Math.round(load)} together; the survivor carries ${Math.round(cap)}. Ask for less at once, or use a stock goal: the worker stores as it goes`);
        const why = typeof p.why === "string" ? p.why.slice(0, 200) : undefined;
        const c = p.push ? worker.push(want, "director", why, rt.memory.now()) : worker.set(want, "director", why, rt.memory.now());
        rt.trace.record("work", { event: "set", goal: c.id, want: say(c.want), from: "director", ...(why ? { why } : {}) });
        worker.tellTribe(rt, c, "on it");
        const plan = worker.plan(rt, want);
        const first = plan.met ? "It is already met." : plan.body ? `First step: ${plan.body.why}.` : plan.wait ? `Waiting: ${plan.wait.why}.` : plan.stuck ? `Stuck: ${plan.stuck}.` : "The worker starts it on the next tick.";
        return { ...text(`${c.id}: ${say(c.want)}. ${first} You get a message when it is met or stuck.`, { goal: c.id }), terminate: true };
      },
    },
    {
      name: "game_recall", label: "Recall",
      description: "What memory knows about an item, a structure or a word: where it can be found (stores, stations, dropped bags, sources) and notes. With note: save a short note at the survivor's position.",
      parameters: { type: "object", properties: { about: { type: "string", description: "an item, a structure type or a word" }, note: { type: "string", description: "a note to save" } }, additionalProperties: false },
      async execute(_id, p) {
        const rt = need().rt, m = rt.memory, b = rt.belief;
        if (typeof p.note === "string" && p.note.trim()) {
          m.note(p.note.trim(), b.pos[0], b.pos[2]);
          return text("noted");
        }
        const word = String(p.about ?? "").trim();
        if (!word) throw new Error("give about (an item or a word) or note");
        const lines = m.about(word).slice(0, 12).map((f) => `${f.kind} ${f.name ?? f.what} at ${Math.round(f.x)}, ${Math.round(f.z)} (${Math.round(b.distance([f.x, 0, f.z]))} m)${f.items?.[word] ? `: ${f.kind === "source" ? "gave" : "holds"} ${f.items[word]} ${word}` : ""}${f.kind === "source" && !f.sure ? ", unconfirmed" : ""}${f.bad && !m.usable(f) ? `, failed: ${f.bad.why}` : ""}`);
        return text(lines.join("\n") || `memory has nothing about ${word}`);
      },
    },
  ];
  for (const t of tools) pi.registerTool(t);

  pi.registerCommand("grunt", {
    description: "grunt: play a game as a player (status, connect <url> <name>, disconnect, brief, trace, protocol)",
    handler: async (args, ctx) => {
      ui = ctx.ui;
      const [sub = "status", ...rest] = args.trim().split(/\s+/).filter(Boolean);
      if (sub === "protocol") return ctx.ui.notify(`grunt protocol ${GRUNT_VERSION} (draft): ${SPEC}`, "info");
      if (sub === "connect") {
        const [url, name, ...more] = rest;
        if (!url || !name) return ctx.ui.notify("usage: /grunt connect <ws://…> <name> [owner…] [persona=<name>]", "warning");
        const persona = more.find((w) => w.startsWith("persona="))?.slice(8);
        const owners = more.filter((w) => !w.startsWith("persona="));
        try {
          const m = await connect(url, name, owners, persona);
          return ctx.ui.notify(`connected to ${url} as ${m.rt.name}; trace ${m.tracePath}`, "info");
        } catch (err) {
          return ctx.ui.notify(`could not connect: ${err instanceof Error ? err.message : String(err)}`, "error");
        }
      }
      if (sub === "disconnect") {
        disconnect();
        return ctx.ui.notify("disconnected", "info");
      }
      if (sub === "trace") {
        if (!mind) return ctx.ui.notify("not connected", "warning");
        const n = Number(rest[0] ?? 15);
        const lines = mind.rt.trace.records.filter((r) => r.kind !== "observation").slice(-n).map((r) => `${(r.t / 1000).toFixed(1)}s ${r.kind} ${JSON.stringify({ ...r, at: undefined, t: undefined, kind: undefined }).slice(0, 160)}`);
        return ctx.ui.notify(`${mind.tracePath}\n${lines.join("\n")}`, "info");
      }
      if (sub === "brief") {
        const s = situation();
        return ctx.ui.notify(s ? brief(s).text || "no brief now: only the frame cards (self, doing, work) apply" : "not connected", "info");
      }
      if (sub === "status") {
        if (!mind) return ctx.ui.notify(`grunt ${GRUNT_PACKAGE_VERSION}, protocol ${GRUNT_VERSION} (draft). Not connected: /grunt connect <url> <name>.`, "info");
        const s = mind.rt.summary();
        return ctx.ui.notify(`grunt ${GRUNT_PACKAGE_VERSION}: ${mind.rt.name} on ${mind.url}, ${s.doing ? `doing ${(s.doing as { skill: string }).skill}` : "idle"}; ${json({ pos: s.pos, vitals: s.vitals })}`, "info");
      }
      ctx.ui.notify(`grunt: unknown subcommand "${sub}". Try /grunt status, connect, disconnect, trace or protocol.`, "warning");
    },
  });

  // While a character is connected, the model gets the Director prompt instead of Pi's coding prompt.
  pi.on("before_agent_start", (event, ctx) => {
    if (ctx?.ui) ui = ctx.ui;
    if (!mind) return;
    event.systemPromptOptions.customPrompt = DIRECTOR;
  });

  let idleSince = Date.now();
  pi.on("agent_start", () => {
    thinking = true;
  });
  pi.on("agent_end", () => {
    thinking = false;
    idleSince = Date.now();
  });
  let shown = "";
  const timer = setInterval(() => {
    if (!mind) return;
    const rt = mind.rt, worker = rt.worker!;
    // If a turn never ended (a model error), do not block wakes forever.
    if (thinking && Date.now() - lastWake > 300_000) thinking = false;
    flushWakes();
    // The status widget: four lines, redrawn when they change.
    const lines = worker.lines(rt);
    if (ui?.setWidget && lines.join("\n") !== shown) (shown = lines.join("\n")), ui.setWidget("grunt", lines);
    // The review: one wake with goals, gains and what is stuck, when nothing else woke the model for 10 minutes.
    const now = Date.now();
    if (thinking || !rt.belief.self?.alive || now - idleSince < IDLE_MS || now - lastWake < (worker.directed ? REVIEW_MS : REVIEW_UNDIRECTED_MS)) return;
    const met = worker.gains.met.splice(0), stored = Object.entries(worker.gains.stocked).map(([i, n]) => `${n} ${i}`);
    worker.gains.stocked = {};
    const stuck = worker.list.filter((c) => c.stuck).map((c) => `${c.id} ${say(c.want)}: ${c.stuck!.why}`);
    const ideas = worker.ideas(rt).map((i) => `- ${i.why}: game_goal {"set": ${JSON.stringify(i.goal)}}`);
    const review = [
      `review: ${Math.round((now - lastWake) / 60_000)} minutes since your last turn.`,
      ...lines.slice(0, 2),
      `met since the last review: ${met.join("; ") || "nothing"}`,
      `stored since the last review: ${stored.join(", ") || "nothing"}`,
      `stuck: ${stuck.join("; ") || "nothing"}`,
      worker.directed ? "You have a goal set." : "You have no goal set. The worker is choosing by its rules.",
      ...(ideas.length ? ["Ideas from the rules (you may pick one, or choose your own):", ...ideas] : []),
      "Keep the goals, or change them with game_goal. If nothing needs changing, end your turn.",
    ];
    wake({ kind: "review", t: rt.belief.now, text: review.join("\n"), data: { met, stuck: stuck.length } });
  }, 2000);
  (timer as { unref?: () => void }).unref?.();

  pi.on("tool_result", (event) => {
    if (!event.toolName.startsWith("game_")) return;
    if (event.isError) lastError = { tool: event.toolName, args: event.input, message: event.content.map((c) => c.text ?? "").join(" ").slice(0, 300) };
    else lastError = undefined;
  });

  pi.on("session_shutdown", () => {
    clearInterval(timer);
    disconnect();
    if (flusher) clearInterval(flusher);
    flusher = null;
  });
}
