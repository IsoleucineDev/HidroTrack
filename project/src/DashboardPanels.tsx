import { useEffect, useRef, useState } from 'react';
import { Activity, ChartNoAxesCombined, ChevronDown, ChevronRight, ChevronUp, Droplets, Gauge, Pause, Play, RotateCcw, X } from 'lucide-react';
import { fmtConc, fmtTons, magma } from './lib/colormap';
import { haversineKm, RECEIVERS, RECEIVER_KIND_STYLE } from './lib/geo';
import type { Receiver } from './lib/geo';
import type { Selection } from './lib/MapCanvas';
import { CONTACT_THRESHOLD, ENSEMBLE_COUNT, fieldValue, frameIndex, FRAMES_PER_HOUR, SIM_HOURS } from './lib/sim';
import { cellIndex } from './lib/fieldGrid';
import type { SimFrame, SimResult } from './lib/sim';
import { STEPS_PER_HOUR } from './lib/rwpt';
import { particleAt } from './lib/trajectory';
import type { MassBalance } from './lib/trajectory';
import { Popover } from './Popover';

export const fmt = (value: number, digits = 1) => value.toLocaleString('es-MX', { maximumFractionDigits: digits });
export const timeLabel = (hour: number | null) => hour === null ? '—' : 'T+' + fmt(hour) + ' h';
export function clockLabel(hour: number) {
  const minutes = Math.round(hour * 60);
  return 'T+' + Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + String(minutes % 60).padStart(2, '0') + ' min' : '');
}

export function responseRecommendation(receiver: Receiver | undefined, eta: number | null, prob: number, stranded: number) {
  const place = receiver?.name ?? 'el sector seleccionado';
  if (stranded > 0) return 'Priorizar la verificación en campo y delimitar la zona con hidrocarburo acumulado en ' + place + '.';
  if (eta === null && prob < 8) return 'Mantener vigilancia y verificar las condiciones locales antes de movilizar recursos.';
  const margin = eta === null ? '' : ' antes de ' + timeLabel(Math.max(0, eta - 3));
  if (receiver?.kind === 'toma') return 'Coordinar la verificación de la toma y evaluar medidas de protección' + margin + '.';
  if (receiver?.kind === 'hospital') return 'Verificar el acceso y los servicios esenciales' + margin + '.';
  return 'Verificar el frente en ' + place + ' y evaluar puntos de contención' + margin + '.';
}

export function concentrationAt(result: SimResult, cell: number, hour: number) {
  if (cell < 0) return 0;
  const index = frameIndex(hour);
  const frame = result.frames[index], next = result.frames[index + 1];
  const current = fieldValue(frame.conc, cell);
  if (!next) return current;
  const fraction = Math.max(0, Math.min(1, (hour - frame.hour) / (next.hour - frame.hour)));
  return current + (fieldValue(next.conc, cell) - current) * fraction;
}

export function readPoint(result: SimResult, selection: NonNullable<Selection>, hour: number) {
  const receiverIndex = selection.kind === 'receiver' ? RECEIVERS.findIndex((site) => site.id === selection.id) : -1;
  const receiver: Receiver | undefined = RECEIVERS[receiverIndex];
  const point = selection.kind === 'cell' ? selection.point : receiver;
  if (!point) return null;

  const cell = cellIndex(point, result.gridOrigin);
  const stat = result.receivers[receiverIndex];
  const series = stat?.series ?? result.frames.map((frame) => cell < 0 ? 0 : fieldValue(frame.conc, cell));
  const first = series.findIndex((value) => value >= CONTACT_THRESHOLD);
  const index = frameIndex(hour);
  const fraction = Math.max(0, Math.min(1, hour * FRAMES_PER_HOUR - index));
  const current = stat ? series[index] + ((series[index + 1] ?? series[index]) - series[index]) * fraction : concentrationAt(result, cell, hour);
  let stranded = 0;
  if (!receiver || receiver.coast || result.surface === 'land') {
    for (let i = 0; i < result.trajectories.count; i++) {
      if (result.trajectories.strandedHours[i] > hour) continue;
      const particle = particleAt(result.trajectories, i, hour);
      if (particle && haversineKm(point, particle) < (receiver?.radiusKm ?? .7)) stranded += particle.tons;
    }
  }
  return {
    name: receiver?.name ?? 'Punto de la pluma',
    kind: receiver ? RECEIVER_KIND_STYLE[receiver.kind].label : 'Celda del modelo',
    receiver, point, series, stranded, current,
    eta: stat ? stat.etaH : first < 0 ? null : first / FRAMES_PER_HOUR,
    probability: stat?.contactProb ?? (cell >= 0 ? 100 * result.cellContact[cell] : 0),
  };
}

