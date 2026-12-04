import {
  KM_PER_DEG_LAT, KM_PER_DEG_LON,
  RECEIVERS, firstCoastCrossing, hasCoastNear, haversineKm, inRegion, interpolatePoint, isLand,
} from './geo';
import type { Pt } from './geo';
import { followDrain, nearestDrain } from './urban';
import { environmentAt, UNPERTURBED } from './hydrodynamics';
import type { Perturbation, TideConfig } from './hydrodynamics';
import { EARTH_RADIUS_M, gaussianPair, KNOT_TO_MPS, offsetMeters, randomFor, randomWalkSigma, STEP_SECONDS, STEPS_PER_HOUR } from './rwpt';
import type { Vector } from './rwpt';
import type { Particle, Trajectories } from './trajectory';
import type { WaveConfig } from './waves';
import { CELL_COUNT, CELL_LAT, CELL_LON, GRID_H, GRID_ORIGIN, GRID_W, cellCenter, cellIndex, neighboringCell } from './fieldGrid';

export const OILS = {
  maya: { name: 'Crudo Maya Pesado', evaporation: 0.010, density: 940, mobility: 0.76 },
  istmo: { name: 'Crudo Istmo Ligero', evaporation: 0.022, density: 870, mobility: 0.91 },
  diesel: { name: 'Diésel Marino', evaporation: 0.035, density: 840, mobility: 1.08 },
  gasolina: { name: 'Gasolina', evaporation: 0.070, density: 745, mobility: 1.18 },
};

export type OilType = keyof typeof OILS;
export type Mode = 'marino' | 'urbano';
export interface Forcing {
  windSpeedKt: number;
  windDirDeg: number;
  currentSpeedKt: number;
  currentDirDeg: number;
  levelM?: number;
}
export interface SimConfig extends Forcing {
  origin: Pt;
  oil: OilType;
  volumeBbl: number;
  spillType: 'instantanea' | 'continua';
  particles: number;
  diffusivity: number;
  evapRate: number;
  stokesCoeff: number;
  tide: TideConfig;
  waves?: WaveConfig;
  mode: Mode;
  forecast?: { startsAt: number; hours: Forcing[] };
}

export interface ForcingChange {
  afterHour: number;
  config: SimConfig;
}

export interface SparseField {
  cells: Uint32Array;
  values: Float32Array;
}

export function fieldValue(field: SparseField, cell: number): number {
  let low = 0, high = field.cells.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const at = field.cells[middle];
    if (at === cell) return field.values[middle];
    if (at < cell) low = middle + 1;
    else high = middle - 1;
  }
  return 0;
}

export interface ReceiverStat {
  etaH: number | null;
  contactProb: number;
  peakConc: number;
  series: number[];
}

export interface SimFrame {
  hour: number;
  conc: SparseField;
  prob: SparseField;
  areaKm2: number;
  floatingTons: number;
  beachedTons: number;
  evaporatedTons: number;
  pendingTons: number;
  receiverMass: number[];
  coastEta: number | null;
  coastPoint: Pt | null;
}

export interface SimResult {
  gridOrigin: Pt;
  surface: ReleaseSurface;
  frames: SimFrame[];
  trajectories: Trajectories;
  receivers: ReceiverStat[];
  cellContact: Float32Array;
  firstImpact: { hour: number; point: Pt; name: string } | null;
  totalTons: number;
}

export const SIM_HOURS = 96;
export const RELEASE_HOURS = 24;
export const M3_PER_BARREL = 0.158987294928;
export const CONTACT_THRESHOLD = 0.1;
export const ENSEMBLE_COUNT = 12;
const FIELD_STEPS = 2;
export const FRAMES_PER_HOUR = STEPS_PER_HOUR / FIELD_STEPS;

export function frameIndex(hour: number): number {
  return Math.floor(Math.max(0, Math.min(SIM_HOURS, hour)) * FRAMES_PER_HOUR + 1e-8);
}

export type ReleaseSurface = 'land' | 'transport';

