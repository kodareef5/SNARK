import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import type { ClientSession } from "./session.ts";

type Play = Pick<ClientSession, "state" | "sessionState" | "leaving" | "travelled">;

export function protectPlay(session: Play, touch: boolean): boolean {
  return touch && session.state === "active" && session.sessionState === SESSION_ALIVE && !session.leaving && !session.travelled;
}

const PLAY = "snark-play";

/** The field gets one Back step. Only another real touch can put it back. */
export class TouchBack {
  armed: boolean;

  constructor(state: unknown) { this.armed = state === PLAY; }

  enter(history: { state: unknown; pushState(data: string, title: string): void }): void {
    if (this.armed || history.state !== null) return;
    history.pushState(PLAY, "");
    this.armed = true;
  }

  moved(state: unknown): boolean {
    const back = this.armed && state === null;
    this.armed = state === PLAY;
    return back;
  }
}
