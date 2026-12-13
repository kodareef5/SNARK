import { chooseGoal, needStatus, Progress, RECOVER } from "../shared/autopilot/worker.ts";
// The worker picks the survivor's next task. Nothing else starts routine work.
//
// - It keeps a list of goals, in priority order: pushed goals, the Director's goal, then goals it chose itself.
// - When the body is free, it resolves the first goal that has work into one step (grunt/goals.ts) and starts it.
// - It also starts side tasks (craft, level up, pin) from the same plan.
// - A reflex or a Director errand cancels the worker's task. The worker then resolves the goal again from scratch.
// - A step must reduce what is left of its goal. If it does not, the worker bans that step for 1, 4, then 16 minutes.
// - A goal with no allowed step is stuck. The worker reports it once and moves to the next goal.

import { count, type Items, go, isThe, keyOf, learn, resolve, type Resolved, say, smallPrey, type Site, type Step, thingAt, type View, type Want, weighs } from "./goals.ts";
import { chosen, type Moment } from "./decide.ts";
import { PAR } from "./know.ts";
import { goalMoment, situation, type Situation, stuckMoment } from "./jev.ts";
import { candidates, chance, sideWork } from "./judge.ts";
import { foodSlot } from "./survival.ts";
import type { Runtime, Task } from "./runtime.ts";

export interface Commitment {
  id: string;
  want: Want;
  /** Who set it. Director goals run before the worker's own. */
  from: "director" | "self";
  why?: string;
  at: number;
  /** Runs before the goal. */
  pushed?: true;
  stuck?: { why: string; at: number };
  /** Skip this goal until this time (a forge is smelting). */
  wait?: number;
  path?: string[];
  bill?: Items;
}

interface Running {
  step: Step;
  task: Task;
  before: number;
  goal: Commitment | null;
}

/** How long the body waits for Jev's first answer at a fork before the rules choose. */
const HOLD_MS = 800;
/** Below this health the worker starts no risky step. */
const RISK_HEALTH = 0.6;
/** At this share of max weight the worker stores the load before gathering more. */
const HEAVY = 0.85;
const ADDS_WEIGHT = ["harvest", "gather", "hunt", "loot"];
/** Body skills that work without walking. */
const STAYS = ["stash", "unload", "craft", "peek", "light", "level_up"];
const MAX_OWN = 8;

export class Worker {
  list: Commitment[] = [];
  /** Bumped on every change that should be saved. */
  changed = 0;
  /** Goals met and items stored since the last review. */
  gains: { met: string[]; stocked: Items } = { met: [], stocked: {} };
  private n = 0;
  private readonly progress = new Progress();
  /** Build sites by structure name, shared by every goal that needs that structure. Saved. */
  sites: Record<string, Site> = {};
  private body: Running | null = null;
  private side: Running | null = null;
  private next = 0;
  private nextVitals = 0;
  feeding = false;
  private lastChance = -Infinity;
  /** Game time when the last worker task ended. */
  private settledAt = -Infinity;
  /** The inventory observation count when the last worker task ended. */
  private settledSeq = 0;
  /** The last step was blocked by weight. The next round must store the load or ban the step. */
  private tooHeavy = false;
  /** Finished steps waiting for a fresh observation before they are judged. */
  private readonly toJudge: { run: Running; seq: number; at: number }[] = [];
  /** Set while resolving when Jev's first answer for a fork is on its way: the body waits a moment for it. */
  private holding = false;
  /** Forks whose Jev pick is already in the trace. */
  private readonly logged = new Set<string>();
  /** Self-chosen goals stuck and waiting for Jev's verdict, by goal id. */
  private readonly verdicts = new Map<string, Moment>();
  /** When a self-chosen goal was dropped, by goal key. */
  private readonly dropped = new Map<string, number>();
  /** When each stuck reason was last reported, by goal key and reason. */
  private readonly told = new Map<string, number>();

  static from(json: unknown): Worker {
    const w = new Worker();
    const j = (json ?? {}) as { list?: Commitment[]; n?: number; sites?: Record<string, Site> };
    if (j.sites && typeof j.sites === "object") w.sites = j.sites;
    if (Array.isArray(j.list)) w.list = j.list.filter((c) => c && c.want && typeof c.want.kind === "string");
    w.n = typeof j.n === "number" ? j.n : w.list.length;
    return w;
  }