export function releaseSurface(pt: Pt, mode: Mode): ReleaseSurface {
  return isLand(pt) && (mode === 'marino' || nearestDrain(pt, 0.13) === null) ? 'land' : 'transport';
}

export function configAt(config: SimConfig, changes: ForcingChange[], hour: number): SimConfig {
  let active = config;
  for (const change of changes) if (hour >= change.afterHour) active = change.config;
  return active;
}

const neighbors = [[-1, -1, 1], [0, -1, 2], [1, -1, 1], [-1, 0, 2], [0, 0, 4], [1, 0, 2], [-1, 1, 1], [0, 1, 2], [1, 1, 1]];
const distanceKm = (a: Pt, b: Pt) => Math.hypot((a.lon - b.lon) * KM_PER_DEG_LON, (a.lat - b.lat) * KM_PER_DEG_LAT);
interface SurfaceCell {
  point: Pt;
  open: boolean;
  clear: boolean;
  drain: number | undefined;
}

function buildGrid(mode: Mode, origin: Pt, surface: ReleaseSurface) {
  const cells = new Map<number, SurfaceCell>();
  const kernels = new Map<number, { cells: { index: number; weight: number }[]; total: number }>();
  function cell(i: number): SurfaceCell {
    const cached = cells.get(i);
    if (cached) return cached;
    const point = cellCenter(i, origin);
    const data = {
      point, open: isLand(point) === (surface === 'land'), clear: !hasCoastNear(point, CELL_LAT / 2, CELL_LON / 2),
      drain: surface === 'transport' && mode === 'urbano' ? nearestDrain(point, 0.33)?.segment.pathIndex : undefined,
    };
    cells.set(i, data);
    return data;
  }

  function kernel(i: number) {
    const cached = kernels.get(i);
    if (cached) return cached;
    const from = cell(i);
    const adjacent = !from.open && from.drain === undefined ? [] : neighbors.flatMap(([dx, dy, weight]) => {
      const j = neighboringCell(i, dx, dy);
      if (j < 0) return [];
      const to = cell(j);
      const channel = from.drain !== undefined && from.drain === to.drain;
      const connectedSurface = from.open && to.open && (i === j || !firstCoastCrossing(from.point, to.point));
      return channel || connectedSurface ? [{ index: j, weight }] : [];
    });
    const data = { cells: adjacent, total: adjacent.reduce((sum, { weight }) => sum + weight, 0) };
    kernels.set(i, data);
    return data;
  }

  const rad = Math.PI / 180;
  const areas = Array.from({ length: GRID_H }, (_, row) => {
    const top = (origin.lat - row * CELL_LAT) * rad;
    const bottom = top - CELL_LAT * rad;
    return EARTH_RADIUS_M ** 2 * CELL_LON * rad * (Math.sin(top) - Math.sin(bottom)) / 1e6;
  });
  return { origin, surface, cell, kernel, areas };
}

type SurfaceGrid = ReturnType<typeof buildGrid>;

function nearestSurfaceCell(p: Pt, i: number, mode: Mode, grid: SurfaceGrid) {
  const first = grid.cell(i);
  if (first.open && (first.clear || !firstCoastCrossing(p, first.point))) return i;
  const channel = mode === 'urbano' && grid.surface === 'transport' ? nearestDrain(p, 0.13)?.segment.pathIndex : undefined;
  let best = Infinity;
  let match = -1;
  for (const [dx, dy] of neighbors) {
    const target = neighboringCell(i, dx, dy);
    if (target < 0) continue;
    const { point, open, drain } = grid.cell(target);
    const distance = distanceKm(p, point);
    if (distance >= best) continue;
    if ((channel !== undefined && channel === drain) || (open && !firstCoastCrossing(p, point))) {
      match = target;
      best = distance;
    }
  }
  return match < 0 && grid.surface === 'land' ? i : match;
}

const EMPTY_FIELD: SparseField = { cells: new Uint32Array(0), values: new Float32Array(0) };
const TOTAL_STEPS = SIM_HOURS * STEPS_PER_HOUR;
const RELEASE_STEPS = RELEASE_HOURS * STEPS_PER_HOUR;

