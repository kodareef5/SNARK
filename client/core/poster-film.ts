// Who is sent the film the lobby site plays over its poster (site/page/scenery.ts): the choice, apart from the page.
import type { ConnectionHint } from "./startup-budget.ts";

/** The links a browser calls slow. Its guess at a link's speed in numbers is not asked: a browser new to a site guesses low. */
const SLOW = ["slow-2g", "2g", "3g"];

/** Who the page is shown to, as far as the film goes. */
export interface FilmReader {
  /** The page is taller than wide, where the poster is the tall one. */
  tall: boolean;
  /** The reader asked for less motion. */
  lessMotion: boolean;
  connection?: ConnectionHint;
}

/**
 * The film a reader is sent, as its addresses in the order a browser tries them, or null for none: one who asked for
 * less motion, or whose link is saving data or is one the browser calls slow, is sent none. `films` is what the build wrote on the scenery
 * (tools/site.ts): the wide film's addresses and the tall one's, each list split by spaces.
 */
export function filmFor(reader: FilmReader, films: { wide?: string; tall?: string }): string[] | null {
  if (reader.lessMotion || reader.connection?.saveData || SLOW.includes(reader.connection?.effectiveType ?? "")) return null;
  const sources = ((reader.tall ? films.tall : films.wide) ?? "").split(" ").filter(Boolean);
  return sources.length ? sources : null;
}

/** What a film's address is served as, by its ending. */
export const filmType = (address: string): string => (address.endsWith(".webm") ? "video/webm" : "video/mp4");
