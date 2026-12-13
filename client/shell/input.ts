// Forwards keys and the mouse to the app, and keeps the mouse lock in step with what the interface wants (pointer-lock.ts).
import { escapeBuild } from "../core/editor-keys.ts";
import type { App } from "../core/app.ts";
import { LOCK_FREE, LOCK_TAKE, LOST_ESCAPE, LOST_TO_FIELD, LockRule } from "../core/pointer-lock.ts";

export function bindInput(canvas: HTMLCanvasElement, app: App): void {
  const rule = new LockRule();
  const mouse = new Set<number>();
  let lockedBefore = false;
  const locked = () => document.pointerLockElement === canvas;
  const wants = () => app.ui.wantsPointerLock && !app.ui.touch;
  // A browser with no raw movement to give is asked again without it, in the same click.
  const take = (raw: boolean): Promise<unknown> =>
    Promise.resolve(canvas.requestPointerLock?.(raw ? { unadjustedMovement: true } : undefined)).catch((e: unknown) => {
      if (!rule.refused(raw, (e as { name?: string } | null)?.name)) return;
      app.ui.settings.rawMouseRefused = true;
      return take(false);
    });
  const sync = (): void => {
    changed();
    const step = rule.step(wants(), locked());
    if (step === LOCK_FREE) document.exitPointerLock();
    if (step !== LOCK_TAKE) return;
    rule.pending = true;
    take(app.ui.wantsRawMouse)
      .finally(() => {
        rule.pending = false;
        changed();
        if (locked() && rule.step(wants(), true) === LOCK_FREE) document.exitPointerLock();
      });
  };
  const clear = () => { mouse.clear(); app.ui.inspect = false; app.blur(); };
  // A phone's on-screen keyboard names a key but gives it no code.
  const code = (e: KeyboardEvent) => e.code || (["Enter", "Escape", "Tab"].includes(e.key) ? e.key : "");
  function key(e: KeyboardEvent, down: boolean): void {
    if (e.isComposing) return;
    const dismissed = changed();
    const keyCode = code(e);
    if (down && keyCode === "Escape" && (dismissed || rule.escape(wants(), locked(), e.repeat))) {
      if (!e.repeat && !dismissed) escapeBuild(app);
      e.preventDefault();
      sync();
      return;
    }
    const source = app.ui.touch && app.ui.typing ? 2 : 0, device = app.ui.inputDevice;
    if (app.key(keyCode, down, e.repeat, source)) e.preventDefault();
    // Command is the browser's key, not the game's: a shortcut pressed on a touch page leaves it a touch page.
    if (e.metaKey || e.key === "Meta") app.ui.inputDevice = device;
    sync();
  }
  addEventListener("keydown", e => key(e, true));
  addEventListener("keyup", e => key(e, false));
  addEventListener("blur", clear);
  document.addEventListener("visibilitychange", () => { if (document.hidden) clear(); });
  // A phone turned lets go of every finger: a contact held through it would stay pressed. The address bar's resize does not.
  matchMedia("(orientation: portrait)").addEventListener("change", () => { if (app.ui.touch) clear(); });
  const coarse = matchMedia("(pointer: coarse)");
  coarse.addEventListener("change", () => { clear(); app.ui.inputDevice = coarse.matches ? 2 : 0; });
  canvas.addEventListener("pointerdown", e => { app.ui.inputDevice = e.pointerType === "touch" ? 2 : 0; });
  canvas.addEventListener("click", e => {
    if ((e as PointerEvent).pointerType === "touch" || e.button !== 0 || locked()) return;
    changed();
    rule.click();
    app.ui.clickWorld(e.offsetX / canvas.clientWidth, e.offsetY / canvas.clientHeight);
  });
  // After every click, on the world or on a node that closed a screen.
  addEventListener("click", sync);
  // Input can reach the page before the browser reports its change of lock.
  function changed(): boolean {
    const now = locked();
    if (now === lockedBefore) return false;
    lockedBefore = now;
    if (now) return false;
    const lost = rule.lost(app.ui.wantsPointerLock, app.ui.playingField);
    // Cancel a drag before the synthetic mouse-up can place its row.
    const dismissed = lost === LOST_ESCAPE && escapeBuild(app);
    for (const button of mouse) app.mouseButton(button, false);
    mouse.clear();
    if (lost === LOST_ESCAPE && !dismissed) app.ui.debug?.escaped();
    if (lost !== LOST_TO_FIELD) app.blur();
    return dismissed;
  }
  document.addEventListener("pointerlockchange", changed);
  addEventListener("mousemove", e => { if (locked() && app.ui.wantsPointerLock) app.look(e.movementX, e.movementY); });
  // The orbit camera takes the wheel while the mouse is locked; otherwise the interface has it.
  addEventListener("wheel", e => {
    if (locked() ? app.wheel(e.deltaY, e.deltaMode, e.deltaX) : app.ui.wheel(e.deltaY, e.deltaMode, e.deltaX)) e.preventDefault();
  }, { passive: false });
  canvas.addEventListener("mousedown", e => {
    if (locked() && app.ui.wantsPointerLock) { mouse.add(e.button); app.mouseButton(e.button, true); }
  });
  addEventListener("mouseup", e => { if (mouse.delete(e.button)) app.mouseButton(e.button, false); });
}
