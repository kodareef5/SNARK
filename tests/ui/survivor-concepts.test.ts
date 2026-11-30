import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const folder = new URL("../../planning/reference/survivor-concepts/", import.meta.url);

test("Survivor concepts load their screens and glass from local files", async () => {
  const seen = new Set<string>();
  async function check(url: URL): Promise<void> {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    expect(url.protocol).toBe("file:");
    const file = Bun.file(fileURLToPath(url));
    expect(await file.exists()).toBe(true);
    expect(file.size).toBeGreaterThan(0);

    if (url.pathname.endsWith(".html")) {
      const links: string[] = [];
      const rewriter = new HTMLRewriter().on("script[src], link[href], img[src]", {
        element(el) { links.push(el.getAttribute("src") ?? el.getAttribute("href")!); },
      });
      await rewriter.transform(new Response(file)).text();
      for (const link of links) await check(new URL(link, url));
    } else if (url.pathname.endsWith(".css")) {
      for (const match of (await file.text()).matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) {
        await check(new URL(match[1], url));
      }
    }
  }

  for (const name of ["bag", "smithy", "field-menu"]) await check(new URL(name + ".html", folder));
  const studies = new URL("../panel-review/concepts/", folder);
  for (const name of readdirSync(studies).filter(file => file.endsWith(".html"))) await check(new URL(name, studies));

});
