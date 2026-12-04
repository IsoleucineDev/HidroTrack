// Magma-like perceptual sequential colormap + formatting helpers.

// Control points sampled from the Magma colormap (0..1)
const MAGMA: [number, number, number][] = [
  [0, 0, 4],
  [28, 16, 68],
  [79, 18, 123],
  [129, 37, 129],
  [181, 54, 122],
  [229, 80, 100],
  [251, 135, 97],
  [254, 194, 135],
  [252, 253, 191],
];

export function magmaRgb(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t)) * (MAGMA.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = MAGMA[i];
  const b = MAGMA[Math.min(MAGMA.length - 1, i + 1)];
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return [r, g, bl];
}

export function magma(t: number): string {
  return `rgb(${magmaRgb(t).join(',')})`;
}

export function magmaRGBA(t: number, alpha: number): string {
  const x = Math.max(0, Math.min(1, t)) * (MAGMA.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = MAGMA[i];
  const b = MAGMA[Math.min(MAGMA.length - 1, i + 1)];
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `rgba(${r},${g},${bl},${alpha})`;
}

// Log concentration scale 0.1 .. 100 g/m2 -> 0..1
export const CONC_MIN = 0.1;
export const CONC_MAX = 100;
export const CONC_TICKS = [0.1, 1, 10, 100];

export function concToT(c: number): number {
  if (c <= CONC_MIN) return 0;
  return Math.min(1, Math.log10(c / CONC_MIN) / Math.log10(CONC_MAX / CONC_MIN));
}

export function fmtConc(c: number): string {
  if (!isFinite(c) || c < 0.01) return '0.00';
  if (c >= 100) return c.toFixed(0);
  if (c >= 10) return c.toFixed(1);
  return c.toFixed(2);
}

export function fmtArea(km2: number): string {
  return km2 >= 100 ? km2.toFixed(0) : km2.toFixed(1);
}

export function fmtCoord(v: number, isLat: boolean): string {
  const hemi = isLat ? (v >= 0 ? 'N' : 'S') : v >= 0 ? 'E' : 'W';
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = Math.round(((a - d) * 60 - m) * 60);
  return `${String(d).padStart(isLat ? 2 : 3, '0')}°${String(m).padStart(2, '0')}'${String(s).padStart(2, '0')}"${hemi}`;
}

export function fmtTons(t: number): string {
  if (t >= 1000) return `${(t / 1000).toFixed(1)} kt`;
  if (t >= 10) return `${t.toFixed(0)} t`;
  return `${t.toFixed(2)} t`;
}
