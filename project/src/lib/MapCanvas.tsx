import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { Crosshair, LocateFixed, Minus, Plus, Route } from 'lucide-react';
import { useDismiss } from '../Popover';
import type { Theme } from '../theme';
import {
  CENTER, DEG_LON_PER_PX, KM_PER_DEG_LON, LAND, PIPELINES, PLATFORMS, RECEIVERS,
  RECEIVER_KIND_STYLE, inRegion, isLand, latLonToPx,
} from './geo';
import type { Pt, Receiver } from './geo';
import { DRAINS } from './urban';
import urbanUrl from './data/urban.json?url';
import rivers from './data/rivers.json';
import bathymetry from './data/bathymetry.json';
import { concToT, magmaRgb } from './colormap';
import { CONTACT_THRESHOLD } from './sim';
import { CELL_HEIGHT_PX, CELL_WIDTH_PX, GRID_H, GRID_W } from './fieldGrid';
import { environmentAt, forcingAt } from './hydrodynamics';
import { towardBearing } from './rwpt';
import { particleAt } from './trajectory';
import type { Particle, Trajectories } from './trajectory';
import { prepareTrails, traceCloud, traceParticles } from './trajectoryOverlay';
import { lightReceivers, mapPalettes } from './mapPalette';
import type { MapPalette } from './mapPalette';
import type { Mode, ReleaseSurface, SimConfig, SimFrame, SparseField } from './sim';
import { MAX_ZOOM, REGION_FRAME, REGIONAL_VIEWS, mapScreen, regionalCamera, screenPoint, zoomLimit } from './regionCamera';
import type { Camera, Screen } from './regionCamera';

export interface LayerToggles {
  isopletas: boolean;
  particulas: boolean;
  probabilidad: boolean;
  vectores: boolean;
  receptores: boolean;
  ductos: boolean;
  isobata: boolean;
  hidrografia: boolean;
  drenaje: boolean;
  vias: boolean;
}

export type Selection = { kind: 'receiver'; id: string } | { kind: 'cell'; point: Pt } | null;

interface Props {
  origin: Pt;
  draft: Pt | null;
  forcing: SimConfig;
  mode: Mode;
  frame: SimFrame | undefined;
  gridOrigin: Pt | undefined;
  surface: ReleaseSurface | undefined;
  nextFrame: SimFrame | undefined;
  trajectories: Trajectories | undefined;
  previewParticles: Particle[] | undefined;
  hour: number;
  layers: LayerToggles;
  theme: Theme;
  showTrails: boolean;
  onToggleTrails: () => void;
  selection: Selection;
  picking: boolean;
  launching: boolean;
  onMapClick: (p: Pt) => void;
  onClosePoint: () => void;
  pointPopover: ReactNode;
  legend: ReactNode;
  onSelectReceiver: (id: string) => void;
}

interface Hit { id: string; x: number; y: number; label?: [number, number, number, number] }

