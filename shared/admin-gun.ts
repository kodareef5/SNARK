export const GUN_BLINK = 1, GUN_INSPECT = 2, GUN_DESTROY = 3;

/** Metres from the survivor's eye. */
export const GUN_REACH = 60, BLINK_REACH = 120;

export function gunTint(mode: number): number {
  return mode === GUN_BLINK ? 0x329aff : mode === GUN_INSPECT ? 0xffd52e : 0xff3939;
}

export function gunName(mode: number): string {
  return mode === GUN_BLINK ? "Blink" : mode === GUN_INSPECT ? "Inspect" : "Destroy";
}
