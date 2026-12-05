import { SOURCE_CHANNEL, SOURCE_FEED, SOURCE_OFF, channelKey, sourceWord } from "../shared/video/source.ts";
import type { ScreensApi } from "./api/screens.ts";
import type { Devices } from "./devices.ts";
import type { ScreenFeed } from "./video/screens.ts";

export class ScreenSources {
  library?: Pick<ScreenFeed, "offered" | "standing">;
  private readonly devices: Devices;

  constructor(devices: Devices) {
    this.devices = devices;
  }

  api(module: string): ScreensApi {
    return {
      channels: (type) => this.library?.offered(type) ?? [],
      standing: (type) => this.library?.standing(type) ?? "",
      show: (id, source) => {
        const d = this.devices.byId.get(id);
        if (!d || d.bound.module !== module || !this.devices.world.reg.screenFace[d.k]) throw new Error(`${module}: device ${id} is not its screen`);
        if (d.ref < 0) return;
        let word = 0;
        if (source && "off" in source) word = SOURCE_OFF;
        else if (source && "channel" in source) word = sourceWord(SOURCE_CHANNEL, channelKey(source.channel));
        else if (source) word = sourceWord(SOURCE_FEED, source.desk);
        this.devices.world.structs.setScreenSource(d.ref, word);
      },
    };
  }
}
