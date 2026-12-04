import shoreline from './data/shoreline.json';

// Geographic data and helpers for the Laguna de Términos / Cd. del Carmen area.

export interface Pt {
  lat: number;
  lon: number;
}

export interface Polygon {
  id: string;
  points: Pt[];
  water: boolean;
}

export interface Receiver {
  id: string;
  name: string;
  kind: 'anp' | 'poblado' | 'hospital' | 'toma';
  lat: number;
  lon: number;
  coast: boolean;
  radiusKm: number;
  note: string;
}

export const CENTER: Pt = { lat: 18.65, lon: -91.83 };
export const MAP_W = 1800;
export const MAP_H = 1180;
// Local projection with approximately equal horizontal and vertical ground scale.
export const DEG_LAT_PER_PX = 0.00057;
export const DEG_LON_PER_PX = 0.000604;
export const KM_PER_DEG_LAT = 110.574;
export const KM_PER_DEG_LON = 104.0; // at 18.65°N
export const REGION = { west: -93, east: -90.32, south: 18.13, north: 20.23 };

export function inRegion({ lat, lon }: Pt): boolean {
  return lon >= REGION.west && lon <= REGION.east && lat >= REGION.south && lat <= REGION.north;
}

export function latLonToPx(p: Pt): [number, number] {
  return [
    MAP_W / 2 + (p.lon - CENTER.lon) / DEG_LON_PER_PX,
    MAP_H / 2 - (p.lat - CENTER.lat) / DEG_LAT_PER_PX,
  ];
}

export function pxToLatLon(x: number, y: number): Pt {
  return {
    lat: CENTER.lat + (MAP_H / 2 - y) * DEG_LAT_PER_PX,
    lon: CENTER.lon + (x - MAP_W / 2) * DEG_LON_PER_PX,
  };
}

export function haversineKm(a: Pt, b: Pt): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function bearingDeg(a: Pt, b: Pt): number {
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

// Full-resolution GSHHG, clipped to the regional domain and simplified locally.
export const LAND: Polygon[] = shoreline.map(({ id, level, points }) => ({
  id: String(id), water: level % 2 === 0, points: points.map(([lat, lon]) => ({ lat, lon })),
}));

export const RECEIVER_KIND_STYLE = {
  anp: { color: '#55dcb4', label: 'Área natural protegida' },
  poblado: { color: '#66d9dc', label: 'Poblado / costa' },
  hospital: { color: '#80e0dc', label: 'Hospital' },
  toma: { color: '#76daf1', label: 'Toma de agua' },
} as const;

const spatialBin = (coordinate: number) => Math.floor(coordinate * 50);
const shoreBin = (coordinate: number) => Math.floor(coordinate * 200);

const landRows = new Map<number, { minLon: number; maxLon: number; edges: [Pt, Pt][]; water: boolean }[]>();
for (const { points, water } of LAND) {
  const rows = new Map<number, [Pt, Pt][]>();
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (a.lat === b.lat) continue;
    for (let y = spatialBin(Math.min(a.lat, b.lat)); y <= spatialBin(Math.max(a.lat, b.lat)); y++) {
      const edges = rows.get(y) ?? [];
      edges.push([a, b]);
      rows.set(y, edges);
    }
  }
  const minLon = Math.min(...points.map((point) => point.lon));
  const maxLon = Math.max(...points.map((point) => point.lon));
  for (const [row, edges] of rows) {
    const polygons = landRows.get(row) ?? [];
    polygons.push({ minLon, maxLon, edges, water });
    landRows.set(row, polygons);
  }
}

export function isLand(pt: Pt): boolean {
  const polygons = landRows.get(spatialBin(pt.lat));
  if (!polygons) return false;
  let land = false;
  for (const { minLon, maxLon, edges, water } of polygons) {
    if (pt.lon < minLon || pt.lon > maxLon) continue;
    let inside = false;
    for (const [a, b] of edges) {
      if ((a.lat > pt.lat) !== (b.lat > pt.lat) &&
          pt.lon < a.lon + (b.lon - a.lon) * (pt.lat - a.lat) / (b.lat - a.lat)) inside = !inside;
    }
    if (inside) land = !water;
  }
  return land;
}