  toJSON(): object {
    return { list: this.list.map(({ path: _p, bill: _b, ...c }) => c), n: this.n, sites: this.sites };
  }

  // --- The goal list ---------------------------------------------------------------------------------------------

  /** Sets the goal. A Director goal replaces the Director's previous goal. Pushed goals stay first. */
  set(want: Want, from: Commitment["from"], why: string | undefined, now: number): Commitment {
    if (from === "director") this.list = this.list.filter((c) => c.from !== "director" || c.pushed);
    return this.add({ want, from, why, at: now }, from === "director" ? this.list.filter((c) => c.pushed).length : this.list.length);
  }

  /** Adds a goal that runs first. The other goals continue after it. */
  push(want: Want, from: Commitment["from"], why: string | undefined, now: number): Commitment {
    return this.add({ want, from, why, at: now, pushed: true }, 0);
  }

  private add(c: Omit<Commitment, "id">, at: number): Commitment {
    const same = this.list.find((x) => keyOf(x.want) === keyOf(c.want));
    if (same) this.list.splice(this.list.indexOf(same), 1);
    const made: Commitment = { id: `g${++this.n}`, ...c };
    if (made.why === undefined) delete made.why;
    this.list.splice(Math.min(at, this.list.length), 0, made);
    this.changed++;
    return made;
  }

  drop(id: string): Commitment | undefined {
    const c = this.list.find((x) => x.id === id);
    if (!c) return undefined;
    this.list.splice(this.list.indexOf(c), 1);
    this.changed++;
    return c;
  }

  /** `upTo`: reserve the items of that goal and the goals before it. Items held for later goals may be stored. */
  private view(rt: Runtime, upTo?: Commitment | null): View {
    const mem = rt.memory, now = mem.now();
    const reserved: Items = {}, held: Items = {};
    for (const c of this.list) {
      if (c === upTo) Object.assign(held, reserved);
      for (const [i, n] of Object.entries(c.bill ?? {})) reserved[i] = Math.max(reserved[i] ?? 0, n);
      if (c === upTo) break;
    }
    return { b: rt.belief, mem, now, home: mem.home(), reserved, held, sites: this.sites, barred: (sig) => this.progress.barred(sig, now), failure: (sig) => this.progress.failure(sig), ...(rt.decider ? { choose: (m, q) => this.choose(rt, m, q) } : {}) };
  }

  /** Jev's pick for a fork, or undefined. Holds the body while a first answer is on its way. */
  private choose(rt: Runtime, m: Moment, question: string): string | undefined {
    const d = rt.decider!;
    const answers = d.answers(m);
    if (!answers) {
      if (d.pending(m, HOLD_MS)) this.holding = true;
      return undefined;
    }
    const pick = chosen(answers, question);
    // Each fork's pick is traced once, next to the rules' choice (the first option).
    const tag = `${m.kind}:${m.key}`;
    if (!this.logged.has(tag)) {
      this.logged.add(tag);
      if (this.logged.size > 500) this.logged.clear();
      const q = m.questions[question];
      const rules = q?.type === "choice" ? Object.keys(q.criteria)[0] : undefined;
      rt.trace.record("jev-pick", { moment: m.kind, pick: pick ?? null, rules, agree: pick === undefined || pick === rules, confidence: answers[question]?.confidence ?? null });
    }
    return pick;
  }

  /** What a want resolves to right now. Used to tell the Director the first step of a new goal. */
  plan(rt: Runtime, want: Want): Resolved {
    return resolve(want, this.view(rt));
  }

  // --- Picking the next step --------------------------------------------------------------------------------------

