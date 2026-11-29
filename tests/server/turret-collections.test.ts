import { expect, test } from "bun:test";
import { takePanel } from "../../client/core/device-panel-load.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { readPanel, ROW_INPUT, ROW_SWITCH } from "../../shared/net/panel.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("each additional turret places, arms and exposes its tier's panel", () => {
  const models = TURRET_MODELS.filter((m) => m.collection !== "dockyard");
  const items = Object.fromEntries(models.map((m) => [m.item.slice(5), 1]));
  const { h, ada, heard } = turretCamp({ items });
  for (const [i, model] of models.entries()) {
    const theta = (i * Math.PI) / 3;
    const t = turret(h, ada, Math.cos(theta) * 3, Math.sin(theta) * 3, 12, model.item.slice(5));
    expect(heard.ids.has(t.id)).toBe(true);
    expect(useDevice(h, ada, t.ref, 0)).toBe(RESULT_OK);
    h.run(300);
    const panel = readPanel(new BitReader(takePanel(ada)!))!;
    expect(panel.rows.some((row) => row.type === ROW_INPUT && row.label === "Only these species")).toBe(model.tier === "tek");
    const power = panel.rows.find((row) => row.type === ROW_SWITCH)!;
    expect(useDevice(h, ada, t.ref, power.action, 0)).toBe(RESULT_OK);
    expect(h.host.mounts.view(t.id)!.enabled).toBe(false);
  }
  h.host.shutdown();
});
