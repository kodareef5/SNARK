// Scene Studio, still capture and the manual fallback use a frame with a real document.
import { runScene } from "./flight-scene.ts";

const canvas = document.querySelector("canvas")!;
const send = (type: string, data?: object) => parent.postMessage({ source: "snark-scene", type, ...data }, location.origin);

runScene(canvas, new URLSearchParams(location.search), {
  get width() { return canvas.clientWidth; },
  get height() { return canvas.clientHeight; },
  get ratio() { return devicePixelRatio; },
  get hidden() { return document.hidden; },
  touch: matchMedia("(pointer: coarse)").matches,
  receive(apply) {
    addEventListener("message", (event) => {
      if (event.origin === location.origin && event.source === parent && event.data?.source === "snark-title") apply(event.data);
    });
  },
  notify(type) {
    if (type === "ready" || type === "settled") document.body.dataset[type] = "true";
    send(type);
  },
  expose(tools) { Object.assign(window, tools); },
  poster(request) {
    const webp = canvas.toDataURL("image/webp", 0.84);
    const picture = webp.startsWith("data:image/webp;") ? webp : canvas.toDataURL("image/jpeg", 0.82);
    send("poster", { request, picture });
  },
}).catch((error) => {
  console.error(error);
  document.body.dataset.error = String(error);
  send("failed");
});
