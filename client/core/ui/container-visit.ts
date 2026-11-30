// A container closes the inventory panel only when it was the reason the panel opened.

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

  update(box: ClientSession["open"], panel: { open: boolean; show(): void; close(): void }): boolean {
    if (box === this.box) return false;
    this.box = box;
    this.dismissed = null;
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
