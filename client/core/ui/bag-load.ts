// Keep the Inventory and Character entries live while their panels load on first use.

import { CMD_CLOSE } from "../../../shared/net/protocol.ts";
import { finishPanel, panelField } from "./panel-layout.ts";
import { ContainerVisit } from "./container-visit.ts";
import { TAB_STATS, characterDock, inventoryDock } from "./bag-dock.ts";
import { K_BUTTON, fitText, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { screenRows } from "./screen-rows.ts";
import { S_BUTTON, S_TITLE } from "./style.ts";
import { GameUi } from "./game-ui.ts";

class WaitingPanel implements Screen {
  readonly layer = "modal";
  readonly group = "bag";
  readonly bands: readonly { from: number; count: number }[];
  readonly name: string;
  readonly hotkey: string;
  protected label: string;
  private readonly panelKey: number;
  private readonly load: () => void;
  open = false;
  failed = false;

  constructor(name: string, hotkey: string, label: string, panelKey: number, load: () => void) {
    this.name = name;
    this.hotkey = hotkey;
    this.label = label;
    this.panelKey = panelKey;
    this.load = load;
    this.bands = [{ from: panelKey, count: 3 }];
  }

  isOpen(): boolean { return this.open; }
  show(): void {
    this.open = true;
    this.load();
  }
  close(): void { this.open = false; }

  build(f: UiFrame, c: ScreenCtx): void {
    const start = f.count;
    const width = Math.min(280, f.width - 24), x = (f.width - width) / 2, y = (f.height - 84) / 2;
    panelField(f, this.panelKey, x, y, width, 84, true);
    const title = this.failed ? `Could not open ${this.label}` : `Opening ${this.label}…`;
    f.text(this.panelKey + 1, x + 12, y + 10, width - 24, S_TITLE, fitText(title, width - 24, S_TITLE));
    if (this.failed) {
      const retry = f.add(this.panelKey + 2, K_BUTTON, x + 12, y + 43, 80, 28, S_BUTTON);
      retry.text = "Retry";
      retry.interactive = true;
    }
    finishPanel(f, this.name + "-loading", title, start, y + 84, c.inputDevice === 2);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number): boolean {
    if (kind !== 0 || button !== 0 || key !== this.panelKey + 2 || !this.failed) return false;
    this.load();
    return true;
  }
}

class WaitingInventory extends WaitingPanel {
  readonly dock = inventoryDock;
  onDeploy: ((slot: number) => void) | null = null;
  readonly visit = new ContainerVisit();

  constructor(load: () => void) { super("inventory", "KeyI", "inventory", 290, load); }

  override close(c?: ScreenCtx): void {
    super.close();
    this.visit.dismiss();
    if (c?.session?.open) c.session.command(CMD_CLOSE);
  }

  absorb(c: ScreenCtx): boolean {
    const box = c.session?.open ?? null;
    const opened = this.visit.update(box, this);
    this.label = this.visit.visible(box)?.name || "inventory";
    return opened;
  }
}

class WaitingCharacter extends WaitingPanel {
  tab = TAB_STATS;
  readonly dock = characterDock;

  selectTab(tab: number): void { this.tab = tab; }

  constructor(load: () => void) { super("character", "KeyP", "survivor panel", 1100, load); }
}

export function playUi(load: () => Promise<typeof import("./bag-panels.ts")> = () => import("./bag-panels.ts")): GameUi {
  let pending = false;
  const request = (): void => {
    if (pending) return;
    pending = true;
    inventory.failed = character.failed = false;
    void load().then(({ InventoryScreen, CharacterScreen }) => {
      const bag = new InventoryScreen(inventory.open, inventory.visit);
      bag.onDeploy = inventory.onDeploy;
      const survivor = new CharacterScreen();
      survivor.open = character.open;
      survivor.tab = character.tab;
      ui.replaceScreen(inventory, bag);
      ui.replaceScreen(character, survivor);
    }, () => {
      pending = false;
      inventory.failed = character.failed = true;
    });
  };
  const inventory = new WaitingInventory(request), character = new WaitingCharacter(request);
  const ui = new GameUi(screenRows(() => character, () => inventory));
  return ui;
}