  /** Runs every tick. Starts a body step and a side step when those lanes are free. */
  step(rt: Runtime): void {
    const b = rt.belief;
    if (!b.self?.alive || !b.inventory) return;
    if (b.now >= this.nextVitals) {
      rt.trace.record("survivor", { pos: b.pos, vitals: b.self.vitals, level: b.self.level, doing: rt.current?.skill ?? null, alongside: rt.sideTasks.map((t) => t.skill) });
      this.nextVitals = b.now + 60_000;
    }
    // After a task ends, wait for an inventory observation newer than its end. An old count would repeat the step.
    if (b.inventorySeq <= this.settledSeq && b.now - this.settledAt < 1500) return;
    const cur = rt.current;
    const bodyFree = (!cur || cur.by === "idle") && !rt.waiting.length;
    const sideFree = !this.side;
    if ((!bodyFree && !sideFree) || b.now < this.next) return;
    this.next = b.now + 300;
    this.holding = false;
    this.judgeDue(rt);
    this.applyVerdicts(rt);
    let v = this.view(rt);
    if (bodyFree && this.meal(rt, v, sideFree)) return;
    let bodyStep: Step | null = null, goal: Commitment | null = null;
    const sides: { step: Step; goal: Commitment }[] = [];
    for (const c of [...this.list]) {
      if (c.wait && v.now < c.wait) continue;
      delete c.wait;
      // A bag goal heavier than the survivor can carry (one saved before the weights were known) stalls: stuck, said.
      const cap = b.self?.vitals.weight?.[1], load = c.want.kind === "have" ? weighs(b, c.want.items) : undefined;
      if (cap && load !== undefined && load > cap * 0.9) {
        this.block(rt, c, `these weigh about ${Math.round(load)} together; the survivor carries ${Math.round(cap)}. Ask for less, or use a stock goal`);
        continue;
      }
      const r = resolve(c.want, this.view(rt, c));
      if (r.met) {
        this.met(rt, c);
        continue;
      }
      c.path = r.path;
      c.bill = r.bill;
      for (const s of r.side) sides.push({ step: s, goal: c });
      if (r.body && this.fit(r.body, v)) {
        if (c.stuck) delete c.stuck, this.changed++;
        bodyStep = r.body;
        goal = c;
        break;
      }
      if (r.wait) {
        c.wait = r.wait.until;
        rt.trace.record("work", { event: "wait", goal: c.id, why: r.wait.why, for_s: Math.round((r.wait.until - v.now) / 1000) });
      } else if (!r.side.length) this.block(rt, c, r.stuck ?? (r.body ? `"${r.body.why}" failed: ${this.progress.failure(r.body.sig) ?? "unknown"}` : "no step found"));
    }
    v = this.view(rt, goal);
    if (bodyFree) {
      // No goal has work: add one from the rules judge and resolve it on the next tick.
      if (!bodyStep && this.takeUp(rt, v)) return void (this.next = b.now);
      // A damaged base is repaired before the worker's own goals. upkeep also empties harvesters and stores a heavy bag.
      if ((!goal || goal.from === "self") && b.damaged.size) {
        const repair: Step = { skill: "upkeep", args: {}, lane: "body", sig: "upkeep", why: "repair the damaged base", left: (u) => u.b.damaged.size };
        if (this.fit(repair, v)) (bodyStep = repair), (goal = null);
      }
      // At most once a minute, a hunt or tame in reach replaces a step of the worker's own goal.
      if ((!goal || goal.from === "self") && b.now - this.lastChance > 60_000) {
        const hunt = chance(v);
        if (hunt && this.fit(hunt, v)) (bodyStep = hunt), (goal = null), (this.lastChance = b.now);
      }
      // Jev's first answer for a fork is on its way: wait a moment rather than start the rules' choice.
      if (this.holding) return void (this.next = b.now + 100);
      // Clear the flag before starting: a step that fails at once sets it again.
      const heavy = this.tooHeavy;
      this.tooHeavy = false;
      const lighten = this.carry(v, bodyStep, heavy, goal);
      // The last step was blocked by weight and there is nothing to store or drop: ban the step instead of repeating it.
      if (heavy && !lighten && bodyStep && ADDS_WEIGHT.includes(bodyStep.skill)) this.strike(rt, bodyStep, v.now, "too heavy, and nothing to store");
      // Cannot walk and nothing to store or drop now: wait instead of starting moves that will fail.
      else if (!lighten && b.self.status.includes("overloaded") && bodyStep && !STAYS.includes(bodyStep.skill)) this.next = b.now + 5000;
      else if (lighten ?? bodyStep) this.start(rt, (lighten ?? bodyStep)!, goal);
    }
    if (sideFree) {
      const beside = sides.find((s) => this.fit(s.step, v)) ?? null;
      const own = beside ? null : sideWork(v);
      if (beside) this.start(rt, beside.step, beside.goal);
      else if (own) this.start(rt, own, null);
    }
  }

