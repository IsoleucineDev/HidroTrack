import { DEG_LAT_PER_PX, DEG_LON_PER_PX, MAP_H, MAP_W, REGION, latLonToPx, pxToLatLon } from './geo';
import type { Pt } from './geo';

// Use the reference scenario's lattice and leave a cell around the view for the spreading kernel.
const referenceColumns = 240;
const referenceRows = Math.round(referenceColumns * MAP_H / MAP_W);
export const CELL_WIDTH_PX = MAP_W / referenceColumns;
export const CELL_HEIGHT_PX = MAP_H / referenceRows;
export const CELL_LON = CELL_WIDTH_PX * DEG_LON_PER_PX;
export const CELL_LAT = CELL_HEIGHT_PX * DEG_LAT_PER_PX;

const [west, north] = latLonToPx({ lat: REGION.north, lon: REGION.west });
const [east, south] = latLonToPx({ lat: REGION.south, lon: REGION.east });
const firstColumn = Math.floor(west / CELL_WIDTH_PX) - 1;
const firstRow = Math.floor(north / CELL_HEIGHT_PX) - 1;

export const GRID_W = Math.ceil(east / CELL_WIDTH_PX) + 1 - firstColumn;
export const GRID_H = Math.ceil(south / CELL_HEIGHT_PX) + 1 - firstRow;
export const CELL_COUNT = GRID_W * GRID_H;
export const GRID_ORIGIN = pxToLatLon(firstColumn * CELL_WIDTH_PX, firstRow * CELL_HEIGHT_PX);

export function cellIndex(pt: Pt, origin: Pt): number {
  const x = Math.floor((pt.lon - origin.lon) / CELL_LON);
  const y = Math.floor((origin.lat - pt.lat) / CELL_LAT);
  return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H ? y * GRID_W + x : -1;
}

export function cellCenter(i: number, origin: Pt): Pt {
  return {
    lat: origin.lat - (Math.floor(i / GRID_W) + 0.5) * CELL_LAT,
    lon: origin.lon + (i % GRID_W + 0.5) * CELL_LON,
  };
}

export function neighboringCell(i: number, dx: number, dy: number): number {
  const x = i % GRID_W + dx;
  const y = Math.floor(i / GRID_W) + dy;
  return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H ? y * GRID_W + x : -1;
}
