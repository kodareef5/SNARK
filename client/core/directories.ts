// The server list's results from the directories a world names (server/directory.ts). Worlds list themselves by
// announcing to a directory, so a title only searches. The title fetches; this keeps what can be joined and merges.
import { listing, type Listed } from "../../shared/listing.ts";
import { worldUrl } from "./address.ts";

export interface Listing extends Listed {
  address: string;
  online: boolean;
  /** The list's keeper put it first. */
  featured: boolean;
  /** When the list first listed it, in milliseconds since 1970, or 0 where the list does not say. */
  since: number;
  /** The most players the list saw in each of its last hours, oldest first and ending with this hour; -1 is an hour unheard. At most 24. */
  peaks: number[];
}
export const PEAKS_MOST = 24;
const sinceOf = (raw: unknown): number => (typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : 0);
const peaksOf = (raw: unknown): number[] => (Array.isArray(raw) && raw.length <= PEAKS_MOST && raw.every((n) => Number.isInteger(n) && n >= -1 && n <= 10000) ? (raw as number[]) : []);
/** A world's public address as a listing must give it: HTTPS, by name, on the standard port, nothing but a path. */
const JOINABLE = /^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}\/[^?#\s]*$/i;
/** One directory's answer, kept to the listings that can be joined, each as shared/listing.ts passes it. A row that cannot be read is left out, and the rest stay. */
export function listingsOf(rows: unknown): Listing[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((w): Listing[] => {
    try {
      const said = w && typeof w === "object" && typeof w.address === "string" && JOINABLE.test(w.address) ? listing(w) : null;
      // The address is kept as a browser reads it, and one no browser can read throws here.
      return said ? [{ ...said, address: worldUrl(w.address, w.address), online: w.online === true, featured: w.featured === true, since: sinceOf(w.since), peaks: peaksOf(w.peaks) }] : [];
    } catch {
      return [];
    }
  });
}
/** Every directory's listings, each address once (online over offline); null if no directory answered. `null` in `got` is one that did not. */
export function mergeListings(got: readonly (Listing[] | null)[]): Listing[] | null {
  if (got.length && got.every((g) => g === null)) return null;
  const seen = new Map<string, Listing>();
  for (const list of got) for (const w of list ?? []) if (!seen.get(w.address)?.online) seen.set(w.address, w);
  return [...seen.values()];
}