const MONO = 'ui-monospace, Consolas, monospace';
const toPoints = (line: number[][]) => line.map(([lat, lon]) => ({ lat, lon }));
const path = (coords: Pt[], shape = new Path2D(), close = false) => {
  coords.forEach((point, index) => {
    const [x, y] = latLonToPx(point);
    if (index === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  if (close) shape.closePath();
  return shape;
};

const world = new Path2D();
world.rect(-6300, -6300, 14000, 14000);
const earth = new Path2D();
for (const area of LAND) path(area.points, earth, true);
world.addPath(earth);
const landPaths = LAND.map((area) => ({ path: path(area.points, new Path2D(), true), water: area.water }));
const riverPaths = rivers.reduce((shape, line) => path(toPoints(line), shape), new Path2D());
const drainPaths = DRAINS.reduce((shape, line) => path(line.points, shape), new Path2D());
const bathyLines = bathymetry.map(toPoints);
const bathyPath = bathyLines.reduce((shape, line) => path(line, shape), new Path2D());
const drainMask = new Path2D();
for (const { points } of DRAINS) {
  points.slice(1).forEach((point, i) => {
    const [ax, ay] = latLonToPx(points[i]), [bx, by] = latLonToPx(point);
    const length = Math.hypot(bx - ax, by - ay);
    if (!length) return;
    const dx = (ay - by) * 2.2 / length, dy = (bx - ax) * 2.2 / length;
    drainMask.moveTo(ax + dx, ay + dy);
    drainMask.lineTo(bx + dx, by + dy);
    drainMask.lineTo(bx - dx, by - dy);
    drainMask.lineTo(ax - dx, ay - dy);
    drainMask.closePath();
  });
}

async function loadUrbanContext() {
  const response = await fetch(urbanUrl);
  if (!response.ok) throw new Error('No se pudo cargar la cartografía de calles y edificios.');
  const data: { roads: number[][][]; water: number[][][]; buildings: { points: number[][]; floors: number }[] } = await response.json();
  const roads = data.roads.reduce((shape, line) => path(toPoints(line), shape), new Path2D());
  const waterways = data.water.reduce((shape, line) => path(toPoints(line), shape), new Path2D());
  const buildings = data.buildings.map((building) => path(toPoints(building.points), new Path2D(), true));
  return { roads, waterways, buildings };
}

type UrbanContext = Awaited<ReturnType<typeof loadUrbanContext>>;

const CAMPECHE_CITY = { lat: 19.845, lon: -90.5397 };
const REGION_LABELS = [
  { point: CAMPECHE_CITY, name: 'CAMPECHE', type: 'city' },
  { point: { lat: 19.356, lon: -90.7228 }, name: 'CHAMPOTÓN', type: 'city' },
  { point: { lat: 19.255, lon: -92.30 }, name: 'SONDA DE CAMPECHE', type: 'water' },
  { point: { lat: 18.925, lon: -91.945 }, name: 'GOLFO DE MÉXICO', type: 'water' },
  { point: { lat: 18.588, lon: -91.725 }, name: 'LAGUNA DE TÉRMINOS', type: 'water' },
  { point: { lat: 18.549, lon: -92.035 }, name: 'PENÍNSULA DE ATASTA', type: 'land' },
  { point: { lat: 18.407, lon: -91.78 }, name: 'PALIZADA', type: 'land' },
  { point: { lat: 18.697, lon: -91.707 }, name: 'ISLA DEL CARMEN', type: 'land' },
];

function baseCamera(mode: Mode): Camera {
  return mode === 'marino' ? regionalCamera('laguna') : { center: { lat: 18.655, lon: -91.826 }, zoom: 17 };
}

function project(screen: Screen, point: Pt): [number, number] {
  const [x, y] = latLonToPx(point);
  return [screen.left + x * screen.sx, screen.top + y * screen.sy];
}

function within(screen: Screen, x: number, y: number, pad = 16): boolean {
  return x >= -pad && x <= screen.width + pad && y >= -pad && y <= screen.height + pad;
}

function traceRegion(ctx: CanvasRenderingContext2D, screen: Screen) {
  ctx.beginPath();
  ctx.rect(
    screen.left + REGION_FRAME.left * screen.sx, screen.top + REGION_FRAME.top * screen.sy,
    REGION_FRAME.width * screen.sx, REGION_FRAME.height * screen.sy,
  );
}

function haloText(ctx: CanvasRenderingContext2D, palette: MapPalette, text: string, x: number, y: number) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = palette.water;
  ctx.lineWidth = 6;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawGrid(ctx: CanvasRenderingContext2D, screen: Screen, zoom: number, palette: MapPalette) {
  const a = screenPoint(screen, 0, 0), b = screenPoint(screen, screen.width, screen.height);
  const spacing = zoom > 14 ? 0.01 : zoom > 6 ? 0.025 : zoom > 2 ? 0.1 : 0.25;
  const digits = zoom > 6 ? 3 : 2;
  ctx.font = '12px ' + MONO;
  ctx.fillStyle = palette.coordinate;
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = Math.ceil(b.lat / spacing); i <= Math.floor(a.lat / spacing); i++) {
    const lat = i * spacing;
    const [, y] = project(screen, { lat, lon: CENTER.lon });
    ctx.moveTo(0, y); ctx.lineTo(screen.width, y);
    if (y > 118 && y < screen.height - 45) haloText(ctx, palette, lat.toFixed(digits) + '°N', 12, y - 5);
  }
  for (let i = Math.ceil(a.lon / spacing); i <= Math.floor(b.lon / spacing); i++) {
    const lon = i * spacing;
    const [x] = project(screen, { lat: CENTER.lat, lon });
    ctx.moveTo(x, 0); ctx.lineTo(x, screen.height);
    if (screen.width > 535) haloText(ctx, palette, Math.abs(lon).toFixed(digits) + '°O', x + 4, screen.height - 54);
  }
  ctx.stroke();
}

function drawTerrain(ctx: CanvasRenderingContext2D, stroke: number, props: Props, zoom: number, urban: UrbanContext | undefined, palette: MapPalette) {
  for (const area of landPaths) {
    ctx.fillStyle = area.water ? palette.water : palette.land;
    ctx.fill(area.path);
    ctx.strokeStyle = palette.coast;
    ctx.lineWidth = stroke;
    ctx.stroke(area.path);
  }
  const layers = props.layers;
  if (layers.isobata) {
    ctx.setLineDash([3 * stroke, 6 * stroke]);
    ctx.strokeStyle = palette.bathymetry;
    ctx.stroke(bathyPath);
    ctx.setLineDash([]);
  }

  if (layers.hidrografia) {
    ctx.strokeStyle = palette.waterway;
    ctx.lineWidth = stroke;
    ctx.stroke(riverPaths);
    if (urban && props.mode === 'urbano') ctx.stroke(urban.waterways);
  }
  if (props.mode !== 'urbano') return;
  if (layers.vias && urban) {
    ctx.strokeStyle = palette.road;
    ctx.lineWidth = stroke * (zoom >= 3 ? 1.15 : 0.65);
    ctx.stroke(urban.roads);
  }
  if (urban && zoom > 3) {
    ctx.fillStyle = palette.building;
    for (const building of urban.buildings) ctx.fill(building);
  }

  if (layers.drenaje) {
    ctx.strokeStyle = palette.drain;
    ctx.setLineDash([4 * stroke, 3 * stroke]);
    ctx.lineWidth = 1.8 * stroke;
    ctx.stroke(drainPaths);
    ctx.setLineDash([]);
    ctx.strokeStyle = palette.drainEnd;
    for (const drain of DRAINS) {
      if (!drain.blocked) continue;
      const [x, y] = latLonToPx(drain.points[drain.points.length - 1]);
      ctx.strokeRect(x - 3 * stroke, y - 3 * stroke, 6 * stroke, 6 * stroke);
    }
  }
}

function drawInfrastructure(ctx: CanvasRenderingContext2D, screen: Screen, palette: MapPalette) {
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = palette.pipeline;
  for (const pipe of PIPELINES) {
    ctx.beginPath();
    pipe.pts.forEach((point, i) => {
      const [x, y] = project(screen, point);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const platform of PLATFORMS) {
    const [x, y] = project(screen, platform);
    if (!within(screen, x, y)) continue;
    ctx.strokeStyle = palette.platform;
    ctx.strokeRect(x - 3, y - 3, 6, 6);

  }
}

function drawPlatformLabels(ctx: CanvasRenderingContext2D, screen: Screen, palette: MapPalette) {
  ctx.font = '12px ' + MONO;
  ctx.fillStyle = palette.secondaryLabel;
  for (const platform of PLATFORMS) {
    const [x, y] = project(screen, platform);
    if (within(screen, x, y)) haloText(ctx, palette, platform.name, x + 8, y + 4);
  }
}

function drawLabels(ctx: CanvasRenderingContext2D, screen: Screen, zoom: number, receivers: Hit[], palette: MapPalette) {
  if (zoom < 1.8) {
    const [x, y] = project(screen, CAMPECHE_CITY);
    ctx.font = '650 12px ' + MONO;
    ctx.fillStyle = palette.overviewLabel;
    ctx.fillRect(x - 2, y - 2, 4, 4);
    ctx.textAlign = 'right';
    haloText(ctx, palette, 'CAMPECHE', x - 21, y - 6);
    ctx.textAlign = 'center';
    const [sondaX, sondaY] = project(screen, { lat: 19.34, lon: -92.3 });
    haloText(ctx, palette, 'SONDA DE CAMPECHE', sondaX, sondaY);
    const [lagunaX, lagunaY] = project(screen, { lat: 18.39, lon: -91.28 });
    haloText(ctx, palette, 'LAGUNA DE TÉRMINOS', lagunaX, lagunaY);
    ctx.textAlign = 'left';
    return;
  }
  ctx.textAlign = 'center';
  for (const label of REGION_LABELS) {
    const [x, y] = project(screen, label.point);
    if (!within(screen, x, y, 70)) continue;
    ctx.font = '600 ' + (label.type === 'water' ? 14 : 12) + 'px ' + MONO;
    const half = ctx.measureText(label.name).width / 2 + 4;
    const overlap = receivers.some((feature) => {
      const [left, top, width, height] = feature.label ?? [feature.x - 8, feature.y - 8, 16, 16];
      return x + half > left && x - half < left + width && y + 4 > top && y - 16 < top + height;
    });
    if (overlap) continue;
    ctx.fillStyle = label.type === 'water' ? palette.waterLabel : palette.label;
    haloText(ctx, palette, label.name, x, y);
  }
  ctx.textAlign = 'left';
}

function drawBathymetryLabel(ctx: CanvasRenderingContext2D, screen: Screen, palette: MapPalette) {
  for (const line of bathyLines) {
    for (const point of line) {
      const [x, y] = project(screen, point);
      if (y < 112 || y > screen.height - 48 || x < 16 || x > screen.width - 122) continue;
      ctx.font = '12px ' + MONO;
      ctx.fillStyle = palette.bathymetryLabel;
      haloText(ctx, palette, 'Isobata 200 m', x + 5, y - 6);
      return;
    }
  }
}

function drawVectors(ctx: CanvasRenderingContext2D, screen: Screen, config: SimConfig, hour: number, palette: MapPalette) {
  const forcing = forcingAt(config, hour);
  const environment = environmentAt(config, hour);
  const arrow = (x: number, y: number, degrees: number, size: number, color: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(degrees * Math.PI / 180);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, size / 2); ctx.lineTo(0, -size / 2);
    ctx.moveTo(-3, -size / 2 + 4); ctx.lineTo(0, -size / 2); ctx.lineTo(3, -size / 2 + 4);
    ctx.stroke();
    ctx.restore();
  };
  ctx.lineWidth = 1;
  for (let y = 105; y < screen.height - 50; y += 82) {
    for (let x = 49; x < screen.width - 24; x += 106) {
      const point = screenPoint(screen, x, y);
      if (!inRegion(point)) continue;
      if (isLand(point)) continue;
      if (forcing.windSpeedKt > 0) arrow(x, y, forcing.windDirDeg, 9 + Math.min(12, forcing.windSpeedKt / 2), palette.wind);
      if (forcing.currentSpeedKt > 0) arrow(x + 13, y + 12, forcing.currentDirDeg, 7 + Math.min(12, forcing.currentSpeedKt * 5), palette.current);
      const tide = environment.tideAt(point).velocity;
      if (tide) {
        const speed = Math.hypot(tide.east, tide.north);
        if (speed > 0.005) arrow(x - 12, y + 13, towardBearing(tide), 8 + Math.min(12, speed * 19), palette.tide);
      }
    }
  }
}

const PALETTE = Array.from({ length: 256 }, (_, index) => magmaRgb(0.15 + index / 255 * 0.85));

interface TileBounds { west: number; north: number; cols: number; rows: number }

function fieldBounds(field: SparseField, threshold: number): TileBounds | null {
  let west = GRID_W, east = 0, north = GRID_H, south = 0;
  field.cells.forEach((cell, index) => {
    if (field.values[index] < threshold) return;
    const x = cell % GRID_W, y = Math.floor(cell / GRID_W);
    west = Math.min(west, x);
    east = Math.max(east, x);
    north = Math.min(north, y);
    south = Math.max(south, y);
  });
  if (west > east) return null;
  // Keep a transparent border for smoothing and to close the probability contours.
  west = Math.max(0, west - 1);
  north = Math.max(0, north - 1);
  east = Math.min(GRID_W - 1, east + 1);
  south = Math.min(GRID_H - 1, south + 1);
  return { west, north, cols: east - west + 1, rows: south - north + 1 };
}

function tileIndex(cell: number, { west, north, cols }: TileBounds): number {
  return (Math.floor(cell / GRID_W) - north) * cols + cell % GRID_W - west;
}

const rasterCache = new WeakMap<SimFrame, { layer: HTMLCanvasElement; bounds: TileBounds } | null>();

function raster(frame: SimFrame) {
  const prev = rasterCache.get(frame);
  if (prev !== undefined) return prev;
  const bounds = fieldBounds(frame.conc, CONTACT_THRESHOLD);
  if (!bounds) {
    rasterCache.set(frame, null);
    return null;
  }
  const layer = document.createElement('canvas');
  layer.width = bounds.cols;
  layer.height = bounds.rows;
  const ctx = layer.getContext('2d')!;
  const pixels = ctx.createImageData(bounds.cols, bounds.rows);
  frame.conc.cells.forEach((cell, index) => {
    const value = frame.conc.values[index];
    if (value < CONTACT_THRESHOLD) return;
    const t = concToT(value);
    const [r, g, b] = PALETTE[Math.round(t * 255)];
    const j = tileIndex(cell, bounds) * 4;
    pixels.data[j] = r;
    pixels.data[j + 1] = g;
    pixels.data[j + 2] = b;
    pixels.data[j + 3] = Math.round(185 + t * 65);
  });
  ctx.putImageData(pixels, 0, 0);
  const result = { layer, bounds };
  rasterCache.set(frame, result);
  return result;
}

const contourCache = new WeakMap<SimFrame, [Path2D, Path2D]>();
function contour(field: Float32Array, threshold: number, { west, north, cols, rows }: TileBounds) {
  const outline = new Path2D();
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < cols - 1; x++) {
      const i = y * cols + x;
      const a = field[i], b = field[i + 1], c = field[i + cols + 1], d = field[i + cols];
      const coords = [[x + 0.5, y + 0.5], [x + 1.5, y + 0.5], [x + 1.5, y + 1.5], [x + 0.5, y + 1.5]];
      const signs = [a, b, c, d];
      if (Math.max(a, b, c, d) < threshold || Math.min(a, b, c, d) >= threshold) continue;
      const crossings: number[][] = [];
      for (let edge = 0; edge < 4; edge++) {
        const next = (edge + 1) % 4;
        const v0 = signs[edge], v1 = signs[next];
        if ((v0 >= threshold) === (v1 >= threshold)) continue;
        const t = (threshold - v0) / (v1 - v0);
        crossings.push([
          (west + coords[edge][0] + (coords[next][0] - coords[edge][0]) * t) * CELL_WIDTH_PX,
          (north + coords[edge][1] + (coords[next][1] - coords[edge][1]) * t) * CELL_HEIGHT_PX,
        ]);
      }
      for (let j = 0; j + 1 < crossings.length; j += 2) {
        outline.moveTo(crossings[j][0], crossings[j][1]);
        outline.lineTo(crossings[j + 1][0], crossings[j + 1][1]);
      }
    }
  }
  return outline;
}

function probabilityContours(field: SparseField): [Path2D, Path2D] {
  const bounds = fieldBounds(field, 0.10);
  if (!bounds) return [new Path2D(), new Path2D()];
  const dense = new Float32Array(bounds.cols * bounds.rows);
  field.cells.forEach((cell, index) => {
    if (field.values[index] >= 0.10) dense[tileIndex(cell, bounds)] = field.values[index];
  });
  return [contour(dense, 0.10, bounds), contour(dense, 0.50, bounds)];
}

function drawFields(ctx: CanvasRenderingContext2D, props: Props, stroke: number, palette: MapPalette, drainage = false) {
  const { frame, nextFrame, gridOrigin, surface, hour } = props;
  if (!frame || !gridOrigin) return;
  ctx.save();
  if (drainage || surface === 'land') {
    ctx.clip(earth, 'evenodd');
    if (drainage) ctx.clip(drainMask);
  } else {
    ctx.clip(world, 'evenodd');
  }
  ctx.translate(...latLonToPx(gridOrigin));
  const mix = nextFrame && nextFrame.hour > frame.hour ?
    Math.max(0, Math.min(1, (hour - frame.hour) / (nextFrame.hour - frame.hour))) : 0;

  function paint(sample: SimFrame, opacity: number) {
    ctx.globalAlpha = opacity;
    if (props.layers.isopletas && sample.conc.cells.length) {
      const tile = raster(sample);
      if (tile) {
        const { west, north, cols, rows } = tile.bounds;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tile.layer, west * CELL_WIDTH_PX, north * CELL_HEIGHT_PX, cols * CELL_WIDTH_PX, rows * CELL_HEIGHT_PX);
      }
    }
    if (props.layers.probabilidad && sample.prob.cells.length) {
      let outlines = contourCache.get(sample);
      if (!outlines) {
        outlines = probabilityContours(sample.prob);
        contourCache.set(sample, outlines);
      }
      ctx.strokeStyle = palette.probability10;
      ctx.lineWidth = stroke * 1.25;
      ctx.setLineDash([4 * stroke, 4 * stroke]);
      ctx.stroke(outlines[0]);
      ctx.setLineDash([]);
      ctx.strokeStyle = palette.probability50;
      ctx.stroke(outlines[1]);
    }
  }

  paint(frame, 1 - mix);
  if (nextFrame && mix > 0) paint(nextFrame, mix);
  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, screen: Screen, props: Props, palette: MapPalette) {
  if (!props.layers.particulas) return;
  const floating = new Path2D(), deposit = new Path2D();

  function draw(p: Particle, index: number) {
    if (p.tons <= 0.00001) return;
    const [x, y] = project(screen, p);
    if (!within(screen, x, y)) return;
    const grounded = p.strandedAt >= 0;
    const radius = grounded ? 2.6 : index % 9 === 0 ? 1.45 : 0.72;
    const shape = grounded ? deposit : floating;
    shape.moveTo(x + radius, y);
    shape.arc(x, y, radius, 0, 2 * Math.PI);
  }

  if (props.trajectories) {
    for (let i = 0; i < props.trajectories.count; i++) {
      const point = particleAt(props.trajectories, i, props.hour);
      if (point) draw(point, i);
    }
  } else {
    props.previewParticles?.forEach(draw);
  }

  ctx.fillStyle = palette.floating;
  ctx.fill(floating);
  ctx.strokeStyle = palette.stranded;
  ctx.lineWidth = 1;
  ctx.stroke(deposit);
}