  /** Resolve an immediate meal without replacing the Director's goal or starting an open-ended search. */
  private meal(rt: Runtime, v: View, sideFree: boolean): boolean {
    const b = v.b, food = b.vital("food");
    if (food >= RECOVER.food) this.feeding = false;
    if ((!this.feeding && !needStatus(food, "auto")) || b.self?.mount || b.self?.status.includes("overloaded") || foodSlot(b)) return false;
    if (!b.inventory?.craftable.some(r => r.item === "meat_cooked" && r.fired)) return false;
    const reach = needStatus(food, "critical") ? 80 : 24;
    const nearby = (x: number, z: number) => Math.hypot(x - b.pos[0], z - b.pos[2]) <= reach;
    if (b.find(t => (t.type === "bush" || t.disposition === "hostile") && b.age(t.seen) < 3000 && nearby(t.pos[0], t.pos[2])).length) return false;
    const stored = (name: string) => v.mem.holds(name).some(({ fact }) => nearby(fact.x, fact.z));
    if (!stored("meat_cooked") && !stored("meat") && !b.count("meat") && !smallPrey(b)) return false;
    const plan = resolve({ kind: "have", items: { meat_cooked: 1 } }, { ...v, meal: true, choose: undefined });
    const action = plan.body ?? plan.side[0];
    if (!action) return !!plan.wait;
    if (action.skill === "explore" || !this.fit(action, v)) return false;
    this.feeding = true;
    if (action.lane === "body" || sideFree) this.start(rt, action, null);
    return true;
  }

  /** True if the step is not banned and is safe at the current health. */
  private fit(step: Step, v: View): boolean {
    return !v.barred(step.sig) && (!step.risky || v.b.vital("health") >= RISK_HEALTH);
  }

  /** Adds the best candidate from the rules judge that is not already in the list. */
  private takeUp(rt: Runtime, v: View): boolean {
    const have = new Set(this.list.map((c) => keyOf(c.want)));
    const taken = rt.claims().map((c) => c.job.toLowerCase());
    // Skip goals dropped as stuck in the last 10 minutes, so the same goal is not re-added under a new id.
    const options = candidates(v).filter((c) => !have.has(c.key) && !taken.includes(say(c.want).toLowerCase()) && v.now - (this.dropped.get(c.key) ?? -Infinity) > 600_000);
    if (!options.length) return false;
    // Jev picks among the judge's candidates; the rules' best score stands when it cannot.
    const rules = rt.judge("goal.next", options.map((o) => o.key), { candidates: options.map(({ key, why, score }) => ({ key, why, score })) });
    let pick: string | undefined;
    if (rt.decider && options.length > 1) {
      const base = Object.entries(this.sites).filter(([, s]) => s.pieces && (s.built ?? 0) >= s.pieces).map(([w, s]) => `${w}${s.tier ? ` in ${s.tier}` : ""}`);
      const ranked = [...options.filter((o) => o.key === rules), ...options.filter((o) => o.key !== rules)].slice(0, 8);
      const facts = {
        has_tools: count(v.b, "pick") > 0 && count(v.b, "hatchet") > 0,
        base,
        stores_low: Object.entries(PAR).filter(([i, n]) => rt.memory.stock(i) < n).map(([i]) => i),
        next_base_step: options.find((o) => o.why.startsWith("next base step"))?.why.replace("next base step: ", "") ?? null,
      };
      const m = goalMoment(ranked.map((o) => ({ key: o.key, when: o.when })), facts);
      pick = this.choose(rt, m, "goal");
      if (pick === undefined && this.holding) return false;
    }
    const key = chooseGoal(options, pick ?? rules);
    const chosen = options.find((o) => o.key === key)!;
    const own = this.list.filter((c) => c.from === "self");
    if (own.length >= MAX_OWN) {
      const out = own.find((c) => c.stuck) ?? own[0]!;
      this.dropped.set(keyOf(out.want), v.now);
      this.drop(out.id);
    }
    const c = this.set(chosen.want, "self", chosen.why, v.now);
    rt.trace.record("work", { event: "set", goal: c.id, want: say(c.want), from: "self", why: chosen.why });
    this.tellTribe(rt, c, "on it");
    return true;
  }

