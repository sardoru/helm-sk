import type { SignalKDelta, SignalKValueEntry } from '../types.js';

const DEG_TO_RAD = Math.PI / 180;
const KNOTS_TO_MS = 0.514444;
const KMH_TO_MS = 1 / 3.6;
const FEET_TO_M = 0.3048;
const FATHOMS_TO_M = 1.8288;

export function verifyNmea0183Checksum(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (!trimmed.startsWith('$') && !trimmed.startsWith('!')) return false;
  const starIdx = trimmed.indexOf('*');
  if (starIdx === -1) return true; // Some legacy talkers omit checksums
  const body = trimmed.slice(1, starIdx);
  const expected = trimmed.slice(starIdx + 1, starIdx + 3).toUpperCase();
  let crc = 0;
  for (let i = 0; i < body.length; i++) {
    crc ^= body.charCodeAt(i);
  }
  return crc.toString(16).toUpperCase().padStart(2, '0') === expected;
}

export function buildNmea0183Sentence(body: string): string {
  const clean = body.startsWith('$') || body.startsWith('!') ? body.slice(1) : body;
  let crc = 0;
  for (let i = 0; i < clean.length; i++) crc ^= clean.charCodeAt(i);
  return `$${clean}*${crc.toString(16).toUpperCase().padStart(2, '0')}`;
}

function parseNmeaLatLon(raw: string, hemi: string): number | undefined {
  if (!raw || !hemi) return undefined;
  const num = parseFloat(raw);
  if (!Number.isFinite(num)) return undefined;
  const deg = Math.floor(num / 100);
  const min = num - deg * 100;
  let dec = deg + min / 60;
  if (hemi === 'S' || hemi === 'W') dec = -dec;
  return dec;
}

function num(v?: string): number | undefined {
  if (!v) return undefined;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
}

function mapEngineId(rawId?: string): string {
  const s = (rawId ?? '').trim().toLowerCase();
  if (s === '0' || s === 'port' || s === 'p' || s === '1') return s === '1' ? 'starboard' : 'port';
  if (s === 'starboard' || s === 'stbd' || s === 's') return 'starboard';
  return s || 'port';
}

/**
 * Parse a single NMEA 0183 sentence into a Signal K Delta.
 * Supports RPM, XDR, DBT, DPT, RMC, GGA, VTG, HDG, HDM, HDT, MWV, MTW, VHW, RSA.
 */
