// The character's own agenda: what it means to do (from its owners, or its own idea), in order of priority, the
// chores that come round again (looking after the base, keeping a loadout, scouting), and notes of what is worth
// remembering (where things are, who asked what, what was learned). It outlives a session: the extension keeps it in a
// file per character. Times are wall-clock milliseconds, since a game's clock starts again with each session.

export interface Todo {
  id: string;
  text: string;
  /** 1 (first) to 5 (when there is nothing else). */
  priority: number;
  status: "open" | "done" | "dropped";
  /** A chore: due again this many seconds after it was last done. */
  every_s?: number;
  last?: number;
  note?: string;
  /** Whose idea: an owner's, the character's own, or a standing order (the defaults every character has). */
  from: "owner" | "self" | "standing";
  key?: string;
  at: number;
}

export interface Note {
  id: string;
  text: string;
  tags: string[];
  at: number;
}

/** Each survivor maintains its gear, base and knowledge of the map. */
export const STANDING: Omit<Todo, "id" | "status" | "at" | "from">[] = [
  { key: "loadout", text: "keep a basic loadout: a pick, a hatchet, a bow and 20 arrows (game_do kit makes what is missing; the bow waits for level 10, so make the rest)", priority: 2, every_s: 900 },
  { key: "upkeep", text: "look after the base (game_do upkeep: repairs damage, empties the harvesters into the stores, stashes a heavy bag)", priority: 2, every_s: 600 },
  { key: "progress", text: "advance a useful unlock, gather its materials and build it for yourself or the tribe", priority: 3, every_s: 1200 },
  { key: "scout", text: "scout drinking water, game and resource patches. Hunt for supplies or tame a suitable wild creature when prepared. Share confirmed discoveries", priority: 4, every_s: 1800 },
];

/** What a companion does for its owner when not asked anything: be near, bring them what they need, find more. */
export const COMPANION: Omit<Todo, "id" | "status" | "at" | "from">[] = [
  { key: "near", text: "meet up when a delivery, rescue or shared job needs both players. Between meetings advance your own gear and the tribe's stores", priority: 4, every_s: 600 },
  { key: "help", text: "help your owner unasked: gather near them what a base always wants (wood, thatch, stone, fiber) with game_do gather, and when you carry a good load put it at their feet (game_do give) or in the tribe's box (game_do stash)", priority: 2, every_s: 300 },
  { key: "pins", text: "a resource pin of your team's (game_look's pins) is a place to gather: go there (game_do travel {\"pin\": id}), gather what is there, and bring the load back (game_do give)", priority: 2, every_s: 600 },
  { key: "find", text: "scout the land near your owner you have not seen (game_do explore) and pin what is worth gathering for the team (game_do pin {\"kind\": \"resource\"})", priority: 3, every_s: 900 },
];

const STOP = new Set(["the", "and", "for", "where", "what", "who", "which", "with", "that", "this", "there", "are", "was", "about", "from", "have", "has", "our", "its"]);

export class Agenda {
  todos: Todo[] = [];
  notes: Note[] = [];
  private n = 0;
  private owned = false;

  static from(json: unknown): Agenda {
    const a = new Agenda();
    const j = (json ?? {}) as { todos?: Todo[]; notes?: Note[]; n?: number };
    a.todos = Array.isArray(j.todos) ? j.todos : [];
    a.notes = Array.isArray(j.notes) ? j.notes : [];
    a.n = typeof j.n === "number" ? j.n : a.todos.length + a.notes.length;
    return a;
  }

  toJSON(): object {
    return { todos: this.todos, notes: this.notes, n: this.n };
  }

  /** The standing orders, if the agenda has none yet, and a companion's for a character with owners. */
  standing(now: number, owned = false): void {
    this.owned = owned;
    for (const s of owned ? [...COMPANION, ...STANDING] : STANDING) {
      const had = this.todos.find((t) => t.key === s.key);
      // Kept from an earlier session: its wording and timing as the standing orders say now, its history as it was.
      if (had) {
        if (s.key === "near" && had.priority === 1 && had.every_s === 120) had.priority = s.priority;
        Object.assign(had, { text: s.text, every_s: s.every_s });
      } else this.todos.push({ ...s, id: `t${++this.n}`, status: "open", from: "standing", at: now, last: 0 });
    }
  }

  add(text: string, o: { priority?: number; every_s?: number; from?: Todo["from"]; now: number }): Todo {
    const t: Todo = { id: `t${++this.n}`, text, priority: Math.min(5, Math.max(1, Math.round(o.priority ?? 3))), status: "open", from: o.from ?? "self", at: o.now, ...(o.every_s ? { every_s: o.every_s, last: 0 } : {}) };
    this.todos.push(t);
    return t;
  }

  get(id: string): Todo {
    const t = this.todos.find((x) => x.id === id);
    if (!t) throw new Error(`no ${id} on the agenda: ${this.todos.filter((x) => x.status === "open").map((x) => x.id).join(", ") || "it is empty"}`);
    return t;
  }

  /** Done: a chore comes round again in its time; anything else is closed. */
  done(id: string, now: number, note?: string): Todo {
    const t = this.get(id);
    if (t.every_s) t.last = now;
    else t.status = "done";
    if (note) t.note = note;
    return t;
  }

  private available(t: Todo): boolean {
    return t.status === "open" && (this.owned || t.from !== "standing" || !COMPANION.some((c) => c.key === t.key));
  }

  /** What is due now, first things first: open items, and chores whose time has come round. */
  due(now: number): Todo[] {
    return this.todos
      .filter((t) => this.available(t) && (!t.every_s || now - (t.last ?? 0) >= t.every_s * 1000))
      .sort((a, b) => a.priority - b.priority || (a.last ?? a.at) - (b.last ?? b.at));
  }

  remember(text: string, tags: string[], now: number): Note {
    const n: Note = { id: `n${++this.n}`, text, tags, at: now };
    this.notes.push(n);
    if (this.notes.length > 300) this.notes.shift();
    return n;
  }

  /** Notes about something: the words of the query in their text or tags, the most matching and latest first. */
  recall(query: string, max = 8): Note[] {
    const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !STOP.has(w));
    const score = (n: Note) => words.filter((w) => n.text.toLowerCase().includes(w) || n.tags.some((t) => t.toLowerCase().includes(w))).length;
    return this.notes.map((n) => ({ n, s: score(n) })).filter((x) => x.s > 0 || !words.length).sort((a, b) => b.s - a.s || b.n.at - a.n.at).slice(0, max).map((x) => x.n);
  }

  /** The agenda as the Director reads it. */
  said(now: number, max = 8): string {
    const due = new Set(this.due(now).map((t) => t.id));
    const open = this.todos.filter((t) => this.available(t)).sort((a, b) => Number(due.has(b.id)) - Number(due.has(a.id)) || a.priority - b.priority);
    const line = (t: Todo) => `${t.id} (${t.priority}${t.every_s ? `, every ${Math.round(t.every_s / 60)} min` : ""}${due.has(t.id) ? ", due" : ""}): ${t.text}${t.note ? ` [${t.note}]` : ""}`;
    return open.slice(0, max).map(line).join("\n") || "nothing";
  }
}
