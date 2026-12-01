// Native controls shared by the title’s entry cards.
export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
export const button = (id: string, label: string, style = "secondary", attr = "") =>
  '<button type="button" data-action="' + esc(id) + '" class="' + style + '" ' + attr + ">" + esc(label) + "</button>";
export const field = (id: string, label: string, value = "", attr = "") =>
  "<label>" + esc(label) + '<input id="' + id + '" value="' + esc(value) + '" ' + attr + "></label>";
export function entryCard(title: string, inside: string, primary: string, style: string, notice: string) {
  return `<section class="panel ${style}" aria-labelledby="flow-title">
    <div class="entry-heading"><div class="entry-identity"><h1 id="flow-title" tabindex="-1">${esc(title)}</h1>${button("back", "← Back", "back")}</div>
      <div class="entry-actions">${primary}<p role="alert" class="message">${esc(notice)}</p></div></div>
    <div class="entry-content">${inside}</div></section>`;
}

/** Each spawn tile and chart marker activates its world index directly. */
export function spawnButton(index: number, name: string, style: "region-card" | "pin" | "chart-place", content: string, point?: { x: number; y: number }): string {
  const label = esc("Spawn at " + name);
  const position = point ? ` style="left:${point.x}%;top:${point.y}%"` : "";
  return `<button type="button" class="${style}" data-action="place" data-index="${index}" aria-label="${label}" title="${label}"${position}>${content}</button>`;
}

export function spawnCard(survivor: string, map: string, places: string, hasMap: boolean, chart: boolean, notice: string): string {
  const mode = hasMap ? `<div class="chips" role="group" aria-label="Spawn view">${button("places", "Places", "chip", `aria-pressed="${!chart}"`)}${button("chart", "Map", "chip", `aria-pressed="${chart}"`)}</div>` : "";
  const context = [survivor, map].filter(Boolean).map(esc).join(" · ");
  return entryCard("Spawn at", `<div class="spawn-current"><p class="context">${context}</p>${mode}</div>${places}`, "", "spawn-page", notice);
}
