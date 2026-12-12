// A container closes the inventory panel only when it was the reason the panel opened.

import { MF_LED } from "../../../shared/sim/character.ts";
import type { ClientSession } from "../session.ts";

export class ContainerVisit {
  private box: ClientSession["open"] = null;
  private openedPanel = false;
  private dismissed: ClientSession["open"] = null;

  dismiss(): void {
    this.openedPanel = false;
    this.dismissed = this.box;
  }

  /** A dismissed box can stay in the session until the server acknowledges its close. */
  visible(box: ClientSession["open"]): ClientSession["open"] {
    return box === this.dismissed ? null : box;
  }

  /** Takes what the session has open. A box that opens while the body is led was opened by Sir. EE: it brings no panel up, and an open one does not show it. */
  update(s: ClientSession | null, panel: { open: boolean; show(): void; close(): void }): boolean {
    const box = s?.open ?? null;
    if (box === this.box) return false;
    const led = !!s && (s.own.mflags & MF_LED) !== 0;
    this.box = box;
    this.dismissed = led ? box : null;
    if (box) {
      if (led) return false;
      this.openedPanel ||= !panel.open;
      panel.show();
      return true;
    }
    if (this.openedPanel) panel.close();
    this.openedPanel = false;
    return false;
  }
}
