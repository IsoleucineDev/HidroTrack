import type { Pt } from './geo';
import { STEPS_PER_HOUR } from './rwpt';
import { particleAt } from './trajectory';
import type { Trajectories } from './trajectory';

const MAX_PARTICLE_TRAILS = 72;

export function prepareTrails(tracks: Trajectories) {
  const { count, origin, releaseSteps, samples, strandedHours } = tracks;
  const steps = samples.length / (3 * count);
  const cloud = new Array<Pt | undefined>(steps);
  for (let step = 0; step < steps; step++) {
    const hour = step / STEPS_PER_HOUR;
    let mass = 0, lat = 0, lon = 0;
    for (let i = 0; i < count && releaseSteps[i] <= step; i++) {
      if (strandedHours[i] <= hour) continue;
      const at = (step * count + i) * 3;
      const tons = samples[at + 2];
      mass += tons;
      lat += samples[at] * tons;
      lon += samples[at + 1] * tons;
    }
    if (mass > 0) cloud[step] = { lat: origin.lat + lat / mass, lon: origin.lon + lon / mass };
  }
  const trailCount = Math.min(count, MAX_PARTICLE_TRAILS);
  const particles = Array.from({ length: trailCount }, (_, index) => {
    const i = Math.floor(index * count / trailCount);
    return { i, first: releaseSteps[i], last: Math.min(steps - 1, strandedHours[i] * STEPS_PER_HOUR) };
  });
  return { cloud, particles };
}

type Project = (p: Pt) => [number, number];
type Segment = Pick<Path2D, 'moveTo' | 'lineTo'>;

export function traceParticles(path: Segment, tracks: Trajectories, overlay: ReturnType<typeof prepareTrails>, hour: number, project: Project) {
  const { count, origin, samples } = tracks;
  for (const { i, first, last } of overlay.particles) {
    const end = Math.min(last, hour * STEPS_PER_HOUR);
    if (end <= first) continue;
    const whole = Math.floor(end);
    for (let step = first; step <= whole; step++) {
      const at = (step * count + i) * 3;
      const [x, y] = project({ lat: origin.lat + samples[at], lon: origin.lon + samples[at + 1] });
      if (step === first) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    if (end > whole) {
      const position = particleAt(tracks, i, end / STEPS_PER_HOUR);
      if (position) path.lineTo(...project(position));
    }
  }
}

export function traceCloud(path: Segment, cloud: ReturnType<typeof prepareTrails>['cloud'], hour: number, project: Project) {
  const end = Math.min(cloud.length - 1, hour * STEPS_PER_HOUR);
  const whole = Math.floor(end);
  let previous: Pt | undefined;
  for (let step = 0; step <= whole; step++) {
    const point = cloud[step];
    if (point) {
      if (previous) path.lineTo(...project(point));
      else path.moveTo(...project(point));
    }
    previous = point;
  }
  const next = cloud[whole + 1];
  if (previous && next && end > whole) {
    const fraction = end - whole;
    path.lineTo(...project({
      lat: previous.lat + (next.lat - previous.lat) * fraction,
      lon: previous.lon + (next.lon - previous.lon) * fraction,
    }));
  }
}
