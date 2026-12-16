import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { guide, order, preference } from "../../server/ee/guide.ts";
import { observeGoals, goals } from "../../server/ee/goals.ts";
import { camp, id } from "../kit/kit.ts";

test("Project choices and protected goods stay with their owner and world", () => {
  const { h, me, at, ada } = camp({ host: { wild: false } });
  try {
    const w = h.world, map = w.mapHash, c = h.client(ada)!;
    observeGoals(w, h.host.records, me, [{ key: "home", item: id("wood") }, { key: "camp", item: id("stone") }]);
    expect(order(me, map, "first unknown", at)).toBe(false);
    expect(order(me, map, "first home", at)).toBe(true);
    expect(order(me, map, "first camp", at)).toBe(true);
    expect(goals.list(me).map(g => g.priority)).toEqual([undefined, "first"]);
    expect(order(me, map, "pause camp", at)).toBe(true);
    expect(order(me, map, "view off", at)).toBe(true);
    expect(order(me, map, "protect wood", at, "core:wood")).toBe(true);
    expect(order(me, map, "avoid here", at)).toBe(true);
    expect(preference(me, map).keep).toEqual(["core:wood"]);
    expect(preference(me, map + 1).avoid).toHaveLength(0);
    const news = guide(w, h.host.led, me, c, me.own(EE));
    expect(news.view).toBe("off");
    expect(news.route).toBeUndefined();
    expect(news.site).toBeUndefined();
    expect(news.projects[1]?.priority).toBe("paused");
    expect(order(me, map, "allow here", at)).toBe(true);
    expect(preference(me, map).avoid).toHaveLength(0);
  } finally { h.host.shutdown(); }
});

test("The card names the project a pearl trip serves and shows the next missing ingredient", () => {
  const { h, me, at, ada } = camp({ host: { wild: false } });
  try {
    const w = h.world, c = h.client(ada)!, st = me.own(EE);
    const lacks = new Map([[id("silica_pearls"), 75], [id("crystal"), 42]]);
    observeGoals(w, h.host.records, me, [
      { key: "home", item: id("wood"), away: 0 },
      { key: "upgrade", item: id("piece_forge_industrial"), away: 15, lacks },
    ]);
    st.queue.push({ ...at, mode: "make", auto: "clams", item: "core:clam", label: "Gathering pearls" });
    const card = () => guide(w, h.host.led, me, c, st);
    expect(card().project).toBe("industrial forge");
    expect(card().next).toBe("Find 42 crystal");
    expect(order(me, w.mapHash, "pause upgrade", at)).toBeTrue();
    expect(card().project).toBe("wood");
  } finally { h.host.shutdown(); }
});