function rasterizer(grid: SurfaceGrid, mode: Mode) {
  const raw = new Float64Array(CELL_COUNT);
  const spread = new Float64Array(CELL_COUNT);
  return (particles: Tracer[], released: number): SparseField => {
    const touched: number[] = [];
    const painted: number[] = [];
    for (let i = 0; i < released; i++) {
      const p = particles[i];
      if ((p.strandedAt >= 0 && grid.surface === 'transport') || p.tons < 1e-9) continue;
      const at = cellIndex(p, grid.origin);
      if (at < 0) continue;
      const cell = nearestSurfaceCell(p, at, mode, grid);
      if (cell < 0) continue;
      if (raw[cell] === 0) touched.push(cell);
      raw[cell] += p.tons;
    }
    function paint(index: number, tons: number) {
      if (spread[index] === 0) painted.push(index);
      spread[index] += tons;
    }
    for (const cell of touched) {
      const amount = raw[cell];
      raw[cell] = 0;
      const kernel = grid.kernel(cell);
      if (!kernel.cells.length) paint(cell, amount);
      for (const { index, weight } of kernel.cells) paint(index, amount * weight / kernel.total);
    }
    if (!painted.length) return EMPTY_FIELD;
    painted.sort((a, b) => a - b);
    return {
      cells: Uint32Array.from(painted),
      values: Float32Array.from(painted, (index) => {
        const density = spread[index] / grid.areas[Math.floor(index / GRID_W)];
        spread[index] = 0;
        return density;
      }),
    };
  };
}

interface Tracer extends Particle {
  releaseStep: number;
  coastalReceptors: number[];
  exitedDrain?: number;
}

interface Contact { point: Pt; fraction: number }

function contactFraction(from: Pt, to: Pt, point: Pt): number {
  const dx = to.lon - from.lon, dy = to.lat - from.lat;
  const length2 = dx * dx + dy * dy;
  return length2 === 0 ? 0 : Math.min(1, Math.max(0,
    ((point.lon - from.lon) * dx + (point.lat - from.lat) * dy) / length2));
}

function moveParticle(p: Tracer, dx: number, dy: number, mode: Mode, velocity: Vector): Contact | null {
  const target = offsetMeters(p, dx, dy);
  const drain = mode === 'urbano' ? nearestDrain(p, 0.13) : null;
  if (drain?.segment.pathIndex !== p.exitedDrain) p.exitedDrain = undefined;
  if (drain && drain.segment.pathIndex !== p.exitedDrain) {
    const speed = Math.hypot(velocity.east, velocity.north);
    const alongKm = Math.min(0.04, (speed * STEP_SECONDS * 0.85 + Math.hypot(dx, dy) * 0.15) * 0.6 / 1000);
    if (alongKm < 1e-10) return null;
    const approach = distanceKm(p, drain.point);
    if (approach >= alongKm) {
      const next = interpolatePoint(p, drain.point, alongKm / approach);
      p.lat = next.lat;
      p.lon = next.lon;
      return null;
    }
    const remaining = alongKm - approach;
    const next = followDrain(drain, speed ? velocity.east : dx, speed ? velocity.north : dy, remaining);
    if (next.exit === 'blocked' || (next.exit === 'open' && isLand(next.point))) {
      return { point: next.point, fraction: (approach + next.fraction * remaining) / alongKm };
    }
    p.lat = next.point.lat;
    p.lon = next.point.lon;
    if (next.exit === 'open') p.exitedDrain = drain.segment.pathIndex;
    return null;
  }
  const shore = firstCoastCrossing(p, target);
  if (shore) return { point: shore, fraction: contactFraction(p, target, shore) };
  if (isLand(target)) {
    // Recover the first wet/dry boundary along the step if polygon arithmetic is degenerate.
    let wet = 0, dry = 1;
    for (let i = 0; i < 16; i++) {
      const fraction = (wet + dry) / 2;
      if (isLand(interpolatePoint(p, target, fraction))) dry = fraction;
      else wet = fraction;
    }
    return { point: interpolatePoint(p, target, wet), fraction: wet };
  }
  p.lat = target.lat;
  p.lon = target.lon;
  return null;
}

