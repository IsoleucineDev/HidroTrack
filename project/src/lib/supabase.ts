import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(url, anonKey);

export interface ScenarioRow {
  id?: string;
  name: string;
  mode: string;
  origin_lat: number;
  origin_lon: number;
  oil_type: string;
  volume_bbl: number;
  spill_type: string;
  wind_speed_kt: number;
  wind_dir_deg: number;
  current_speed_kt: number;
  current_dir_deg: number;
  particles: number;
  diffusivity: number;
  evap_rate: number;
  stokes_coeff: number;
  area_km2: number | null;
  first_impact_name: string | null;
  first_impact_eta_h: number | null;
}
