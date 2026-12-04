import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => vite.close());

const rwpt = await vite.ssrLoadModule('/src/lib/rwpt.ts');
const { environmentAt, forcingAt } = await vite.ssrLoadModule('/src/lib/hydrodynamics.ts');
const { defaultConfig } = await vite.ssrLoadModule('/src/lib/scenario.ts');
const { fieldValue, frameIndex, FRAMES_PER_HOUR, runSimulation } = await vite.ssrLoadModule('/src/lib/sim.ts');
const { cellIndex } = await vite.ssrLoadModule('/src/lib/fieldGrid.ts');
const { firstCoastCrossing, haversineKm, isLand } = await vite.ssrLoadModule('/src/lib/geo.ts');
const { massAt, particleAt } = await vite.ssrLoadModule('/src/lib/trajectory.ts');
const { prepareTrails, traceCloud, traceParticles } = await vite.ssrLoadModule('/src/lib/trajectoryOverlay.ts');
const { parseWaveArchive, waveSampler } = await vite.ssrLoadModule('/src/lib/waves.ts');

const archive = parseWaveArchive(await readFile(new URL('../src/lib/data/dirmarea.txt', import.meta.url), 'utf8'), 'recorte.txt');
const waves = { archive, offsetHours: 0, from: true, periodS: 7 };
const offshore = { lat: 19.4, lon: -92.6 };
const base = defaultConfig('marino');

const near = (actual, expected, tolerance = 1e-8) =>
  assert(Math.abs(actual - expected) < tolerance, actual + ' != ' + expected);

test('las trayectorias respetan liberación y varamiento, y el centro usa solo masa en deriva', () => {
  const hour = (step) => step / rwpt.STEPS_PER_HOUR;
  const tracks = {
    origin: { lat: 0, lon: 0 },
    count: 2,
    releaseSteps: Uint16Array.of(0, 1),
    strandedHours: Float64Array.of(hour(1.5), hour(2.5)),
    samples: Float32Array.of(
      0, 0, 3, 0, 0, 0,
      0, 2, 3, 0, 10, 1,
      0, 4, 3, 0, 12, 1,
      0, 4, 3, 0, 13, 1,
    ),
  };
  const overlay = prepareTrails(tracks);
  const project = ({ lon, lat }) => [lon, lat];
  const lines = (draw) => {
    const points = [];
    draw({ moveTo: (x) => points.push(['start', x]), lineTo: (x) => points.push(['line', x]) });
    return points;
  };
  assert.deepEqual(lines((path) => traceParticles(path, tracks, overlay, 0, project)), []);
  assert.deepEqual(lines((path) => traceParticles(path, tracks, overlay, hour(1.25), project)),
    [['start', 0], ['line', 2], ['line', 3], ['start', 10], ['line', 10.5]]);
  assert.deepEqual(lines((path) => traceParticles(path, tracks, overlay, hour(3), project)),
    [['start', 0], ['line', 2], ['line', 4], ['start', 10], ['line', 12], ['line', 13]]);
  assert.deepEqual(lines((path) => traceCloud(path, overlay.cloud, hour(1.5), project)),
    [['start', 0], ['line', 4], ['line', 8]]);
  assert.deepEqual(lines((path) => traceCloud(path, overlay.cloud, hour(3), project)),
    [['start', 0], ['line', 4], ['line', 12]]);
});

test('rumbos hacia el norte y este giran 15° a la derecha con windage del 3%', () => {
  const north = rwpt.windage(rwpt.bearingVector(10, 0));
  const east = rwpt.windage(rwpt.bearingVector(10, 90));
  near(rwpt.towardBearing(north), 15);
  near(rwpt.towardBearing(east), 105);
  near(Math.hypot(north.east, north.north), 0.3);
  assert(north.east > 0 && east.north < 0);
});

test('paso métrico usa latitud real y Browniano gaussiano reproducible', () => {
  near(rwpt.randomWalkSigma(13.5) ** 2, 2 * 13.5 * 300);
  const start = { lat: 20, lon: -91 };
  const east = rwpt.offsetMeters(start, 100, 0);
  const north = rwpt.offsetMeters(start, 0, 100);
  near(haversineKm(start, east), 0.1, 1e-6);
  near(haversineKm(start, north), 0.1, 1e-6);
  assert(east.lon > start.lon && north.lat > start.lat);
  const a = rwpt.randomFor(42), b = rwpt.randomFor(42);
  let sumX = 0, sumY = 0, squareX = 0, squareY = 0, cross = 0;
  for (let i = 0; i < 20_000; i++) {
    const [x, y] = rwpt.gaussianPair(a);
    assert.deepEqual([x, y], rwpt.gaussianPair(b));
    sumX += x;
    sumY += y;
    squareX += x * x;
    squareY += y * y;
    cross += x * y;
  }
  for (const mean of [sumX, sumY, cross]) near(mean / 20_000, 0, 0.035);
  for (const moment of [squareX, squareY]) near(moment / 20_000, 1, 0.045);
});

