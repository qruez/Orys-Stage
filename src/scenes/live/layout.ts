/** Width of a centred card covering a yawed frustum, with an axial travel allowance in world units. */
export function coverScale(
  depth: number,
  fovDeg: number,
  aspect: number,
  maxYawDeg: number,
  maxDolly: number,
): number {
  const horizontalHalfFov = Math.atan(Math.tan((fovDeg * Math.PI) / 360) * aspect);
  const extremeAngle = horizontalHalfFov + (Math.abs(maxYawDeg) * Math.PI) / 180;
  return 2 * (depth + Math.abs(maxDolly)) * Math.tan(extremeAngle);
}
