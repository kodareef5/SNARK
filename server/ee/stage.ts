// What a home is to become next. The planner of his day (autopilot.ts) sets him to it, and the factory (industry.ts)
// makes its pieces ahead while he is out, so both ask here.
import { nextStage } from "../../shared/autopilot/index.ts";
import type { EePolicy } from "../../shared/net/ee.ts";
import type { HomeSite } from "./homestead.ts";

export type Stage = "wood" | "stone" | "metal" | "vault" | "compound" | "tek";

const TIERS = ["wood", "stone", "metal"] as const;

export function starterFloor(site: HomeSite | undefined): boolean {
  return !!site?.corner && !!site.fr && !site.finished && !site.adopted && site.parts?.length === 1;
}

/**
 * The tier a house of the older kind is part way to: a player's order began the upgrade and it was left. He finishes
 * it where it stands. It is no stage of the ladder, which that kind of house is not on.
 */
export function unfinished(site: HomeSite | undefined): "stone" | "metal" | undefined {
  if (!site || site.progressive || !site.fr || !site.finished || site.starter || site.tier === "wood") return;
  return TIERS.indexOf(site.tier) > TIERS.indexOf(site.finished) ? site.tier : undefined;
}

/**
 * `tek`: the home has reached the Tek tier (Projects.tekHome). Then after the metal house, its vault room and the
 * perimeter, the house becomes the Tek hall (tekLayout); one begun is gone on with whatever else is so. The gated outpost
 * waits for the hall: it is a yard in front that the ground can refuse (Miami's is refused), and the hall is the home.
 */
export function stageOf(site: HomeSite | undefined, policy: EePolicy, tek = false): Stage | undefined {
  if (!policy.build) return;
  const upgrade = unfinished(site);
  if (upgrade) return upgrade;
  if (site && !site.progressive && !starterFloor(site)) return;
  const next = nextStage(site?.finished, { ...policy, vault: !!site?.vault, compound: site?.compound });
  if (next || !site?.progressive || site.finished !== "metal" || site.tek || !policy.expand) return next;
  return site.hall || tek && site.compound ? "tek" : undefined;
}

/** The site as it stands once he works at `stage`, as Work.stage sets it: what is missing is counted against this. */
export function siteFor(site: HomeSite, stage: Stage): HomeSite {
  if (!site.progressive) return site;
  const project = stage === "vault" || stage === "compound" || stage === "tek" ? stage : undefined;
  return { ...site, tier: stage === "wood" || stage === "stone" ? stage : "metal", project };
}
