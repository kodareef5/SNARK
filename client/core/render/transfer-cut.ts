// The skinned draw offset holds its stand-in bone, a transfer flag and the plane height from the eye.

export const TRANSFER_VERTEX = `#ifdef TRANSFER_CUT
out highp float vTransfer;
#endif
`;

export const TRANSFER_HEIGHT = `#ifdef TRANSFER_CUT
  vTransfer = uSkin > 0.5 && uOffset.y == 1.0 ? p.y - uOffset.z : 10000.0;
#endif
`;

export const TRANSFER_FRAGMENT = `#ifdef TRANSFER_CUT
in highp float vTransfer;
#endif
`;

export const TRANSFER_CLIP = `#ifdef TRANSFER_CUT
  if (vTransfer < 0.0) discard;
#endif
`;

export const TRANSFER_RIM = `#ifdef TRANSFER_CUT
  o.rgb = mix(o.rgb, vec3(0.50, 0.92, 0.96), 1.0 - smoothstep(0.0, 0.055, vTransfer));
#endif
`;
