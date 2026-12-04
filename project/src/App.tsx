import { useCallback, useEffect, useRef, useState } from 'react';
import { readTheme, saveTheme } from './theme';
import type { Theme } from './theme';
import { Crosshair } from 'lucide-react';
import MapCanvas from './lib/MapCanvas';
import type { LayerToggles, Selection } from './lib/MapCanvas';
import { inRegion } from './lib/geo';
import type { Pt } from './lib/geo';
import { AnalysisBar, concentrationAt, Legend, PointCard, readPoint } from './DashboardPanels';
import ScenarioToolbar from './ScenarioToolbar';
import type { Coordinates, Source } from './ScenarioToolbar';
import Report from './Report';
import { defaultConfig, loadForecast } from './lib/scenario';
import { configAt, CONTACT_THRESHOLD, frameIndex, OILS, releaseSurface, SIM_HOURS } from './lib/sim';
import { cellIndex } from './lib/fieldGrid';
import { environmentAt, forcingAt } from './lib/hydrodynamics';
import { STEPS_PER_HOUR } from './lib/rwpt';
import { massAt } from './lib/trajectory';
import { parseWaveArchive } from './lib/waves';
import type { WaveArchive, WaveConfig } from './lib/waves';
import waveUrl from './lib/data/dirmarea.txt?url';
import type { ForcingChange, Mode, SimConfig, SimResult, SimulationPreview } from './lib/sim';
import { logEvent } from './lib/diagnostics';

const initialConfig = defaultConfig('marino');
const WAVE_FILENAME = 'dirmarea_longitud_-95_a_-89_latitud_17_a_23.txt';
const sameOrigin = (a: Pt, b: Pt) => Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lon - b.lon) < 1e-7;
const coordinatesOf = (p: Pt) => ({ lat: p.lat.toFixed(7), lon: p.lon.toFixed(7) });
const waveSettings = (archive: WaveArchive): WaveConfig => ({ archive, from: true, periodS: 7, offsetHours: archive.hours[0] });
const initialLayers: LayerToggles = {
  isopletas: true, particulas: true, probabilidad: true, vectores: false, receptores: true,
  ductos: true, isobata: true, hidrografia: true, drenaje: true, vias: true,
};
let waveDownload: Promise<WaveArchive> | undefined;
let runSequence = 0;

function bundledWaves() {
  return waveDownload ??= fetch(waveUrl).then((response) => {
    if (!response.ok) throw new Error('No se pudo cargar el archivo regional.');
    return response.text();
  }).then((text) => parseWaveArchive(text, WAVE_FILENAME));
}

interface RunRequest { settings: SimConfig; source: Source; base: SimConfig; changes: ForcingChange[] }
interface ActiveRun extends RunRequest { result: SimResult }

function sameRelease(a: SimConfig, b: SimConfig) {
  return a.mode === b.mode && a.oil === b.oil && a.spillType === b.spillType && a.volumeBbl === b.volumeBbl &&
    a.particles === b.particles && sameOrigin(a.origin, b.origin);
}

function sameSettings(a: SimConfig, b: SimConfig) {
  const aw = a.waves, bw = b.waves;
  const sameWaves = aw === bw || Boolean(aw && bw && aw.archive === bw.archive && aw.from === bw.from &&
    aw.periodS === bw.periodS && aw.offsetHours === bw.offsetHours);
  return sameRelease(a, b) && a.windSpeedKt === b.windSpeedKt && a.windDirDeg === b.windDirDeg &&
    a.currentSpeedKt === b.currentSpeedKt && a.currentDirDeg === b.currentDirDeg && a.diffusivity === b.diffusivity &&
    a.evapRate === b.evapRate && a.stokesCoeff === b.stokesCoeff && sameWaves &&
    a.tide.maxMps === b.tide.maxMps && a.tide.floodDeg === b.tide.floodDeg && a.tide.amplitudeM === b.tide.amplitudeM &&
    a.tide.periodH === b.tide.periodH && a.tide.phaseH === b.tide.phaseH;
}