function createTrajectories(origin: Pt, particles: Tracer[]): Trajectories {
  const count = particles.length;
  return {
    origin, count,
    samples: new Float32Array((TOTAL_STEPS + 1) * count * 3),
    strandedHours: new Float64Array(count).fill(Infinity),
    releaseSteps: Uint16Array.from(particles, (particle) => particle.releaseStep),
  };
}

function recordTrajectories(tracks: Trajectories, particles: Tracer[], released: number, step: number) {
  for (let i = 0; i < released; i++) {
    const p = particles[i], at = (step * tracks.count + i) * 3;
    tracks.samples[at] = p.lat - tracks.origin.lat;
    tracks.samples[at + 1] = p.lon - tracks.origin.lon;
    tracks.samples[at + 2] = p.tons;
    if (p.strandedAt >= 0) tracks.strandedHours[i] = p.strandedAt;
  }
}

interface ParticleFrame {
  step: number;
  particles: Tracer[];
  released: number;
  conc: SparseField;
  evaporatedTons: number;
  coastEta: number | null;
  coastPoint: Pt | null;
  groundedReceivers: boolean[];
}

function depositReceivers(point: Pt, surface: ReleaseSurface): number[] {
  return RECEIVERS.flatMap((site, index) =>
    (surface === 'land' || site.coast) && distanceKm(point, site) <= site.radiusKm ? [index] : []);
}

function particleSet(
  config: SimConfig, changes: ForcingChange[], seed: number, count: number, totalTons: number, perturb: Perturbation,
  grid: SurfaceGrid, rasterize: ReturnType<typeof rasterizer>, keepTrajectories: boolean, capture: (frame: ParticleFrame) => void,
): Trajectories | undefined {
  const random = randomFor(seed);
  const oil = OILS[config.oil];
  const onLand = grid.surface === 'land';
  const landReceivers = onLand ? depositReceivers(config.origin, grid.surface) : [];
  const groundedReceivers = RECEIVERS.map(() => false);
  const particles: Tracer[] = [];
  for (let i = 0; i < count; i++) {
    const angle = random() * 2 * Math.PI;
    const radius = 270 * Math.sqrt(random()) * oil.mobility;
    const candidate = offsetMeters(config.origin, Math.cos(angle) * radius, Math.sin(angle) * radius);
    const point = onLand || !inRegion(candidate) || releaseSurface(candidate, config.mode) === 'land' ||
      (config.mode === 'marino' && firstCoastCrossing(config.origin, candidate)) ? config.origin : candidate;
    const releaseStep = config.spillType === 'continua' ? Math.floor(i * RELEASE_STEPS / count) : 0;
    particles.push({ ...point, tons: totalTons / count, strandedAt: onLand ? releaseStep / STEPS_PER_HOUR : -1,
      releaseStep, coastalReceptors: landReceivers });
  }

  const tracks = keepTrajectories ? createTrajectories(config.origin, particles) : undefined;
  let coastEta: number | null = null;
  let coastPoint: Pt | null = null;
  let evaporatedTons = 0;
  let released = 0;
  for (let step = 0; step <= TOTAL_STEPS; step++) {
    if (step > 0) {
      const timeH = (step - 0.5) / STEPS_PER_HOUR;
      const cfg = configAt(config, changes, timeH);
      const environment = environmentAt(cfg, timeH, perturb);
      const sigma = randomWalkSigma(cfg.diffusivity);
      const rate = oil.evaporation * cfg.evapRate * (0.65 + environment.windMps / (36 * KNOT_TO_MPS)) / STEPS_PER_HOUR;
      const floatSurvival = Math.exp(-rate), coastSurvival = Math.exp(-rate * 0.18);
      for (let i = 0; i < released; i++) {
        const p = particles[i];
        const before = p.tons;
        if (p.strandedAt >= 0) {
          p.tons *= coastSurvival;
        } else {
          const velocity = environment.velocityAt(p);
          const [rx, ry] = sigma === 0 ? [0, 0] : gaussianPair(random);
          const contact = moveParticle(p, velocity.east * STEP_SECONDS + rx * sigma,
            velocity.north * STEP_SECONDS + ry * sigma, config.mode, velocity);
          if (contact) {
            p.lat = contact.point.lat;
            p.lon = contact.point.lon;
            p.strandedAt = (step - 1 + contact.fraction) / STEPS_PER_HOUR;
            p.coastalReceptors = depositReceivers(contact.point, grid.surface);
            for (const receiver of p.coastalReceptors) groundedReceivers[receiver] = true;
            p.tons *= Math.exp(-rate * (contact.fraction + (1 - contact.fraction) * 0.18));
            if (coastEta === null || p.strandedAt < coastEta) {
              coastEta = p.strandedAt;
              coastPoint = contact.point;
            }
          } else {
            p.tons *= floatSurvival;
          }
        }
        evaporatedTons += before - p.tons;
      }
    }

    while (released < count && particles[released].releaseStep === step) released++;
    if (onLand && step === 0) for (const receiver of landReceivers) groundedReceivers[receiver] = true;
    if (tracks) recordTrajectories(tracks, particles, released, step);
    if (step % FIELD_STEPS === 0) {
      capture({ step, particles, released, conc: rasterize(particles, released), evaporatedTons, coastEta, coastPoint, groundedReceivers });
    }
  }
  return tracks;
}

