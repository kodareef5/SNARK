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
  private start = -1;

  constructor(state: unknown) { this.armed = state === PLAY; }

  begin(time: number, fingers: number): void {
    this.start = fingers === 1 ? time : -1;
  }

  // WebKit can skip history steps made at the end of a long hold.
  released(time: number): boolean {
    const start = this.start;
    this.start = -1;
    return start >= 0 && time >= start && time - start <= 600;
  }

  enter(history: { state: unknown; pushState(data: string, title: string, url: string): void }, hash: string): void {
    if (this.armed || history.state != null || hash) return;
    history.pushState(PLAY, "", "#field");
    this.armed = true;
  }

  moved(state: unknown): boolean {
    const back = this.armed && state == null;
    this.armed = state === PLAY;
    return back;
  }
}