type Reading = NonNullable<ReturnType<typeof readPoint>>;

export function PointCard({ reading, onClose, onSeries }: { reading: Reading; onClose: () => void; onSeries: () => void }) {
  return <section className="point-card" aria-label="Inspector del punto">
    <div className="popover-heading">
      <div><p className="eyebrow">{reading.kind}</p><h2>{reading.name}</h2></div>
      <button type="button" className="icon-button" aria-label="Cerrar inspector" onClick={onClose}><X size={17} /></button>
    </div>
    <dl className="point-readings">
      <div><dt>Concentración</dt><dd>{fmtConc(reading.current)} <small>g/m²</small></dd></div>
      <div><dt>Llegada</dt><dd>{timeLabel(reading.eta)}</dd></div>
      <div><dt>Probabilidad</dt><dd>{fmt(reading.probability, 0)} %</dd></div>
    </dl>
    <button type="button" className="control-button point-series" onClick={onSeries}><ChartNoAxesCombined size={17} />Ver serie temporal</button>
  </section>;
}

function Chart({ reading, hour }: { reading: Reading; hour: number }) {
  const max = Math.max(.1, ...reading.series);
  const x = (time: number) => 56 + time / SIM_HOURS * 504;
  const y = (value: number) => 118 - value / max * 92;
  const line = reading.series.map((value, i) => x(i / FRAMES_PER_HOUR).toFixed(2) + ',' + y(value).toFixed(2)).join(' ');
  return <svg className="concentration-chart" viewBox="0 0 574 151" role="img" aria-label={'Serie de concentración de ' + reading.name}>
    <title>Concentración local en gramos por metro cuadrado</title>
    {[0, .5, 1].map((ratio) => <g key={ratio}>
      <line x1="56" x2="560" y1={y(max * ratio)} y2={y(max * ratio)} stroke="var(--chart-grid)" strokeDasharray="3 4" />
      <text x="47" y={y(max * ratio) + 4} textAnchor="end">{fmt(max * ratio, 2)}</text>
    </g>)}
    <polygon points={'56,118 ' + line + ' 560,118'} fill="var(--chart-fill)" fillOpacity=".2" />
    <polyline points={line} fill="none" stroke="var(--chart-signal)" strokeWidth="2" strokeLinejoin="round" />
    <line x1={x(hour)} x2={x(hour)} y1="20" y2="120" stroke="var(--chart-cursor)" strokeDasharray="4 4" />
    <circle cx={x(hour)} cy={y(reading.current)} r="4" fill="var(--chart-signal)" />
    {[0, 24, 48, 72, 96].map((tick) => <text key={tick} x={x(tick)} y="140" textAnchor="middle">T+{tick}</text>)}
  </svg>;
}

interface TimelineProps {
  hour: number; playing: boolean; speed: number; result?: SimResult; frame?: SimFrame; balance?: MassBalance; density: number;
  resultsOpen: boolean; seriesTarget: Selection;
  onPlay: () => void; onRestart: () => void; onChange: (hour: number) => void; onSpeed: (speed: number) => void;
  onToggleResults: () => void; onCloseResults: () => void; onSeries: (target: Selection) => void;
}