function receptorFootprints(grid: SurfaceGrid) {
  const footprints = new Map<number, number[]>();
  return (index: number) => {
    const cached = footprints.get(index);
    if (cached) return cached;
    const point = grid.cell(index).point;
    const matches: number[] = [];
    RECEIVERS.forEach((receiver, i) => { if (distanceKm(point, receiver) <= receiver.radiusKm) matches.push(i); });
    footprints.set(index, matches);
    return matches;
  };
}

function receptorConcentrations(field: SparseField, footprints: ReturnType<typeof receptorFootprints>): number[] {
  const local = RECEIVERS.map(() => 0);
  field.cells.forEach((index, i) => {
    for (const receiver of footprints(index)) local[receiver] = Math.max(local[receiver], field.values[i]);
  });
  return local;
}

function massSnapshot(data: ParticleFrame, totalTons: number) {
  let floatingTons = 0, beachedTons = 0;
  const receiverMass = RECEIVERS.map(() => 0);
  const count = data.particles.length;
  for (let i = 0; i < data.released; i++) {
    const p = data.particles[i];
    if (p.strandedAt < 0) {
      floatingTons += p.tons;
    } else {
      beachedTons += p.tons;
      for (const index of p.coastalReceptors) receiverMass[index] += p.tons;
    }
  }
  return { floatingTons, beachedTons, receiverMass, pendingTons: totalTons * (count - data.released) / count };
}

export interface SimulationPreview {
  frame: SimFrame;
  gridOrigin: Pt;
  surface: ReleaseSurface;
  particles: Particle[];
}

