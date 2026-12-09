// The interface's sounds that follow from state rather than from one press: the mouse coming onto a control, a slider
// moving, a craft finished, a tribe's news. GameUi asks these each event or frame and hears what they say.

import type { ClientSession } from "../session.ts";

/** Milliseconds the mouse must have rested on one control for the next it comes onto to be heard: a sweep over 12 a second is not. */
export const HOVER_REST_MS = 85;
/** The least milliseconds between two slider sounds while one is dragged. */
export const SLIDER_GAP_MS = 90;

/**
 * The control the mouse is over, heard as it comes onto another only where it rested on the last. What is between
 * controls, or a control's own words, is passed over and not told.
 */
export class HoverGate {
  private key = 0;
  private at = -Infinity;

  /** The mouse came over control `key` at `now` (ms). True where the hover is to be heard. */
  over(key: number, now: number): boolean {
    if (key === this.key) return false;
    const rested = now - this.at >= HOVER_REST_MS;
    this.key = key;
    this.at = now;
    return rested;
  }
}

/** A job of a crafting queue as the session holds it. */
interface Job { readonly item: number; readonly left: number; readonly doneAt: number }

/**
 * Whether the queue `now` follows `was` by finishing its first job's last unit. A unit under way whose time comes again,
 * with the same item and count, waits (no room for it, or the station went out) and is not done; one taken back keeps its unit.
 */
export function jobDone(was: readonly Job[], now: readonly Job[]): boolean {
  const p = was[0], h = now[0];
  if (!p || p.doneAt === 0 || p.left !== 1) return false;
  if (h && h.doneAt === p.doneAt) return false;
  return !(h && h.item === p.item && h.left === p.left);
}

/** The crafting queues the player can see, in the hands and at the open station: true on the frame a job of either finishes. */
export class CraftWatch {
  private hands: readonly Job[] | null = null;
  private station: { ref: number; jobs: readonly Job[] } | null = null;

  done(session: ClientSession): boolean {
    const hands = session.progress?.jobs ?? null, open = session.station;
    let done = false;
    if (hands !== this.hands) {
      done = this.hands !== null && hands !== null && jobDone(this.hands, hands);
      this.hands = hands;
    }
    if (open?.jobs !== this.station?.jobs) {
      // A station just opened, or another one, is read as it stands.
      done ||= !!open && this.station?.ref === open.ref && jobDone(this.station.jobs, open.jobs);
      this.station = open ? { ref: open.ref, jobs: open.jobs } : null;
    }
    return done;
  }
}

/**
 * The tribe's news the player hears: an invite comes, the player is taken into a tribe, a member joins it, or another
 * tribe offers an alliance. What the session first holds is read as it stands.
 */
export class TribeWatch {
  private version = -1;
  private team = 0;
  private members = 0;
  private invite = "";
  private offers = 0;

  news(session: ClientSession): boolean {
    const t = session.tribe;
    if (!t || t.version === this.version) return false;
    const offers = t.offers?.filter((o) => o.incoming).length ?? 0, members = t.members?.length ?? 0;
    const first = this.version <= 0;
    const news = !first && ((t.invite !== "" && t.invite !== this.invite) || (t.team !== 0 && t.name !== "" && t.team !== this.team) ||
      (t.team === this.team && members > this.members) || offers > this.offers);
    // An empty first state is not read: the tribe's first message is.
    if (t.version > 0 || this.version < 0) this.version = t.version;
    this.team = t.name !== "" ? t.team : 0;
    this.members = members;
    this.invite = t.invite;
    this.offers = offers;
    return news;
  }
}
