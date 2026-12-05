// Each tribe's signal: a short list of the uplinks that link it, with their reach, as server/tekpower.ts keeps power. The
// uplink module says which dishes link (`links.set`, `links.clear`); a change to a dish, an alliance or a tribe makes the
// lists again, and nothing is stepped. A dish shared with allies is on their lists too.
//
// A survivor is told its tribe's dishes with their ion charges and wait, whether it has signal, whether a helmet may use it
// and whether the ion cannon answers it (OWN_UPLINK). These are asked once a second, staggered by survivor, and at once
// when its tribe's dishes or its own tribe change.

import { TICK_RATE } from "../shared/coords.ts";
import { OWN_UPLINK } from "../shared/net/protocol.ts";
import { UPLINK_LINKED, writeUplinks, type UplinkRow } from "../shared/net/uplink.ts";
import { event, type Bus } from "./events/bus.ts";
import type { EventData } from "./api/module.ts";
import type { Client, GameServer } from "./game.ts";
import { Signal } from "./signal.ts";
import type { Where } from "./tekpower.ts";
import type { ServerWorld } from "./world.ts";

/** A dish as it stands now: its tribe, place and state short of linking (UPLINK_OFF, _BLOCKED or _IDLE), or null while it stands nowhere. */
export type DishAt = (id: number) => { readonly team: number; readonly x: number; readonly z: number; readonly state: number } | null;

/** What a dish asks of its module before it is used: a far view, a creature search, an ion strike (catalog.ts). */
export type UplinkAsk = "view" | "search" | "ion";

interface Link {
  radius: number;
  allies: boolean;
}

interface Watched {
  team: number;
  x: number;
  z: number;
  on: boolean;
  where: Where;
}

/** What a session was last found to have: the tribe, its rows' stamp and the lists it was worked out for, its signal, and whether a helmet may use it. */
interface Seen {
  team: number;
  stamp: number;
  lists: number;
  signal: boolean;
  helmet: boolean;
  ion: boolean;
  /** The tribe's dishes' charges and waits as last told, and a serial that moves when they change. */
  charged: string;
  serial: number;
}

/** Each link takes five numbers on its recipients' lists: its tribe, x, z, reach squared and its dish's id. */
const STRIDE = 5;
const NONE: readonly UplinkRow[] = [];
const ASKS: Readonly<Record<UplinkAsk, number>> = { view: event("uplink.view"), search: event("uplink.search"), ion: event("uplink.ion") };

export class Coverage {
  /** A watched thing's signal may have turned: its id and whether it is linked now. */
  readonly onLink = new Signal<[id: number, on: boolean]>();
  /** Times the lists were made again. */
  recomputes = 0;
  private readonly world: ServerWorld;
  private readonly bus: Bus;
  private readonly dishAt: DishAt;
  /** Every dish, linked or not, by id. */
  private readonly dishes = new Set<number>();
  private readonly links = new Map<number, Link>();
  /** By team, the links that reach it, its own and its allies' shared ones. */
  private readonly byTeam = new Map<number, number[]>();
  /** By team, its own dishes as it is told them, and a stamp that changes when they do. */
  private readonly rows = new Map<number, UplinkRow[]>();
  private readonly keys = new Map<number, string>();
  private readonly stamps = new Map<number, number>();
  private serial = 0;
  private readonly watched = new Map<number, Watched>();
  private readonly seen = new WeakMap<Client, Seen>();
  /** A dish's ion charges and the tick it may fire again; the host sets it once the cannon is made. */
  ionAt: (id: number) => { charges: number; ready: number } = () => ({ charges: 0, ready: 0 });

  constructor(world: ServerWorld, game: GameServer, bus: Bus, dishAt: DishAt) {
    this.world = world;
    this.bus = bus;
    this.dishAt = dishAt;
    world.trust.alliances.changed.on(() => this.recompute());
    world.structs.onFrameMoved.on(() => {
      if (this.dishes.size > 0) this.recompute();
    });
    game.own.add<number>({
      kind: OWN_UPLINK,
      unsent: 0,
      version: (c, rec) => {
        const team = rec.team, stamp = this.stamps.get(team) ?? 0;
        let s = this.seen.get(c);
        if (!s) this.seen.set(c, (s = { team: -1, stamp: -1, lists: -1, signal: false, helmet: false, ion: false, charged: "", serial: 0 }));
        if (s.team !== team || s.stamp !== stamp || s.lists !== this.recomputes || (this.world.tick + c.pid) % TICK_RATE === 0) {
          [s.team, s.stamp, s.lists] = [team, stamp, this.recomputes];
          const e = c.ent, x = e >= 0 ? this.world.ents.x[e]! : 0, z = e >= 0 ? this.world.ents.z[e]! : 0;
          const dish = e >= 0 && this.byTeam.has(team) ? this.linkOf(team, x, z) : 0;
          s.signal = dish !== 0;
          // The dish's module says whether a helmet may look through it here (UplinkHelmetLink, its ranks).
          s.helmet = dish !== 0 && this.ask("view", { pid: c.pid, device: dish, team, x, z, helmet: true }) === "";
          s.ion = dish !== 0 && this.ask("ion", { pid: c.pid, device: dish, team, x, z }) === "";
          let charged = "";
          for (const d of this.rows.get(team) ?? NONE) {
            const k = this.ionAt(d.id);
            charged += `${k.charges}:${k.ready},`;
          }
          if (charged !== s.charged) [s.charged, s.serial] = [charged, s.serial + 1];
        }
        return (stamp * 1024 + (s.serial & 127)) * 8 + (s.signal ? 4 : 0) + (s.helmet ? 2 : 0) + (s.ion ? 1 : 0);
      },
      write: (w, c, rec) => {
        const s = this.seen.get(c);
        const rows = (this.rows.get(rec.team) ?? NONE).map((d) => ({ ...d, ...this.ionAt(d.id) }));
        writeUplinks(w, s?.signal ?? false, s?.helmet ?? false, s?.ion ?? false, rows);
      },
    });
  }