export function runSimulation(
  config: SimConfig, changes: ForcingChange[] = [], onInitialFrame?: (preview: SimulationPreview) => void,
): SimResult {
  const gridOrigin = GRID_ORIGIN;
  const surface = releaseSurface(config.origin, config.mode);
  const grid = buildGrid(config.mode, gridOrigin, surface);
  const footprints = receptorFootprints(grid);
  const rasterize = rasterizer(grid, config.mode);
  const totalTons = config.volumeBbl * M3_PER_BARREL * OILS[config.oil].density / 1000;
  const frames: SimFrame[] = [];
  const series = RECEIVERS.map(() => [] as number[]);
  const trajectories = particleSet(config, changes, 42, config.particles, totalTons, UNPERTURBED, grid, rasterize, true, (data) => {
    const { conc, coastEta, coastPoint, evaporatedTons, step } = data;
    const mass = massSnapshot(data, totalTons);
    let areaKm2 = 0;
    conc.cells.forEach((cell, i) => { if (conc.values[i] >= CONTACT_THRESHOLD) areaKm2 += grid.areas[Math.floor(cell / GRID_W)]; });
    receptorConcentrations(conc, footprints).forEach((value, i) => series[i].push(value));
    const frame: SimFrame = { hour: step / STEPS_PER_HOUR, conc, prob: EMPTY_FIELD,
      areaKm2, evaporatedTons, coastEta, coastPoint, ...mass };
    frames.push(frame);
    if (step === 0 && onInitialFrame) {
      const particles = data.particles.slice(0, data.released).map(({ lat, lon, tons, strandedAt }) => ({ lat, lon, tons, strandedAt }));
      onInitialFrame({ frame, gridOrigin, surface, particles });
    }
  })!;

  const memberHits = RECEIVERS.map(() => 0);
  const cellContact = new Float32Array(CELL_COUNT);
  const counters = frames.map(() => new Map<number, number>());
  const random = randomFor(184);
  for (let member = 0; member < ENSEMBLE_COUNT; member++) {
    const perturb = { windDeg: (random() - 0.5) * 36, currentDeg: (random() - 0.5) * 50,
      windScale: 1 + (random() - 0.5) * 0.32, currentScale: 1 + (random() - 0.5) * 0.40 };
    const hits = RECEIVERS.map(() => false);
    const contacted = new Uint8Array(CELL_COUNT);
    particleSet(config, changes, 1200 + member * 11, Math.min(256, Math.max(120, Math.round(config.particles / 5))), totalTons,
      perturb, grid, rasterize, false, (data) => {
        const countersAtTime = counters[data.step / FIELD_STEPS];
        data.conc.cells.forEach((index, i) => {
          if (data.conc.values[i] < CONTACT_THRESHOLD) return;
          countersAtTime.set(index, (countersAtTime.get(index) ?? 0) + 1);
          if (!contacted[index]) {
            contacted[index] = 1;
            cellContact[index]++;
          }
          for (const receiver of footprints(index)) hits[receiver] = true;
        });
        data.groundedReceivers.forEach((grounded, index) => { if (grounded) hits[index] = true; });
      });
    hits.forEach((contact, index) => { if (contact) memberHits[index]++; });
  }
  frames.forEach((frame, index) => {
    const counts = counters[index];
    if (!counts.size) return;
    const cells = Uint32Array.from([...counts.keys()].sort((a, b) => a - b));
    frame.prob = { cells, values: Float32Array.from(cells, (cell) => counts.get(cell)! / ENSEMBLE_COUNT) };
  });
  for (let i = 0; i < CELL_COUNT; i++) cellContact[i] /= ENSEMBLE_COUNT;

  const receivers = series.map((values, r) => {
    const first = frames.find((frame, i) => values[i] >= CONTACT_THRESHOLD || frame.receiverMass[r] > 0);
    return { etaH: first?.hour ?? null, contactProb: 100 * memberHits[r] / ENSEMBLE_COUNT,
      peakConc: Math.max(...values), series: values };
  });

  const end = frames[frames.length - 1];
  const point = end.coastPoint;
  let nearest = null;
  if (point) {
    for (const receiver of RECEIVERS) {
      if (!receiver.coast || haversineKm(point, receiver) > Math.max(3, receiver.radiusKm)) continue;
      if (!nearest || haversineKm(point, receiver) < haversineKm(point, nearest)) nearest = receiver;
    }
  }
  return {
    gridOrigin, surface, frames, receivers, cellContact, trajectories,
    firstImpact: point && end.coastEta !== null ? {
      point, hour: end.coastEta, name: nearest?.name ?? (config.mode === 'urbano' ? 'Límite del flujo' : 'Tramo sin estación'),
    } : null,
    totalTons,
  };
}

