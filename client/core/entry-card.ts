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
