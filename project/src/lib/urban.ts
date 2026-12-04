import { KM_PER_DEG_LAT, KM_PER_DEG_LON } from './geo';
import type { Pt } from './geo';
import drainage from './data/drainage.json';

const points = (line: number[][]): Pt[] => line.map(([lat, lon]) => ({ lat, lon }));

export const DRAINS = drainage.map((line) => ({
  points: points(line.points), blocked: line.blocked,
}));

const channels = DRAINS.map((drain, pathIndex) => drain.points.slice(1).map((b, i) => {
  const a = drain.points[i];
  const dx = (b.lon - a.lon) * KM_PER_DEG_LON;
  const dy = (b.lat - a.lat) * KM_PER_DEG_LAT;
  return { a, b, dx, dy, length: Math.hypot(dx, dy), pathIndex, segmentIndex: i,
    south: Math.min(a.lat, b.lat) - 0.005, north: Math.max(a.lat, b.lat) + 0.005,
    west: Math.min(a.lon, b.lon) - 0.005, east: Math.max(a.lon, b.lon) + 0.005 };
}).filter((segment) => segment.length > 0).map((segment, segmentIndex) => ({ ...segment, segmentIndex })));
const drainSegments = channels.flat();
const drainBounds = {
  south: Math.min(...drainSegments.map((segment) => segment.south)),
  north: Math.max(...drainSegments.map((segment) => segment.north)),
  west: Math.min(...drainSegments.map((segment) => segment.west)),
  east: Math.max(...drainSegments.map((segment) => segment.east)),
};
type DrainSample = { point: Pt; segment: typeof drainSegments[number]; fraction: number };

export function nearestDrain(pt: Pt, limit: number): DrainSample | null {
  if (pt.lat < drainBounds.south || pt.lat > drainBounds.north || pt.lon < drainBounds.west || pt.lon > drainBounds.east) return null;
  let best = limit ** 2;
  let sample: DrainSample | null = null;
  for (const segment of drainSegments) {
    const { a, b, dx, dy, length } = segment;
    if (pt.lat < segment.south || pt.lat > segment.north || pt.lon < segment.west || pt.lon > segment.east) continue;
    const x = (pt.lon - a.lon) * KM_PER_DEG_LON;
    const y = (pt.lat - a.lat) * KM_PER_DEG_LAT;
    const along = Math.max(0, Math.min(1, (x * dx + y * dy) / length ** 2));
    const distance = (x - dx * along) ** 2 + (y - dy * along) ** 2;
    if (distance >= best) continue;
    best = distance;
    sample = {
      point: { lat: a.lat + (b.lat - a.lat) * along, lon: a.lon + (b.lon - a.lon) * along },
      fraction: along, segment,
    };
  }
  return sample;
}

export function followDrain(sample: DrainSample, east: number, north: number, distance: number): {
  point: Pt; exit: 'none' | 'open' | 'blocked'; fraction: number;
} {
  const { segment, fraction } = sample;
  const channel = channels[segment.pathIndex];
  const head = channel[0].a, tail = channel[channel.length - 1].b;
  const direction = east * (tail.lon - head.lon) * KM_PER_DEG_LON + north * (tail.lat - head.lat) * KM_PER_DEG_LAT < 0 ? -1 : 1;
  let at = segment.segmentIndex;
  let traveled = fraction * segment.length + direction * distance;
  while (at >= 0 && at < channel.length) {
    const { a, b, length } = channel[at];
    if (traveled >= 0 && traveled < length) {
      const ratio = traveled / length;
      return { point: { lat: a.lat + ratio * (b.lat - a.lat), lon: a.lon + ratio * (b.lon - a.lon) }, exit: 'none', fraction: 1 };
    }
    if (direction > 0) {
      at++;
      traveled -= length;
    } else {
      at--;
      if (at >= 0) traveled += channel[at].length;
    }
  }
  const point = direction > 0 ? channel[channel.length - 1].b : channel[0].a;
  return { point, exit: direction > 0 && DRAINS[segment.pathIndex].blocked ? 'blocked' : 'open',
    fraction: Math.max(0, 1 - Math.abs(traveled) / distance) };
}

