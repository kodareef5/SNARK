import { expect, test } from "bun:test";
import { accountLine, button, entryCard, field, spawnButton, spawnCard, startCard } from "../../client/core/entry-card.ts";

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

test("A world's survivors say which account they belong to, with Sign out", async () => {
  let line = "", bold = "";
  const actions: string[] = [];
  await new HTMLRewriter()
    .on("p", { text(t) { line += t.text; } })
    .on("p b", { text(t) { bold += t.text; } })
    .on("button", { element(el) { actions.push(el.getAttribute("data-action")!); } })
    .transform(new Response(accountLine("sudo<"))).text();
  expect([line, bold, actions]).toEqual(["Signed in with Discord as sudo&#60;", "sudo&#60;", ["signout"]]);
});

test("Starting in a world of several maps asks for the map before the spawn", async () => {
  const titles: string[] = [], cards: string[] = [];
  await new HTMLRewriter()
    .on("h1", { text(t) { titles.push(t.text); } })
    .on(".server-grid [data-action]", { element(el) { cards.push(el.getAttribute("data-world")!); } })
    .transform(new Response(startCard("Reef", button("start-map", "Miami", "server-card", 'data-world="m"'), ""))).text();
  expect(titles.join("")).toBe("Choose where to start");
  expect(cards).toEqual(["m"]);
});
