// The gatherer's confirmed yield and the condition of the node under the crosshair.
import type { Registry } from "../../../shared/content/registry.ts";
import { EVENT_GAINED, EVENT_GATHER_NOTICE, GATHER_BROKE, GATHER_EMPTY, GATHER_FULL } from "../../../shared/net/protocol.ts";
import { KEY_NODE_HEALTH } from "./crosshair.ts";
import type { CombatEvent } from "../session.ts";
import type { NodeStrike } from "../strike-ring.ts";
import { K_IMAGE, type UiFrame, type UiImage } from "../ui/nodes.ts";
import { S_CROSS, S_LABEL, S_NOTICE } from "../ui/style.ts";

const FEED_MS = 3000, NOTICE_MS = 2000;
const IMAGE_HEALTH = 46;
const KEY_GAIN = 17660, KEY_NOTICE = KEY_GAIN + 10;


export class HarvestHud {
  readonly rows = Array.from({ length: 5 }, () => ({ item: 0, amount: 0, at: -Infinity, icon: "", text: "" }));
  private readonly notices = Array.from({ length: 4 }, () => ({ text: "", until: -Infinity }));
  /** How many notices have come up where none of theirs showed, for the interface to hear: full, empty, a tool broken. */
  shown = 0;
  now = 0;
  health = -1;
  healthUntil = -Infinity;
  private readonly ring: UiImage = {
    width: 64, height: 64, data: new Uint8ClampedArray(0), version: 0, smooth: true,
    paint: pen => {
      const top = -Math.PI / 2, turn = 2 * Math.PI;
      pen.beginPath(); pen.arc(32, 32, 28, top, top + turn);
      pen.strokeStyle = "rgba(12,21,25,.8)"; pen.lineWidth = 5; pen.stroke();
      if (this.health === 0) return;
      pen.beginPath(); pen.arc(32, 32, 28, top, top + turn * this.health / 255);
      pen.strokeStyle = "#c8ecde"; pen.lineWidth = 3; pen.stroke();
    },
  };

  strike(hit: NodeStrike, now: number): void {
    if (!hit.node) return;
    if (hit.refused) {
      this.notice(0, "E to pick", now);
      return;
    }
    if (hit.health !== this.health) this.ring.version++;
    this.health = hit.health;
    this.healthUntil = now + NOTICE_MS;
  }

  event(e: Pick<CombatEvent, "kind" | "amount" | "item" | "reason">, reg: Registry, now: number): void {
    const def = reg.defs[e.item];
    if (e.kind === EVENT_GATHER_NOTICE) {
      if (e.reason === GATHER_FULL) this.notice(1, "Inventory full", now);
      if (e.reason === GATHER_EMPTY) this.notice(2, "Nothing left", now);
      if (e.reason === GATHER_BROKE && def?.type === "item") {
        const recipe = def.label ? null : reg.defs.find(d => d?.type === "engram" && d.item === def.id);
        const name = def.label ?? (recipe?.type === "engram" ? recipe.label : def.id.split(":")[1]!.replaceAll("_", " "));
        this.notice(3, `Your ${name.toLowerCase()} broke`, now);
      }
      return;
    }
    if (e.kind !== EVENT_GAINED || !e.amount || def?.type !== "item") return;
    let at = this.rows.length - 1;
    for (let i = 0; i < this.rows.length; i++) if (this.rows[i]!.item === e.item) { at = i; break; }
    const row = this.rows[at]!;
    row.amount = (row.item === e.item && now - row.at < FEED_MS ? row.amount : 0) + e.amount;
    row.at = now; row.item = e.item; row.icon = def.id;
    const label = def.label ?? def.id.slice(def.id.indexOf(":") + 1).replaceAll("_", " ");
    row.text = `+${row.amount} ${label[0]!.toUpperCase()}${label.slice(1)}`;
    for (let i = at; i > 0; i--) this.rows[i] = this.rows[i - 1]!;
    this.rows[0] = row;
  }

  private notice(slot: number, text: string, now: number): void {
    const n = this.notices[slot]!;
    // Slot 0 is the prompt to pick by hand, which is no news.
    if (slot > 0 && (n.until <= now || n.text !== text)) this.shown++;
    n.text = text; n.until = now + NOTICE_MS;
  }

  crosshair(f: UiFrame, x: number, y: number): void {
    if (this.now >= this.healthUntil) return;
    f.images[IMAGE_HEALTH] = this.ring;
    f.add(KEY_NODE_HEALTH, K_IMAGE, x - 17, y - 17, 34, 34, S_CROSS).image = IMAGE_HEALTH;
  }

  draw(f: UiFrame, radioTop = Infinity): void {
    const x = f.left + 16, bottom = Math.min(f.height - f.bottom - 112, radioTop - 30);
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i]!, age = this.now - row.at;
      if (age >= FEED_MS) break;
      const y = bottom - 25 * i, alpha = Math.min(1, (FEED_MS - age) / 600);
      const icon = f.picture(KEY_GAIN + i * 2, x, y, 22, 22, S_LABEL, row.icon);
      if (icon) icon.alpha = alpha;
      f.text(KEY_GAIN + i * 2 + 1, x + 27, y + 3, 190, S_LABEL, row.text).alpha = alpha;
    }
    let y = f.height / 2 + 35;
    for (let i = 0; i < this.notices.length; i++) {
      const n = this.notices[i]!;
      if (n.until <= this.now) continue;
      f.text(KEY_NOTICE + i, f.width / 2 - 150, y, 300, S_NOTICE, n.text).alpha = Math.min(1, (n.until - this.now) / 300);
      y += 20;
    }
  }
}