  /** A dish came: it is listed to its tribe, and links once its module says so. */
  add(id: number): void {
    this.dishes.add(id);
    this.recompute();
  }

  /** A dish went: it links nothing. */
  remove(id: number): void {
    this.dishes.delete(id);
    this.links.delete(id);
    this.recompute();
  }

  /** Something of a dish changed that its tribe is told of: lit, its sky, its tribe. */
  changed(): void {
    if (this.dishes.size > 0) this.recompute();
  }

  /** The dish links its tribe within `radius` metres, and its allies too where `allies`. */
  set(id: number, radius: number, allies: boolean): void {
    if (!this.dishes.has(id)) return;
    const was = this.links.get(id);
    if (was && was.radius === radius && was.allies === allies) return;
    this.links.set(id, { radius: Math.max(0, radius), allies });
    this.recompute();
  }

  clear(id: number): void {
    if (this.links.delete(id)) this.recompute();
  }

  /** Whether a dish links. */
  linked(id: number): boolean {
    return this.links.has(id);
  }

  /** The id of the nearest dish that links team at (x, z), its own tribe's before an ally's shared one, or 0. */
  linkOf(team: number, x: number, z: number): number {
    const list = this.byTeam.get(team);
    if (list === undefined) return 0;
    const trust = this.world.trust;
    let best = 0, near = Infinity, own = false;
    for (let i = 0; i < list.length; i += STRIDE) {
      const dx = list[i + 1]! - x, dz = list[i + 2]! - z, d2 = dx * dx + dz * dz;
      if (d2 > list[i + 3]! || !trust.mayUse(team, list[i]!)) continue;
      const ours = trust.sameTribe(team, list[i]!);
      if ((ours && !own) || (ours === own && d2 < near)) [best, near, own] = [list[i + 4]!, d2, ours];
    }
    return best;
  }

  /** How many dishes link `team` anywhere: its own and its allies' shared ones. */
  reaching(team: number): number {
    return (this.byTeam.get(team)?.length ?? 0) / STRIDE;
  }

  linkedAt(team: number, x: number, z: number): boolean {
    return this.linkOf(team, x, z) !== 0;
  }

  /** A thing is told through onLink when its signal turns. Its state now is `linkedNow(id)`; following tells nothing. */
  follow(id: number, where: Where): void {
    const at = where();
    this.watched.set(id, { team: at?.team ?? 0, x: at?.x ?? 0, z: at?.z ?? 0, on: at !== null && this.linkedAt(at.team, at.x, at.z), where });
  }

  unwatch(id: number): void {
    this.watched.delete(id);
  }

  linkedNow(id: number): boolean {
    return this.watched.get(id)?.on ?? false;
  }

  /** The tribe's own dishes as it is told them. */
  dishesOf(team: number): readonly UplinkRow[] {
    return this.rows.get(team) ?? NONE;
  }

  /**
   * Asks the dish's module before a far view, a search or a strike: `data` names the asker (`pid`) and the dish
   * (`device`), and the module may fill the numbers the event lets it change. "" lets it go ahead, else why not.
   */
  ask(what: UplinkAsk, data: EventData): string {
    return this.bus.before(ASKS[what], data);
  }

  /** Makes each team's lists again, and tells every watched thing whose signal turned. */
  recompute(): void {
    this.recomputes++;
    this.byTeam.clear();
    const rows = new Map<number, UplinkRow[]>();
    for (const id of this.dishes) {
      const at = this.dishAt(id);
      if (!at || at.team === 0) continue;
      const link = this.links.get(id);
      let list = rows.get(at.team);
      if (!list) rows.set(at.team, (list = []));
      list.push({ id, x: at.x, z: at.z, reach: link?.radius ?? 0, state: link ? UPLINK_LINKED : at.state, charges: 0, ready: 0 });
      if (!link) continue;
      const recipients = link.allies ? this.world.trust.alliances.alliesOf(at.team) : new Set<number>();
      recipients.add(at.team);
      for (const team of recipients) {
        let on = this.byTeam.get(team);
        if (!on) this.byTeam.set(team, (on = []));
        on.push(at.team, at.x, at.z, link.radius * link.radius, id);
      }
    }
    for (const team of new Set([...rows.keys(), ...this.rows.keys()])) {
      const list = rows.get(team) ?? [];
      list.sort((a, b) => a.id - b.id);
      const key = list.map((r) => `${r.id}:${r.x}:${r.z}:${r.reach}:${r.state}`).join(",");
      if (key === (this.keys.get(team) ?? "")) continue;
      if (key === "") {
        this.keys.delete(team);
        this.stamps.delete(team);
      } else {
        this.keys.set(team, key);
        this.stamps.set(team, ++this.serial);
      }
    }
    this.rows.clear();
    for (const [team, list] of rows) this.rows.set(team, list);
    for (const [id, w] of this.watched) {
      const at = w.where();
      if (at) [w.team, w.x, w.z] = [at.team, at.x, at.z];
      const on = at !== null && this.linkedAt(w.team, w.x, w.z);
      if (on === w.on) continue;
      w.on = on;
      this.onLink.emit(id, on);
    }
  }
}
