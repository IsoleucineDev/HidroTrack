/*
# Create hidrotrack_scenarios table (single-tenant, no auth)

1. New Tables
- `hidrotrack_scenarios`: one row per simulated scenario run, so runs survive
  reloads and the operator can review the history of simulations.
  - `id` (uuid, primary key)
  - `name` (text) - scenario name shown in the top bar
  - `mode` (text) - 'marino' | 'urbano'
  - `origin_lat`, `origin_lon` (double precision) - spill origin
  - `oil_type` (text) - maya | istmo | diesel | gasolina
  - `volume_bbl` (double precision) - spilled volume in barrels
  - `spill_type` (text) - 'instantanea' | 'continua'
  - `wind_speed_kt`, `wind_dir_deg` (double precision) - wind forcing
  - `current_speed_kt`, `current_dir_deg` (double precision) - current forcing
  - `particles` (integer), `diffusivity` (double precision), `evap_rate` (double precision), `stokes_coeff` (double precision) - advanced params
  - `area_km2` (double precision), `first_impact_name` (text), `first_impact_eta_h` (double precision) - headline KPIs of the run
  - `created_at` (timestamptz)

2. Security
- Enable RLS on `hidrotrack_scenarios`.
- Grant SELECT, INSERT to `anon` + `authenticated` (app has no sign-in; data is
  intentionally shared across operators of this single console).
- Four policies (select/insert) scoped TO anon, authenticated using (true).

3. Notes
- Single-tenant operational console: no user_id, no auth dependency.
- The app writes one row each time the operator presses "Simular".
*/

CREATE TABLE IF NOT EXISTS hidrotrack_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  mode text NOT NULL DEFAULT 'marino',
  origin_lat double precision NOT NULL,
  origin_lon double precision NOT NULL,
  oil_type text NOT NULL,
  volume_bbl double precision NOT NULL,
  spill_type text NOT NULL DEFAULT 'instantanea',
  wind_speed_kt double precision NOT NULL,
  wind_dir_deg double precision NOT NULL,
  current_speed_kt double precision NOT NULL,
  current_dir_deg double precision NOT NULL,
  particles integer NOT NULL DEFAULT 1200,
  diffusivity double precision NOT NULL DEFAULT 5,
  evap_rate double precision NOT NULL DEFAULT 1,
  stokes_coeff double precision NOT NULL DEFAULT 0.02,
  area_km2 double precision,
  first_impact_name text,
  first_impact_eta_h double precision,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE hidrotrack_scenarios ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON hidrotrack_scenarios TO anon, authenticated;

DROP POLICY IF EXISTS "anon_select_scenarios" ON hidrotrack_scenarios;
CREATE POLICY "anon_select_scenarios" ON hidrotrack_scenarios FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_scenarios" ON hidrotrack_scenarios;
CREATE POLICY "anon_insert_scenarios" ON hidrotrack_scenarios FOR INSERT
  TO anon, authenticated WITH CHECK (true);