const coastBins = new Map<number, [Pt, Pt][]>();
const binKey = (x: number, y: number) => x * 10000 + y;
for (const { points } of LAND) {
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    // The bundled extract is padded around the model; its artificial edges are not shoreline.
    if (a.lon === b.lon && (a.lon === -93.42 || a.lon === -90.3) ||
        a.lat === b.lat && (a.lat === 17.84 || a.lat === 20.92)) continue;
    for (let y = shoreBin(Math.min(a.lat, b.lat)); y <= shoreBin(Math.max(a.lat, b.lat)); y++) {
      for (let x = shoreBin(Math.min(a.lon, b.lon)); x <= shoreBin(Math.max(a.lon, b.lon)); x++) {
        const key = binKey(x, y);
        const segments = coastBins.get(key) ?? [];
        segments.push([a, b]);
        coastBins.set(key, segments);
      }
    }
  }
}

export function interpolatePoint(a: Pt, b: Pt, t: number): Pt {
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

export function firstCoastCrossing(from: Pt, to: Pt): Pt | null {
  if (from.lat === to.lat && from.lon === to.lon) return null;
  let first = Infinity;
  const dx = to.lon - from.lon;
  const dy = to.lat - from.lat;
  for (let y = shoreBin(Math.min(from.lat, to.lat)); y <= shoreBin(Math.max(from.lat, to.lat)); y++) {
    for (let x = shoreBin(Math.min(from.lon, to.lon)); x <= shoreBin(Math.max(from.lon, to.lon)); x++) {
      const segments = coastBins.get(binKey(x, y));
      if (!segments) continue;
      for (const [a, b] of segments) {
        const sx = b.lon - a.lon;
        const sy = b.lat - a.lat;
        const det = dx * sy - dy * sx;
        if (Math.abs(det) < 1e-14) continue;
        const ax = a.lon - from.lon;
        const ay = a.lat - from.lat;
        const t = (ax * sy - ay * sx) / det;
        const alongCoast = (ax * dy - ay * dx) / det;
        if (t > 1e-7 && t <= 1 && t < first && alongCoast >= 0 && alongCoast <= 1) first = t;
      }
    }
  }
  return first < Infinity ? interpolatePoint(from, to, first) : null;
}

export function hasCoastNear(point: Pt, halfLat: number, halfLon: number): boolean {
  const south = shoreBin(point.lat - halfLat), north = shoreBin(point.lat + halfLat);
  const west = shoreBin(point.lon - halfLon), east = shoreBin(point.lon + halfLon);
  for (let y = south; y <= north; y++) {
    for (let x = west; x <= east; x++) {
      if (coastBins.has(binKey(x, y))) return true;
    }
  }
  return false;
}

// Distance from a point to the nearest coastline segment (km), and the
// closest point on that coast. Used for beaching accumulation bands.
export function nearestCoastPoint(pt: Pt): { distKm: number; closest: Pt } {
  let best = Infinity;
  let bestPt: Pt = pt;
  for (const poly of LAND) {
    const pts = poly.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      // project in pseudo-mercator local km space for accuracy at this scale
      const ax = 0, ay = 0;
      const bx = (b.lon - a.lon) * KM_PER_DEG_LON;
      const by = (b.lat - a.lat) * KM_PER_DEG_LAT;
      const px = (pt.lon - a.lon) * KM_PER_DEG_LON;
      const py = (pt.lat - a.lat) * KM_PER_DEG_LAT;
      void ax; void ay;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = 0;
      if (len2 > 0) t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
      const cx = ax + t * dx;
      const cy = ay + t * dy;
      const d2 = (px - cx) ** 2 + (py - cy) ** 2;
      if (d2 < best) {
        best = d2;
        bestPt = { lat: a.lat + (t * (b.lat - a.lat)), lon: a.lon + (t * (b.lon - a.lon)) };
      }
    }
  }
  return { distKm: Math.sqrt(best), closest: bestPt };
}

