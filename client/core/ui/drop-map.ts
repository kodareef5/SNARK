// Where the bag's and the open box's cards and panels lay in the last build, so a drag knows what it was let go over.
// Cards on a panel page are placed in the page's own coordinates, which scroll; the map keeps which page each is on.

/** What a card or panel lies on: the main panel page, the side page beside it, the screen itself (the hotbar), or the middle page. */
export const ON_MAIN = 0, ON_SIDE = 1, ON_SCREEN = 2, ON_MID = 3;
/** Fields per card: box, slot, x, y, w, h, what it lies on. */
const CARD = 7;
/** Fields per panel: box, x, y, w, h, what it lies on. */
const PANEL = 6;
export const SLOT_STRIDE = 16384;
/** In `at`'s answer, a panel's bare ground rather than a card. */
export const ANY_SLOT = SLOT_STRIDE - 1;
/** The open tame's saddle slot, as a card of the open box. */
export const SADDLE_SLOT = SLOT_STRIDE - 2;

export class DropMap {
  readonly cards: number[] = [];
  readonly panels: number[] = [];
  /** Each page's scroll as the shell last said it, in units. */
  mainScroll = 0;
  sideScroll = 0;
  midScroll = 0;
  /** Where the pages end on the screen, in units: below it what they hold is out of view. */
  pageBottom = Infinity;

  clear(): void {
    this.cards.length = this.panels.length = 0;
  }

  card(box: number, slot: number, x: number, y: number, w: number, h: number, on: number): void {
    this.cards.push(box, slot, x, y, w, h, on);
  }

  panel(box: number, x: number, y: number, w: number, h: number, on: number): void {
    this.panels.push(box, x, y, w, h, on);
  }

  /** How far what lies on `on` is scrolled. */
  scroll(on: number): number {
    return on === ON_SIDE ? this.sideScroll : on === ON_MAIN ? this.mainScroll : on === ON_MID ? this.midScroll : 0;
  }

  /** The card under the screen point as box * SLOT_STRIDE + slot, a panel's bare ground as box * SLOT_STRIDE + ANY_SLOT, or -1. */
  at(x: number, y: number): number {
    // The panels lie over the screen's own targets: their cards first, then their ground, then the hotbar under them.
    const c = this.cards, p = this.panels;
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 0 && y >= this.pageBottom) continue;
      for (let i = 0; i < c.length; i += CARD) {
        if ((c[i + 6] === ON_SCREEN) !== (pass === 1)) continue;
        const yy = y + this.scroll(c[i + 6]!);
        if (x >= c[i + 2]! && x < c[i + 2]! + c[i + 4]! && yy >= c[i + 3]! && yy < c[i + 3]! + c[i + 5]!) return c[i]! * SLOT_STRIDE + c[i + 1]!;
      }
      for (let i = 0; pass === 0 && i < p.length; i += PANEL) {
        const yy = y + this.scroll(p[i + 5]!);
        if (x >= p[i + 1]! && x < p[i + 1]! + p[i + 3]! && yy >= p[i + 2]! && yy < p[i + 2]! + p[i + 4]!) return p[i]! * SLOT_STRIDE + ANY_SLOT;
      }
    }
    return -1;
  }
}
