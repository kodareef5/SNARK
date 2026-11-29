/** The piece count and reach in metres before the server's platform multipliers. */
interface Platform {
  pieces: number;
  radius: number;
}

const standard: Platform = { pieces: 32, radius: 9 };
const byCarrier: ReadonlyMap<string, Platform> = new Map();

export function platformFor(carrier: string): Platform {
  return byCarrier.get(carrier) ?? standard;
}
