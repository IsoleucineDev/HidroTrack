import { useEffect, useState } from 'react';
import { Crosshair, Droplets, FileDown, LoaderCircle, MapPin, Play, Settings2, Waves, Wind } from 'lucide-react';
import type { ReactNode } from 'react';
import { fmt } from './DashboardPanels';
import { Popover } from './Popover';
import type { Theme } from './theme';
import type { LayerToggles } from './lib/MapCanvas';
import type { Forcing, Mode, SimConfig } from './lib/sim';
import { M3_PER_BARREL, OILS, SIM_HOURS } from './lib/sim';
import { KNOT_TO_MPS, towardBearing } from './lib/rwpt';
import type { TideState } from './lib/hydrodynamics';
import type { WaveArchive, WaveSample } from './lib/waves';
import { downloadLogs } from './lib/diagnostics';

export interface Coordinates { lat: string; lon: string }
export type Source = 'manual' | 'forecast';
type VolumeUnit = 'bbl' | 'm³';
type ToolbarPanel = 'spill' | 'origin' | 'forcing' | 'options';

interface Props {
  draft: SimConfig;
  coordinates: Coordinates;
  status: 'LISTO' | 'CALCULANDO…' | 'DESACTUALIZADO';
  dirty: boolean;
  picking: boolean;
  source: Source;
  canExport: boolean;
  forcing: Forcing;
  tide: TideState;
  wave: WaveSample | null;
  archive?: WaveArchive;
  waveStatus: string;
  layers: LayerToggles;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  onCoordinates: (coordinates: Coordinates) => void;
  onConfig: (settings: Partial<SimConfig>) => void;
  onSource: (source: Source) => void;
  onMode: (mode: Mode) => void;
  onPick: () => void;
  onSimulate: () => void;
  onExport: () => void;
  onLayer: (layer: keyof LayerToggles) => void;
  onWaveFile: (file: File) => void;
  onWaveEnabled: (enabled: boolean) => void;
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function NumberField({ label, value, unit, min, max, step, onValue, disabled = false, className = '' }: {
  label: string; value: number; unit?: string; min: number; max: number; step: number;
  onValue: (value: number) => void; disabled?: boolean; className?: string;
}) {
  const [editing, setEditing] = useState<string>();
  return <span className={'number-shell ' + className}>
    <input type="number" min={min} max={max} step={step}
      aria-label={label + (unit ? ' (' + unit + ')' : '')} disabled={disabled}
      value={editing ?? String(value)}
      onFocus={(event) => setEditing(event.currentTarget.value)}
      onChange={(event) => {
        setEditing(event.currentTarget.value);
        const next = event.currentTarget.valueAsNumber;
        if (Number.isFinite(next) && next >= min && next <= max) onValue(next);
      }}
      onBlur={(event) => {
        const next = event.currentTarget.valueAsNumber;
        if (Number.isFinite(next) && (next < min || next > max)) onValue(Math.min(max, Math.max(min, next)));
        setEditing(undefined);
      }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    {unit && <span className="field-unit" aria-hidden="true">{unit}</span>}
  </span>;
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return <div className="labeled-field"><span>{label}</span>{children}</div>;
}

const layerNames: [keyof LayerToggles, string][] = [
  ['isopletas', 'Pluma'], ['particulas', 'Partículas'], ['probabilidad', 'Contornos de probabilidad'],
  ['vectores', 'Vectores de forzantes'], ['receptores', 'Receptores'], ['ductos', 'Ductos y plataformas'],
  ['isobata', 'Isobatas'], ['hidrografia', 'Hidrografía'], ['vias', 'Vías'], ['drenaje', 'Drenaje de escenario'],
];

function Advanced({ props, from, setFrom }: { props: Props; from: boolean; setFrom: (from: boolean) => void }) {
  const { draft, source, tide, wave, archive, onConfig, onLayer } = props;
  const manual = source === 'manual';
  const tideFields = [
    { key: 'maxMps', label: 'Intensidad máxima', unit: 'm/s', min: 0, max: 2, step: .01 },
    { key: 'floodDeg', label: 'Rumbo de flujo', unit: '°', min: 0, max: 359, step: 1 },
    { key: 'amplitudeM', label: 'Amplitud', unit: 'm', min: 0, max: 3, step: .01 },
    { key: 'periodH', label: 'Período mareal', unit: 'h', min: 2, max: 48, step: .01 },
    { key: 'phaseH', label: 'Desfase inicial', unit: 'h', min: -48, max: 48, step: .1 },
  ] as const;

  return <>
    <div className="popover-heading"><h2>Más opciones</h2></div>
    <button type="button" className="control-button export-button toolbar-compact-export"
      onClick={props.onExport} disabled={!props.canExport}><FileDown size={17} />Exportar</button>
    <div className="settings-grid">
      <Labeled label="Modo">
        <select className="field-select" aria-label="Modo de simulación" value={draft.mode} onChange={(e) => props.onMode(e.target.value as Mode)}>
          <option value="marino">Marino-costero</option><option value="urbano">Urbano / Puerto</option>
        </select>
      </Labeled>
      <Labeled label="Convención u/v">
        <select className="field-select" aria-label="Convención de rumbo" value={from ? 'from' : 'toward'} onChange={(e) => setFrom(e.target.value === 'from')}>
          <option value="toward">Rumbo hacia</option><option value="from">Rumbo desde</option>
        </select>
      </Labeled>
      <Labeled label="Partículas">
        <NumberField label="Partículas" value={draft.particles} min={150} max={2500} step={1} onValue={(value) => onConfig({ particles: Math.round(value) })} />
      </Labeled>
      <Labeled label="Difusión">
        <NumberField label="Difusión" unit="m²/s" value={draft.diffusivity} min={0} max={120} step={.1} onValue={(diffusivity) => onConfig({ diffusivity })} />
      </Labeled>
      <Labeled label="Intemperismo">
        <NumberField label="Intemperismo" unit="×" value={draft.evapRate} min={0} max={4} step={.1} onValue={(evapRate) => onConfig({ evapRate })} />
      </Labeled>
      {draft.mode === 'marino' && manual && !draft.waves && <Labeled label="Stokes">
        <NumberField label="Stokes como porcentaje del viento" unit="%" value={Number((draft.stokesCoeff * 100).toFixed(2))}
          min={0} max={4} step={.1} onValue={(value) => onConfig({ stokesCoeff: value / 100 })} />
      </Labeled>}
      <Labeled label="Tema">
        <select className="field-select" aria-label="Tema" value={props.theme} onChange={(event) => props.onTheme(event.target.value as Theme)}>
          <option value="dark">Oscuro</option><option value="light">Claro</option>
        </select>
      </Labeled>
    </div>
    {draft.mode === 'marino' && <>
      <section className="options-section">
        <div className="section-title"><h3>Marea</h3><output>{tide.phase}{tide.heightM !== null && ' · ' + fmt(tide.heightM, 2) + ' m'}</output></div>
        {manual ? <div className="settings-grid">
          {tideFields.map(({ key, label, ...limits }) => <Labeled key={key} label={label}>
            <NumberField label={label} {...limits} value={draft.tide[key]} onValue={(value) => onConfig({ tide: { ...draft.tide, [key]: value } })} />
          </Labeled>)}
        </div> : <p className="muted-text">Nivel y corriente integrados en el pronóstico.</p>}
      </section>
      <section className="options-section">
        <div className="section-title"><h3>Oleaje histórico</h3></div>
        <label className="check-control"><input type="checkbox" checked={Boolean(draft.waves)} disabled={!archive || !manual}
          onChange={(e) => props.onWaveEnabled(e.target.checked)} />Usar archivo regional</label>
        {props.waveStatus && <p role="status" className="muted-text">{props.waveStatus}</p>}
        {archive && <p className="muted-text archive-name">{archive.cycle} · {archive.filename}</p>}
        {draft.waves && manual && <>
          <p className="muted-text">{wave ? 'En el origen ' + fmt(wave.heightM, 2) + ' m · ' + fmt(towardBearing(wave), 0) + '°' : 'Sin cobertura en el origen'}</p>
          <div className="settings-grid">
            <Labeled label="Dirección del archivo">
              <select className="field-select" aria-label="Dirección del archivo" value={draft.waves.from ? 'from' : 'toward'}
                onChange={(e) => draft.waves && onConfig({ waves: { ...draft.waves, from: e.target.value === 'from' } })}>
                <option value="from">Desde</option><option value="toward">Hacia</option>
              </select>
            </Labeled>
            <Labeled label="Período estimado">
              <NumberField label="Período estimado" unit="s" min={2} max={30} step={.1} value={draft.waves.periodS}
                onValue={(periodS) => draft.waves && onConfig({ waves: { ...draft.waves, periodS } })} />
            </Labeled>
            <Labeled label="Inicio del ciclo">
              <NumberField label="Inicio del ciclo" unit="h" min={draft.waves.archive.hours[0]}
                max={draft.waves.archive.hours[draft.waves.archive.hours.length - 1] - SIM_HOURS} step={1} value={draft.waves.offsetHours}
                onValue={(offsetHours) => draft.waves && onConfig({ waves: { ...draft.waves, offsetHours } })} />
            </Labeled>
          </div>
        </>}
        <label className="file-field"><span>Cargar archivo de oleaje</span>
          <input type="file" accept=".txt,text/plain" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) props.onWaveFile(file);
            event.currentTarget.value = '';
          }} />
        </label>
      </section>
    </>}
    <section className="options-section">
      <div className="section-title"><h3>Capas del mapa</h3></div>
      <div className="toggle-grid">
        {layerNames.filter(([key]) => draft.mode === 'urbano' || (key !== 'vias' && key !== 'drenaje')).map(([id, name]) =>
          <label className="check-control" key={id}>
            <input type="checkbox" checked={props.layers[id]} onChange={() => onLayer(id)} />{name}
          </label>)}
      </div>
    </section>
    <section className="options-section">
      <div className="section-title"><h3>Diagnóstico</h3></div>
      <button type="button" className="control-button" onClick={downloadLogs}>
        <FileDown size={17} />Descargar logs
      </button>
    </section>
  </>;
}

