import { useEffect, useRef } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import { fmt, responseRecommendation, timeLabel } from './DashboardPanels';
import { fmtTons } from './lib/colormap';
import { RECEIVERS } from './lib/geo';
import { MODE_LABELS, SCENARIO_NAMES } from './lib/scenario';
import { configAt, ENSEMBLE_COUNT, M3_PER_BARREL, OILS } from './lib/sim';
import type { ForcingChange, SimConfig, SimFrame, SimResult } from './lib/sim';
import { environmentAt } from './lib/hydrodynamics';

const reportCss = `
body{margin:0;background:white;color:#142136;font:15px/1.55 system-ui,sans-serif}
article{max-width:800px;margin:auto;padding:36px}
h1,h2,h3{line-height:1.2} h2{font-size:20px;margin-top:28px} p{margin:8px 0 14px}
table{width:100%;border-collapse:collapse;margin:12px 0 20px}
td,th{border-bottom:1px solid #ccd4df;text-align:left;padding:9px 5px}
dt,dd{display:inline;margin:0} dt{font-weight:600;margin-right:9px} dl div{margin-bottom:4px}
small{color:#465369} @page{margin:15mm} @media print{article{max-width:none;padding:0} a{color:inherit}}
`;

interface Props {
  config: SimConfig; changes: ForcingChange[]; result: SimResult; frame: SimFrame; onClose: () => void;
}

export default function Report({ config, changes, result, frame, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const risks = RECEIVERS.map((site, i) => ({ site, i, ...result.receivers[i] }))
    .filter((stat) => stat.etaH !== null || stat.contactProb > 0)
    .sort((a, b) => (a.etaH ?? Infinity) - (b.etaH ?? Infinity) || b.contactProb - a.contactProb);
  const first = result.firstImpact;
  const top = risks[0];
  const forcing = configAt(config, changes, frame.hour);
  const tide = environmentAt(forcing, frame.hour).tideAt(config.origin);

  function download() {
    const report = contentRef.current;
    if (!report) return;
    const html = '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>HidroTrack · Reporte ejecutivo</title><style>' + reportCss + '</style>' + report.outerHTML + '</html>';
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'HidroTrack-reporte-' + config.mode + '-T' + frame.hour + '.html';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  return <dialog className="report-dialog" ref={dialogRef} aria-labelledby="report-title" onCancel={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="report-shell">
      <header><FileText size={19} /><h2 id="report-title">Reporte ejecutivo</h2><button className="panel-icon" onClick={onClose} title="Cerrar reporte" aria-label="Cerrar reporte"><X size={20} /></button></header>
      <article ref={contentRef} className="report-content">
        <small>HidroTrack / {MODE_LABELS[config.mode]}</small>
        <h1>{SCENARIO_NAMES[config.mode]}</h1>
        <p>Instantánea de {timeLabel(frame.hour)} · Horizonte de {timeLabel(96)}</p>
        <h2>Resumen de impacto</h2>
        <dl>
          <div><dt>Primer impacto</dt><dd>{first ? first.name + ' · ' + timeLabel(first.hour) : 'Sin contacto costero en 96 h'}</dd></div>
          <div><dt>Área afectada</dt><dd>{fmt(frame.areaKm2, 2)} km² (≥ 0.1 g/m²)</dd></div>
          <div><dt>{result.surface === 'land' ? 'Hidrocarburo depositado en tierra' : 'Hidrocarburo varado'}</dt>
            <dd>{fmtTons(frame.beachedTons)} · {fmt(frame.beachedTons * 1000 / OILS[config.oil].density)} m³</dd></div>
          <div><dt>Flotante / evaporado</dt><dd>{fmtTons(frame.floatingTons)} / {fmtTons(frame.evaporatedTons)}</dd></div>
          {frame.pendingTons > 0.005 && <div><dt>Pendiente de liberar</dt><dd>{fmtTons(frame.pendingTons)}</dd></div>}
        </dl>
        <h2>Condiciones de origen</h2>
        <dl>
          <div><dt>Coordenadas WGS 84</dt><dd>{config.origin.lat.toFixed(5)}, {config.origin.lon.toFixed(5)}</dd></div>
          <div><dt>Producto</dt><dd>{OILS[config.oil].name} · {fmt(config.volumeBbl)} bbl / {fmt(config.volumeBbl * M3_PER_BARREL)} m³</dd></div>
          <div><dt>Liberación</dt><dd>{config.spillType === 'continua' ? 'Continua (24 h)' : 'Instantánea'} · {fmtTons(result.totalTons)}</dd></div>
          <div><dt>Forzantes a la hora del reporte</dt><dd>{forcing.forecast ? 'Open-Meteo · serie horaria' : 'Manuales'}
            {changes.length > 0 && ' · actualizados después de ' + changes.map((item) => timeLabel(item.afterHour)).join(', ')}</dd></div>
          {config.mode === 'marino' && <div><dt>Marea en el origen</dt><dd>{tide.phase}
            {tide.heightM !== null && ' · ' + fmt(tide.heightM, 2) + ' m'}</dd></div>}
          {!forcing.forecast && forcing.waves && <div><dt>Oleaje de archivo</dt><dd>{forcing.waves.archive.cycle}
            {' · ' + forcing.waves.archive.filename + ' · período estimado ' + fmt(forcing.waves.periodS) + ' s'}</dd></div>}
        </dl>
        <h2>Receptores críticos</h2>
        {risks.length > 0 ? <table><thead><tr><th>Receptor</th><th>ETA</th><th>Contacto</th><th>Pico g/m²</th><th>Acumulado</th></tr></thead>
          <tbody>{risks.map((item) => <tr key={item.site.id}><td>{item.site.name}</td><td>{timeLabel(item.etaH)}</td>
            <td>{fmt(item.contactProb, 0)}%</td><td>{fmt(item.peakConc, 2)}</td><td>{fmtTons(frame.receiverMass[item.i])}</td></tr>)}</tbody>
        </table> : <p>Sin contacto previsto en los receptores del escenario.</p>}
        <h2>Acción sugerida</h2>
        <p>{responseRecommendation(top?.site, top?.etaH ?? first?.hour ?? null, top?.contactProb ?? 0, frame.beachedTons)}</p>
        <small>Simulación exploratoria. La probabilidad corresponde a la frecuencia de contacto de un ensamble de {ENSEMBLE_COUNT} trayectorias. Cartografía GSHHG, © OpenStreetMap y GMRT. Verificar las condiciones en campo antes de tomar decisiones operativas.</small>
      </article>
      <footer><button type="button" className="secondary-button" onClick={() => window.print()}><Printer size={16} />Imprimir / PDF</button>
        <button type="button" className="primary-button" onClick={download}><Download size={16} />Descargar HTML</button></footer>
    </div>
  </dialog>;
}

