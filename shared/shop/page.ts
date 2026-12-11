// What the shop's admin page reads and is answered (server/admin/shop-routes.ts, client/admin/shop.ts). Plain data.

import type { LoadoutFault } from "../loadout/book.ts";
import type { LoadoutCatalog } from "../loadout/catalog.ts";
import type { ShopBook } from "./book.ts";

export interface ShopBookWire {
  revision: number;
  /** No admin has saved a catalogue: content/shop.ts stands. */
  builtin: boolean;
  book: ShopBook;
  /** What the game lacks of the book in force. */
  warnings: LoadoutFault[];
  /** The permission groups of this world, for the pickers. */
  groups: string[];
  currency: string;
  enabled: boolean;
  bank: boolean;
}

export interface ShopCatalog extends LoadoutCatalog {
  engrams: { id: string; label: string }[];
}

export interface BalanceRow {
  id: string;
  name: string;
  wallet: number;
  bank: number;
  /** Minutes played, not idle. */
  played: number;
}

export interface LedgerLine {
  seq: number;
  /** Wall ms. */
  at: number;
  id: string;
  name: string;
  wallet: number;
  bank: number;
  walletAfter: number;
  bankAfter: number;
  reason: string;
  by: string;
}

/** A setting an ArkShop config asks for, which the admin sets on the settings page. */
export interface SettingAsked {
  name: string;
  value: string;
}

/** What an import's check or apply answers. */
export interface ShopImportAnswer {
  ok: boolean;
  why: string;
  notes: string[];
  settings: SettingAsked[];
  counts: { kits: number; offers: number; sell: number };
  /** Faults that stop the catalogue from being saved. */
  faults: LoadoutFault[];
  digest: string;
  /** The revision an apply saved. */
  revision?: number;
}
