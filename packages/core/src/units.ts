import type { UnitPreference } from './types.js';

export type QuantityKind =
  | 'rpm'
  | 'temperature'
  | 'pressure'
  | 'voltage'
  | 'current'
  | 'power'
  | 'ratio'
  | 'speed'
  | 'depth'
  | 'angle'
  | 'angle-signed'
  | 'hours'
  | 'fuelRate'
  | 'raw';

export interface ConvertedValue {
  value: number;
  unit: string;
  formatted: string;
}

const RAD_TO_DEG = 180 / Math.PI;

export function inferQuantityKind(path: string): QuantityKind {
  if (path.endsWith('.revolutions')) return 'rpm';
  if (path.includes('Temperature') || path.endsWith('.temperature')) return 'temperature';
  if (path.includes('Pressure') || path.endsWith('.pressure')) return 'pressure';
  if (path.endsWith('.voltage') || path.endsWith('.alternatorVoltage')) return 'voltage';
  if (path.endsWith('.current')) return 'current';
  if (path.endsWith('.power')) return 'power';
  if (path.endsWith('.currentLevel') || path.endsWith('.stateOfCharge') || path.endsWith('.load')) return 'ratio';
  if (path.includes('speed') || path.includes('Speed')) return 'speed';
  if (path.includes('depth')) return 'depth';
  if (path.includes('rudderAngle') || path.includes('angleApparent') || path.includes('angleTrue')) return 'angle-signed';
  if (path.includes('heading') || path.includes('courseOverGround')) return 'angle';
  if (path.endsWith('.runTime')) return 'hours';
  if (path.endsWith('.fuel.rate')) return 'fuelRate';
  return 'raw';
}

export function convertSI(
  siValue: number,
  kind: QuantityKind,
  pref: UnitPreference = 'imperial-us',
  decimals?: number
): ConvertedValue {
  let value = siValue;
  let unit = '';
  let d = decimals;

  switch (kind) {
    case 'rpm':
      // Signal K stores revolutions in Hz (rev/s)
      value = siValue * 60;
      unit = 'RPM';
      d ??= 0;
      break;
    case 'temperature':
      // Signal K stores temperature in Kelvin
      if (pref === 'metric') {
        value = siValue - 273.15;
        unit = '°C';
      } else {
        value = (siValue - 273.15) * (9 / 5) + 32;
        unit = '°F';
      }
      d ??= 0;
      break;
    case 'pressure':
      // Signal K stores pressure in Pascals
      if (pref === 'metric') {
        value = siValue / 100000;
        unit = 'bar';
        d ??= 2;
      } else {
        value = siValue / 6894.757;
        unit = 'PSI';
        d ??= 0;
      }
      break;
    case 'voltage':
      value = siValue;
      unit = 'V';
      d ??= 1;
      break;
    case 'current':
      value = siValue;
      unit = 'A';
      d ??= 1;
      break;
    case 'power':
      value = siValue;
      unit = 'W';
      d ??= 0;
      break;
    case 'ratio':
      value = siValue * 100;
      unit = '%';
      d ??= 0;
      break;
    case 'speed':
      // Signal K stores speed in m/s
      if (pref === 'imperial-us') {
        value = siValue * 2.236936;
        unit = 'MPH';
      } else if (pref === 'nautical') {
        value = siValue * 1.943844;
        unit = 'kn';
      } else {
        value = siValue * 3.6;
        unit = 'km/h';
      }
      d ??= 1;
      break;
    case 'depth':
      // Signal K stores depth in meters
      if (pref === 'imperial-us') {
        value = siValue * 3.28084;
        unit = 'ft';
      } else {
        value = siValue;
        unit = 'm';
      }
      d ??= 1;
      break;
    case 'angle': {
      let deg = (siValue * RAD_TO_DEG) % 360;
      if (deg < 0) deg += 360;
      value = deg;
      unit = '°';
      d ??= 0;
      break;
    }
    case 'angle-signed':
      value = siValue * RAD_TO_DEG;
      unit = '°';
      d ??= 0;
      break;
    case 'hours':
      // Signal K stores runTime in seconds
      value = siValue / 3600;
      unit = 'hrs';
      d ??= 1;
      break;
    case 'fuelRate':
      // Signal K stores fuel rate in m³/s
      if (pref === 'metric') {
        value = siValue * 3600 * 1000;
        unit = 'L/h';
      } else {
        value = siValue * 3600 * 264.172;
        unit = 'GPH';
      }
      d ??= 1;
      break;
    default:
      value = siValue;
      unit = '';
      d ??= 1;
  }

  return {
    value,
    unit,
    formatted: Number.isFinite(value) ? value.toFixed(d) : '—',
  };
}
