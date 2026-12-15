import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";

export function itemLabel(reg: Registry, item: number): string {
  const def = reg.defs[item] as ItemDef | null;
  return def?.label ?? reg.ids[item]!.slice(reg.ids[item]!.indexOf(":") + 1);
}

/** An ingredient as a recipe reads: with what stands for it, "chitin or keratin" (Registry.alike). */
export function ingredientLabel(reg: Registry, item: number): string {
  const others = reg.alike[item];
  return others ? [item, ...others].map((k) => itemLabel(reg, k)).join(" or ") : itemLabel(reg, item);
}

/** Kilograms as the interface gives them: to a tenth below ten, whole from ten. */
export function kilograms(kg: number): string {
  return kg < 10 ? kg.toFixed(1) : String(Math.round(kg));
}

/** Formats seconds as "45s", "12m" or "5h 12m". */
export function waitWords(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
