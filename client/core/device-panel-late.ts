// A device's panel, kept out of the script a page waits for before its first frame: the panel's reader and its screen.
// It is fetched the first time a session is sent a panel (device-panel-load.ts); tests and tools that show one import it up front.

import { PANEL_CODE } from "./device-panel-load.ts";
import { DevicePanel } from "./ui/device-panel.ts";

PANEL_CODE.screen = () => new DevicePanel();