function drawTrails(ctx: CanvasRenderingContext2D, screen: Screen, tracks: Trajectories, overlay: ReturnType<typeof prepareTrails>, hour: number, palette: MapPalette) {
  const toScreen = (point: Pt) => project(screen, point);
  const particles = new Path2D();
  const cloud = new Path2D();
  traceParticles(particles, tracks, overlay, hour, toScreen);
  traceCloud(cloud, overlay.cloud, hour, toScreen);
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = palette.particleTrail;
  ctx.stroke(particles);
  ctx.lineWidth = 6.5;
  ctx.strokeStyle = palette.cloudHalo;
  ctx.stroke(cloud);
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = palette.cloudTrail;
  ctx.stroke(cloud);
  ctx.restore();
}

function drawSymbols(ctx: CanvasRenderingContext2D, receiver: Receiver, x: number, y: number, selected: boolean, theme: Theme, palette: MapPalette) {
  const color = theme === 'light' ? lightReceivers[receiver.kind] : RECEIVER_KIND_STYLE[receiver.kind].color;
  ctx.fillStyle = palette.receiverBase;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  if (receiver.kind === 'anp') {
    ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath();
  } else if (receiver.kind === 'poblado') {
    ctx.rect(x - 5.5, y - 5.5, 11, 11);
  } else {
    ctx.arc(x, y, 6, 0, 2 * Math.PI);
  }
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  if (receiver.kind === 'hospital') {
    ctx.fillRect(x - 3.6, y - 1, 7.2, 2);
    ctx.fillRect(x - 1, y - 3.6, 2, 7.2);
  } else {
    ctx.arc(x, y, 2, 0, 2 * Math.PI); ctx.fill();
  }
  if (selected) {
    ctx.strokeStyle = palette.receiverActive;
    ctx.beginPath(); ctx.arc(x, y, 10, 0, 2 * Math.PI); ctx.stroke();
  }
}