// ---------------------------------------------------------------------------
// Context layers
// ---------------------------------------------------------------------------

export const PLATFORMS: { id: string; name: string; lat: number; lon: number }[] = [
  { id: 'ak', name: 'Ak-C, Ak-B', lat: 18.88, lon: -92.15 },
  { id: 'nm', name: 'Nohoch-A', lat: 18.72, lon: -92.05 },
  { id: 'cx', name: 'Cóbano', lat: 18.80, lon: -91.95 },
  { id: 'ca', name: 'Caán-A', lat: 18.95, lon: -92.35 },
  { id: 'ab', name: 'Abkatum-A', lat: 18.62, lon: -92.20 },
  { id: 'ek', name: 'Ek-Balam', lat: 19.05, lon: -92.50 },
];

export const PIPELINES: { id: string; name: string; pts: Pt[] }[] = [
  {
    id: 'pipe-cayos',
    name: 'Poliducto Cayos-Ak pulses',
    pts: [
      { lat: 18.88, lon: -92.15 }, { lat: 18.82, lon: -92.05 }, { lat: 18.76, lon: -91.98 },
      { lat: 18.70, lon: -91.92 }, { lat: 18.68, lon: -91.85 }, { lat: 18.70, lon: -91.78 },
      { lat: 18.75, lon: -91.70 },
    ],
  },
  {
    id: 'pipe-canta',
    name: 'Submarine pipeline Cd. Carmen-Canta Clear',
    pts: [
      { lat: 18.65, lon: -91.83 }, { lat: 18.60, lon: -91.78 }, { lat: 18.55, lon: -91.72 },
      { lat: 18.50, lon: -91.68 }, { lat: 18.45, lon: -91.65 },
    ],
  },
];

export const RECEIVERS: Receiver[] = [
  { id: 'anp-laguna', name: 'Laguna de Términos', kind: 'anp', lat: 18.451, lon: -91.616, coast: true, radiusKm: 4, note: 'Sector sur del área de protección de flora y fauna. Humedales, manglares y hábitat estuarino.' },
  { id: 'boca-carmen', name: 'Boca del Carmen', kind: 'poblado', lat: 18.650, lon: -91.865, coast: true, radiusKm: 2.3, note: 'Boca occidental de la laguna, con actividad pesquera y tráfico portuario.' },
  { id: 'cd-carmen', name: 'Costa de Ciudad del Carmen', kind: 'poblado', lat: 18.638, lon: -91.835, coast: true, radiusKm: 1.8, note: 'Frente urbano de Ciudad del Carmen.' },
  { id: 'hospital-carmen', name: 'Hospital General de Carmen', kind: 'hospital', lat: 18.648, lon: -91.819, coast: false, radiusKm: 0.85, note: 'Receptor urbano de referencia para la coordinación de servicios esenciales.' },
  { id: 'toma-carmen', name: 'Toma de agua · Puerto', kind: 'toma', lat: 18.653, lon: -91.849, coast: true, radiusKm: 0.9, note: 'Ubicación ilustrativa de una toma industrial. Confirmar en campo.' },
  { id: 'isla-aguada', name: 'Isla Aguada', kind: 'poblado', lat: 18.784, lon: -91.492, coast: true, radiusKm: 1.8, note: 'Poblado costero junto al paso oriental de la laguna.' },
  { id: 'anp-puerto', name: 'Manglares de Puerto Real', kind: 'anp', lat: 18.758, lon: -91.519, coast: true, radiusKm: 2.4, note: 'Franja de manglar y humedales junto a Boca de Puerto Real.' },
  { id: 'toma-atasta', name: 'Toma de agua · Atasta', kind: 'toma', lat: 18.624, lon: -92.059, coast: true, radiusKm: 1.4, note: 'Ubicación ilustrativa de una toma en el corredor de Atasta.' },
  { id: 'playa-norte', name: 'Playa Norte', kind: 'poblado', lat: 18.676, lon: -91.822, coast: true, radiusKm: 2.6, note: 'Tramo de playa recreativa en el litoral de la isla del Carmen.' },
];
