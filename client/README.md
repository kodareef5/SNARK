# Client

The browser game, and the admin and wiki pages that share its code.

## One rule

Decide in `core`, draw in a thin zone around it. `core` is plain ECMAScript: no DOM, no
browser types, and its type check fails if one appears. It is tested in Bun. The zones
around it hand it the browser and do what it says.

Most zones may not hold tests (`UNTESTED` in `tools/check.ts`). When something in one needs a
test, move it into `core`. The check prints each such zone's line count.

## Zones

| Zone | What it is |
| --- | --- |
| `core/` | The game without the browser: session and prediction, the frame (`render/`), the HUD and menus (`ui/`, `hud/`), touch, assets, sound and voice logic, and the logic of every page below |
| `shell/` | The game page in a browser: WebGL 2 (`gl.ts`), input, the socket, and `main.ts` |
| `entry/` | The start screen, the world list and the studio pages. See its [README](entry/README.md) |
| `assets/` | The worker that fetches and caches asset parts |
| `city/` | The workers that build the far city's levels |
| `sound/`, `voice/` | Web Audio playback; the microphone, Opus and the voice socket |
| `debug/` | The debug bar's browser side |
| `admin/`, `drops/` | The admin pages under `/admin/` |
| `wiki/` | The wiki's scripts |

Which zone may import which is the `ZONES` table in `tools/check.ts`.

`index.html` is the game page. `bun run build` writes everything to `client/dist`.
