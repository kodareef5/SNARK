// Sir. EE's chip: a line at the top of the view while he leads the body, saying how to take it back. It comes with the
// led body's code (led-late.ts).

import { MF_LED } from "../../../shared/sim/character.ts";
import { SESSION_ALIVE } from "../../../shared/net/protocol.ts";
import { KEY_EE, type LED } from "../led-load.ts";
import { lineHeight, textWidth } from "../ui/nodes.ts";
import { glass } from "../ui/skin.ts";
import { S_BANNER, S_PROMPT } from "../ui/style.ts";

const KEYS = "Sir. EE is leading · W A S D or Space takes over";
/** By a pad or a finger, which have no such keys. */
const OTHER = "Sir. EE is leading · move or jump takes over";
/** Units of glass round the words, each side. */
const PAD = 12;

export const EE_CHIP: NonNullable<(typeof LED)["chip"]> = {
  fill(m, c) {
    const s = c.session;
    m.ee = s.sessionState === SESSION_ALIVE && s.driving < 0 && (s.own.mflags & MF_LED) !== 0 ? (c.frame && c.frame.device !== 0 ? OTHER : KEYS) : "";
  },
  build(f, m, at) {
    if (m.ee === "") return;
    const lh = lineHeight(S_PROMPT), w = Math.min(at.right - at.left, textWidth(m.ee, S_PROMPT) + PAD * 2);
    // Under the compass, and under the banner and the restart's line where they show.
    const y = (m.restart !== "" ? 126 : m.banner !== "" ? 64 + lineHeight(S_BANNER) : Math.max(8, m.compassBottom)) + 6 + at.drop;
    glass(f, KEY_EE, at.W / 2 - w / 2, y, w, lh + 10, 0.8);
    f.text(KEY_EE + 1, at.W / 2 - w / 2, y + 5, w, S_PROMPT, m.ee);
  },
};