function App() {
  const [draft, setDraft] = useState(initialConfig);
  const [coordinates, setCoordinates] = useState<Coordinates>(() => coordinatesOf(initialConfig.origin));
  const [source, setSource] = useState<Source>('manual');
  const [active, setActive] = useState<ActiveRun>();
  const [preview, setPreview] = useState<SimulationPreview>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [hour, setHour] = useState(18);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [layers, setLayers] = useState(initialLayers);
  const [theme, setTheme] = useState(readTheme);
  const [showTrails, setShowTrails] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [seriesTarget, setSeriesTarget] = useState<Selection>(null);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [report, setReport] = useState(false);
  const [waveArchive, setWaveArchive] = useState<WaveArchive>();
  const [waveStatus, setWaveStatus] = useState('Cargando archivo regional…');
  const workerRef = useRef<Worker>();
  const forecastRef = useRef<AbortController>();
  const hourRef = useRef(hour);
  const waveVersion = useRef(0);
  hourRef.current = hour;

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b1220' : '#ebf1e7');
  }, [theme]);

  function changeTheme(value: Theme) {
    setTheme(value);
    saveTheme(value);
  }

  const startRun = useCallback((request: RunRequest, opts: { preview: boolean; resetClock: boolean }) => {
    workerRef.current?.terminate();
    workerRef.current = undefined;
    const startedAt = performance.now();
    const run = Date.now().toString(36) + '-' + ++runSequence;
    logEvent('info', 'simulation.start', {
      run, mode: request.base.mode, source: request.source,
      particles: request.base.particles, changes: request.changes.length,
    });
    setBusy(true);
    setPlaying(false);
    setError('');
    setPreview(undefined);
    function finish(message = '', reason = '') {
      workerRef.current?.terminate();
      workerRef.current = undefined;
      setBusy(false);
      setPreview(undefined);
      setError(message);
      const context = { run, durationMs: Math.round(performance.now() - startedAt) };
      if (message) logEvent('error', 'simulation.error', { ...context, reason });
      else logEvent('info', 'simulation.complete', context);
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL('./lib/simulation.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
    } catch {
      finish('No se pudo iniciar la simulación.', 'worker_create');
      return;
    }

    worker.onmessage = (event: MessageEvent<{ result?: SimResult; preview?: SimulationPreview; error?: string }>) => {
      if (workerRef.current !== worker) return;
      if (event.data.preview) {
        setPreview(event.data.preview);
        return;
      }
      const result = event.data.result;
      if (!result) {
        finish(event.data.error || 'El cálculo no produjo resultados.', event.data.error ? 'engine_error' : 'missing_result');
        return;
      }
      setActive({ ...request, result });
      if (opts.resetClock) setHour(0);
      setSelection(null);
      setSeriesTarget(null);
      finish();
    };
    worker.onerror = (event) => {
      if (workerRef.current === worker) finish(event.message || 'No se pudo iniciar la simulación.', 'worker_error');
    };
    worker.onmessageerror = () => {
      if (workerRef.current === worker) finish('No se pudo leer el resultado de la simulación.', 'worker_response');
    };
    try {
      worker.postMessage({ config: request.base, changes: request.changes, preview: opts.preview });
    } catch {
      finish('No se pudo enviar la configuración al motor.', 'worker_request');
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    function startInitial(settings: SimConfig) {
      startRun({ settings, base: settings, source: 'manual', changes: [] }, { preview: false, resetClock: false });
    }
    bundledWaves().then((archive) => {
      if (!mounted) return;
      const waves = waveSettings(archive);
      if (waveVersion.current === 0) {
        setWaveArchive(archive);
        setWaveStatus('');
        setDraft((current) => ({ ...current, waves: current.waves ?? waves }));
      }
      startInitial({ ...initialConfig, waves });
    }).catch((problem: unknown) => {
      if (!mounted) return;
      logEvent('warn', 'waves.unavailable', { source: 'bundled' });
      if (waveVersion.current === 0) setWaveStatus(problem instanceof Error ? problem.message : 'Archivo regional no disponible.');
      startInitial(initialConfig);
    });
    return () => {
      mounted = false;
      workerRef.current?.terminate();
      workerRef.current = undefined;
      forecastRef.current?.abort();
    };
  }, [startRun]);

  useEffect(() => {
    if (!playing) return;
    let timer: number;
    let last = 0;
    let next = hourRef.current;
    const tick = (now: number) => {
      if (last) next = Math.min(SIM_HOURS, next + Math.min(100, now - last) / 1000 * speed * 3);
      last = now;
      setHour(next);
      if (next >= SIM_HOURS) setPlaying(false);
      else timer = requestAnimationFrame(tick);
    };
    timer = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(timer);
  }, [playing, speed]);

  useEffect(() => {
    if (!picking) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        setPicking(false);
      }
    };
    document.addEventListener('keydown', cancel);
    return () => document.removeEventListener('keydown', cancel);
  }, [picking]);

  const origin = coordinates.lat.trim() && coordinates.lon.trim()
    ? { lat: Number(coordinates.lat), lon: Number(coordinates.lon) } : null;
  const validOrigin = origin && inRegion(origin) ? origin : null;
  const currentSettings = validOrigin ? { ...draft, origin: validOrigin } : null;
  const dirty = Boolean(active && (!currentSettings || source !== active.source || !sameSettings(currentSettings, active.settings)));
  const status = busy ? 'CALCULANDO…' : dirty ? 'DESACTUALIZADO' : 'LISTO';
  const index = frameIndex(hour);
  const frame = active?.result.frames[index] ?? preview?.frame;
  const nextFrame = active?.result.frames[index + 1];
  const committed = active ? configAt(active.base, active.changes, hour) : draft;
  const actualOrigin = active?.base.origin ?? draft.origin;
  const draftOrigin = validOrigin && !sameOrigin(validOrigin, actualOrigin) ? validOrigin : null;
  const forecastReady = source === 'forecast' && active?.source === 'forecast' && validOrigin &&
    sameOrigin(active.settings.origin, validOrigin) && active.settings.mode === draft.mode;
  const displayedForcing = forecastReady ? forcingAt(active.settings, hour) : draft;
  const environment = environmentAt(forecastReady ? active.settings : draft, hour);
  const balance = active ? massAt(active.result.trajectories, hour, active.result.totalTons) : frame;
  const surface = active?.result.surface ?? preview?.surface;
  const pointReading = selection && active ? readPoint(active.result, selection, hour) : null;

  async function simulate() {
    if (busy) return;
    if (!currentSettings) {
      logEvent('warn', 'simulation.validation', { reason: 'origin_outside_region' });
      setError('Introduce coordenadas dentro del encuadre regional.');
      return;
    }
    if (source === 'forecast' && releaseSurface(currentSettings.origin, currentSettings.mode) === 'land') {
      logEvent('warn', 'simulation.validation', { reason: 'forecast_requires_water' });
      setError('Selecciona un origen en el agua o usa forzantes manuales.');
      return;
    }
    setPicking(false);
    setError('');
    setPlaying(false);
    let settings = { ...currentSettings, forecast: undefined as SimConfig['forecast'] };
    if (source === 'forecast') {
      setBusy(true);
      const controller = new AbortController();
      forecastRef.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      const startedAt = performance.now();
      logEvent('info', 'forecast.start', { mode: settings.mode });
      try {
        settings = { ...settings, forecast: await loadForecast(settings, controller.signal) };
        logEvent('info', 'forecast.complete', { durationMs: Math.round(performance.now() - startedAt) });
      } catch (problem) {
        logEvent('warn', 'forecast.error', {
          reason: controller.signal.aborted ? 'aborted' : 'unavailable',
          durationMs: Math.round(performance.now() - startedAt),
        });
        setBusy(false);
        setError(controller.signal.aborted ? 'La consulta del pronóstico agotó el tiempo de espera.' :
          problem instanceof Error ? problem.message : 'Pronóstico no disponible.');
        return;
      } finally {
        window.clearTimeout(timeout);
        if (forecastRef.current === controller) forecastRef.current = undefined;
      }
    }

    const cursor = hourRef.current;
    const at = Math.ceil(cursor * STEPS_PER_HOUR - 1e-8) / STEPS_PER_HOUR;
    const same = active && sameRelease(active.base, settings);
    const impact = active?.result.firstImpact?.hour;
    const hadContact = active?.result.surface === 'land' || (impact !== undefined && impact <= cursor);
    const continueRun = active && same && hadContact && at > 0 && at < SIM_HOURS;
    const base = continueRun ? active.base : settings;
    const changes = continueRun ? [...active.changes.filter((entry) => entry.afterHour < at), { afterHour: at, config: settings }] : [];
    startRun({ settings, source, base, changes }, { preview: !active, resetClock: !same });
  }

  function updateCoordinates(value: Coordinates) {
    setCoordinates(value);
    setError('');
  }

  function updateConfig(settings: Partial<SimConfig>) {
    setDraft((current) => ({ ...current, ...settings }));
    setError('');
  }

  function updateMode(mode: Mode) {
    if (mode === 'urbano') setSource('manual');
    updateConfig({ mode });
  }

  async function loadWaveFile(file: File) {
    const version = ++waveVersion.current;
    setWaveStatus('Leyendo ' + file.name + '…');
    try {
      if (file.size > 15_000_000) throw new Error('Usa un recorte regional de hasta 15 MB.');
      const archive = parseWaveArchive(await file.text(), file.name);
      if (waveVersion.current !== version) return;
      logEvent('info', 'waves.loaded', { source: 'file' });
      setWaveArchive(archive);
      setWaveStatus('');
      updateConfig({ waves: waveSettings(archive) });
    } catch (problem) {
      if (waveVersion.current === version) {
        logEvent('warn', 'waves.unavailable', { source: 'file', reason: file.size > 15_000_000 ? 'too_large' : 'invalid_archive' });
        setWaveStatus(problem instanceof Error ? problem.message : 'Archivo de oleaje inválido.');
      }
    }
  }

  function pick() {
    setError('');
    setSelection(null);
    setPicking((current) => !current);
  }

  function mapClick(point: Pt) {
    if (picking) {
      updateCoordinates(coordinatesOf(point));
      setPicking(false);
      return;
    }
    const result = active?.result;
    const cell = result ? cellIndex(point, result.gridOrigin) : -1;
    setSelection(result && concentrationAt(result, cell, hour) >= CONTACT_THRESHOLD ? { kind: 'cell', point } : null);
  }

  function showSeries() {
    setSeriesTarget(selection);
    setSelection(null);
    setResultsOpen(true);
  }

  return <div className="app-shell" data-theme={theme}>
    <ScenarioToolbar draft={draft} coordinates={coordinates} status={status} dirty={dirty} picking={picking} source={source}
      canExport={Boolean(active)} forcing={displayedForcing} tide={environment.tideAt(validOrigin ?? actualOrigin)}
      wave={environment.waveAt(validOrigin ?? actualOrigin)} archive={waveArchive} waveStatus={waveStatus} layers={layers}
      theme={theme} onTheme={changeTheme}
      onCoordinates={updateCoordinates} onConfig={updateConfig} onSource={(value) => { setSource(value); setError(''); }}
      onMode={updateMode} onPick={pick} onSimulate={simulate} onExport={() => { setPlaying(false); setReport(true); }}
      onLayer={(layer) => setLayers((current) => ({ ...current, [layer]: !current[layer] }))}
      onWaveFile={loadWaveFile} onWaveEnabled={(checked) => updateConfig({ waves: checked && waveArchive ? waveSettings(waveArchive) : undefined })} />
    <main className={'map-area' + (picking ? ' picking' : '')} aria-label="Vista cartográfica">
      <MapCanvas origin={actualOrigin} draft={draftOrigin} mode={committed.mode} frame={frame} nextFrame={nextFrame}
        gridOrigin={active?.result.gridOrigin ?? preview?.gridOrigin} surface={surface}
        trajectories={active?.result.trajectories} previewParticles={preview?.particles}
        hour={hour} forcing={committed} layers={layers} selection={selection} picking={picking}
        theme={theme} showTrails={showTrails} onToggleTrails={() => setShowTrails((visible) => !visible)}
        launching={busy && !active} onMapClick={mapClick} onSelectReceiver={(id) => active && setSelection({ kind: 'receiver', id })}
        onClosePoint={() => setSelection(null)}
        legend={<Legend onLand={surface === 'land'} />}
        pointPopover={pointReading ? <PointCard reading={pointReading} onClose={() => setSelection(null)} onSeries={showSeries} /> : null} />
      {(error || picking) && <div className={'map-notice' + (error ? ' notice-error' : '')} role={error ? 'alert' : 'status'}>
        {error || <><Crosshair size={17} />Haz clic para fijar el origen <kbd>Esc</kbd></>}
      </div>}
    </main>
    <AnalysisBar hour={hour} playing={playing} speed={speed} result={active?.result} frame={frame} balance={balance}
      density={OILS[committed.oil].density} resultsOpen={resultsOpen} seriesTarget={seriesTarget}
      onPlay={() => { if (hour >= SIM_HOURS) setHour(0); setPlaying(!playing); }}
      onRestart={() => { setHour(0); setPlaying(false); }}
      onChange={(time) => { setPlaying(false); setHour(time); }} onSpeed={setSpeed} onSeries={setSeriesTarget}
      onToggleResults={() => setResultsOpen((open) => !open)} onCloseResults={() => setResultsOpen(false)} />
    {report && active && frame && <Report config={active.base} changes={active.changes} frame={frame} result={active.result} onClose={() => setReport(false)} />}
  </div>;
}

export default App;