test('marea invierte el vector, muestra nivel y modula el paso por una boca', () => {
  const cycle = { ...base, windSpeedKt: 0, currentSpeedKt: 0, stokesCoeff: 0,
    tide: { maxMps: 0.2, amplitudeM: 0.4, phaseH: 0, floodDeg: 90, periodH: 12 } };
  const flood = environmentAt(cycle, 0).tideAt(offshore);
  const high = environmentAt(cycle, 3).tideAt(offshore);
  const ebb = environmentAt(cycle, 6).tideAt(offshore);
  assert.deepEqual([flood.phase, high.phase, ebb.phase], ['Flujo', 'Estoa', 'Reflujo']);
  near(flood.velocity.east, 0.2);
  near(ebb.velocity.east, -0.2);
  near(high.heightM, 0.4);
  const mouth = { lat: 18.649, lon: -91.852 };
  assert(environmentAt(cycle, 0).velocityAt(mouth).north < 0);
  assert(environmentAt(cycle, 1).velocityAt(mouth).east >
    environmentAt({ ...cycle, tide: { ...cycle.tide, amplitudeM: 0 } }, 1).velocityAt(mouth).east);
});

test('oleaje histórico aplica cobertura y rumbo, y el pronóstico marino evita doble conteo', () => {
  assert.equal(archive.hours.length, 41);
  assert.equal(archive.hours.at(-1), 120);
  assert.equal(waveSampler(waves, 18)(base.origin), null);
  const from = waveSampler(waves, 19.4)(offshore);
  const to = waveSampler({ ...waves, from: false }, 19.4)(offshore);
  assert(from && to && from.heightM > 0);
  near(from.east, -to.east);
  near(from.north, -to.north);
  assert.equal(waveSampler(waves, 121)(offshore), null);
  assert.throws(() => parseWaveArchive('LON;LAT;dirolavto;alturaolavto\nmalformado','x.txt'));
  const simple = { ...base, windSpeedKt: 0, currentSpeedKt: 0, stokesCoeff: 0, tide: { ...base.tide, maxMps: 0 } };
  const drift = environmentAt({ ...simple, waves }, 19.4).velocityAt(offshore);
  assert(Math.hypot(drift.east, drift.north) > 0.0001);
  const forecast = { ...simple, waves, tide: base.tide, forecast: { startsAt: 0, hours: [
    { ...simple, windSpeedKt: 2, windDirDeg: 359, levelM: 0 },
    { ...simple, windSpeedKt: 2, windDirDeg: 1, levelM: 0.4 },
  ] } };
  const midway = forcingAt(forecast, 0.5);
  near(midway.windDirDeg, 0);
  near(midway.levelM, 0.2);
  const model = environmentAt(forecast, 0.5);
  assert.equal(model.tideAt(offshore).velocity, null);
  assert.equal(model.waveAt(offshore), null);
  near(rwpt.towardBearing(model.velocityAt(offshore)), 15);
});

test('trayectoria en mar abierto interpola el subpaso y el campo sigue el origen regional', () => {
  const config = { ...base, origin: offshore, windSpeedKt: 0, currentSpeedKt: 0.1 / rwpt.KNOT_TO_MPS, currentDirDeg: 90,
    diffusivity: 0, evapRate: 0, stokesCoeff: 0, tide: { ...base.tide, maxMps: 0 }, particles: 90 };
  let preview;
  const result = runSimulation(config, [], (value) => { preview = value; });
  assert.equal(result.frames.length, 96 * FRAMES_PER_HOUR + 1);
  assert.equal(result.firstImpact, null);
  const start = particleAt(result.trajectories, 0, 0);
  const half = particleAt(result.trajectories, 0, 2.5 / 60);
  const next = particleAt(result.trajectories, 0, 5 / 60);
  near(haversineKm(start, next), 0.03, 1e-6);
  near(haversineKm(start, half), 0.015, 1e-6);
  near(next.lat, start.lat);
  assert(next.lon > start.lon && half.lon > start.lon && half.lon < next.lon);
  assert.deepEqual(preview.frame.conc, result.frames[0].conc);
  assert(result.frames[frameIndex(4)].conc.cells.length > 0);
});