function drawReceivers(ctx: CanvasRenderingContext2D, screen: Screen, props: Props, zoom: number, palette: MapPalette): Hit[] {
  if (!props.layers.receptores) return [];
  const active = props.selection?.kind === 'receiver' ? props.selection.id : null;
  const receivers = [...RECEIVERS].sort((a, b) => Number(a.id === active) - Number(b.id === active));
  const hits: Hit[] = [];
  const labelRows: number[][] = [];
  const names: Record<string, string> = {
    'anp-laguna': 'ANP Laguna de Términos', 'cd-carmen': 'Cd. del Carmen', 'playa-norte': 'Playa Norte',
    'boca-carmen': 'Boca del Carmen', 'toma-atasta': 'Toma de Atasta', 'isla-aguada': 'Isla Aguada',
  };
  ctx.font = '650 12px system-ui, sans-serif';
  for (const receiver of receivers) {
    const [x, y] = project(screen, receiver);
    if (!within(screen, x, y)) continue;
    const selected = receiver.id === active;
    if (zoom < 1.8 && !selected) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(0.7, 0.7);
      drawSymbols(ctx, receiver, 0, 0, false, props.theme, palette);
      ctx.restore();
    } else {
      drawSymbols(ctx, receiver, x, y, selected, props.theme, palette);
    }
    const hit: Hit = { id: receiver.id, x, y };
    const name = zoom < 1.8 && !selected ? '' : names[receiver.id] ?? (selected || zoom > 6 ? receiver.name : '');
    if (name) {
      const w = ctx.measureText(name).width + 12;
      const lx = x + 12 + w < screen.width ? x + 12 : x - w - 12;
      const ly = y - 24;
      const collision = labelRows.some(([ax, ay, aw, ah]) => lx < ax + aw && lx + w > ax && ly < ay + ah + 3 && ly + 19 > ay);
      if (selected || !collision) {
        hit.label = [lx, ly, w, 19];
        labelRows.push(hit.label);
        ctx.fillStyle = selected ? palette.receiverActiveLabel : palette.receiverLabel;
        haloText(ctx, palette, name, lx + 6, ly + 13);
      }
    }
    hits.push(hit);
  }
  return hits;
}

