import type { Pt } from './geo';
import { bearingVector, KNOT_TO_MPS, towardBearing, windage } from './rwpt';
import type { Vector } from './rwpt';
import type { Forcing, SimConfig } from './sim';
import { waveSampler, waveStokes } from './waves';
import type { WaveSample } from './waves';

export interface TideConfig {
  maxMps: number;
  floodDeg: number;
  amplitudeM: number;
  periodH: number;
  phaseH: number;
}

export type TideState = { phase: string; heightM: number | null; velocity: Vector | null };
export type Perturbation = { windDeg: number; currentDeg: number; windScale: number; currentScale: number };
export const UNPERTURBED: Perturbation = { windDeg: 0, currentDeg: 0, windScale: 1, currentScale: 1 };

const mouths = [
  { lat: 18.649, lon: -91.852, axis: bearingVector(1, 133), radiusKm: 3.2, depthM: 3.0 },
  { lat: 18.768, lon: -91.512, axis: bearingVector(1, 228), radiusKm: 3.8, depthM: 3.5 },
];

function mixVector(a: Vector, b: Vector, at: number): Vector {
  return { east: a.east + (b.east - a.east) * at, north: a.north + (b.north - a.north) * at };
}

function seaLevel(a: Forcing, b: Forcing, mix: number): number | null {
  if (mix === 0) return a.levelM ?? null;
  return a.levelM != null && b.levelM != null ? a.levelM + (b.levelM - a.levelM) * mix : null;
}

function forcingSample(config: SimConfig, hour: number, p: Perturbation) {
  const hours = config.forecast?.hours;
  const index = hours ? Math.max(0, Math.min(hours.length - 1, Math.floor(hour))) : 0;
  const a = hours?.[index] ?? config;
  const b = hours?.[index + 1] ?? a;
  const mix = hours && a !== b ? hour - index : 0;
  const wind = mixVector(
    bearingVector(a.windSpeedKt * KNOT_TO_MPS * p.windScale, a.windDirDeg + p.windDeg),
    bearingVector(b.windSpeedKt * KNOT_TO_MPS * p.windScale, b.windDirDeg + p.windDeg), mix,
  );
  const current = mixVector(
    bearingVector(a.currentSpeedKt * KNOT_TO_MPS * p.currentScale, a.currentDirDeg + p.currentDeg),
    bearingVector(b.currentSpeedKt * KNOT_TO_MPS * p.currentScale, b.currentDirDeg + p.currentDeg), mix,
  );
  return { wind, current, levelM: seaLevel(a, b, mix),
    levelTrend: a.levelM != null && b.levelM != null ? b.levelM - a.levelM : null };
}

export function forcingAt(config: SimConfig, hour: number): Forcing {
  const { wind, current, levelM } = forcingSample(config, hour, UNPERTURBED);
  return { windDirDeg: towardBearing(wind), windSpeedKt: Math.hypot(wind.east, wind.north) / KNOT_TO_MPS,
    currentDirDeg: towardBearing(current), currentSpeedKt: Math.hypot(current.east, current.north) / KNOT_TO_MPS,
    levelM: levelM ?? undefined };
}

function harmonicTide(params: TideConfig, hour: number) {
  const angle = 2 * Math.PI * (hour + params.phaseH) / params.periodH;
  const heightM = params.amplitudeM * Math.sin(angle);
  const signedMps = params.maxMps * Math.cos(angle);
  const phase = params.maxMps === 0 ? 'Sin corriente' :
    Math.abs(signedMps) < 0.04 * params.maxMps ? 'Estoa' : signedMps > 0 ? 'Flujo' : 'Reflujo';
  const axis = bearingVector(1, params.floodDeg);
  function velocityAt(point: Pt): Vector {
    if (signedMps === 0) return { east: 0, north: 0 };
    let east = axis.east, north = axis.north;
    for (const mouth of mouths) {
      const r2 = ((point.lat - mouth.lat) * 111) ** 2 + ((point.lon - mouth.lon) * 105) ** 2;
      if (r2 > 16 * mouth.radiusKm ** 2) continue;
      const influence = Math.exp(-0.5 * r2 / mouth.radiusKm ** 2);
      const wetSection = Math.sqrt(Math.max(0.2, 1 + heightM / mouth.depthM));
      east += influence * (mouth.axis.east * wetSection - axis.east);
      north += influence * (mouth.axis.north * wetSection - axis.north);
    }
    return { east: signedMps * east, north: signedMps * north };
  }
  return { phase, heightM, velocityAt };
}

export function environmentAt(config: SimConfig, hour: number, perturb = UNPERTURBED) {
  const data = forcingSample(config, hour, perturb);
  const rawWind = data.wind;
  const deflected = windage(rawWind);
  const base = { east: data.current.east + deflected.east, north: data.current.north + deflected.north };
  // The marine forecast current already includes wave and tidal transport.
  const tide = config.mode === 'marino' && !config.forecast ? harmonicTide(config.tide, hour) : null;
  const waves = tide && config.waves ? config.waves : null;
  const sample = waves ? waveSampler(waves, hour) : null;
  const fallbackStokes = tide && !waves ? config.stokesCoeff : 0;

  function velocityAt(point: Pt): Vector {
    const t = tide?.velocityAt(point);
    const obs = sample?.(point);
    const stokes = waves && obs ? waveStokes(obs, waves.periodS) : null;
    return {
      east: base.east + (t?.east ?? 0) + (stokes?.east ?? rawWind.east * fallbackStokes),
      north: base.north + (t?.north ?? 0) + (stokes?.north ?? rawWind.north * fallbackStokes),
    };
  }

  function tideAt(point: Pt): TideState {
    if (tide) return { phase: tide.phase, heightM: tide.heightM, velocity: tide.velocityAt(point) };
    const trend = data.levelTrend;
    const phase = config.mode === 'urbano' ? 'Modo urbano' : trend === null ? 'Pronóstico integrado' :
      Math.abs(trend) < 0.01 ? 'Nivel estable' : trend > 0 ? 'Nivel en ascenso' : 'Nivel en descenso';
    return { phase, heightM: data.levelM, velocity: null };
  }

  return { windMps: Math.hypot(rawWind.east, rawWind.north), velocityAt, tideAt,
    waveAt: (point: Pt): WaveSample | null => sample?.(point) ?? null };
}

