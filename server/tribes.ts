// Everything ownable carries one team number. A survivor alone is a team of one, and a tribe takes its founder's
// team as its own. The world keeps its rules for owners and allies in Trust.

import { NO_BUS, event, type Bus } from "./events/bus.ts";
import type { Rules } from "./settings/rules.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { MAX_TRIBE_NAME, OWN_TRIBE } from "../shared/net/protocol.ts";
import { NAME_UNCLEAR, meant } from "./names.ts";
import type { GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";
import { idText } from "./survivor-ids.ts";
import type { TribeRow, TribeStore } from "./tribe-store.ts";
import type { AllianceLog } from "./alliance-store.ts";

/** Worldless callers have no alliances. Server callers ask their world's Trust. */
export { sameTribe as friendly } from "../shared/tribe.ts";
export { REL_NONE, REL_SAME, REL_OTHER, REL_ALLY } from "./trust.ts";

/** The count is one byte on the wire. A larger tribe sends only its first members. */
const MAX_MEMBERS_SENT = 255;

/** 1 is reserved for an admin rank. */
export const RANK_MEMBER = 0;
export const RANK_OWNER = 2;

/** Lines a tribe's log keeps where no rules are given, as MaxTribeLogs defaults. */
const TRIBE_LOGS_DEFAULT = 400;

export const INVITE_TICKS = 60 * TICK_RATE;
/** Metres. An invitation is made face to face. */
export const INVITE_RANGE = 8;

export interface Tribe {
  readonly id: number;
  name: string;
  /** Local record ids in the order they joined. The owner may be on another world. */
  readonly members: number[];
  owner: number;
  ownerId?: string;
}

/** One line of a tribe's log. */
export interface TribeLine {
  readonly tick: number;
  readonly text: string;
}

/** Characters of a log line at the most. */
export const TRIBE_LINE_MOST = 160;

interface Invite {
  tribe: number;
  by: number;
  until: number;
}

const full = (tribe: Tribe, most: number): string => `${tribe.name} has as many members as a tribe may have (${most})`;
export const TRIBE_UNWRITTEN = "the tribe's roster could not be written just now; try again";

export type ArrivalTribe = TribeRow | "out" | null;

interface TribeMember {
  id: string;
  pid: number;
  name: string;
  world: number;
  online: boolean;
}

/** Returns "" if the name cannot be a tribe's name. */
export function cleanTribeName(name: string): string {
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > 0 && clean.length <= MAX_TRIBE_NAME ? clean : "";
}

const TRIBE_CREATE = event("tribe.create");
const TRIBE_CREATED = event("tribe.created");
const TRIBE_INVITE = event("tribe.invite");
const TRIBE_JOIN = event("tribe.join");
const TRIBE_JOINED = event("tribe.joined");
const TRIBE_LEAVE = event("tribe.leave");
const TRIBE_RENAMED = event("tribe.renamed");
const TRIBE_LOG = event("tribe.log");
/** The save's blob tag for a tribe's log, keyed by its team (server/persist/store.ts chunk_blobs). */
export const TAG_TRIBE_LOG = 3;
const STRUCTURE_OWNER = event("structure.owner");

export class Tribes {
  rules: Rules | null = null;
  bus: Bus = NO_BUS;
  readonly byId = new Map<number, Tribe>();
  private readonly lines = new Map<number, TribeLine[]>();
  /** Counts every change to any tribe or invitation, for sending. */
  version = 0;
  /** Called when something that is saved changed. */
  onSave: (() => void) | null = null;
  /** Called with a record whose team changed, so its body can show it. */
  onTeam: ((rec: EntityRecord) => void) | null = null;
  onNotice: ((pid: number, text: string) => void) | null = null;
  tameMerge: ((from: number, to: number) => string) | null = null;
  /** The name, owner and membership that the worlds share. */
  book: TribeStore | null = null;
  private online: (pid: number) => boolean = () => false;
  private awayOnline: (world: number, id: string) => boolean = () => false;
  /** Called when everything of team `from` becomes team `to`'s, and when a team's last member has left it. */
  onMerged: ((from: number, to: number) => void) | null = null;
  onGone: ((team: number) => void) | null = null;
  /** Called with a survivor that left team `from` for a team of its own, before onGone; `last` if nobody is left in `from`. */
  onLeft: ((rec: EntityRecord, from: number, last: boolean) => void) | null = null;
  private readonly invites = new Map<number, Invite>();
  private readonly survivor: number;
  private readonly world: ServerWorld;
  private readonly records: Records;

  constructor(world: ServerWorld, records: Records) {
    this.world = world;
    this.records = records;
    this.survivor = world.reg.index.get("core:survivor") ?? 0;
  }

  /**
   * Registers what a session is told of its tribe and of an invitation to one (OWN_TRIBE). It is sent whenever any tribe
   * changes, a session comes or goes, or the invitation it was shown expires. `online` says whether a member is connected.
   */
  tell(game: GameServer, online: (pid: number) => boolean, awayOnline?: (world: number, id: string) => boolean): void {
    this.online = online;
    if (awayOnline) this.awayOnline = awayOnline;
    game.own.group(OWN_TRIBE, (c, rec) => {
      // The version it was sent, and the tick the invitation it was shown expires, or 0.
      const sent = (c.sent[OWN_TRIBE] ??= { version: -1, until: 0 }) as { version: number; until: number };
      if (this.version === sent.version && (sent.until === 0 || this.world.tick < sent.until)) return;
      const invite = this.inviteOf(rec);
      const tribe = this.of(rec);
      const w = game.beginOwn(OWN_TRIBE);
      w.varint(rec.team);
      w.string(tribe ? tribe.name : "");
      if (tribe) {
        w.u8(rec.rank);
        const n = Math.min(tribe.members.length, MAX_MEMBERS_SENT);
        w.u8(n);
        for (let i = 0; i < n; i++) {
          const pid = tribe.members[i]!;
          w.string(this.records.byPid.get(pid)?.name ?? "");
          w.bool(online(pid));
          w.bool(pid === tribe.owner);
        }
      }
      w.string(invite ? invite.tribe.name : "");
      if (invite) w.string(invite.by);
      game.endOwn(c);
      sent.version = this.version;
      sent.until = invite ? invite.until : 0;
    });
  }

  /** Returns a REL_ value. */
  relation(a: number, b: number): number {
    return this.world.trust.relation(a, b);
  }

  /** Whether `rec` may act as an owner of what belongs to `team`. Nobody may for team 0. */
  may(rec: EntityRecord | null | undefined, team: number): boolean {
    return !!rec && this.world.trust.sameTribe(rec.team, team);
  }

  /** The tribe a record is in, or null. */
  of(rec: EntityRecord): Tribe | null {
    return this.byId.get(rec.team) ?? null;
  }

  /** This world's members in join order, followed by members registered elsewhere. */
  roster(team: number): TribeMember[] {
    const members: TribeMember[] = [];
    const tribe = this.byId.get(team);
    if (!tribe && !this.book?.row(team)) return members;
    const here = new Set<string>();
    for (const pid of tribe?.members ?? []) {
      const rec = this.records.byPid.get(pid);
      if (!rec) continue;
      const id = idText(rec);
      here.add(id);
      members.push({ id, pid, name: rec.name, world: this.records.worldId, online: this.online(pid) });
    }
    for (const { id, name, world, pid } of this.book?.members(team) ?? []) {
      if (!here.has(id)) members.push({ id, name, world, pid, online: this.awayOnline(world, id) });
    }
    return members;
  }

  /** The invitation `rec` has not answered, or null. An expired one is deleted here. */
  inviteOf(rec: EntityRecord): { tribe: Tribe; by: string; until: number } | null {
    const inv = this.invites.get(rec.pid);
    if (!inv) return null;
    const tribe = this.byId.get(inv.tribe);
    if (!tribe || this.world.tick >= inv.until) {
      this.invites.delete(rec.pid);
      this.version++;
      return null;
    }
    return { tribe, by: this.records.byPid.get(inv.by)?.name ?? "", until: inv.until };
  }

  /** The tribe takes the founder's team, and with it everything the founder owns. Returns what went wrong, or "". */
  create(rec: EntityRecord, name: string): string {
    if (this.of(rec)) return "you are in a tribe already; leave it first";
    const clean = cleanTribeName(name);
    if (clean === "") return `a tribe's name is 1 to ${MAX_TRIBE_NAME} characters`;
    if (rec.team === 0) return "you have no survivor yet";
    // A module may refuse the tribe, or give it another name.
    const asked = { pid: rec.pid, name: clean };
    const refused = this.bus.before(TRIBE_CREATE, asked);
    const named = cleanTribeName(String(asked.name));
    if (refused !== "" || named === "") return refused === "" ? `a tribe's name is 1 to ${MAX_TRIBE_NAME} characters` : refused;
    const ownerId = idText(rec);
    if (this.book) {
      const book = this.book;
      try {
        book.transaction(() => {
          book.seed(rec.team, named, ownerId, rec.pid);
          if (ownerId) book.setTeam(ownerId, rec.name, rec.team, rec.pid);
        });
      } catch {
        return TRIBE_UNWRITTEN;
      }
    }
    this.byId.set(rec.team, { id: rec.team, name: named, members: [rec.pid], owner: rec.pid, ownerId });
    rec.rank = RANK_OWNER;
    this.invites.delete(rec.pid);
    this.changed(rec);
    this.bus.after(TRIBE_CREATED, { pid: rec.pid, team: rec.team, name: named });
    this.writeLog(rec.team, `${rec.name} founded ${named}.`);
    return "";
  }

  /** `near` says whether the two stand within INVITE_RANGE. */
  invite(by: EntityRecord, target: EntityRecord, near: boolean): string {
    const tribe = this.of(by);
    if (!tribe) return "you are not in a tribe; found one first";
    if (tribe.owner !== by.pid) return "only the tribe's owner may invite";
    if (target.pid === by.pid || target.team === tribe.id) return `${target.name} is in the tribe already`;
    if (!near) return `${target.name} is too far away: an invitation is made face to face`;
    const most = this.mostMembers();
    if (most > 0 && this.size(tribe) >= most) return full(tribe, most);
    const refused = this.bus.before(TRIBE_INVITE, { byPid: by.pid, pid: target.pid });
    if (refused !== "") return refused;
    this.invites.set(target.pid, { tribe: tribe.id, by: by.pid, until: this.world.tick + INVITE_TICKS });
    this.version++;
    this.onNotice?.(target.pid, `${by.name} invites you to join ${tribe.name}. Type "tribe accept" or "tribe decline".`);
    return "";
  }

  accept(rec: EntityRecord): string {
    const inv = this.inviteOf(rec);
    if (!inv) return "nobody has invited you";
    if (this.of(rec)) return "you are in a tribe already; leave it first";
    const tribe = inv.tribe;
    const most = this.mostMembers();
    if (most > 0 && tribe.members.length >= most && this.size(tribe) >= most) return full(tribe, most);
    const refused = this.bus.before(TRIBE_JOIN, { pid: rec.pid, team: tribe.id });
    if (refused !== "") return refused;
    const limit = this.tameMerge?.(rec.team, tribe.id) ?? "";
    if (limit !== "") return limit;
    // The cluster's count and the joiner's place in it are one write, last, so two worlds cannot both fill the last place.
    const id = idText(rec);
    let allianceLogs: AllianceLog[] = [];
    if (this.book && id !== "") {
      let had: number;
      try {
        const book = this.book;
        had = book.transaction(() => {
          const size = book.join(id, rec.name, tribe.id, most, this.localCount(tribe, book), rec.pid);
          if (size >= 0) allianceLogs = book.alliances.drop(rec.team);
          return size;
        });
      } catch {
        return TRIBE_UNWRITTEN;
      }
      if (had === -2) return "nobody has invited you";
      if (had < 0) return full(tribe, most);
    }
    this.invites.delete(rec.pid);
    const was = rec.team;
    // What it built and tamed joins the tribe, and stays if it later leaves.
    // A survivor who has built nothing is the usual case, and then no chunk is read.
    // Only the chunks it built in are read: those its bases have rows in, and those the claims grid has a piece of its in.
    const moved = this.world.claims.total(was) > 0 ? this.world.structs.reown(was, tribe.id, (chunk) => this.world.claims.has(was, chunk)) : 0;
    if (moved > 0) this.bus.after(STRUCTURE_OWNER, { from: was, to: tribe.id, n: moved });
    this.onMerged?.(was, tribe.id);
    this.writeAllianceLogs(allianceLogs);
    for (const other of this.records.byPid.values()) {
      if (other.claim?.from === was) {
        other.claim.from = tribe.id;
        this.records.dirty.add(other.pid);
      }
      if (other.team !== was || other === rec) continue;
      other.team = tribe.id;
      this.records.dirty.add(other.pid);
      this.onTeam?.(other);
    }
    rec.team = tribe.id;
    rec.rank = RANK_MEMBER;
    for (const pid of tribe.members) this.onNotice?.(pid, `${rec.name} joined ${tribe.name}.`);
    tribe.members.push(rec.pid);
    this.changed(rec);
    this.bus.after(TRIBE_JOINED, { pid: rec.pid, team: tribe.id });
    this.writeLog(tribe.id, `${rec.name} joined.`);
    return "";
  }

  decline(rec: EntityRecord): string {
    const inv = this.inviteOf(rec);
    if (!inv) return "nobody has invited you";
    this.invites.delete(rec.pid);
    this.version++;
    return "";
  }

  /** The survivor leaves with nothing and gets a new team of one. */
  leave(rec: EntityRecord): string {
    const tribe = this.of(rec);
    if (!tribe) return "you are not in a tribe";
    const why = this.remove(tribe, rec, "left");
    if (why) return why;
    for (const pid of tribe.members) this.onNotice?.(pid, `${rec.name} left ${tribe.name}.`);
    return "";
  }

  kick(by: EntityRecord, name: string): string {
    const tribe = this.of(by);
    if (!tribe) return "you are not in a tribe";
    if (tribe.owner !== by.pid) return "only the tribe's owner may put a member out";
    let members: TribeMember[];
    try {
      members = this.roster(tribe.id);
    } catch {
      return TRIBE_UNWRITTEN;
    }
    const names = members.map((m) => m.name);
    const which = meant(names, name);
    if (which === NAME_UNCLEAR || (which >= 0 && names.lastIndexOf(names[which]!) !== which)) return `more than one member of ${tribe.name} could be ${name}; give the name exactly`;
    const target = members[which];
    if (!target) return `nobody called ${name} is in ${tribe.name}`;
    if (target.pid === by.pid) return "leave the tribe instead";
    const rec = this.records.byPid.get(target.pid);
    if (rec && tribe.members.includes(rec.pid)) {
      const why = this.remove(tribe, rec, "put out");
      if (why) return why;
      this.onNotice?.(rec.pid, `You were put out of ${tribe.name}.`);
    } else {
      try {
        if (!this.book?.kick(target.id, tribe.id, idText(by))) return `nobody called ${name} is in ${tribe.name}`;
      } catch {
        return TRIBE_UNWRITTEN;
      }
      this.writeLog(tribe.id, `${target.name} was put out.`);
      this.bus.after(TRIBE_LEAVE, { team: tribe.id, pid: target.pid, why: "put out", heir: 0, disbanded: false });
    }
    for (const pid of tribe.members) if (pid !== by.pid) this.onNotice?.(pid, `${target.name} was put out of ${tribe.name}.`);
    return "";
  }

  rename(by: EntityRecord, name: string): string {
    const tribe = this.of(by);
    if (!tribe) return "you are not in a tribe";
    if (tribe.owner !== by.pid) return "only the tribe's owner may rename it";
    const clean = cleanTribeName(name);
    if (clean === "") return `a tribe's name is 1 to ${MAX_TRIBE_NAME} characters`;
    try {
      this.book?.rename(tribe.id, clean);
    } catch {
      return TRIBE_UNWRITTEN;
    }
    tribe.name = clean;
    this.version++;
    this.onSave?.();
    this.bus.after(TRIBE_RENAMED, { team: tribe.id, name: clean });
    this.writeLog(tribe.id, `${by.name} named the tribe ${clean}.`);
    return "";
  }

  /** Travel removes only the local member and invitation. */
  departed(rec: EntityRecord): void {
    this.invites.delete(rec.pid);
    const tribe = this.of(rec);
    if (!tribe) return;
    this.unlist(tribe, rec.pid);
    this.version++;
    this.onSave?.();
  }

  /** Check the store before a world takes a sealed parcel so a failed read leaves the ticket usable. */
  arrival(rec: EntityRecord, name: string, owned: boolean): ArrivalTribe {
    const book = this.book;
    if (!book || !rec.team) return null;
    const id = idText(rec);
    if (book.out(id, rec.team)) return "out";
    let row = book.row(rec.team);
    if (!row) {
      if (book.ended(rec.team)) return "out";
      const clean = cleanTribeName(name);
      if (owned && clean) {
        book.seed(rec.team, clean, id, rec.pid);
        row = book.row(rec.team);
      }
    }
    return row && !row.owner_pid && row.owner_id === id ? book.resolveOwner(row, rec.pid) : row;
  }

  /** Old parcels carry a name and owner flag from before the worlds shared a tribe store. */
  arrived(rec: EntityRecord, name: string, owned: boolean, row = this.arrival(rec, name, owned)): void {
    if (!rec.team) return;
    if (row === "out") {
      this.applyKick(rec);
      return;
    }
    const local = this.of(rec);
    const clean = row?.name ?? local?.name ?? cleanTribeName(name);
    if (!clean) return;
    const tribe: Tribe = local ?? { id: rec.team, name: clean, members: [], owner: row?.owner_pid ?? 0 };
    if (!row && owned && !tribe.owner) {
      tribe.owner = rec.pid;
      tribe.ownerId = idText(rec);
    }
    this.byId.set(tribe.id, tribe);
    if (!tribe.members.includes(rec.pid)) tribe.members.push(rec.pid);
    if (row) this.applyRow(tribe, row);
    rec.rank = tribe.owner === rec.pid ? RANK_OWNER : RANK_MEMBER;
    this.records.dirty.add(rec.pid);
    this.version++;
    this.onSave?.();
  }

  /** A world takes the store's name and owner and records changes made elsewhere. */
  applyRow(tribe: Tribe, row: TribeRow): void {
    const renamed = tribe.name !== row.name;
    const inherited = tribe.owner !== row.owner_pid;
    let changed = renamed || inherited || tribe.ownerId !== row.owner_id;
    tribe.name = row.name;
    tribe.owner = row.owner_pid;
    tribe.ownerId = row.owner_id;
    for (const pid of tribe.members) {
      const rec = this.records.byPid.get(pid);
      const rank = pid === tribe.owner ? RANK_OWNER : RANK_MEMBER;
      if (rec && rec.rank !== rank) {
        rec.rank = rank;
        this.records.dirty.add(pid);
        changed = true;
      }
    }
    if (renamed) this.writeLog(tribe.id, `The tribe was named ${row.name}.`, "cluster");
    if (inherited) {
      const heir = this.records.byPid.get(tribe.owner);
      let name = heir?.name;
      if (!name && this.book) {
        try {
          name = this.book.members(tribe.id).find((m) => m.id === row.owner_id)?.name;
        } catch {
          name = row.owner_id;
        }
      }
      this.writeLog(tribe.id, `${name ?? "The longest member"} owns the tribe now.`, "cluster");
      if (heir) this.onNotice?.(heir.pid, `${tribe.name} is yours now.`);
    }
    if (changed) {
      this.version++;
      this.onSave?.();
    }
  }

  /** A kick stays in the store in case an old save or parcel is read again. */
  applyKick(rec: EntityRecord): void {
    const team = rec.team;
    const next = this.records.newTeam();
    const id = idText(rec);
    if (id && this.book) {
      try {
        this.book.setTeam(id, rec.name, next, rec.pid);
      } catch {
        // The kick already freed the place. The register retries the new personal team.
      }
    }
    const tribe = this.of(rec);
    rec.team = next;
    rec.rank = RANK_MEMBER;
    this.onLeft?.(rec, team, false);
    if (tribe) {
      this.writeLog(team, `${rec.name} was put out.`, "cluster");
      this.onNotice?.(rec.pid, `You were put out of ${tribe.name}.`);
      for (const pid of tribe.members) if (pid !== rec.pid) this.onNotice?.(pid, `${rec.name} was put out of ${tribe.name}.`);
      this.unlist(tribe, rec.pid);
    }
    this.changed(rec);
  }

  /** An ended team may still have plans, pins or alliances on a world with no members. */
  ended(team: number): void {
    const tribe = this.byId.get(team);
    for (const pid of [...(tribe?.members ?? [])]) {
      const rec = this.records.byPid.get(pid);
      if (rec?.team === team) this.applyKick(rec);
    }
    this.dropLog(team);
    this.onGone?.(team);
  }

  private unlist(tribe: Tribe, pid: number): void {
    const at = tribe.members.indexOf(pid);
    if (at >= 0) tribe.members.splice(at, 1);
    if (tribe.members.length === 0) this.byId.delete(tribe.id);
  }

  private remove(tribe: Tribe, rec: EntityRecord, why: string): string {
    const book = this.book;
    const next = this.records.newTeam();
    const id = idText(rec);
    const decide = () => {
      const current = book?.row(tribe.id);
      const wasOwner = current ? current.owner_pid === rec.pid || (!!id && current.owner_id === id) : tribe.owner === rec.pid;
      if (id) book?.setTeam(id, rec.name, next, rec.pid);
      let local: EntityRecord | undefined;
      for (const pid of tribe.members) {
        const member = this.records.byPid.get(pid);
        if (member && pid !== rec.pid && !book?.out(idText(member), tribe.id)) {
          local = member;
          break;
        }
      }
      const last = !local && (book?.count(tribe.id, 0) ?? 0) === 0;
      if (last || !wasOwner) return { last, heir: null, logs: last ? book?.drop(tribe.id) : undefined };
      const heir = local ? { pid: local.pid, id: idText(local), name: local.name } : book?.members(tribe.id)[0];
      if (heir) book?.owner(tribe.id, heir.id, heir.pid);
      return { last, heir, logs: undefined };
    };
    let result: ReturnType<typeof decide>;
    try {
      result = book ? book.transaction(decide) : decide();
    } catch {
      return TRIBE_UNWRITTEN;
    }
    const { last, heir } = result;
    if (result.logs) this.writeAllianceLogs(result.logs);
    rec.team = next;
    rec.rank = RANK_MEMBER;
    this.onLeft?.(rec, tribe.id, last);
    this.unlist(tribe, rec.pid);
    if (heir) {
      tribe.owner = heir.pid;
      tribe.ownerId = heir.id;
      const promoted = this.records.byPid.get(heir.pid);
      if (promoted) {
        promoted.rank = RANK_OWNER;
        this.records.dirty.add(promoted.pid);
        this.onNotice?.(promoted.pid, `${tribe.name} is yours now.`);
      }
    }
    if (last) {
      this.dropLog(tribe.id);
      this.onGone?.(tribe.id);
    }
    this.changed(rec);
    this.bus.after(TRIBE_LEAVE, { team: tribe.id, pid: rec.pid, why, heir: heir?.pid ?? 0, disbanded: last });
    if (!last) this.writeLog(tribe.id, `${rec.name} ${why === "left" ? "left" : "was put out"}.${heir ? ` ${heir.name} owns the tribe now.` : ""}`);
    return "";
  }

  /** MaxNumberOfPlayersInTribe, 0 for no limit. */
  private mostMembers(): number {
    return this.rules ? this.rules.num("MaxNumberOfPlayersInTribe") : 0;
  }

  /** A member already put out has freed a place even if this world has yet to poll. */
  private localCount(tribe: Tribe, book: TribeStore): number {
    const kicks = book.pending([tribe.id]);
    if (!kicks.length) return tribe.members.length;
    const out = new Set(kicks.map((k) => k.id));
    let n = 0;
    for (const pid of tribe.members) {
      const rec = this.records.byPid.get(pid);
      if (rec && !out.has(idText(rec))) n++;
    }
    return n;
  }

  /** A tribe's members on every world of the cluster, or this world's where the roster cannot be read. */
  private size(tribe: Tribe): number {
    if (!this.book) return tribe.members.length;
    try {
      return this.book.count(tribe.id, this.localCount(tribe, this.book));
    } catch {
      return tribe.members.length;
    }
  }

  private changed(rec: EntityRecord): void {
    this.records.dirty.add(rec.pid);
    this.onTeam?.(rec);
    this.version++;
    this.onSave?.();
  }

  /** A world's log can receive a line while every member of the tribe is away. */
  writeLog(team: number, text: string, source?: "cluster" | "discord"): boolean {
    const line = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, TRIBE_LINE_MOST);
    if (!team || !line) return false;
    let log = this.lines.get(team);
    if (!log) {
      if (!this.byId.has(team)) {
        try {
          if (!this.book?.row(team)) return false;
        } catch {
          return false;
        }
      }
      log = [];
      this.lines.set(team, log);
    }
    log.push({ tick: this.world.tick, text: line });
    this.trim(log);
    this.logs.dirty.add(team);
    this.bus.after(TRIBE_LOG, source ? { team, text: line, source } : { team, text: line });
    return true;
  }

  writeAllianceLogs(lines: readonly AllianceLog[]): void {
    for (const line of lines) for (const team of line.teams) this.writeLog(team, line.text);
  }

  /** A tribe's log, oldest first. Empty for a team that is no tribe. */
  logOf(team: number): readonly TribeLine[] {
    const log = this.lines.get(team);
    if (!log) return [];
    this.trim(log);
    return log;
  }

  /** Each tribe's log saved apart from the tribes, so a line writes only its own tribe's log in the next commit. */
  readonly logs = {
    tag: TAG_TRIBE_LOG,
    dirty: new Set<number>(),
    encode: (team: number): Uint8Array | null => {
      const log = this.lines.get(team);
      return log?.length ? new TextEncoder().encode(JSON.stringify(log.map((l) => [l.tick, l.text]))) : null;
    },
    all: (): void => {
      for (const id of this.lines.keys()) this.logs.dirty.add(id);
    },
  };

  /** Gives a restored tribe its saved log. A log of a tribe that is gone is dropped. */
  restoreLog(team: number, data: Uint8Array): void {
    if (!this.byId.has(team) && !this.book?.row(team)) {
      this.logs.dirty.add(team);
      return;
    }
    try {
      const raw: unknown = JSON.parse(new TextDecoder().decode(data));
      if (!Array.isArray(raw)) return;
      const log = raw.flatMap((l): TribeLine[] => (Array.isArray(l) && typeof l[0] === "number" && typeof l[1] === "string" ? [{ tick: l[0], text: l[1] }] : []));
      if (log.length > 0) this.lines.set(team, log);
    } catch {
      return;
    }
  }

  private dropLog(team: number): void {
    if (this.lines.delete(team)) this.logs.dirty.add(team);
  }

  /** Drops the oldest lines past MaxTribeLogs, which may have been lowered since the last line. */
  private trim(log: TribeLine[]): void {
    const most = this.rules ? this.rules.num("MaxTribeLogs") : TRIBE_LOGS_DEFAULT;
    if (log.length > most) log.splice(0, log.length - most);
  }

  serialize(): string {
    return JSON.stringify([...this.byId.values()].map((t) => ({ id: t.id, name: t.name, owner: t.owner, ownerId: t.ownerId, members: t.members })));
  }

  /**
   * Records decide who is on which team. The saved list gives a tribe its name, owner and member order.
   * A listed member the records put elsewhere is dropped, an unlisted one is added, and an empty tribe is forgotten.
   */
  restore(saved: string | number | null): void {
    if (typeof saved !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(saved);
    } catch {
      return;
    }
    if (!Array.isArray(parsed)) return;
    for (const raw of parsed as { id?: unknown; name?: unknown; owner?: unknown; ownerId?: unknown; members?: unknown }[]) {
      if (typeof raw !== "object" || raw === null || typeof raw.id !== "number" || typeof raw.name !== "string" || !Array.isArray(raw.members)) continue;
      const name = cleanTribeName(raw.name);
      if (name === "" || raw.id <= 0 || this.byId.has(raw.id)) continue;
      const members = (raw.members as unknown[]).filter((pid): pid is number => {
        const rec = typeof pid === "number" ? this.records.byPid.get(pid) : undefined;
        return !!rec && rec.team === raw.id && rec.kind === this.survivor;
      });
      this.byId.set(raw.id, { id: raw.id, name, members: [...new Set(members)], owner: typeof raw.owner === "number" ? raw.owner : 0, ownerId: typeof raw.ownerId === "string" ? raw.ownerId : "" });
    }
    for (const rec of this.records.byPid.values()) {
      const tribe = this.byId.get(rec.team);
      if (tribe && rec.kind === this.survivor && !tribe.members.includes(rec.pid)) tribe.members.push(rec.pid);
    }
    for (const tribe of [...this.byId.values()]) {
      if (tribe.members.length === 0) this.byId.delete(tribe.id);
      else if (tribe.owner && !tribe.ownerId && !tribe.members.includes(tribe.owner)) tribe.owner = tribe.members[0]!;
    }
  }
}
