// A discharge names its source on the wire so the arc follows the swimmer.
export function electricSwimmer(id: string | undefined): boolean {
  return id === "core:cnidaria" || id === "core:electrophorus";
}