function Metrics({ hour, result, frame, className = '' }: { hour: number; result?: SimResult; frame?: SimFrame; className?: string }) {
  const impact = result?.firstImpact;
  const minutes = Math.round(hour * 60);
  return <dl className={'key-metrics ' + className} aria-label="Métricas clave">
    <div className="metric metric-time"><dt>Tiempo</dt><dd title={clockLabel(hour)}>T+{Math.floor(minutes / 60)} <small>h</small></dd>
      {minutes % 60 > 0 && <p className="metric-note mono">{String(minutes % 60).padStart(2, '0')} min</p>}</div>
    <div className="metric metric-area"><dt>Área afectada</dt><dd>{frame ? fmt(frame.areaKm2, 1) : '—'} <small>km²</small></dd></div>
    <div className="metric metric-impact"><dt>1er impacto en costa</dt>
      <dd>{impact ? timeLabel(impact.hour) : result ? 'Sin impacto' : '—'}</dd>
      {impact && <p className="metric-note" title={impact.name}>{impact.name}</p>}
    </div>
  </dl>;
}

function ResultsContent(props: TimelineProps) {
  const { result, seriesTarget, hour, balance, density, onSeries, onCloseResults } = props;
  const reading = result && seriesTarget ? readPoint(result, seriesTarget, hour) : null;
  const seriesRef = useRef<HTMLElement>(null);
  useEffect(() => { if (seriesTarget) seriesRef.current?.focus({ preventScroll: true }); }, [seriesTarget]);
  const risks = result ? RECEIVERS.map((site, index) => ({ site, ...result.receivers[index] }))
    .filter((item) => item.etaH !== null || item.contactProb > 0)
    .sort((a, b) => (a.etaH ?? Infinity) - (b.etaH ?? Infinity) || b.contactProb - a.contactProb) : [];

  return <>
    <div className="popover-heading results-heading"><div><p className="eyebrow">Simulación · {clockLabel(hour)}</p><h2>Resultados</h2></div>
      <button type="button" className="icon-button" aria-label="Cerrar resultados" onClick={onCloseResults}><X size={18} /></button>
    </div>
    <Metrics {...props} className="results-compact-metrics" />
    <div className="results-body">
      <section className="result-block">
        <h3><Droplets size={17} />Balance de masa</h3>
        {balance ? <dl className="mass-list">
          <div><dt>Flotante</dt><dd>{fmtTons(balance.floatingTons)}</dd></div>
          <div><dt>{result?.surface === 'land' ? 'En tierra' : 'Varada'}</dt><dd>{fmtTons(balance.beachedTons)}</dd></div>
          <div><dt>Volumen acumulado</dt><dd>{fmt(balance.beachedTons * 1000 / density)} m³</dd></div>
          <div><dt>Evaporada</dt><dd>{fmtTons(balance.evaporatedTons)}</dd></div>
          {balance.pendingTons > .005 && <div><dt>Pendiente</dt><dd>{fmtTons(balance.pendingTons)}</dd></div>}
        </dl> : <p className="muted-text">Esperando resultados del cálculo.</p>}
      </section>
      <section className="result-block">
        <h3><Activity size={17} />Receptores en riesgo <span className="result-count">{risks.length}</span></h3>
        {risks.length ? <div className="risk-list">
          {risks.map(({ site, etaH, contactProb }) => <button type="button" key={site.id} className="risk-row"
            aria-pressed={seriesTarget?.kind === 'receiver' && seriesTarget.id === site.id}
            onClick={() => onSeries({ kind: 'receiver', id: site.id })}>
            <i className={'risk-symbol ' + site.kind} /><span>{site.name}</span>
            <span className="mono">{timeLabel(etaH)}<small>{fmt(contactProb, 0)} %</small></span><ChevronRight size={15} />
          </button>)}
        </div> : <p className="muted-text">Sin contacto previsto en los receptores.</p>}
      </section>
    </div>
    {reading && <section ref={seriesRef} tabIndex={-1} className="result-block series-block" aria-label="Serie temporal">
      <h3><ChartNoAxesCombined size={17} />Serie temporal · {reading.name}</h3>
      <p className="muted-text">{fmtConc(reading.current)} g/m² a {clockLabel(hour)} · {fmtTons(reading.stranded)} acumuladas</p>
      <Chart reading={reading} hour={hour} />
    </section>}
    <p className="results-footnote muted-text">Ensamble de {ENSEMBLE_COUNT} trayectorias · Horizonte de {SIM_HOURS} h</p>
  </>;
}

