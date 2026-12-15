// A container closes the inventory panel only when it was the reason the panel opened.

import { MF_LED } from "../../../shared/sim/character.ts";
import type { ClientSession } from "../session.ts";

export class ContainerVisit {
  private box: ClientSession["open"] = null;
  private openedPanel = false;
  private dismissed: ClientSession["open"] = null;
  /** Sir. EE opened the box that is open: closing the panel hides it here, and leaves it open for him. */
  his = false;
  /** The panel is up to show what he does in a box. It is looked at only: the mouse and the keys stay with the view. */
  watching = false;

  dismiss(): void {
    this.openedPanel = this.watching = false;
    this.dismissed = this.box;
  }

  /** A dismissed box can stay in the session until the server acknowledges its close. */
  visible(box: ClientSession["open"]): ClientSession["open"] {
    return box === this.dismissed ? null : box;
  }

  /**
   * Takes what the session has open. A box that opens while the body is led was opened by Sir. EE: the panel shows it to
   * be watched, unless the player has this panel or another (`busy`) open, which it leaves as it is.
   */
  update(s: ClientSession | null, panel: { open: boolean; show(): void; close(): void }, busy = false): boolean {
    const box = s?.open ?? null, led = (): boolean => !!s && (s.own.mflags & MF_LED) !== 0;
    if (box === this.box) {
      // His player took over with the box open: the server closes it, and what was to be watched goes at once.
      if (this.watching && !led()) panel.close();
      return false;
    }
    this.box = box;
    this.his = box !== null && led();
    if (this.his) {
      this.watching = !busy && (this.watching || !panel.open);
      this.dismissed = this.watching ? null : box;
      this.openedPanel = this.watching;
      if (this.watching) panel.show();
      return this.watching;
    }
    this.dismissed = null;
    this.watching = false;
    if (box) {
      this.openedPanel ||= !panel.open;
      panel.show();
      return true;
    }
    if (this.openedPanel) panel.close();
    this.openedPanel = false;
    return false;
  }
}
