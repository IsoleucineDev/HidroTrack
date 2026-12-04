import type { Pt } from './geo';
import { STEPS_PER_HOUR } from './rwpt';

export interface Particle extends Pt {
  strandedAt: number;
  tons: number;
}

export interface Trajectories {
  origin: Pt;
  count: number;
  releaseSteps: Uint16Array;
  strandedHours: Float64Array;
  samples: Float32Array;
}

function sampleTime(tracks: Trajectories, hour: number) {
  const maxStep = tracks.samples.length / (3 * tracks.count) - 1;
  const at = hour * STEPS_PER_HOUR;
  const rounded = Math.round(at);
  const step = Math.min(maxStep, Math.max(0, Math.abs(at - rounded) < 1e-9 ? rounded : at));
  const from = Math.floor(step);
  return { step, from, to: Math.min(maxStep, from + 1), ratio: step - from };
}

export function particleAt(tracks: Trajectories, i: number, hour: number): Particle | null {
  const { count, origin, releaseSteps, strandedHours, samples } = tracks;
  const { step, from, to, ratio } = sampleTime(tracks, hour);
  if (step < releaseSteps[i]) return null;
  const a = (from * count + i) * 3, b = (to * count + i) * 3;
  const contact = strandedHours[i] * STEPS_PER_HOUR;
  const positionMix = contact > from && contact < to ? Math.min(1, ratio / (contact - from)) : ratio;
  return {
    lat: origin.lat + samples[a] + (samples[b] - samples[a]) * positionMix,
    lon: origin.lon + samples[a + 1] + (samples[b + 1] - samples[a + 1]) * positionMix,
    strandedAt: contact <= step ? strandedHours[i] : -1,
    tons: samples[a + 2] + (samples[b + 2] - samples[a + 2]) * ratio,
  };
}

export interface MassBalance {
  floatingTons: number;
  beachedTons: number;
  pendingTons: number;
  evaporatedTons: number;
}

export function massAt(tracks: Trajectories, hour: number, totalTons: number): MassBalance {
  const { count, releaseSteps, samples, strandedHours } = tracks;
  const { step, from, to, ratio } = sampleTime(tracks, hour);
  let floatingTons = 0, beachedTons = 0, released = 0;
  for (; released < count && step >= releaseSteps[released]; released++) {
    const a = (from * count + released) * 3 + 2;
    const b = (to * count + released) * 3 + 2;
    const mass = samples[a] + (samples[b] - samples[a]) * ratio;
    if (step >= strandedHours[released] * STEPS_PER_HOUR) beachedTons += mass;
    else floatingTons += mass;
  }
  const pendingTons = totalTons * (count - released) / count;
  return { floatingTons, beachedTons, pendingTons,
    evaporatedTons: Math.max(0, totalTons - pendingTons - floatingTons - beachedTons) };
}

