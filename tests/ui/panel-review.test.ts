import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

const repo = resolve(import.meta.dir, "../..");
const review = resolve(repo, "planning/reference/panel-review");
interface Row { id: string; family: string; source: string; route: string; needs: string; displayed?: string; kind: string }
interface Review { status?: string; shots?: string[]; concept?: string }
const context: { PANEL_CATALOG?: Row[]; PANEL_REVIEWS?: Record<string, Review> } = {};
// The review lives in planning/, which the public repository leaves out: there every test here is skipped.
const manifests = ["panels.js", "reviews.js"].map((file) => resolve(review, file));
const present = manifests.every((file) => existsSync(file));
if (present) for (const file of manifests) runInNewContext(readFileSync(file, "utf8"), context);
const catalog = context.PANEL_CATALOG ?? [], reviews = context.PANEL_REVIEWS ?? {};

(present ? test : test.skip)("Panel links have unique targets, opening routes and existing sources", () => {
  expect(catalog.slice(0, 4).map(row => row.id)).toEqual(["wreck", "bag", "smithy", "menu"]);
  expect(new Set(catalog.map(row => row.id)).size).toBe(catalog.length);
  for (const row of catalog) {
    expect(row.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(row.family).toMatch(/^[A-Z]+$/);
    expect(row.route.length).toBeGreaterThan(0);
    expect(row.needs.length).toBeGreaterThan(0);
    if (row.kind !== "tool") expect(row.displayed?.trim().length).toBeGreaterThan(0);
    expect(existsSync(resolve(repo, row.source))).toBe(true);
  }
});

// The pictures are in the reference release, not in git (panel-review/README.md): skipped until they are unpacked.
const pictures = present && existsSync(resolve(review, "shots"));
(pictures ? test : test.skip)("Each published review links to its own verified local images", () => {
  for (const [id, record] of Object.entries(reviews)) {
    expect(catalog.some(row => row.id === id)).toBe(true);
    expect(["queued", "ready", "approved"]).toContain(record.status ?? "queued");
    if (record.concept) expect(existsSync(resolve(review, record.concept))).toBe(true);
    for (const variant of record.shots ?? []) {
      expect(variant).toMatch(/^[a-z][a-z0-9-]*$/);
      const image = readFileSync(resolve(review, "shots", id + "-" + variant + ".webp"));
      expect(image.subarray(8, 12).toString()).toBe("WEBP");
    }
    if (record.status === "ready" || record.status === "approved") {
      for (const view of ["desktop", "landscape", "portrait"]) expect(record.shots ?? []).toContain(view);
    }
  }
});