  /** Tells the tribe about a build or stock goal, so two grunts do not take the same one. One line per event. */
  tellTribe(rt: Runtime, c: Commitment, word: "on it" | "done" | "stuck", why?: string): void {
    const team = rt.belief.self?.team;
    if (!team?.name || team.members.filter((m) => m.online).length < 2) return;
    if (c.want.kind !== "built" && c.want.kind !== "stock") return;
    rt.start("say", { text: `${word}: ${say(c.want)}${why ? ` - ${why.slice(0, 100)}` : ""}`, channel: "group" }, "worker");
  }

  /** A step that stores a heavy load before more gathering, or drops it when the survivor cannot walk. */
  private carry(v: View, next: Step | null, force = false, goal: Commitment | null = null): Step | null {
    const b = v.b, fast = !!b.self?.status.includes("overloaded");
    if (!fast && !force && (b.weightFraction() < HEAVY || !next || !ADDS_WEIGHT.includes(next.skill))) return null;
    const load = b.weightFraction();
    const lighter = (u: View) => (u.b.weightFraction() < load - 0.02 ? 0 : 1);
    for (const store of v.mem.stores(b.pos[0], b.pos[2])) {
      const it = thingAt(b, store, isThe(store));
      const sig = `carry:${Math.round(store.x)},${Math.round(store.z)}`;
      if (v.barred(sig) || (fast && (!it || b.distance(it.pos) > 3))) continue;
      if (!it) return go(v, store.x, store.z, `go store the load in the ${store.name ?? store.what}`, store);
      return { skill: "stash", args: { to: it.id, kinds: ["resource", "structure"], keep: keepFor(v, next, goal) }, lane: "body", sig, why: `store the load in the ${store.name ?? store.what}`, left: lighter, fact: store };
    }
    // No usable box: drop surplus bulk here. Memory records it as a drop to come back for.
    if ((fast || force) && !v.barred("carry:unload")) return { skill: "unload", args: { below: HEAVY, keep: keepFor(v, next, goal) }, lane: "body", sig: "carry:unload", why: fast ? "drop load, too heavy to walk" : "drop bulk, too heavy to gather", left: (u) => (u.b.weightFraction() < load - 0.02 ? 0 : 1) };
    return null;
  }

  // --- Running a step ---------------------------------------------------------------------------------------------

  private start(rt: Runtime, step: Step, goal: Commitment | null): void {
    const v = this.view(rt, goal);
    // Repeats count only while the step's job does not shrink: batches of the same craft are fine.
    const before = step.left(v);
    if (!this.progress.start(step.sig, v.now, before)) {
      rt.trace.record("work", { event: "strike", sig: step.sig, why: this.progress.failure(step.sig) });
      return;
    }
    let task: Task;
    try {
      task = rt.start(step.skill, step.args, "worker");
    } catch (err) {
      this.strike(rt, step, v.now, err instanceof Error ? err.message : String(err));
      return;
    }
    const run: Running = { step, task, before, goal };
    rt.trace.record("work", { event: "step", goal: goal?.id ?? null, ...(goal?.path ? { path: goal.path } : {}), step: { skill: step.skill, sig: step.sig, why: step.why, lane: step.lane }, task: task.id });
    // The task finished inside rt.start, before this.body was set, so closed() did not see it.
    if (task.status !== "running") return this.settle(rt, run);
    if (step.lane === "body") this.body = run;
    else this.side = run;
  }

  /** The runtime calls this when a worker task ends. */
  closed(rt: Runtime, task: Task): void {
    const run = this.body?.task === task ? this.body : this.side?.task === task ? this.side : null;
    if (!run) return;
    if (run === this.body) this.body = null;
    else this.side = null;
    this.settle(rt, run);
  }

  /** Checks the step reduced what was left. If not, bans the step and marks the memory fact it used as failed. */
  private settle(rt: Runtime, run: Running): void {
    const { step, task } = run;
    this.settledAt = rt.belief.now;
    // Pick the next step as soon as the fresh inventory arrives, without the usual 300 ms spacing.
    this.next = 0;
    this.settledSeq = rt.belief.inventorySeq;
    void rt.refresh();
    // A reflex or an errand cancelled it. That is not a failure.
    if (task.status === "cancelled") return this.progress.cancel(step.sig);
    if (step.for) learn(step.for, step.skill, task.result, this.sites), this.changed++;
    // Whether it helped is judged once the game's update after it has arrived, not on the bag as it was.
    // The count from before the refresh above: the refresh may answer at once.
    this.toJudge.push({ run, seq: this.settledSeq, at: rt.belief.now });
  }

