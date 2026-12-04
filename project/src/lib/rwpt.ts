import type { Pt } from './geo';

export const EARTH_RADIUS_M = 6_371_000;
export const STEP_SECONDS = 300;
export const STEPS_PER_HOUR = 3600 / STEP_SECONDS;
export const KNOT_TO_MPS = 1852 / 3600;
export const WINDAGE = 0.03;
export const EKMAN_DEGREES = 15;
const RAD = Math.PI / 180;
const EKMAN = EKMAN_DEGREES * RAD;

export interface Vector { east: number; north: number }

// Bearings are clockwise from true north and describe where the vector goes.
export function bearingVector(speed: number, towardDeg: number): Vector {
  return { east: speed * Math.sin(towardDeg * RAD), north: speed * Math.cos(towardDeg * RAD) };
}

export function towardBearing({ east, north }: Vector): number {
  return (Math.atan2(east, north) / RAD + 360) % 360;
}

export function windage({ east, north }: Vector): Vector {
  return {
    east: WINDAGE * (east * Math.cos(EKMAN) + north * Math.sin(EKMAN)),
    north: WINDAGE * (-east * Math.sin(EKMAN) + north * Math.cos(EKMAN)),
  };
}

export function offsetMeters(point: Pt, east: number, north: number): Pt {
  return {
    lat: point.lat + north / EARTH_RADIUS_M / RAD,
    lon: point.lon + east / (EARTH_RADIUS_M * Math.cos(point.lat * RAD)) / RAD,
  };
}

export function randomFor(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussianPair(random: () => number): [number, number] {
  const r = Math.sqrt(-2 * Math.log(1 - random()));
  const a = 2 * Math.PI * random();
  return [r * Math.cos(a), r * Math.sin(a)];
}

export function randomWalkSigma(diffusivityM2s: number, seconds = STEP_SECONDS): number {
  return Math.sqrt(2 * diffusivityM2s * seconds);
}

