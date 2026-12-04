import { CENTER, REGION, latLonToPx, pxToLatLon } from './geo';
import type { Pt } from './geo';

const [left, top] = latLonToPx({ lat: REGION.north, lon: REGION.west });
const [right, bottom] = latLonToPx({ lat: REGION.south, lon: REGION.east });
export const REGION_FRAME = { left, top, width: right - left, height: bottom - top };

export const REGIONAL_VIEWS = [
  { id: 'general', label: 'General', name: 'Vista general' },
  { id: 'campeche', label: 'Campeche', name: 'San Francisco de Campeche' },
  { id: 'sonda', label: 'Sonda', name: 'Sonda de Campeche y costa de Atasta' },
  { id: 'laguna', label: 'Laguna', name: 'Laguna de Términos' },
] as const;

type View = typeof REGIONAL_VIEWS[number]['id'];
export interface Camera { center: Pt; zoom: number; view?: View }
export interface Screen { width: number; height: number; left: number; top: number; sx: number; sy: number }
export const MAX_ZOOM = 45;

export function regionalCamera(view: View): Camera {
  switch (view) {
    case 'general': return { center: pxToLatLon((left + right) / 2, (top + bottom) / 2), zoom: 1, view };
    case 'campeche': return { center: { lat: 19.83, lon: -90.68 }, zoom: 4.7, view };
    case 'sonda': return { center: { lat: 18.93, lon: -92.42 }, zoom: 3.2, view };
    case 'laguna': return { center: CENTER, zoom: 2.9, view };
  }
}

export function zoomLimit(value: number): number {
  return Math.max(1, Math.min(MAX_ZOOM, value));
}

function clampCenter(value: number, min: number, span: number, halfView: number): number {
  if (halfView * 2 >= span - 1e-8) return min + span / 2;
  return Math.min(min + span - halfView, Math.max(min + halfView, value));
}

export function mapScreen(camera: Camera, width: number, height: number): Screen {
  const sx = Math.min(width / REGION_FRAME.width, height / REGION_FRAME.height) * zoomLimit(camera.zoom);
  const sy = sx;
  const [x, y] = latLonToPx(camera.center);
  const cx = clampCenter(x, left, REGION_FRAME.width, width / sx / 2);
  const cy = clampCenter(y, top, REGION_FRAME.height, height / sy / 2);
  return { width, height, sx, sy, left: width / 2 - cx * sx, top: height / 2 - cy * sy };
}

export function screenPoint(screen: Screen, x: number, y: number): Pt {
  return pxToLatLon((x - screen.left) / screen.sx, (y - screen.top) / screen.sy);
}