  /** Judges finished steps once an observation newer than their end has arrived, or after 1.5 s. */
  private judgeDue(rt: Runtime): void {
    const b = rt.belief;
    while (this.toJudge.length) {
      const j = this.toJudge[0]!;
      if (b.inventorySeq <= j.seq && b.now - j.at < 1500) return;
      this.toJudge.shift();
      this.judge(rt, j.run);
    }
  }

  private judge(rt: Runtime, run: Running): void {
    const { step, task } = run;
    const v = this.view(rt, run.goal);
    const reason = String(task.result?.data?.reason ?? "");
    const after = step.left(v);
    if (after >= run.before && reason === "weight" && !step.sig.startsWith("carry:")) return void (this.tooHeavy = true);
    const why = task.result?.summary ?? task.status;
    if (this.progress.settle(step.sig, v.now, run.before, after, why)) {
      if (["stash", "unload", "drop"].includes(step.skill)) this.progress.lighter();
      const moved = task.result?.data?.moved as Items | undefined;
      if (step.skill === "stash" && moved && (step.sig.startsWith("stash:") || step.sig.startsWith("carry:"))) {
        for (const [i, n] of Object.entries(moved)) if (n > 0) this.gains.stocked[i] = (this.gains.stocked[i] ?? 0) + n;
        rt.trace.record("work", { event: "gain", goal: run.goal?.id ?? null, what: moved });
      }
      return;
    }
    rt.trace.record("work", { event: "strike", sig: step.sig, why: why.slice(0, 160) });
    if (step.fact && rt.memory.facts.includes(step.fact)) rt.memory.fail(step.fact, ["refused", "unreachable", "full"].includes(reason) ? reason : "empty");
  }

  private strike(rt: Runtime, step: Step, now: number, why: string): void {
    const n = this.progress.strike(step.sig, now, why);
    rt.trace.record("work", { event: "strike", sig: step.sig, n, why: why.slice(0, 160) });
  }

  private met(rt: Runtime, c: Commitment): void {
    this.drop(c.id);
    this.gains.met.push(say(c.want));
    // Record the cleared ring. The judge cannot check it from a distance.
    if (c.want.kind === "cleared" && c.from === "self") rt.memory.put("note", `cleared ${c.want.radius}`, c.want.x, c.want.z, { sure: true });
    rt.trace.record("work", { event: "met", goal: c.id, want: say(c.want), from: c.from });
    this.tellTribe(rt, c, "done");
    rt.report({ kind: "goal", text: `done: ${say(c.want)}`, data: { event: "met", goal: c.id, from: c.from, want: say(c.want) } });
  }

  private block(rt: Runtime, c: Commitment, why: string): void {
    if (c.stuck?.why === why) return;
    const now = rt.memory.now();
    c.stuck = { why, at: now };
    this.changed++;
    // A goal can leave and re-enter the same stuck state. Report each reason at most once per 10 minutes.
    const key = `${keyOf(c.want)}:${why}`;
    if (now - (this.told.get(key) ?? -Infinity) < 600_000) return;
    this.told.set(key, now);
    rt.trace.record("work", { event: "stuck", goal: c.id, want: say(c.want), from: c.from, why });
    this.tellTribe(rt, c, "stuck", why);
    // Jev judges a stuck goal of the worker's own: keep it, drop it, or ask Haiku.
    if (c.from === "self" && rt.decider) {
      const m = stuckMoment(say(c.want), why, this.list.length - 1, this.situation(this.view(rt)));
      rt.decider.answers(m);
      this.verdicts.set(c.id, m);
    }
    rt.report({ kind: "goal", text: `stuck: ${say(c.want)}. ${why}`, data: { event: "stuck", goal: c.id, from: c.from, want: say(c.want), why } });
  }

