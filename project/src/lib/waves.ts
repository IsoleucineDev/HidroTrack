import type { Pt } from './geo';
import type { Vector } from './rwpt';

export interface WaveArchive {
  filename: string;
  cycle: string;
  lon0: number;
  lat0: number;
  dx: number;
  dy: number;
  width: number;
  height: number;
  hours: number[];
  samples: Float32Array;
}

export interface WaveConfig {
  archive: WaveArchive;
  from: boolean;
  periodS: number;
  offsetHours: number;
}

export interface WaveSample extends Vector {
  heightM: number;
  directionStrength: number;
}

export function parseWaveArchive(text: string, filename: string): WaveArchive {
  const lines = text.trim().split(/\r?\n/);
  if (lines.shift()?.trim().toLowerCase() !== 'lon;lat;dirolavto;alturaolavto') {
    throw new Error('El archivo requiere las columnas LON, LAT, dirolavto y alturaolavto.');
  }

  const blocks: { hour: number; rows: [number, number, number, number][] }[] = [];
  let cycle = '';
  let block: typeof blocks[number] | undefined;
  for (const line of lines) {
    if (!line.trim()) continue;
    const header = /^(\d{2}[A-Z]{3}\d{4})\s+(\d{2})\s+(\d+(?:\.\d+)?)\s*$/i.exec(line);
    if (header) {
      const stamp = header[1].toUpperCase() + ' ' + header[2] + ':00';
      const hour = Number(header[3]);
      if (cycle && cycle !== stamp) throw new Error('El archivo debe contener un solo ciclo de oleaje.');
      if (block && hour <= block.hour) throw new Error('Las horas de oleaje deben estar en orden creciente.');
      cycle = stamp;
      block = { hour, rows: [] };
      blocks.push(block);
      continue;
    }
    const fields = line.split(';');
    if (!block || fields.length !== 4 || fields.some((value) => !value.trim())) {
      throw new Error('Formato de fila de oleaje inválido.');
    }
    const [lon, lat, direction, height] = fields.map(Number);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new Error('El archivo contiene coordenadas inválidas.');
    }
    block.rows.push([lon, lat, direction, height]);
  }

  if (blocks.length < 2 || blocks[blocks.length - 1].hour - blocks[0].hour < 96) {
    throw new Error('El archivo debe cubrir por lo menos 96 horas.');
  }
  const lon = [...new Set(blocks[0].rows.map((row) => row[0]))].sort((a, b) => a - b);
  const lat = [...new Set(blocks[0].rows.map((row) => row[1]))].sort((a, b) => a - b);
  const width = lon.length;
  const height = lat.length;
  const dx = lon[1] - lon[0], dy = lat[1] - lat[0];
  if (width < 2 || height < 2 ||
      lon.some((x, i) => Math.abs(x - lon[0] - dx * i) > 1e-6) ||
      lat.some((y, i) => Math.abs(y - lat[0] - dy * i) > 1e-6)) {
    throw new Error('Las coordenadas de oleaje deben formar una cuadrícula regular.');
  }
  const count = width * height;
  const samples = new Float32Array(blocks.length * count * 3);
  samples.fill(NaN);
  let valid = 0;
  blocks.forEach(({ rows }, k) => {
    const seen = new Uint8Array(count);
    if (rows.length !== count) throw new Error('La cuadrícula de oleaje está incompleta.');
    for (const [x, y, direction, waveHeight] of rows) {
      const i = Math.round((x - lon[0]) / dx), j = Math.round((y - lat[0]) / dy);
      if (i < 0 || i >= width || j < 0 || j >= height || Math.abs(x - lon[i]) > 1e-6 ||
          Math.abs(y - lat[j]) > 1e-6 || seen[j * width + i]) {
        throw new Error('La cuadrícula de oleaje cambia entre horas o repite una coordenada.');
      }
      seen[j * width + i] = 1;
      if (!(direction >= 0 && direction <= 360 && waveHeight >= 0 && waveHeight <= 40)) continue;
      const position = (k * count + j * width + i) * 3;
      const rad = direction * Math.PI / 180;
      samples[position] = Math.sin(rad);
      samples[position + 1] = Math.cos(rad);
      samples[position + 2] = waveHeight;
      valid++;
    }
  });
  if (!valid) throw new Error('El archivo de oleaje solo contiene valores faltantes.');
  return { filename, cycle, lon0: lon[0], lat0: lat[0], dx, dy, width, height, hours: blocks.map((item) => item.hour), samples };
}

export function waveSampler(config: WaveConfig, hour: number): (point: Pt) => WaveSample | null {
  const { archive, from, offsetHours } = config;
  const { width, height, hours, samples, dx, dy, lat0, lon0 } = archive;
  const t = hour + offsetHours;
  if (t < hours[0] || t > hours[hours.length - 1]) return () => null;
  const upper = hours.findIndex((value) => value >= t);
  const lower = Math.max(0, upper - 1);
  const mix = hours[upper] === hours[lower] ? 0 : (t - hours[lower]) / (hours[upper] - hours[lower]);
  const stride = width * height * 3;
  const sign = from ? -1 : 1;
  return ({ lat, lon }) => {
    const gx = (lon - lon0) / dx, gy = (lat - lat0) / dy;
    if (gx < -1e-7 || gy < -1e-7 || gx > width - 1 + 1e-7 || gy > height - 1 + 1e-7) return null;
    const x = Math.max(0, Math.min(width - 1, gx)), y = Math.max(0, Math.min(height - 1, gy));
    const col = Math.min(width - 1, Math.floor(x)), row = Math.min(height - 1, Math.floor(y));
    const tx = x - col, ty = y - row;
    let east = 0, north = 0, heightM = 0, total = 0;
    for (let frame = 0; frame < 2; frame++) {
      const temporal = frame ? mix : 1 - mix;
      if (!temporal) continue;
      const base = (frame ? upper : lower) * stride;
      for (let iy = 0; iy < 2 && row + iy < height; iy++) {
        for (let ix = 0; ix < 2 && col + ix < width; ix++) {
          const weight = (ix ? tx : 1 - tx) * (iy ? ty : 1 - ty) * temporal;
          const i = base + ((row + iy) * width + col + ix) * 3;
          const h = samples[i + 2];
          if (!weight || !Number.isFinite(h)) continue;
          east += samples[i] * weight;
          north += samples[i + 1] * weight;
          heightM += h * weight;
          total += weight;
        }
      }
    }
    if (total < 0.15) return null;
    return { east: sign * east / total, north: sign * north / total, heightM: heightM / total,
      directionStrength: Math.hypot(east, north) / total };
  };
}

export function waveStokes(sample: WaveSample, periodS: number): Vector {
  // Narrow-band, deep-water first approximation given significant height Hs and an assumed period.
  const scale = Math.PI ** 3 * sample.heightM ** 2 / (9.80665 * periodS ** 3);
  return { east: scale * sample.east, north: scale * sample.north };
}

