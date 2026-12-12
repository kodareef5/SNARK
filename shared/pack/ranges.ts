// A server advertises these limits on a normal range. A list names offsets and lengths within that same file.
export const RANGE_ASSET = /\.[0-9a-f]{16}\.(?:sntx|snpt)$/;
export const PART_QUERY = "?snark-parts=";
export const PART_HEADER = "snark-parts";
export const RANGES_PER_GET = 8;
export const RANGE_BYTES = 32 * 1024;