export default function ScenarioToolbar(props: Props) {
  const spillInline = useMedia('(min-width: 1260px)');
  const forcingInline = useMedia('(min-width: 1440px)');
  const [open, setOpen] = useState<ToolbarPanel | null>(null);
  const [volumeUnit, setVolumeUnit] = useState<VolumeUnit>('bbl');
  const [from, setFrom] = useState(false);
  const { draft, forcing, source, coordinates, picking, onConfig, onCoordinates } = props;
  const originLabel = (value: string) => value.trim() && Number.isFinite(Number(value)) ? Number(value).toFixed(2) + '°' : '—';
  const volumeScale = volumeUnit === 'bbl' ? 1 : M3_PER_BARREL;
  const showBearing = (value: number) => Math.round((value + (from ? 180 : 0)) % 360) % 360;
  const storeBearing = (value: number) => (value + (from ? 180 : 0)) % 360;
  const popup = (id: ToolbarPanel) => ({
    id: 'panel-' + id,
    open: open === id,
    onToggle: () => setOpen((current) => current === id ? null : id),
    onClose: () => setOpen((current) => current === id ? null : current),
  });
  const pick = () => { setOpen(null); props.onPick(); };
  const pickLabel = picking ? 'Cancelar elección' : 'Elegir en mapa';
  const pickButton = <button type="button" className="control-button origin-pick" aria-label={pickLabel} title={pickLabel} aria-pressed={picking} onClick={pick}>
    <Crosshair size={17} /><span>{picking ? 'Cancelar elección' : 'Elegir en mapa'}</span>
  </button>;
  const coordinateFields = <div className="settings-grid coordinates-grid">
    {(['lat', 'lon'] as const).map((key) => <label className="labeled-field" key={key}>
      <span>{key === 'lat' ? 'Latitud' : 'Longitud'}</span>
      <span className="number-shell">
        <input type="number" aria-label={key === 'lat' ? 'Latitud de origen' : 'Longitud de origen'} step="any"
          value={coordinates[key]} onChange={(e) => onCoordinates({ ...coordinates, [key]: e.target.value })} />
        <span aria-hidden="true" className="field-unit">°</span>
      </span>
    </label>)}
  </div>;
  const oil = <Labeled label="Hidrocarburo">
    <select className="field-select oil-select" aria-label="Hidrocarburo" value={draft.oil} onChange={(e) => onConfig({ oil: e.target.value as SimConfig['oil'] })}>
      {Object.entries(OILS).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}
    </select>
  </Labeled>;
  const volume = <Labeled label="Volumen">
    <div className="volume-input">
      <NumberField label="Volumen" min={volumeScale} max={1_000_000 * volumeScale} step={volumeUnit === 'bbl' ? 1 : .1}
        value={Number((draft.volumeBbl * volumeScale).toFixed(2))} onValue={(value) => onConfig({ volumeBbl: value / volumeScale })} />
      <select aria-label="Unidad de volumen" value={volumeUnit} onChange={(e) => setVolumeUnit(e.target.value as VolumeUnit)}>
        <option value="bbl">bbl</option><option value="m³">m³</option>
      </select>
    </div>
  </Labeled>;
  const release = <Labeled label="Fuga">
    <select className="field-select release-select" aria-label="Tipo de fuga" value={draft.spillType} onChange={(e) => onConfig({ spillType: e.target.value as SimConfig['spillType'] })}>
      <option value="instantanea">Instantánea</option><option value="continua">Continua</option>
    </select>
  </Labeled>;

  const environmental = <>
    <Labeled label="Fuente">
      <select className="field-select source-select" aria-label="Fuente de datos" value={source} onChange={(e) => props.onSource(e.target.value as Source)}>
        <option value="manual">Manual</option><option value="forecast" disabled={draft.mode === 'urbano'}>Pronóstico</option>
      </select>
    </Labeled>
    {(['wind', 'current'] as const).map((key) => {
      const name = key === 'wind' ? 'Viento' : 'Corriente';
      const speedKey = key === 'wind' ? 'windSpeedKt' : 'currentSpeedKt';
      const dirKey = key === 'wind' ? 'windDirDeg' : 'currentDirDeg';
      return <Labeled key={key} label={name}>
        <div className="vector-input">
          <NumberField label={'Velocidad de ' + name.toLowerCase()} unit="m/s" min={0} max={key === 'wind' ? 40 : 5}
            step={.01} disabled={source === 'forecast'} value={Number((forcing[speedKey] * KNOT_TO_MPS).toFixed(2))}
            onValue={(value) => onConfig({ [speedKey]: value / KNOT_TO_MPS })} />
          <NumberField label={'Rumbo de ' + name.toLowerCase() + (from ? ' desde' : ' hacia')} unit="°" min={0} max={359} step={1}
            disabled={source === 'forecast'} value={showBearing(forcing[dirKey])} onValue={(value) => onConfig({ [dirKey]: storeBearing(value) })} />
        </div>
      </Labeled>;
    })}
  </>;

  return <header className="scenario-bar" aria-label="Configurar simulación">
    <div className="identity">
      <span className="brand-icon"><Waves size={22} strokeWidth={1.9} /></span>
      <div>
        <h1>Hidro<span>Track</span></h1>
        <div className="scenario-state" data-state={props.status} role="status"><i />{props.status}</div>
        {props.dirty && <span className="dirty-chip">Cambios sin simular</span>}
      </div>
    </div>
    {spillInline ? <div className="toolbar-group spill-group" role="group" aria-label="Derrame">
      <Labeled label="Origen">
        <div className="origin-controls">
          {pickButton}
          <Popover {...popup('origin')} label="Coordenadas" buttonText={originLabel(coordinates.lat) + ', ' + originLabel(coordinates.lon)} className="origin-popover"
            icon={<MapPin size={15} />} triggerClassName="origin-coordinates">
            <div className="popover-heading"><h2>Origen</h2></div>
            {coordinateFields}
          </Popover>
        </div>
      </Labeled>
      {oil}<div className="spill-spec">{volume}{release}</div>
    </div> : <Popover {...popup('spill')} label="Derrame" icon={<Droplets size={17} />} className="compact-group spill-popover">
      <div className="popover-heading"><h2>Derrame</h2>{pickButton}</div>
      {coordinateFields}<div className="spill-grid">{oil}{volume}{release}</div>
    </Popover>}
    {forcingInline ? <div className="toolbar-group forcing-group" role="group" aria-label="Forzantes">{environmental}</div> :
      <Popover {...popup('forcing')} label="Forzantes" icon={<Wind size={17} />} className="compact-group forcing-popover">
        <div className="popover-heading"><h2>Forzantes</h2></div>
        <div className="forcing-popover-grid">{environmental}</div>
      </Popover>}
    <div className="toolbar-actions">
      <Popover {...popup('options')} label="Más opciones" icon={<Settings2 size={17} />} className="advanced-popover" triggerClassName="options-trigger">
        <Advanced props={props} from={from} setFrom={setFrom} />
      </Popover>
      <button type="button" className="control-button export-button" aria-label="Exportar" title="Exportar" onClick={props.onExport} disabled={!props.canExport}>
        <FileDown size={17} /><span>Exportar</span>
      </button>
      <button type="button" className="control-button simulate-button" onClick={props.onSimulate} disabled={props.status === 'CALCULANDO…'}>
        {props.status === 'CALCULANDO…' ? <LoaderCircle size={17} className="spin" /> : <Play size={16} fill="currentColor" />}<span>Simular</span>
      </button>
    </div>
  </header>;
}

