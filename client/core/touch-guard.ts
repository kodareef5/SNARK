import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import type { ClientSession } from "./session.ts";
import { KEY_ZONE_LOOK, KEY_ZONE_MOVE } from "./touch.ts";

type Play = Pick<ClientSession, "state" | "sessionState" | "leaving" | "travelled">;

export function protectPlay(session: Play, touch: boolean): boolean {
  return touch && session.state === "active" && session.sessionState === SESSION_ALIVE && !session.leaving && !session.travelled;
}

// Only the two field zones use raw pointer events all the way to the edge.
export function edgeDrag(key: number, x: number, width: number): boolean {
  return (key === KEY_ZONE_MOVE || key === KEY_ZONE_LOOK) && Math.min(x, width - x) < 24;
}
