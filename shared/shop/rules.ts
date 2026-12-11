// The shop's arithmetic, with no server in it: what time played pays a survivor's groups, what a death takes, and how a
// price is split between the wallet and the bank.

/** The most points one account may hold in the wallet or the bank. */
export const POINTS_MOST = 1_000_000_000;

/**
 * Amounts by group, from a setting such as `Default=100, Vip=250`: a group's name, `=` and a whole number, separated by
 * commas or spaces. Names are kept in lower case. Anything else is named in `faults`.
 */
export function parseAmounts(text: string): { amounts: Map<string, number>; faults: string[] } {
  const amounts = new Map<string, number>();
  const faults: string[] = [];
  for (const word of text.split(/[\s,;]+/)) {
    if (word === "") continue;
    const m = /^([A-Za-z0-9_.-]{1,64})=(-?[0-9]+)$/.exec(word);
    const n = m ? Number(m[2]) : NaN;
    if (!m || !Number.isSafeInteger(n) || n < 0 || n > POINTS_MOST) faults.push(word);
    else amounts.set(m[1]!.toLowerCase(), n);
  }
  return { amounts, faults };
}

/** What time played pays a survivor in these groups: the best group's amount, or with `stack` the sum of them all. */
export function rewardFor(groups: readonly string[], amounts: ReadonlyMap<string, number>, stack: boolean): number {
  let best = 0;
  let sum = 0;
  const seen = new Set<string>();
  for (const g of groups) {
    const key = g.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const n = amounts.get(key) ?? 0;
    sum += n;
    if (n > best) best = n;
  }
  return Math.min(POINTS_MOST, stack ? sum : best);
}

export interface LossRule {
  /** The least share of the wallet lost, 0 to 1. */
  readonly least: number;
  /** The most share of the wallet lost, 0 to 1. */
  readonly most: number;
  /** Points never lost. */
  readonly floor: number;
}

/** The points a death takes from a wallet: a share between the least and the most by `roll` (0 to 1), of what is above the floor. */
export function deathLoss(wallet: number, rule: LossRule, roll: number): number {
  const least = clamp01(Math.min(rule.least, rule.most));
  const most = clamp01(Math.max(rule.least, rule.most));
  const above = Math.max(0, wallet - Math.max(0, rule.floor));
  const share = least + (most - least) * clamp01(roll);
  return Math.min(above, Math.floor(above * share));
}

/** What a price takes from the wallet and from the bank, the wallet first; null where the two together are short. */
export function splitSpend(wallet: number, bank: number, price: number): { wallet: number; bank: number } | null {
  if (price < 0 || wallet + bank < price) return null;
  const fromWallet = Math.min(wallet, price);
  return { wallet: fromWallet, bank: price - fromWallet };
}

/** A share of `n` taken as a fee, rounded up so a fee of any share costs at least a point. */
export function fee(n: number, share: number): number {
  return share <= 0 || n <= 0 ? 0 : Math.min(n, Math.ceil(n * clamp01(share)));
}

/** A whole number of points as written: 1,250. */
export function pointsText(n: number): string {
  // By hand: the shop's screen writes hundreds of prices a frame, and toLocaleString makes a formatter at each call.
  const whole = Math.trunc(n), digits = String(Math.abs(whole));
  let out = "";
  for (let end = digits.length; end > 0; end -= 3) out = digits.slice(Math.max(0, end - 3), end) + (out ? `,${out}` : "");
  return whole < 0 ? `-${out}` : out;
}

function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}