export function AnalysisBar(props: TimelineProps) {
  const { hour, playing, speed, result, onPlay, onRestart, onChange, onSpeed, resultsOpen } = props;
  const eta = result?.firstImpact?.hour;
  const disabled = !result;
  return <footer className="analysis-bar" aria-label="Reproducir e interpretar">
    <div className="transport" role="group" aria-label="Controles de reproducción">
      <button className="icon-button play-button" type="button" aria-label={playing ? 'Pausar' : 'Reproducir'} title={playing ? 'Pausar' : 'Reproducir'}
        onClick={onPlay} disabled={disabled}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
      <button className="icon-button" type="button" aria-label="Reiniciar línea de tiempo" title="Reiniciar" onClick={onRestart} disabled={disabled}>
        <RotateCcw size={17} />
      </button>
      <select className="field-select speed-select" aria-label="Velocidad de reproducción" value={speed} onChange={(e) => onSpeed(Number(e.target.value))}>
        {[1, 2, 4].map((value) => <option key={value} value={value}>{value}×</option>)}
      </select>
    </div>
    <div className="timeline" aria-label="Línea de tiempo">
      <div className="timeline-inner">
        <div className="timeline-track" style={{ '--progress': (hour / SIM_HOURS * 100) + '%' } as React.CSSProperties}>
          <input aria-label="Hora de simulación" aria-valuetext={clockLabel(hour)} type="range" min={0} max={SIM_HOURS * STEPS_PER_HOUR} step={1}
            value={Math.round(hour * STEPS_PER_HOUR)} onChange={(e) => onChange(e.target.valueAsNumber / STEPS_PER_HOUR)} disabled={disabled} />
          {eta !== undefined && <button type="button" className="event-marker" style={{ left: (eta / SIM_HOURS * 100) + '%' }}
            aria-label={'Ir al primer impacto, ' + timeLabel(eta)} title={'Primer impacto · ' + timeLabel(eta)} onClick={() => onChange(eta)}>
            <span aria-hidden="true" />
          </button>}
        </div>
        <div className="time-ticks" aria-hidden="true">
          {Array.from({ length: 9 }, (_, i) => <span key={i} className="tick" style={{ left: i * 12.5 + '%' }}>
            <span className="tick-label">T+{i * 12}</span>
          </span>)}
        </div>
      </div>
    </div>
    <Metrics {...props} className="bar-metrics" />
    <Popover id="panel-resultados" label="Resultados" className="results-popover" icon={<Gauge size={17} />}
      open={resultsOpen} onToggle={props.onToggleResults} onClose={props.onCloseResults} triggerClassName="results-trigger"
      keepOpenWithin=".analysis-bar">
      <ResultsContent {...props} />
    </Popover>
  </footer>;
}

export function Legend({ onLand }: { onLand: boolean }) {
  const [open, setOpen] = useState(true);
  const gradient = 'linear-gradient(to right, ' + Array.from({ length: 12 }, (_, index) => magma(.15 + index / 11 * .85)).join(',') + ')';
  return <div className="map-legend">
    <button type="button" className="legend-trigger" aria-controls="map-legend-values" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span>Concentración</span>{open ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
    </button>
    {open && <div id="map-legend-values" className="legend-values">
      <div className="legend-gradient" style={{ background: gradient }} />
      <div className="legend-ticks mono"><span>0.1</span><span>1</span><span>10</span><span>100</span></div>
      <p className="legend-unit">g/m² · escala log</p>
      <div className="legend-keys">
        <span><i className="key-line dashed" />P ≥ 10 %</span><span><i className="key-line" />P ≥ 50 %</span>
        <span><i className="key-dot" />En deriva</span><span><i className="key-ring" />{onLand ? 'En tierra' : 'Varadas'}</span>
      </div>
    </div>}
  </div>;
}

