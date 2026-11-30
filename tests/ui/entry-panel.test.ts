import { expect, test } from "bun:test";
import { button, entryCard, field } from "../../client/core/entry-card.ts";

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