  /** Applies Jev's verdicts on stuck goals once they have arrived. */
  private applyVerdicts(rt: Runtime): void {
    for (const [id, m] of [...this.verdicts]) {
      const c = this.list.find((x) => x.id === id);
      if (!c?.stuck) {
        this.verdicts.delete(id);
        continue;
      }
      const answers = rt.decider!.answers(m);
      if (!answers && rt.decider!.pending(m, 30_000)) continue;
      this.verdicts.delete(id);
      const verdict = chosen(answers, "next") ?? "keep";
      rt.trace.record("jev-pick", { moment: "stuck", pick: verdict, rules: "keep", agree: verdict === "keep", confidence: answers?.next?.confidence ?? null });
      if (verdict === "drop") {
        this.dropped.set(keyOf(c.want), rt.memory.now());
        this.drop(c.id);
        rt.trace.record("work", { event: "drop", goal: c.id, want: say(c.want), by: "jev" });
      } else if (verdict === "ask") {
        rt.report({ kind: "goal", text: `stuck: ${say(c.want)}. ${c.stuck.why}`, data: { event: "stuck", goal: c.id, from: c.from, want: say(c.want), why: c.stuck.why, escalate: true } });
      }
    }
  }

  private situation(v: View): Situation {
    const b = v.b, danger = b.find((t) => t.disposition === "hostile" && b.distance(t.pos) < 30 && b.age(t.seen) < 5000).length > 0;
    return situation(b.weightFraction(), b.vital("health"), danger);
  }

  /** Goal ideas for the Director from the rules judge, with a ready game_goal argument. Not in the list yet. */
  ideas(rt: Runtime, n = 5): { why: string; goal: Want }[] {
    const have = new Set(this.list.map((c) => keyOf(c.want)));
    return candidates(this.view(rt)).filter((c) => !have.has(c.key)).slice(0, n).map((c) => ({ why: c.why, goal: c.want }));
  }

  /** True if the Director has a goal in the list. */
  get directed(): boolean {
    return this.list.some((c) => c.from === "director");
  }

  // --- Status ---------------------------------------------------------------------------------------------------

  /** Status for game_look: goals, the body task, the side task, recent gains. */
  status(rt: Runtime): Record<string, unknown> {
    const now = rt.memory.now();
    const line = (c: Commitment) => ({ id: c.id, want: say(c.want), from: c.from === "self" ? "self" : "director", ...(c.why ? { why: c.why } : {}), ...(c.path?.length ? { now_on: c.path.at(-1) } : {}), ...(c.stuck ? { stuck: c.stuck.why } : {}), ...(c.wait && c.wait > now ? { waiting_s: Math.round((c.wait - now) / 1000) } : {}) });
    return {
      goals: this.list.map(line),
      body: this.body ? this.body.step.why : (rt.current ? `${rt.current.skill} (${rt.current.by === "arbiter" ? "reflex" : rt.current.by === "director" ? "errand" : rt.current.by})` : null),
      beside: this.side ? this.side.step.why : null,
      gains: { met: this.gains.met.slice(-6), stocked: this.gains.stocked },
      ideas: this.ideas(rt).map((i) => `${i.why}: game_goal {"set": ${JSON.stringify(i.goal)}}`),
    };
  }

  /** Four status lines for the Pi widget: goal, tasks, last gain, what is stuck. */
  lines(rt: Runtime): string[] {
    const top = this.list.find((c) => !c.stuck && !(c.wait && c.wait > rt.memory.now())) ?? this.list[0];
    const stuck = this.list.filter((c) => c.stuck);
    const stocked = Object.entries(this.gains.stocked).map(([i, n]) => `${n} ${i}`).join(", ");
    return [
      `goal: ${top ? `${say(top.want)}${top.path && top.path.length > 1 ? ` > ${top.path.at(-1)}` : ""}${top.from === "self" ? " (self-chosen)" : ""}` : "none"}`,
      `doing: ${this.body ? this.body.step.why : (rt.current?.skill ?? "nothing")}${this.side ? ` + ${this.side.step.why}` : ""}`,
      `gained: ${this.gains.met.at(-1) ?? "nothing yet"}${stocked ? `; stored ${stocked}` : ""}`,
      `stuck: ${stuck.length ? stuck.map((c) => `${say(c.want)}: ${c.stuck!.why}`).join("; ").slice(0, 160) : "nothing"}`,
    ];
  }
}

/** What a load-shedding step keeps: what earlier goals reserve, and what the step in hand is gathering for. Without
 * the second, a batch's wood is dropped to make room for its fiber, then fetched again. */
function keepFor(v: View, next: Step | null, goal: Commitment | null): Items {
  const keep: Items = { ...v.reserved };
  for (const want of [next?.for, goal?.want]) {
    if (want?.kind === "have") for (const [i, n] of Object.entries(want.items)) keep[i] = Math.max(keep[i] ?? 0, n);
  }
  return keep;
}