test('la concentración y la probabilidad siguen la pluma al rebasar la antigua cuadrícula local', () => {
  const config = { ...base, origin: { lat: 19.4, lon: -91.5 }, windSpeedKt: 0, currentSpeedKt: 0.5 / rwpt.KNOT_TO_MPS,
    currentDirDeg: 270, diffusivity: 0, evapRate: 0, stokesCoeff: 0, tide: { ...base.tide, maxMps: 0 }, particles: 90 };
  const result = runSimulation(config);
  for (const hour of [30, 36, 48, 72]) {
    const point = particleAt(result.trajectories, 0, hour);
    if (hour > 30) assert(point.lon < -92.04744 && point.lon > -93);
    const cell = cellIndex(point, result.gridOrigin);
    const frame = result.frames[frameIndex(hour)];
    assert(cell > 65_535, 'el índice regional debe conservar sus 32 bits');
    assert(frame.conc.cells.includes(cell));
    assert(fieldValue(frame.conc, cell) >= 0.1 && frame.areaKm2 > 0);
    assert(frame.prob.cells.length > 0 && frame.prob.cells.every((id) => id > 65_535));
    near(frame.floatingTons, result.totalTons, 1e-6);
  }
});

test('costa corta el segmento, el depósito queda fijo y la masa se conserva tras recalcular', () => {
  assert(firstCoastCrossing({ lat: 18.79, lon: -91.69 }, { lat: 18.58, lon: -91.69 }));
  const config = { ...base, waves, particles: 150 };
  const first = runSimulation(config);
  assert(first.firstImpact && first.firstImpact.hour > 0 && first.firstImpact.hour < 96);
  assert.equal(massAt(first.trajectories, first.firstImpact.hour - 1e-5, first.totalTons).beachedTons, 0);
  assert(massAt(first.trajectories, first.firstImpact.hour, first.totalTons).beachedTons > 0);
  const at = (Math.ceil(first.firstImpact.hour * rwpt.STEPS_PER_HOUR) + 1) / rwpt.STEPS_PER_HOUR;
  const changed = runSimulation(config, [{ afterHour: at,
    config: { ...config, currentDirDeg: 320, currentSpeedKt: 0.55, windDirDeg: 310, windSpeedKt: 16 } }]);

  for (let i = 0; i < first.trajectories.count; i++) {
    assert.deepEqual(particleAt(first.trajectories, i, at), particleAt(changed.trajectories, i, at));
    const grounded = first.trajectories.strandedHours[i];
    if (grounded <= at) {
      const boundary = particleAt(first.trajectories, i, grounded + 1e-7);
      const later = particleAt(changed.trajectories, i, at + 4);
      near(later.lat, boundary.lat, 1e-7);
      near(later.lon, boundary.lon, 1e-7);
    }
  }
  assert(first.trajectories.strandedHours.some((hour) => hour <= at));
  assert.notDeepEqual(first.frames[frameIndex(at + 3)].conc, changed.frames[frameIndex(at + 3)].conc);
  for (const result of [first, changed]) {
    for (const frame of result.frames) {
      near(frame.floatingTons + frame.beachedTons + frame.evaporatedTons + frame.pendingTons, result.totalTons, 1e-6);
      assert(frame.prob.values.every((p) => p >= 0 && p <= 1));
    }
    for (let step = 0; step <= 96 * rwpt.STEPS_PER_HOUR; step += 3) {
      for (let i = 0; i < result.trajectories.count; i += 4) {
        const particle = particleAt(result.trajectories, i, step / rwpt.STEPS_PER_HOUR);
        assert(particle.strandedAt >= 0 || !isLand(particle));
      }
    }
  }
});

test('un disparo continuo en tierra mantiene la posición y actualiza acumulado', () => {
  const origin = { lat: 19.79, lon: -90.37 };
  const result = runSimulation({ ...base, origin, spillType: 'continua', particles: 24 });
  assert.equal(result.surface, 'land');
  assert.equal(result.firstImpact, null);
  assert(result.frames[0].pendingTons > 0);
  assert(result.frames[0].beachedTons > 0);
  assert.equal(result.frames[frameIndex(24)].pendingTons, 0);
  assert.equal(result.frames[frameIndex(24)].floatingTons, 0);
  const field = result.frames[frameIndex(24)].conc;
  assert(fieldValue(field, field.cells[0]) > 0);
  const first = particleAt(result.trajectories, 0, 24);
  near(first.lat, origin.lat);
  near(first.lon, origin.lon);
  assert.equal(particleAt(result.trajectories, 1, 0.5), null);
});

