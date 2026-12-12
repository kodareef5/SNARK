// The menu and the server read the same map. A request identifies a site without sending coordinates.
import type { MapLandmark, MapSpawn } from "./mapfile.ts";
import type { OrbSite } from "./orb.ts";
import type { TideEyeSite } from "./tide-eye.ts";

interface Sites {
  readonly tideEyes?: readonly TideEyeSite[];
  readonly landmarks?: readonly MapLandmark[];
  readonly orbs?: readonly OrbSite[];
}

export interface EePlace {
  key: string;
  label: string;
  x: number;
  z: number;
  tint: number;
  deck?: number;
  radius?: number;
  shore?: boolean;
}

const colors = { red: 0xff5362, blue: 0x49baff, green: 0x59ed97 };
const title = (name: string) => name.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, c => c.toUpperCase());

export function eePlaces(map: Sites): EePlace[] {
  const places: EePlace[] = [];
  const counts = new Map<string, number>();
  const add = (place: EePlace) => {
    const n = counts.get(place.key) ?? 0;
    counts.set(place.key, n + 1);
    if (n) {
      place.label += " " + (n + 1);
      place.key += "." + (n + 1);
    }
    places.push(place);
  };
  for (const { color, x, y, z } of map.tideEyes ?? []) {
    add({ key: "@" + color, label: title(color) + " Obelisk", x, z, deck: y, tint: colors[color] });
  }
  for (const { x, z, radius } of map.orbs ?? []) {
    add({ key: "@orb", label: "Orb", x, z, radius, tint: 0xffce75 });
  }
  for (const [i, { name, x, z }] of (map.landmarks ?? []).entries()) {
    const ship = name === "cruise" ? "Cruise Ship" : name === "koru" ? "Koru" : "";
    places.push({ key: "@site-" + i, label: ship ? ship + " Shore" : title(name), x, z, shore: !!ship, tint: 0x75dcf6 });
  }
  return places;
}

export function eeChart(map: Sites, chart: readonly MapSpawn[] = []): EePlace[] {
  const places: EePlace[] = [];
  const hidden = (map.tideEyes ?? []).map(p => p.name.toLowerCase()).filter(Boolean);
  for (const [i, { name, x, z }] of chart.entries()) {
    if (!name || hidden.some(n => name.toLowerCase().includes(n))) continue;
    places.push({ key: "@map-" + i, label: name, x, z, tint: -1 });
  }
  return places;
}
