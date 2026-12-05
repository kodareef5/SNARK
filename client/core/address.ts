// A world's address as a page goes to it. This zone's types name no URL, so the engine's own is taken by its shape.
interface Address {
  protocol: string;
  username: string;
  password: string;
  search: string;
  hash: string;
  pathname: string;
  readonly href: string;
}
const WebUrl = (globalThis as unknown as { URL: new (input: string, base?: string) => Address }).URL;

/** `input` read against `base` as the address of a world's title: HTTP or HTTPS, no query or fragment, ending in a slash. */
export function worldUrl(input: string, base: string): string {
  const url = new WebUrl(input, base);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw Error("Use an HTTP or HTTPS server address.");
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/(?:index|play)\.html$/, "/").replace(/\/?$/, "/");
  return url.href;
}
