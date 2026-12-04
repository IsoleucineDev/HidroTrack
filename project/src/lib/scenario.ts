import type { Forcing, Mode, SimConfig } from './sim';

export const SCENARIO_NAMES: Record<Mode, string> = {
  marino: 'Derrame Sonda de Campeche - Escenario A',
  urbano: 'Puerto Isla del Carmen - Escenario B',
};

export const MODE_LABELS: Record<Mode, string> = { marino: 'Marino-Costero', urbano: 'Urbano / Puerto' };

export function defaultConfig(mode: Mode): SimConfig {
  return {
    mode,
    origin: mode === 'marino' ? { lat: 18.658, lon: -91.643 } : { lat: 18.6418, lon: -91.8399 },
    oil: 'maya',
    volumeBbl: 5500,
    spillType: 'instantanea',
    windSpeedKt: mode === 'marino' ? 7.8 : 8,
    windDirDeg: mode === 'marino' ? 171 : 92,
    currentSpeedKt: mode === 'marino' ? 0.11 : 0.22,
    currentDirDeg: mode === 'marino' ? 170 : 155,
    particles: 720,
    diffusivity: mode === 'marino' ? 13.5 : 1.4,
    evapRate: 1,
    stokesCoeff: 0.003,
    tide: { maxMps: 0.12, floodDeg: 135, amplitudeM: 0.24, periodH: 12.42, phaseH: 0 },
  };
}

interface Hourly {
  hourly: { time: number[] } & Record<string, (number | null)[]>;
  hourly_units?: Record<string, string>;
}

async function getHourly(url: string, query: URLSearchParams, signal: AbortSignal): Promise<Hourly> {
  const response = await fetch(url + '?' + query, { signal });
  if (!response.ok) throw new Error('El proveedor respondió con un error.');
  return response.json();
}

export async function loadForecast(config: SimConfig, signal: AbortSignal): Promise<NonNullable<SimConfig['forecast']>> {
  const query = new URLSearchParams({
    latitude: config.origin.lat.toFixed(4),
    longitude: config.origin.lon.toFixed(4),
    forecast_hours: '100',
    wind_speed_unit: 'kn',
    timeformat: 'unixtime',
  });
  const windQuery = new URLSearchParams(query);
  windQuery.set('hourly', 'wind_speed_10m,wind_direction_10m');
  const marineQuery = new URLSearchParams(query);
  marineQuery.set('hourly', 'ocean_current_velocity,ocean_current_direction,sea_level_height_msl');
  const [weather, marine] = await Promise.all([
    getHourly('https://api.open-meteo.com/v1/forecast', windQuery, signal),
    getHourly('https://marine-api.open-meteo.com/v1/marine', marineQuery, signal),
  ]);
  const marineIndex = new Map(marine.hourly.time.map((hour, i) => [hour, i]));
  const hours: Forcing[] = [];
  const startsAt = weather.hourly.time[0];
  for (let i = 0; i <= 96; i++) {
    const j = marineIndex.get(weather.hourly.time[i]);
    const speed = weather.hourly.wind_speed_10m[i];
    const wind = weather.hourly.wind_direction_10m[i];
    const currentSpeed = j === undefined ? null : marine.hourly.ocean_current_velocity[j];
    const current = j === undefined ? null : marine.hourly.ocean_current_direction[j];
    if (speed == null || wind == null || currentSpeed == null || current == null) {
      throw new Error('El proveedor no tiene un pronóstico completo de 96 h para este punto.');
    }
    const knots = marine.hourly_units?.ocean_current_velocity === 'km/h' ? currentSpeed / 1.852 : currentSpeed;
    const level = j === undefined ? null : marine.hourly.sea_level_height_msl?.[j];
    hours.push({ windSpeedKt: speed, windDirDeg: (wind + 180) % 360, currentSpeedKt: knots, currentDirDeg: current,
      levelM: Number.isFinite(level) ? level ?? undefined : undefined });
  }
  return { startsAt, hours };
}


