// A BC picture part holds one AVIF and an optional second AVIF for material alpha.
export function joinPicture(image: Uint8Array, alpha?: Uint8Array): Uint8Array {
  if (!image.length || alpha?.length === 0) throw new Error("picture: empty AVIF");
  const bytes = new Uint8Array(4 + image.length + (alpha?.length ?? 0));
  new DataView(bytes.buffer).setUint32(0, image.length, true);
  bytes.set(image, 4);
  if (alpha) bytes.set(alpha, 4 + image.length);
  return bytes;
}

export function splitPicture(stored: Uint8Array): { image: Uint8Array; alpha?: Uint8Array } {
  if (stored.length < 5) throw new Error("picture: incomplete part");
  const size = new DataView(stored.buffer, stored.byteOffset, 4).getUint32(0, true);
  if (size === 0 || size > stored.length - 4) throw new Error("picture: invalid AVIF length");
  const end = 4 + size;
  const image = stored.subarray(4, end);
  return end === stored.length ? { image } : { image, alpha: stored.subarray(end) };
}
