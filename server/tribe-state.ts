// Each tribe shares a cluster roster and panel revision among its connected members.

import { TICK_RATE } from "../shared/coords.ts";
import { BitWriter } from "../shared/net/codec.ts";
import { OWN_TRIBE, OWN_TRIBE_LOG, S_OWN } from "../shared/net/protocol.ts";
import { CH_RELIABLE } from "../shared/net/transport.ts";
import type { Client, GameServer } from "./game.ts";
import type { Tribe, TribeLine, TribeMember, Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

interface PanelRoster {
  members: TribeMember[];
  count: number;
  rosterNumber: number;
  worlds: string[];
  worldIndices: number[];
  alliances: { id: number; name: string; tribes: string[] }[];
  offers: { incoming: boolean; team: number; tribe: string; alliance: number; name: string }[];
  discord: boolean;
}

const EMPTY: PanelRoster = {
  members: [], count: 0, worlds: [], worldIndices: [], rosterNumber: 0, alliances: [], offers: [], discord: false,
};

interface Cached {
  roster: PanelRoster;
  membersKey: string;
  panelKey: string;
  version: number;
  refresh: number;
  checked: number;
}

interface Sent {
  team: number;
  rank: number;
  cap: number;
  version: number;
  invite: string;
  by: string;
}

interface Watched {
  team: number;
  count: number;
  last?: TribeLine;
}

export class TribeState {
  private readonly cached = new WeakMap<Tribe, Cached>();
  private readonly retryAt = new WeakMap<Tribe, number>();
  private refreshNumber = 0;
  private serial = 0;
  private writer = new BitWriter(1024);
  private worldName = (id: number) => `world ${id}`;

  private readonly tribes: Tribes;
  private readonly world: ServerWorld;

  constructor(tribes: Tribes, world: ServerWorld) {
    this.tribes = tribes;
    this.world = world;
  }

  refresh(team?: number): void {
    if (team === undefined) {
      this.refreshNumber++;
      return;
    }
    const tribe = this.tribes.byId.get(team);
    const entry = tribe && this.cached.get(tribe);
    if (entry) entry.refresh = -1;
  }

  roster(team: number, fresh = false): PanelRoster {
    const tribe = this.tribes.byId.get(team);
    if (!tribe) throw new Error("you are not in a tribe");
    return this.read(tribe, fresh).roster;
  }

  private read(tribe: Tribe, fresh: boolean): Cached {
    const old = this.cached.get(tribe);
    const tick = this.world.tick;
    if (!fresh && old?.refresh === this.refreshNumber && tick - old.checked < 5 * TICK_RATE) return old;
    const team = tribe.id;
    const book = this.tribes.book;
    const roster = this.tribes.roster(team);
    const members = roster.slice(0, 255);
    const worldIds = [...new Set(members.map(m => m.world))];
    const worlds = worldIds.map(id => this.worldName(id).slice(0, 96));
    const worldIndices = members.map(m => worldIds.indexOf(m.world));
    const groups = book?.alliances.of(team).slice(0, 32) ?? [];
    const memberships = groups.length ? book!.alliances.memberships([team]) : [];
    const names = new Map(book?.rows([...new Set(memberships.map(m => m.team))]).map(t => [t.team, t.name]));
    const alliances = groups.map(g => ({
      ...g, tribes: memberships.filter(m => m.alliance === g.id).map(m => names.get(m.team) ?? `Tribe ${m.team}`),
    }));
    const offers = (book?.alliances.offers(team) ?? []).map(o => {
      const incoming = o.to_team === team;
      return { incoming, team: incoming ? o.from_team : o.to_team, tribe: incoming ? o.from_name : o.to_name, alliance: o.alliance, name: o.name };
    });
    const discord = !!book?.hook(team)?.webhook;
    const membersKey = JSON.stringify([tribe.owner, tribe.ownerId, roster.length, members, worlds]);
    const panelKey = JSON.stringify([tribe.name, alliances, offers, discord]);
    if (old?.panelKey === panelKey && old.membersKey === membersKey) {
      old.refresh = this.refreshNumber;
      old.checked = tick;
      return old;
    }
    const rosterNumber = old?.membersKey === membersKey ? old.roster.rosterNumber : ++this.serial;
    const version = ++this.serial;
    const entry = {
      roster: { members, count: roster.length, worlds, worldIndices, rosterNumber, alliances, offers, discord },
      membersKey, panelKey, version, refresh: this.refreshNumber, checked: tick,
    };
    this.cached.set(tribe, entry);
    return entry;
  }

  tell(game: GameServer, worldName?: (id: number) => string): void {
    if (worldName) this.worldName = worldName;
    game.own.group(OWN_TRIBE, (c, rec) => {
      const tribe = this.tribes.of(rec);
      let data: Cached | undefined;
      if (tribe) {
        if (this.world.tick < (this.retryAt.get(tribe) ?? 0)) return;
        try {
          data = this.read(tribe, false);
        } catch {
          this.retryAt.set(tribe, this.world.tick + TICK_RATE);
          return;
        }
      }
      const invitation = this.tribes.inviteOf(rec);
      const invite = invitation?.tribe.name ?? "", by = invitation?.by ?? "";
      const cap = this.tribes.rules?.num("MaxNumberOfPlayersInTribe") ?? 0;
      const version = data?.version ?? 0;
      const sent = c.sent[OWN_TRIBE] as Sent | undefined;
      if (sent && sent.team === rec.team && sent.rank === rec.rank && sent.version === version && sent.cap === cap && sent.invite === invite && sent.by === by) return;
      const r = data?.roster ?? EMPTY;
      this.send(c, OWN_TRIBE, w => {
        w.varint(rec.team);
        w.string(tribe?.name ?? "");
        if (tribe) {
          w.u8(rec.rank);
          w.u8(r.members.length);
          for (const m of r.members) {
            w.string(m.name);
            w.bool(m.online);
            w.bool(!!m.id && tribe.ownerId ? m.id === tribe.ownerId : m.pid === tribe.owner);
          }
        }
        w.varint(cap);
        w.varint(r.count);
        w.varint(r.rosterNumber);
        w.u8(r.worlds.length);
        for (const name of r.worlds) w.string(name);
        for (const index of r.worldIndices) w.u8(index);
        w.u8(r.alliances.length);
        for (const group of r.alliances) {
          w.varint(group.id);
          w.string(group.name);
          w.varint(group.tribes.length);
          for (const name of group.tribes) w.string(name);
        }
        const offers = rec.pid === tribe?.owner ? r.offers : EMPTY.offers;
        w.varint(offers.length);
        for (const o of offers) {
          w.bool(o.incoming);
          w.varint(o.team);
          w.string(o.tribe);
          w.varint(o.alliance);
          w.string(o.name);
        }
        w.bool(r.discord);
        w.string(invite);
        if (invite) w.string(by);
      });
      c.sent[OWN_TRIBE] = { team: rec.team, rank: rec.rank, cap, version, invite, by } satisfies Sent;
    });
    game.own.group(OWN_TRIBE_LOG, (c, rec) => {
      const watch = c.sent[OWN_TRIBE_LOG] as Watched | undefined;
      if (!watch) return;
      if (watch.team !== rec.team || !this.tribes.of(rec)) {
        c.sent[OWN_TRIBE_LOG] = undefined;
        return;
      }
      const log = this.tribes.logOf(rec.team);
      const count = Math.min(40, log.length), last = log.at(-1);
      if (watch.last === last && watch.count === count) return;
      this.send(c, OWN_TRIBE_LOG, w => {
        w.u8(count);
        for (let i = log.length - 1; i >= log.length - count; i--) {
          const line = log[i]!;
          w.u32(line.tick);
          w.string(line.text);
        }
      });
      watch.count = count;
      watch.last = last;
    });
  }

  watchLog(c: Client, team: number): void {
    const watch = c.sent[OWN_TRIBE_LOG] as Watched | undefined;
    if (!team) c.sent[OWN_TRIBE_LOG] = undefined;
    else if (watch?.team !== team) c.sent[OWN_TRIBE_LOG] = { team, count: -1 } satisfies Watched;
  }

  private send(c: Client, kind: number, write: (w: BitWriter) => void): void {
    for (;;) {
      const w = this.writer;
      w.reset();
      w.u8(S_OWN);
      w.u8(kind);
      write(w);
      if (!w.overflow) {
        c.conn.send(CH_RELIABLE, w.bytes());
        return;
      }
      this.writer = new BitWriter(w.buf.byteLength * 2);
    }
  }
}