function drawCross(ctx: CanvasRenderingContext2D, screen: Screen, point: Pt, kind: 'origin' | 'pending' | 'selection', palette: MapPalette) {
  const [x, y] = project(screen, point);
  if (!within(screen, x, y)) return;
  const color = kind === 'origin' ? palette.origin : palette.selection;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  if (kind === 'pending') ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, 2 * Math.PI);
  ctx.moveTo(x - 12, y); ctx.lineTo(x - 4, y);
  ctx.moveTo(x + 4, y); ctx.lineTo(x + 12, y);
  ctx.moveTo(x, y - 12); ctx.lineTo(x, y - 4);
  ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 12);
  ctx.stroke();
  ctx.restore();
  if (kind === 'selection') return;
  ctx.font = '650 12px ' + MONO;
  ctx.fillStyle = color;
  haloText(ctx, palette, kind === 'origin' ? 'ORIGEN' : 'ORIGEN PENDIENTE', x + 15, y - 8);
}

function drawScale(ctx: CanvasRenderingContext2D, screen: Screen, palette: MapPalette) {
  const distance = [100, 50, 25, 10, 5, 2, 1, 0.5, 0.2].find((km) => km / KM_PER_DEG_LON / DEG_LON_PER_PX * screen.sx < 116) ?? 0.2;
  const w = distance / KM_PER_DEG_LON / DEG_LON_PER_PX * screen.sx;
  const x0 = screen.width - w - 16;
  const y = screen.height - 34;
  ctx.fillStyle = palette.scaleBase;
  ctx.fillRect(x0 - 7, y - 17, w + 14, 25);
  ctx.strokeStyle = palette.scaleLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y - 4); ctx.lineTo(x0, y); ctx.lineTo(x0 + w, y); ctx.lineTo(x0 + w, y - 4);
  ctx.stroke();
  ctx.font = '12px ' + MONO;
  ctx.textAlign = 'center';
  ctx.fillStyle = palette.scaleText;
  haloText(ctx, palette, distance + ' km', x0 + w / 2, y - 6);
  ctx.textAlign = 'left';
}

