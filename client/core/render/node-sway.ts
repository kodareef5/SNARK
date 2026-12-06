// Near node instances use their fourth spare colour byte for a brief lean at the crown.
export const SWAY_REGION = 4;
export const NODE_SWAY = `    if (uSkin == -1.0 && iRegB.x != 0u) {
      vec2 lean = vec2(iRegB.x >> 4u, iRegB.x & 15u) - 8.0;
      p.xz += lean * (clamp(p.y - iPos.y - uOffset.y, 0.0, 6.0) * 0.01);
    }
`;
