/** Seconds for water to travel from the first end of a car to the other. */
export const contactTime = (size: number, aspect: number, lead: number, speed: number): number =>
  Math.min(0.36, 2 * size * aspect * lead / Math.max(1, speed));

export function wetFraction(age: number, duration: number): number {
  if (duration <= 0) return 1;
  const t = Math.max(0, Math.min(1, age / duration));
  return t * t * (3 - 2 * t);
}
