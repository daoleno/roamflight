// Limit the 3D buffer independently of the DOM instruments and chart.
export function graphicsProfile({ touch, memory, cores, textureSize }) {
  const light = touch || memory <= 4 || cores <= 4 || textureSize < 8192;
  return {
    tier: light ? 'light' : 'high',
    maxPixels: light ? 1050000 : 2920000,
    maxRatio: light ? 1.35 : 1.65,
    shadowSize: light ? 1024 : 2048,
    slowFrame: light ? 35 : 22,
    fastFrame: light ? 24 : 17.5,
  };
}

export function pixelLimit(profile, width, height, dpr) {
  return Math.min(dpr, profile.maxRatio, Math.sqrt(profile.maxPixels / (width * height)));
}

export function adaptRatio(profile, mean, ratio, limit) {
  if (mean > profile.slowFrame) return Math.max(Math.min(0.75, limit), ratio - 0.125);
  if (mean < profile.fastFrame) return Math.min(limit, ratio + 0.125);
  return ratio;
}
