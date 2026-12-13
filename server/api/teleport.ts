// What a module asks of the group move from one pad to another. The engine proves the arrival clear before anyone moves,
// runs the charge as two deadlines (the lock and the go) and tells clients the show. A module gives the rules.

/** Which bodies may go. */
export interface TeleportRules {
  /** Only the survivor starting the trip goes. */
  readonly solo?: boolean;
  /** Only survivors and tames friendly to the initiator go. */
  readonly friendlyOnly: boolean;
  /** Wild creatures on the pad go too. */
  readonly wild: boolean;
  readonly vehicles: boolean;
  /** Ticks since a body last fought another tribe before it may go. */
  readonly combatTicks: number;
  /** Species content ids that stay. */
  readonly deny: readonly string[];
  /** The most bodies one teleport moves. */
  readonly most: number;
}

/** "pad" plays the whole show; "plain" only the cut, as an admin's move does. */
export type TeleportLook = "pad" | "plain";

/** A teleport to begin: from one device to another, started by a survivor. */
export interface TeleportBegin {
  readonly from: number;
  readonly to: number;
  readonly by: number;
  /** Ticks from begin to the move. 0 moves at once. */
  readonly chargeTicks: number;
  readonly rules: TeleportRules;
  readonly look: TeleportLook;
  /**
   * Asked at the move for each survivor and tame that would go: "" while it may, else why not. A tame is judged as its
   * tribe would be. The starter refused calls the teleport off; any other refused stays, with what it rides or carries.
   */
  readonly check?: (pid: number, team: number, as: "starter" | "survivor" | "tame") => string;
}

/** Group moves between pads. */
export interface TeleportsApi {
  /** Begins one. Its id, or why it cannot. */
  begin(t: TeleportBegin): number | string;
  /** Stops one under way. "" or why not. */
  cancel(id: number, why: string): string;
  /** Sets one survivor on a pad at once, with only the cut shown, as an admin's move: the far side proved as a go is. "" or why not. */
  send(pid: number, to: number): string;
}

/** The events a teleport raises: "charge" may be refused before it begins; "go" and "cancel" are told after. */
export const TELEPORT_EVENTS = ["teleport.charge", "teleport.go", "teleport.cancel"] as const;