export function parseNmea0183(
  rawSentence: string,
  sourceLabel = 'nmea0183'
): SignalKDelta | null {
  const trimmed = rawSentence.trim();
  if (!trimmed || (!trimmed.startsWith('$') && !trimmed.startsWith('!'))) {
    return null;
  }
  if (!verifyNmea0183Checksum(trimmed)) {
    return null;
  }

  const starIdx = trimmed.indexOf('*');
  const payload = starIdx >= 0 ? trimmed.slice(1, starIdx) : trimmed.slice(1);
  const fields = payload.split(',');
  const header = fields[0] ?? '';
  if (header.length < 5) return null;

  const talker = header.slice(0, 2);
  const formatter = header.slice(2).toUpperCase();
  const values: SignalKValueEntry[] = [];

  switch (formatter) {
    case 'RPM': {
      // $IIRPM,E,0,2400.0,0.0,A*xx
      const src = fields[1]; // E = Engine, S = Shaft
      const engNum = fields[2];
      const rpm = num(fields[3]);
      const status = fields[5];
      if ((src === 'E' || src === 'S') && rpm !== undefined && status !== 'V') {
        const eng = engNum === '1' || engNum === '2' ? (engNum === '1' ? 'starboard' : 'port') : mapEngineId(engNum);
        values.push({ path: `propulsion.${eng}.revolutions`, value: rpm / 60 });
      }
      break;
    }

    case 'XDR': {
      // $IIXDR,type,data,units,name,... (groups of 4)
      for (let i = 1; i + 3 < fields.length; i += 4) {
        const type = (fields[i] ?? '').toUpperCase();
        const val = num(fields[i + 1]);
        const unit = (fields[i + 2] ?? '').toUpperCase();
        const name = (fields[i + 3] ?? '').trim();
        if (val === undefined) continue;

        const lower = name.toLowerCase();
        const eng = lower.includes('stbd') || lower.includes('starboard') || lower.includes('eng2') || lower.endsWith('1')
          ? 'starboard'
          : 'port';

        if (type === 'C') {
          // Temperature
          const kelvin = unit === 'F' ? ((val - 32) * 5) / 9 + 273.15 : val + 273.15;
          if (lower.includes('oil')) {
            values.push({ path: `propulsion.${eng}.oilTemperature`, value: kelvin });
          } else if (lower.includes('exhaust')) {
            values.push({ path: `propulsion.${eng}.exhaustTemperature`, value: kelvin });
          } else if (lower.includes('water') || lower.includes('coolant') || lower.includes('eng')) {
            values.push({ path: `propulsion.${eng}.coolantTemperature`, value: kelvin });
          } else {
            values.push({ path: 'environment.outside.temperature', value: kelvin });
          }
        } else if (type === 'P') {
          // Pressure (B=bar, P=Pa, K=kPa, I=psi)
          let pa = val;
          if (unit === 'B') pa = val * 100000;
          else if (unit === 'K') pa = val * 1000;
          else if (unit === 'I' || unit === 'PSI') pa = val * 6894.757;

          if (lower.includes('oil')) {
            values.push({ path: `propulsion.${eng}.oilPressure`, value: pa });
          } else if (lower.includes('baro') || lower.includes('atmo')) {
            values.push({ path: 'environment.outside.pressure', value: pa });
          } else {
            values.push({ path: `propulsion.${eng}.oilPressure`, value: pa });
          }
        } else if (type === 'U') {
          // Voltage
          const bank = lower.includes('house') ? 'house' : lower.includes('stbd') || lower.includes('1') ? 'starboard' : 'port';
          values.push({ path: `electrical.batteries.${bank}.voltage`, value: val });
        } else if (type === 'I') {
          const bank = lower.includes('house') ? 'house' : lower.includes('stbd') ? 'starboard' : 'port';
          values.push({ path: `electrical.batteries.${bank}.current`, value: val });
        } else if (type === 'V' || type === 'E') {
          // Volume / Fluid level ratio
          const ratio = unit === 'P' ? val / 100 : val;
          if (lower.includes('fuel')) {
            const tankIdx = lower.includes('stbd') || lower.includes('1') ? 'starboard' : 'port';
            values.push({ path: `tanks.fuel.${tankIdx}.currentLevel`, value: Math.max(0, Math.min(1, ratio)) });
          } else if (lower.includes('water') || lower.includes('fresh')) {
            values.push({ path: 'tanks.freshWater.0.currentLevel', value: Math.max(0, Math.min(1, ratio)) });
          } else if (lower.includes('waste') || lower.includes('black') || lower.includes('hold')) {
            values.push({ path: 'tanks.blackWater.0.currentLevel', value: Math.max(0, Math.min(1, ratio)) });
          }
        } else if (type === 'A' && lower.includes('rudder')) {
          values.push({ path: 'steering.rudderAngle', value: val * DEG_TO_RAD });
        }
      }
      break;
    }

    case 'DBT': {
      // $SDDBT,feet,f,meters,M,fathoms,F*xx
      const meters = num(fields[3]);
      const feet = num(fields[1]);
      const fathoms = num(fields[5]);
      const depth =
        meters ?? (feet !== undefined ? feet * FEET_TO_M : fathoms !== undefined ? fathoms * FATHOMS_TO_M : undefined);
      if (depth !== undefined) {
        values.push({ path: 'environment.depth.belowTransducer', value: depth });
      }
      break;
    }

    case 'DPT': {
      // $SDDPT,depth_m,offset_m,max_range*xx
      const depth = num(fields[1]);
      const offset = num(fields[2]);
      if (depth !== undefined) {
        values.push({ path: 'environment.depth.belowTransducer', value: depth });
        if (offset !== undefined) {
          values.push({ path: 'environment.depth.surfaceToTransducer', value: offset });
          if (offset >= 0) {
            values.push({ path: 'environment.depth.belowSurface', value: depth + offset });
          } else {
            values.push({ path: 'environment.depth.belowKeel', value: depth + offset });
          }
        }
      }
      break;
    }

    case 'RMC': {
      // $GPRMC,time,status,lat,N,lon,W,sog_kn,cog_deg,date,var,E*xx
      if (fields[2] === 'V') break;
      const lat = parseNmeaLatLon(fields[3] ?? '', fields[4] ?? '');
      const lon = parseNmeaLatLon(fields[5] ?? '', fields[6] ?? '');
      const sog = num(fields[7]);
      const cog = num(fields[8]);
      const magVar = num(fields[10]);
      if (lat !== undefined && lon !== undefined) {
        values.push({ path: 'navigation.position', value: { latitude: lat, longitude: lon } });
      }
      if (sog !== undefined) {
        values.push({ path: 'navigation.speedOverGround', value: sog * KNOTS_TO_MS });
      }
      if (cog !== undefined) {
        values.push({ path: 'navigation.courseOverGroundTrue', value: cog * DEG_TO_RAD });
      }
      if (magVar !== undefined) {
        const sign = fields[11] === 'W' ? -1 : 1;
        values.push({ path: 'navigation.magneticVariation', value: sign * magVar * DEG_TO_RAD });
      }
      break;
    }

    case 'GGA': {
      const quality = num(fields[6]);
      if (quality === 0) break;
      const lat = parseNmeaLatLon(fields[2] ?? '', fields[3] ?? '');
      const lon = parseNmeaLatLon(fields[4] ?? '', fields[5] ?? '');
      if (lat !== undefined && lon !== undefined) {
        values.push({ path: 'navigation.position', value: { latitude: lat, longitude: lon } });
      }
      break;
    }

    case 'VTG': {
      const cogTrue = num(fields[1]);
      const cogMag = num(fields[3]);
      const sogKn = num(fields[5]);
      const sogKmh = num(fields[7]);
      if (cogTrue !== undefined) {
        values.push({ path: 'navigation.courseOverGroundTrue', value: cogTrue * DEG_TO_RAD });
      }
      if (cogMag !== undefined) {
        values.push({ path: 'navigation.courseOverGroundMagnetic', value: cogMag * DEG_TO_RAD });
      }
      const sog = sogKn !== undefined ? sogKn * KNOTS_TO_MS : sogKmh !== undefined ? sogKmh * KMH_TO_MS : undefined;
      if (sog !== undefined) {
        values.push({ path: 'navigation.speedOverGround', value: sog });
      }
      break;
    }

    case 'HDG': {
      const hdgMag = num(fields[1]);
      const magVar = num(fields[4]);
      if (hdgMag !== undefined) {
        values.push({ path: 'navigation.headingMagnetic', value: hdgMag * DEG_TO_RAD });
      }
      if (magVar !== undefined) {
        const sign = fields[5] === 'W' ? -1 : 1;
        values.push({ path: 'navigation.magneticVariation', value: sign * magVar * DEG_TO_RAD });
      }
      break;
    }

    case 'HDM': {
      const hdg = num(fields[1]);
      if (hdg !== undefined) {
        values.push({ path: 'navigation.headingMagnetic', value: hdg * DEG_TO_RAD });
      }
      break;
    }

    case 'HDT': {
      const hdg = num(fields[1]);
      if (hdg !== undefined) {
        values.push({ path: 'navigation.headingTrue', value: hdg * DEG_TO_RAD });
      }
      break;
    }

    case 'MWV': {
      // $WIMWV,angle,R/T,speed,N/M/K,A*xx
      if (fields[5] === 'V') break;
      const angle = num(fields[1]);
      const ref = (fields[2] ?? '').toUpperCase();
      const spd = num(fields[3]);
      const unit = (fields[4] ?? '').toUpperCase();
      if (angle !== undefined) {
        // Normalize 0..360 to -180..+180
        const signed = angle > 180 ? angle - 360 : angle;
        const path = ref === 'T' ? 'environment.wind.angleTrueWater' : 'environment.wind.angleApparent';
        values.push({ path, value: signed * DEG_TO_RAD });
      }
      if (spd !== undefined) {
        const ms = unit === 'N' ? spd * KNOTS_TO_MS : unit === 'K' ? spd * KMH_TO_MS : spd;
        const path = ref === 'T' ? 'environment.wind.speedTrue' : 'environment.wind.speedApparent';
        values.push({ path, value: ms });
      }
      break;
    }

    case 'MTW': {
      const temp = num(fields[1]);
      const unit = (fields[2] ?? 'C').toUpperCase();
      if (temp !== undefined) {
        const k = unit === 'F' ? ((temp - 32) * 5) / 9 + 273.15 : temp + 273.15;
        values.push({ path: 'environment.water.temperature', value: k });
      }
      break;
    }

    case 'VHW': {
      const stwKn = num(fields[5]);
      const stwKmh = num(fields[7]);
      const stw = stwKn !== undefined ? stwKn * KNOTS_TO_MS : stwKmh !== undefined ? stwKmh * KMH_TO_MS : undefined;
      if (stw !== undefined) {
        values.push({ path: 'navigation.speedThroughWater', value: stw });
      }
      break;
    }

    case 'RSA': {
      // $IIRSA,stbdAngle,A,portAngle,V*xx
      const angle = num(fields[1]);
      if (angle !== undefined && fields[2] !== 'V') {
        values.push({ path: 'steering.rudderAngle', value: angle * DEG_TO_RAD });
      }
      break;
    }

    default:
      return null;
  }

  if (values.length === 0) return null;

  return {
    context: 'vessels.self',
    updates: [
      {
        $source: `${sourceLabel}.${talker}`,
        source: { label: sourceLabel, type: 'NMEA0183', sentence: formatter },
        timestamp: new Date().toISOString(),
        values,
      },
    ],
  };
}