export default function MapCanvas(props: Props) {
  const { showTrails, trajectories } = props;
  const overlay = useMemo(() => showTrails && trajectories ? prepareTrails(trajectories) : undefined, [showTrails, trajectories]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const screenRef = useRef<Screen | null>(null);
  const background = useRef<{ key: string; image: HTMLCanvasElement }>();
  const hitRef = useRef<Hit[]>([]);
  const pointer = useRef<{ x: number; y: number; screen: Screen; moved: boolean } | null>(null);
  const [camera, setCamera] = useState(() => baseCamera(props.mode));
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);
  const [cursor, setCursor] = useState<Pt>();
  const pointBoundary = useDismiss(Boolean(props.pointPopover), props.onClosePoint, () => canvasRef.current?.focus());
  const selection = props.selection;
  const selectedPoint = selection?.kind === 'receiver' ? RECEIVERS.find((site) => site.id === selection.id) : selection?.point;
  const anchor = selectedPoint && size.width && size.height ?
    project(mapScreen(camera, size.width, size.height), selectedPoint) : null;
  const popoverWidth = Math.min(300, size.width - 24);
  const showPoint = props.pointPopover && anchor && anchor[0] >= 0 && anchor[0] <= size.width && anchor[1] >= 0 && anchor[1] <= size.height;
  const side = !anchor ? 'right' : anchor[0] + popoverWidth + 27 <= size.width ? 'right' :
    anchor[0] - popoverWidth - 27 >= 0 ? 'left' : anchor[1] + 207 < size.height ? 'below' : 'above';
  const horizontal = side === 'left' || side === 'right';
  const pointPosition = anchor && (() => {
    const left = Math.max(12, Math.min(size.width - popoverWidth - 12, horizontal ?
      (side === 'right' ? anchor[0] + 15 : anchor[0] - popoverWidth - 15) : anchor[0] - popoverWidth / 2));
    const top = horizontal ? Math.max(12, Math.min(size.height - 190, anchor[1] - 64)) :
      anchor[1] + (side === 'below' ? 15 : -15);
    const offset = horizontal ? Math.max(12, Math.min(136, anchor[1] - top)) :
      Math.max(12, Math.min(popoverWidth - 12, anchor[0] - left));
    return { left, top, width: popoverWidth, '--anchor-offset': offset + 'px' } as React.CSSProperties;
  })();
  const [urban, setUrban] = useState<UrbanContext>();
  const [urbanError, setUrbanError] = useState(false);

  useEffect(() => setCamera(baseCamera(props.mode)), [props.mode]);
  useEffect(() => { if (props.picking) canvasRef.current?.focus({ preventScroll: true }); }, [props.picking]);
  useEffect(() => {
    if (props.mode !== 'urbano' || urban) return;
    let active = true;
    setUrbanError(false);
    loadUrbanContext().then(
      (data) => { if (active) setUrban(data); },
      () => { if (active) setUrbanError(true); },
    );
    return () => { active = false; };
  }, [props.mode, urban]);
  useEffect(() => {
    const canvas = canvasRef.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const { width, height } = size;
    if (!width || !height) return;
    const dpr = Math.min(devicePixelRatio, 2);
    const pixelW = Math.round(width * dpr), pixelH = Math.round(height * dpr);
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;
    const ctx = canvas.getContext('2d')!;
    const screen = mapScreen(camera, width, height);
    const palette = mapPalettes[props.theme];
    const { sx, sy } = screen;
    screenRef.current = screen;
    const { ductos, isobata, hidrografia, vias, drenaje } = props.layers;
    const key = [width, height, dpr, screen.left, screen.top, camera.zoom, props.mode, props.theme, ductos, isobata, hidrografia, vias, drenaje, Boolean(urban)].join('|');
    if (background.current?.key !== key) {
      const image = document.createElement('canvas');
      image.width = pixelW;
      image.height = pixelH;
      const scene = image.getContext('2d')!;
      scene.setTransform(dpr, 0, 0, dpr, 0, 0);
      scene.fillStyle = palette.margin;
      scene.fillRect(0, 0, width, height);
      traceRegion(scene, screen);
      scene.fillStyle = palette.water;
      scene.fill();
      scene.strokeStyle = palette.frame;
      scene.stroke();
      scene.clip();
      scene.save();
      scene.translate(screen.left, screen.top);
      scene.scale(sx, sy);
      drawTerrain(scene, 1 / sx, props, camera.zoom, urban, palette);
      scene.restore();
      drawGrid(scene, screen, camera.zoom, palette);
      if (ductos) drawInfrastructure(scene, screen, palette);
      background.current = { image, key };
    }
    ctx.resetTransform();
    ctx.drawImage(background.current.image, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    traceRegion(ctx, screen);
    ctx.clip();
    if (props.layers.vectores) drawVectors(ctx, screen, props.forcing, props.hour, palette);
    ctx.save();
    ctx.translate(screen.left, screen.top);
    ctx.scale(sx, sy);
    drawFields(ctx, props, 1 / sx, palette);
    if (props.mode === 'urbano' && props.surface !== 'land') drawFields(ctx, props, 1 / sx, palette, true);
    ctx.restore();
    if (overlay && trajectories) drawTrails(ctx, screen, trajectories, overlay, props.hour, palette);
    drawParticles(ctx, screen, props, palette);
    hitRef.current = drawReceivers(ctx, screen, props, camera.zoom, palette);
    drawLabels(ctx, screen, camera.zoom, hitRef.current, palette);
    if (isobata) drawBathymetryLabel(ctx, screen, palette);
    if (ductos && camera.zoom >= 1.8) drawPlatformLabels(ctx, screen, palette);
    if (props.selection?.kind === 'cell') drawCross(ctx, screen, props.selection.point, 'selection', palette);
    if (props.launching && !props.frame && props.layers.isopletas) {
      const [x, y] = project(screen, props.origin);
      const radius = Math.max(4, (sx + sy) * 2.5);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, '#ffe0a1');
      glow.addColorStop(0.45, '#df697f');
      glow.addColorStop(1, 'rgba(128,37,129,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    drawCross(ctx, screen, props.origin, 'origin', palette);
    if (props.draft) drawCross(ctx, screen, props.draft, 'pending', palette);
    ctx.restore();
    drawScale(ctx, screen, palette);
  }, [camera, overlay, props, size, trajectories, urban]);

  function zoomBy(factor: number, at?: [number, number]) {
    setCamera((prev) => {
      const zoom = zoomLimit(prev.zoom * factor);
      if (zoom === 1) return prev.zoom === 1 ? prev : regionalCamera('general');
      if (zoom === prev.zoom) return prev;
      const screen = screenRef.current;
      if (!screen) return { center: prev.center, zoom };
      const x = screen.width / 2, y = screen.height / 2;
      const anchor = at && inRegion(screenPoint(screen, ...at)) ? at : [x, y];
      const shift = 1 - prev.zoom / zoom;
      return {
        zoom, center: screenPoint(screen, x + (anchor[0] - x) * shift, y + (anchor[1] - y) * shift),
      };
    });
  }

  useEffect(() => {
    const canvas = canvasRef.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomBy(event.deltaY < 0 ? 1.14 : 1 / 1.14, [event.clientX - rect.left, event.clientY - rect.top]);
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, []);

  function panKey(event: KeyboardEvent<HTMLCanvasElement>) {
    const amount = 65;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-amount, 0], ArrowRight: [amount, 0], ArrowUp: [0, -amount], ArrowDown: [0, amount],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      const screen = screenRef.current;
      if (screen && camera.zoom > 1) {
        setCamera({ zoom: camera.zoom, center: screenPoint(screen, screen.width / 2 + move[0], screen.height / 2 + move[1]) });
      }
    } else if (event.key === 'Enter') {
      const screen = screenRef.current;
      if (screen) {
        event.preventDefault();
        inspectPoint(screen, screen.width / 2, screen.height / 2);
      }
    } else if (event.key === '+' || event.key === '-') {
      event.preventDefault();
      zoomBy(event.key === '+' ? 1.35 : 1 / 1.35);
    }
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    const screen = screenRef.current;
    if (!event.isPrimary || event.button !== 0 || !screen || pointer.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = { x: event.clientX, y: event.clientY, screen, moved: false };
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!event.isPrimary) return;
    const screen = screenRef.current;
    if (screen) {
      const rect = event.currentTarget.getBoundingClientRect();
      const point = screenPoint(screen, event.clientX - rect.left, event.clientY - rect.top);
      const next = inRegion(point) ? point : undefined;
      setCursor((previous) => previous && next && previous.lat.toFixed(5) === next.lat.toFixed(5) &&
        previous.lon.toFixed(5) === next.lon.toFixed(5) ? previous : next);
    }
    const start = pointer.current;
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    start.moved = true;
    setDragging(true);
    const view = start.screen;
    if (camera.zoom > 1) setCamera({ zoom: camera.zoom, center: screenPoint(view, view.width / 2 - dx, view.height / 2 - dy) });
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!event.isPrimary) return;
    const start = pointer.current, screen = screenRef.current;
    pointer.current = null;
    setDragging(false);
    if (!start || start.moved || !screen) return;
    const rect = event.currentTarget.getBoundingClientRect();
    inspectPoint(screen, event.clientX - rect.left, event.clientY - rect.top);
  }

  function inspectPoint(screen: Screen, x: number, y: number) {
    const point = screenPoint(screen, x, y);
    if (!inRegion(point)) return;
    if (!props.picking) {
      let nearest: Hit | undefined;
      let distance = 9;
      for (const target of hitRef.current) {
        const offset = Math.hypot(x - target.x, y - target.y);
        if (offset >= distance) continue;
        distance = offset;
        nearest = target;
      }
      const hit = nearest ?? [...hitRef.current].reverse().find(({ label }) => {
        if (!label) return false;
        const [left, top, width, height] = label;
        return x >= left && x <= left + width && y >= top && y <= top + height;
      });
      if (hit) {
        props.onSelectReceiver(hit.id);
        return;
      }
    }
    props.onMapClick(point);
  }

  return (
    <>
      <div className="regional-views" role="group" aria-label="Vistas de Campeche">
        {REGIONAL_VIEWS.map(({ id, label, name }) => (
          <button key={id} type="button" title={name} aria-label={name} aria-pressed={camera.view === id}
            onClick={() => { props.onClosePoint(); setCamera(regionalCamera(id)); }}>{label}</button>
        ))}
      </div>
      <canvas ref={canvasRef} className={'map-canvas' + (dragging ? ' is-dragging' : '')}
        aria-label="Mapa de Campeche. Usa las flechas para mover el mapa, los signos más y menos para el zoom y Enter para seleccionar el centro."
        tabIndex={0} onKeyDown={panKey} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerLeave={() => setCursor(undefined)} onPointerCancel={() => { pointer.current = null; setDragging(false); }} />
      {showPoint && <div className="point-anchor" ref={pointBoundary} data-side={side} style={pointPosition ?? undefined}>{props.pointPopover}</div>}
      <div className="map-tools" role="group" aria-label="Navegación del mapa">
        <button type="button" className="icon-button map-north" onClick={() => setCamera(regionalCamera('general'))}
          aria-label="Norte arriba, volver a vista general" title="Norte arriba · Vista general"><i aria-hidden="true" />N</button>
        <button type="button" className="icon-button" onClick={() => zoomBy(1.4)} aria-label="Acercar" title="Acercar"
          disabled={camera.zoom >= MAX_ZOOM}><Plus size={18} /></button>
        <button type="button" className="icon-button" onClick={() => zoomBy(1 / 1.4)} aria-label="Alejar" title="Alejar"
          disabled={camera.zoom === 1}><Minus size={18} /></button>
        <button type="button" className="icon-button" onClick={() => setCamera((current) => ({
          zoom: Math.max(current.zoom, 3), center: props.draft ?? props.origin,
        }))} aria-label="Centrar en origen" title="Centrar en origen"><LocateFixed size={18} /></button>
        <button type="button" className="icon-button trail-button" onClick={props.onToggleTrails}
          aria-label="Trayectorias experimentales" aria-pressed={showTrails} disabled={!trajectories}
          title="Trayectorias experimentales · partículas y centro de la nube"><Route size={18} /></button>
      </div>
      {props.legend}
      <div className="map-coordinates mono" aria-label="Coordenadas del cursor">
        <Crosshair size={15} />{cursor ? Math.abs(cursor.lat).toFixed(5) + '° N  /  ' + Math.abs(cursor.lon).toFixed(5) + '° O' : '—° N  /  —° O'}
      </div>
      <div className="map-attribution">
        <a href="https://www.soest.hawaii.edu/wessel/gshhg/" target="_blank" rel="noreferrer">GSHHG</a><span>·</span>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a><span>·</span>
        <a href="https://www.gmrt.org/" target="_blank" rel="noreferrer">GMRT</a>
      </div>
      {props.mode === 'urbano' && urbanError && <p className="map-data-error" role="status">Cartografía de calles y edificios no disponible.</p>}
    </>
  );
}
