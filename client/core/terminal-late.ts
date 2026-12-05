// The desk's terminal's code, fetched late (terminal-load.ts askTerminal): its screen takes its stand-in's place in
// SCREENS. It brings the view from the sky's code with it, which its apps draw.

import "./sky-late.ts";
import { TERMINAL_CODE } from "./terminal-load.ts";
import { TerminalScreen } from "./ui/terminal.ts";

TERMINAL_CODE.screen = () => new TerminalScreen();
