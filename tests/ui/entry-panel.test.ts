import { expect, test } from "bun:test";
import { button, entryCard, field, spawnButton, spawnCard } from "../../client/core/entry-card.ts";

test("Entry cards present navigation and the primary action before form fields", async () => {
  const markup = entryCard("Link <browser>", field("pair-code", "Code"), button("grant", "Approve"), "", "Enter a code");
  const entries: string[] = [];
  const rewriter = new HTMLRewriter()
    .on("h1", { text(text) { entries.push(text.text); } })
    .on("button", { element(el) { entries.push(el.getAttribute("data-action")!); } })
    .on("[role=alert]", { text(text) { entries.push(text.text); } })
    .on("input", { element(el) { entries.push(el.getAttribute("id")!); } });
  await rewriter.transform(new Response(markup)).text();
  expect(entries.filter(Boolean)).toEqual(["Link &#60;browser&#62;", "back", "grant", "Enter a code", "pair-code"]);
});

test("Spawn tiles and pins name the destination and use the same action", async () => {
  for (const style of ["pin", "region-card", "chart-place"] as const) {
    const destinations: string[] = [];
    const actions: string[] = [];
    const html = spawnCard("Reef", "Miami", spawnButton(7, "Creek & pier", style, "8"), true, style !== "region-card", "");
    await new HTMLRewriter().on("button", { element(el) {
      actions.push(el.getAttribute("data-action")!);
      if (el.getAttribute("data-action") === "place") {
        destinations.push(el.getAttribute("data-index")!, el.getAttribute("aria-label")!);
      }
    } }).transform(new Response(html)).text();
    expect(destinations).toEqual(["7", "Spawn at Creek &#38; pier"]);
    expect(actions).toEqual(["back", "places", "chart", "place"]);
  }
});
