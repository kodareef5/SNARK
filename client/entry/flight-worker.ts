import { runScene, type SceneControl, type SceneSize } from "./flight-scene.ts";

interface Opening {
  canvas: OffscreenCanvas;
  search: string;
  size: SceneSize;
  control: SceneControl;
}

const notify = (type: string) => postMessage({ source: "snark-scene", type });
onmessage = ({ data }: MessageEvent<Opening>) => {
  const { canvas, search, size, control } = data;
  const host = {
    ...size,
    notify,
    receive(apply: (m: SceneControl) => void) {
      apply(control);
      onmessage = ({ data }: MessageEvent<{ size?: SceneSize; control: SceneControl }>) => {
        if (data.size) Object.assign(host, data.size);
        apply(data.control);
      };
    },
  };
  runScene(canvas, new URLSearchParams(search), host).catch((error) => {
    console.error(error);
    notify("failed");
  });
};
