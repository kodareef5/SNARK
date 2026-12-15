// Keep the Inventory and Character entries live while their panels load on first use.

import { CMD_CLOSE } from "../../../shared/net/protocol.ts";
import { ContainerVisit } from "./container-visit.ts";
import { SHIFT_TABS, TAB_STATS, characterDock, inventoryDock } from "./bag-dock.ts";
import type { UiFrame } from "./nodes.ts";
import { otherModal, type Screen, type ScreenCtx } from "./screen.ts";
import { SESSION_SCREENS, screenRows } from "./screen-rows.ts";
import { buildWaiting, retried } from "./screens-load.ts";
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
    buildWaiting(f, c, this.panelKey, this.name, this.label, this.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number): boolean {
    if (!this.failed || !retried(kind, key, button, this.panelKey)) return false;
    this.load();
    return true;
  }
}

class WaitingInventory extends WaitingPanel {
  readonly dock = inventoryDock;
  onDeploy: ((slot: number) => void) | null = null;
  readonly visit = new ContainerVisit();

  constructor(load: () => void) { super("inventory", "KeyI", "inventory", 290, load); }

  get keepsPointer(): boolean { return this.visit.watching; }
  get keepsField(): boolean { return this.visit.watching; }

  override close(c?: ScreenCtx): void {
    super.close();
    this.visit.dismiss();
    if (c?.session?.open && !this.visit.his) c.session.command(CMD_CLOSE);
  }

  absorb(c: ScreenCtx): boolean {
    const opened = this.visit.update(c.session, this, otherModal(c, this));
    this.label = this.visit.visible(c.session?.open ?? null)?.name || "inventory";
    return opened;
  }
}

class WaitingCharacter extends WaitingPanel {
  tab = TAB_STATS;
  readonly dock = characterDock;
  readonly shiftKeys = SHIFT_TABS;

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
  const ui = new GameUi(screenRows(() => character, () => inventory), SESSION_SCREENS);
  return ui;
}
