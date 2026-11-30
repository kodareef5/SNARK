// How this server is set, in plain lines for the Director: its rates, from the settings the game publishes (only
// those that differ from the game's defaults). Each server differs, so this is read at connect, never written in the
// prompt.

type Settings = Record<string, unknown>;

const num = (s: Settings, k: string, d = 1) => (typeof s[k] === "number" ? (s[k] as number) : d);
const times = (n: number) => (n === 1 ? "the plain amount" : `${n} times the plain amount`);

/** What the Director should know about the server, or null when the game publishes no settings. */
export function serverFacts(settings: Settings | undefined): string[] | null {
  if (!settings) return null;
  const harvest = num(settings, "HarvestAmountMultiplier"), xp = num(settings, "XPMultiplier");
  const taming = num(settings, "TamingSpeedMultiplier"), stack = num(settings, "ItemStackSizeMultiplier");
  const regrow = num(settings, "ResourcesRespawnPeriodMultiplier");
  const out: string[] = [];
  out.push(`Gathering: each hit on a tree, rock or bush gives ${times(harvest)}.` + (harvest >= 5
    ? " One tree gives thousands, enough to fill a new survivor's bag (about 120 weight). Store often and get boxes early."
    : harvest <= 1.5 ? " A tree gives tens. Materials for a base take many nodes." : ""));
  out.push(`Experience: ${xp === 1 ? "the plain pace, so levels and the tiers they unlock come slowly" : `${xp} times as fast`}.`);
  if (taming !== 1) out.push(`Taming: ${taming} times as fast.`);
  if (stack !== 1) out.push(`Stacks: ${stack} times the plain size.`);
  if (regrow !== 1) out.push(`Trees, rocks and bushes grow back in ${regrow < 1 ? `${regrow} of the plain time` : `${regrow} times the plain time`}.`);
  const known = new Set(["HarvestAmountMultiplier", "XPMultiplier", "TamingSpeedMultiplier", "ItemStackSizeMultiplier", "ResourcesRespawnPeriodMultiplier"]);
  const rest = Object.entries(settings).filter(([k]) => !known.has(k)).map(([k, v]) => `${k}=${String(v)}`);
  if (rest.length) out.push(`Other settings: ${rest.join(", ")}.`);
  return out;
}
