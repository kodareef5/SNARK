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

/** What a Discord world asks of an account (server/signin/discord.ts Needs). */
export interface Needs {
  guild: string;
  invite: string;
  roles: string[];
  channel: string;
  help: string;
  link: string;
  missing: string;
}
const away = (href: string, label: string) => `<a class="server-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
/** The list of what a world asks of a Discord account, and where to get it. Signed in, each need is marked had or lacked. */
export function needsList(world: string, n: Needs, signed: boolean): string {
  const lacked = ["member", "role", "channel"].indexOf(n.missing === "pending" ? "member" : n.missing);
  const mark = (i: number) => (!signed || lacked < 0 ? "" : i < lacked ? ' class="has"' : i === lacked ? ' class="lacks"' : "");
  const items = [
    n.guild && `<li${mark(0)}>${n.missing === "pending" ? "Finish the rules screen of" : "Be a member of"} the <b>${esc(n.guild)}</b> Discord server${n.invite ? " · " + away(n.invite, "Join") : ""}</li>`,
    n.roles.length > 0 && `<li${mark(1)}>Hold ${n.roles.length > 1 ? "one of the roles" : "the role"} ${n.roles.map((r) => `<b>${esc(r)}</b>`).join(" or ")}</li>`,
    n.channel && `<li${mark(2)}>Be able to see <b>#${esc(n.channel)}</b></li>`,
  ].filter(Boolean);
  if (!items.length && !n.help && !n.link) return "";
  return `<div class="needs">${items.length ? `<p class="context">To join ${esc(world)}, your Discord account must:</p><ul>${items.join("")}</ul>` : ""}`
    + (n.help ? `<p class="context">${esc(n.help)}</p>` : "") + (n.link ? away(n.link, "How to get access") : "") + "</div>";
}

/** The line atop a world's survivors that says whose they are. */
export const accountLine = (name: string) =>
  `<div class="support account-line"><p class="context">Signed in with Discord as <b>${esc(name)}</b></p>${button("signout", "Sign out", "quiet")}</div>`;

/** The first step of a start in a world of several maps: which map. `cards` open each. */
export const startCard = (survivor: string, cards: string, notice: string) =>
  entryCard("Choose where to start", `<p class="context">${esc(survivor)}</p><div class="server-grid">${cards}</div>`, "", "spawn-page", notice);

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
