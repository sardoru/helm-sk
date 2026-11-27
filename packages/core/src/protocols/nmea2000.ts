import type { SignalKDelta, SignalKValueEntry } from '../types.js';

export interface N2kMessage {
  pgn: number;
  src: number;
  dst: number;
  prio: number;
  data: Uint8Array;
  timestamp: string;
}

const FAST_PACKET_PGNS = new Set<number>([
  127489, // Engine Parameters, Dynamic (26 bytes)
  127506, // DC Detailed Status
  129029, // GNSS Position Data
  129038, // AIS Class A
  129039, // AIS Class B
]);

interface FastPacketBuffer {
  seq: number;
  expectedLen: number;
  receivedFrames: number;
  totalFrames: number;
  bytes: number[];
  updatedAt: number;
}

/**
 * Stateful NMEA 2000 Fast-Packet reassembler + wire-format parser
 * supporting Actisense W2K-1/W2K-2 (N2K ASCII & Actisense Raw) and
 * Yacht Devices YDWG-02 (RAW ASCII CAN format).
 */
export class Nmea2000Parser {
  private readonly fastPackets = new Map<string, FastPacketBuffer>();

  /**
   * Parse a line from Actisense W2K-1/W2K-2 (N2K ASCII / Raw) OR Yacht Devices YDWG-02 (RAW CAN).
   */
  parseLine(line: string, sourceLabel = 'nmea2000'): SignalKDelta | null {
    const trimmed = line.trim();
    if (!trimmed) return null;

    // 1. Yacht Devices YDWG-02 RAW format:
    //    HH:MM:SS.mmm R 09F20000 B0 B1 B2 B3 B4 B5 B6 B7
    //    or without timestamp: 09F20000 B0 B1 ...
    const ydwg = this.parseYdwgLine(trimmed);
    if (ydwg) {
      const assembled = this.assembleIfFastPacket(ydwg);
      return assembled ? decodeN2kPgn(assembled, sourceLabel) : null;
    }

    // 2. Actisense N2K ASCII / Raw formats:
    //    Format A (Actisense N2K ASCII from W2K-1/W2K-2):
    //      A000123.456 01 1F200 00 11 22 33 44 55 66 77  (or: HH:MM:SS.mmm 02 1F200 ...)
    //      Note: Actisense N2K ASCII already reassembles fast packets!
    //    Format B (Actisense Raw CSV / Canboat style):
    //      2026-11-26T12:00:00.000Z,2,127488,1,255,8,00,c8,32,00,00,ff,ff,ff
    const actisense = this.parseActisenseLine(trimmed);
    if (actisense) {
      const assembled =
        actisense.data.length <= 8 && FAST_PACKET_PGNS.has(actisense.pgn)
          ? this.assembleIfFastPacket(actisense)
          : actisense;
      return assembled ? decodeN2kPgn(assembled, sourceLabel) : null;
    }

    return null;
  }

  private parseYdwgLine(line: string): N2kMessage | null {
    // Example: 12:34:56.789 R 09F20001 00 C8 32 00 00 FF FF FF
    const m = line.match(
      /^(?:(\d{2}:\d{2}:\d{2}\.\d{3})\s+)?([RT]\s+)?([0-9A-Fa-f]{8})\s+((?:[0-9A-Fa-f]{2}\s*){1,8})$/
    );
    if (!m) return null;

    const canId = parseInt(m[3]!, 16) >>> 0;
    const hexBytes = m[4]!.trim().split(/\s+/);
    const data = new Uint8Array(hexBytes.map((h) => parseInt(h, 16)));
    const { prio, pgn, src, dst } = decodeCanId(canId);

    return {
      pgn,
      src,
      dst,
      prio,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  private parseActisenseLine(line: string): N2kMessage | null {
    // Format B: CSV Canboat / Actisense Raw
    // 2026-11-26T22:00:00.000Z,2,127488,0,255,8,00,c8,32,00,00,ff,ff,ff
    if (line.includes(',')) {
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length >= 7) {
        const prio = parseInt(parts[1]!, 10);
        const pgn = parseInt(parts[2]!, 10);
        const src = parseInt(parts[3]!, 10);
        const dst = parseInt(parts[4]!, 10);
        const len = parseInt(parts[5]!, 10);
        if (Number.isFinite(pgn) && Number.isFinite(len) && parts.length >= 6 + len) {
          const data = new Uint8Array(
            parts.slice(6, 6 + len).map((h) => parseInt(h, 16))
          );
          return {
            pgn,
            src: Number.isFinite(src) ? src : 0,
            dst: Number.isFinite(dst) ? dst : 255,
            prio: Number.isFinite(prio) ? prio : 2,
            data,
            timestamp: parts[0]!.includes('T') ? parts[0]! : new Date().toISOString(),
          };
        }
      }
      return null;
    }

    // Format A: Actisense W2K N2K ASCII
    // e.g. A123456.789 01FF2 1F200 00C8320000FFFFFF
    // or   A123456.789 23 1F200 00 C8 32 00 00 FF FF FF
    // or   12:34:56.789 01 1F200 00 C8 32 ...
    const tokens = line.split(/\s+/);
    if (tokens.length < 4) return null;

    // Detect A<timestamp> or HH:MM:SS.mmm prefix
    const first = tokens[0]!;
    if (!first.startsWith('A') && !/^\d{2}:\d{2}:\d{2}/.test(first)) {
      return null;
    }

    // Token 1: either combined 5-hex (src[2] dst[2] prio[1]) OR 2-hex src
    // Token 2: 5-hex PGN (e.g. 1F200 = 127488, 1F201 = 127489)
    const tok1 = tokens[1]!;
    const tok2 = tokens[2]!;
    if (!/^[0-9A-Fa-f]{4,6}$/.test(tok2)) return null;

    const pgn = parseInt(tok2, 16);
    if (!Number.isFinite(pgn)) return null;

    let src = 0;
    let dst = 255;
    let prio = 2;
    if (tok1.length === 5 && /^[0-9A-Fa-f]{5}$/.test(tok1)) {
      src = parseInt(tok1.slice(0, 2), 16);
      dst = parseInt(tok1.slice(2, 4), 16);
      prio = parseInt(tok1.slice(4, 5), 16);
    } else if (/^[0-9A-Fa-f]{1,2}$/.test(tok1)) {
      src = parseInt(tok1, 16);
    }

    const payloadTokens = tokens.slice(3);
    let bytes: number[];
    if (payloadTokens.length === 1 && payloadTokens[0]!.length >= 2 && payloadTokens[0]!.length % 2 === 0) {
      // Packed hex string (e.g. 00C8320000FFFFFF)
      const hex = payloadTokens[0]!;
      bytes = [];
      for (let i = 0; i < hex.length; i += 2) {
        bytes.push(parseInt(hex.slice(i, i + 2), 16));
      }
    } else {
      bytes = payloadTokens
        .filter((t) => /^[0-9A-Fa-f]{2}$/.test(t))
        .map((t) => parseInt(t, 16));
    }
    if (bytes.length === 0) return null;

    return {
      pgn,
      src,
      dst,
      prio,
      data: new Uint8Array(bytes),
      timestamp: new Date().toISOString(),
    };
  }

  private assembleIfFastPacket(msg: N2kMessage): N2kMessage | null {
    if (!FAST_PACKET_PGNS.has(msg.pgn) || msg.data.length > 8) {
      return msg;
    }
    if (msg.data.length < 2) return null;

    const key = `${msg.src}:${msg.pgn}`;
    const frameCounter = msg.data[0]! & 0x1f;
    const seq = (msg.data[0]! >> 5) & 0x07;

    if (frameCounter === 0) {
      const expectedLen = msg.data[1]!;
      const initialBytes = Array.from(msg.data.slice(2));
      const totalFrames = 1 + Math.ceil(Math.max(0, expectedLen - 6) / 7);
      if (initialBytes.length >= expectedLen) {
        return { ...msg, data: new Uint8Array(initialBytes.slice(0, expectedLen)) };
      }
      this.fastPackets.set(key, {
        seq,
        expectedLen,
        receivedFrames: 1,
        totalFrames,
        bytes: initialBytes,
        updatedAt: Date.now(),
      });
      return null;
    }

    const buf = this.fastPackets.get(key);
    if (!buf || buf.seq !== seq || Date.now() - buf.updatedAt > 2000) {
      this.fastPackets.delete(key);
      return null;
    }

    const chunk = Array.from(msg.data.slice(1));
    const offset = 6 + (frameCounter - 1) * 7;
    for (let i = 0; i < chunk.length; i++) {
      buf.bytes[offset + i] = chunk[i]!;
    }
    buf.receivedFrames += 1;
    buf.updatedAt = Date.now();

    if (buf.receivedFrames >= buf.totalFrames || buf.bytes.length >= buf.expectedLen) {
      this.fastPackets.delete(key);
      return {
        ...msg,
        data: new Uint8Array(buf.bytes.slice(0, buf.expectedLen)),
      };
    }

    return null;
  }
}

export function decodeCanId(canId: number): {
  prio: number;
  pgn: number;
  src: number;
  dst: number;
} {
  const src = canId & 0xff;
  const ps = (canId >> 8) & 0xff;
  const pf = (canId >> 16) & 0xff;
  const dp = (canId >> 24) & 0x01;
  const prio = (canId >> 26) & 0x07;

  let pgn: number;
  let dst: number;
  if (pf < 240) {
    pgn = (dp << 16) | (pf << 8);
    dst = ps;
  } else {
    pgn = (dp << 16) | (pf << 8) | ps;
    dst = 255;
  }
  return { prio, pgn, src, dst };
}

export function encodeCanId(pgn: number, src = 0, prio = 2, dst = 255): number {
  const pf = (pgn >> 8) & 0xff;
  const ps = pf < 240 ? dst : pgn & 0xff;
  const dp = (pgn >> 16) & 0x01;
  return (((prio & 0x07) << 26) | (dp << 24) | (pf << 16) | (ps << 8) | (src & 0xff)) >>> 0;
}

// Little-endian helpers with NMEA 2000 "not available" sentinel checks
function u8(d: Uint8Array, off: number): number | undefined {
  if (off >= d.length) return undefined;
  const v = d[off]!;
  return v === 0xff ? undefined : v;
}

function u16(d: Uint8Array, off: number): number | undefined {
  if (off + 1 >= d.length) return undefined;
  const v = d[off]! | (d[off + 1]! << 8);
  return v === 0xffff ? undefined : v;
}

function i16(d: Uint8Array, off: number): number | undefined {
  if (off + 1 >= d.length) return undefined;
  const raw = d[off]! | (d[off + 1]! << 8);
  if (raw === 0x7fff || raw === 0xffff) return undefined;
  return raw >= 0x8000 ? raw - 0x10000 : raw;
}

function u32(d: Uint8Array, off: number): number | undefined {
  if (off + 3 >= d.length) return undefined;
  const v = (d[off]! | (d[off + 1]! << 8) | (d[off + 2]! << 16) | (d[off + 3]! << 24)) >>> 0;
  return v === 0xffffffff ? undefined : v;
}

function i32(d: Uint8Array, off: number): number | undefined {
  if (off + 3 >= d.length) return undefined;
  const v = d[off]! | (d[off + 1]! << 8) | (d[off + 2]! << 16) | (d[off + 3]! << 24);
  return v === 0x7fffffff ? undefined : v;
}

function engineInstanceName(inst: number): string {
  if (inst === 0) return 'port';
  if (inst === 1) return 'starboard';
  return `engine${inst}`;
}

const FLUID_TYPES: Record<number, string> = {
  0: 'fuel',
  1: 'freshWater',
  2: 'wasteWater',
  3: 'liveWell',
  4: 'lubrication',
  5: 'blackWater',
};

const ENGINE_DISCRETE_STATUS_1: Array<[number, string]> = [
  [0, 'checkEngine'],
  [1, 'overTemperature'],
  [2, 'lowOilPressure'],
  [3, 'lowOilLevel'],
  [4, 'lowFuelPressure'],
  [5, 'lowSystemVoltage'],
  [6, 'lowCoolantLevel'],
  [7, 'waterFlow'],
  [8, 'waterInFuel'],
  [9, 'chargeIndicator'],
  [10, 'preheatIndicator'],
  [11, 'highBoostPressure'],
  [12, 'revLimitExceeded'],
  [13, 'egrSystem'],
  [14, 'throttlePositionSensor'],
  [15, 'emergencyStop'],
];

/**
 * Decode an assembled NMEA 2000 PGN payload into a Signal K Delta.
 */
export function decodeN2kPgn(
  msg: N2kMessage,
  sourceLabel = 'nmea2000'
): SignalKDelta | null {
  const { pgn, data, src } = msg;
  const values: SignalKValueEntry[] = [];

  switch (pgn) {
    case 127488: {
      // Engine Parameters, Rapid Update
      // byte 0: Engine Instance
      // byte 1-2: Engine Speed (u16, 0.25 RPM)
      // byte 3-4: Boost Pressure (u16, 100 Pa)
      // byte 5: Tilt/Trim (i8, %)
      const inst = u8(data, 0) ?? 0;
      const eng = engineInstanceName(inst);
      const rpmRaw = u16(data, 1);
      const boostRaw = u16(data, 3);
      const trimRaw = data.length > 5 && data[5] !== 0x7f && data[5] !== 0xff
        ? (data[5]! > 127 ? data[5]! - 256 : data[5]!)
        : undefined;

      if (rpmRaw !== undefined) {
        const rpm = rpmRaw * 0.25;
        values.push({ path: `propulsion.${eng}.revolutions`, value: rpm / 60 });
      }
      if (boostRaw !== undefined) {
        values.push({ path: `propulsion.${eng}.boostPressure`, value: boostRaw * 100 });
      }
      if (trimRaw !== undefined) {
        values.push({ path: `propulsion.${eng}.drive.trimState`, value: trimRaw / 100 });
      }
      break;
    }

    case 127489: {
      // Engine Parameters, Dynamic (26 bytes)
      // 0: Instance
      // 1-2: Oil Pressure (u16, 100 Pa)
      // 3-4: Oil Temp (u16, 0.1 K)
      // 5-6: Coolant Temp (u16, 0.01 K)
      // 7-8: Alternator Potential (i16, 0.01 V)
      // 9-10: Fuel Rate (i16, 0.1 L/h -> m³/s)
      // 11-14: Total Engine Hours (u32, 1 s)
      // 15-16: Coolant Pressure (u16, 100 Pa)
      // 17-18: Fuel Pressure (u16, 1000 Pa)
      // 20-21: Discrete Status 1 (u16 bitmask)
      // 24: Engine Load (i8, %)
      const inst = u8(data, 0) ?? 0;
      const eng = engineInstanceName(inst);
      const oilPress = u16(data, 1);
      const oilTemp = u16(data, 3);
      const coolTemp = u16(data, 5);
      const altVolt = i16(data, 7);
      const fuelRate = i16(data, 9);
      const runTime = u32(data, 11);
      const coolPress = u16(data, 15);
      const fuelPress = u16(data, 17);
      const status1 = data.length >= 22 ? (data[20]! | (data[21]! << 8)) : undefined;

      if (oilPress !== undefined) {
        values.push({ path: `propulsion.${eng}.oilPressure`, value: oilPress * 100 });
      }
      if (oilTemp !== undefined) {
        values.push({ path: `propulsion.${eng}.oilTemperature`, value: oilTemp * 0.1 });
      }
      if (coolTemp !== undefined) {
        values.push({ path: `propulsion.${eng}.coolantTemperature`, value: coolTemp * 0.01 });
      }
      if (altVolt !== undefined) {
        values.push({ path: `propulsion.${eng}.alternatorVoltage`, value: altVolt * 0.01 });
      }
      if (fuelRate !== undefined && fuelRate >= 0) {
        // 0.1 L/h -> m³/s (1 L = 0.001 m³, 1 h = 3600 s)
        values.push({ path: `propulsion.${eng}.fuel.rate`, value: (fuelRate * 0.1) / 3600000 });
      }
      if (runTime !== undefined) {
        values.push({ path: `propulsion.${eng}.runTime`, value: runTime });
      }
      if (coolPress !== undefined) {
        values.push({ path: `propulsion.${eng}.coolantPressure`, value: coolPress * 100 });
      }
      if (fuelPress !== undefined) {
        values.push({ path: `propulsion.${eng}.fuel.pressure`, value: fuelPress * 1000 });
      }
      if (status1 !== undefined && status1 !== 0xffff) {
        for (const [bit, alarmKey] of ENGINE_DISCRETE_STATUS_1) {
          const active = ((status1 >> bit) & 1) === 1;
          if (active || alarmKey === 'overTemperature' || alarmKey === 'lowOilPressure') {
            values.push({
              path: `notifications.propulsion.${eng}.${alarmKey}`,
              value: active
                ? { state: 'alarm', message: `${eng.toUpperCase()} ${alarmKey}` }
                : { state: 'normal', message: '' },
            });
          }
        }
      }
      break;
    }

    case 127505: {
      // Fluid Level
      // byte 0: low nibble = Instance, high nibble = Fluid Type
      // byte 1-2: Level (i16, 0.004 %)
      // byte 3-6: Capacity (u32, 0.1 L -> m³)
      if (data.length < 3) break;
      const inst = data[0]! & 0x0f;
      const ftype = (data[0]! >> 4) & 0x0f;
      const tankType = FLUID_TYPES[ftype] ?? 'fuel';
      const tankId =
        tankType === 'fuel'
          ? inst === 0
            ? 'port'
            : inst === 1
            ? 'starboard'
            : String(inst)
          : String(inst);
      const lvlRaw = i16(data, 1);
      const capRaw = u32(data, 3);
      if (lvlRaw !== undefined) {
        const ratio = Math.max(0, Math.min(1, (lvlRaw * 0.004) / 100));
        values.push({ path: `tanks.${tankType}.${tankId}.currentLevel`, value: ratio });
      }
      if (capRaw !== undefined) {
        values.push({ path: `tanks.${tankType}.${tankId}.capacity`, value: (capRaw * 0.1) / 1000 });
      }
      break;
    }

    case 127508: {
      // Battery Status
      // 0: Instance, 1-2: Voltage (i16, 0.01V), 3-4: Current (i16, 0.1A), 5-6: Temp (u16, 0.01K)
      const inst = u8(data, 0) ?? 0;
      const bank = inst === 0 ? 'port' : inst === 1 ? 'starboard' : inst === 2 ? 'house' : String(inst);
      const volt = i16(data, 1);
      const curr = i16(data, 3);
      const temp = u16(data, 5);
      if (volt !== undefined) {
        values.push({ path: `electrical.batteries.${bank}.voltage`, value: volt * 0.01 });
      }
      if (curr !== undefined) {
        values.push({ path: `electrical.batteries.${bank}.current`, value: curr * 0.1 });
      }
      if (temp !== undefined) {
        values.push({ path: `electrical.batteries.${bank}.temperature`, value: temp * 0.01 });
      }
      break;
    }

    case 127245: {
      // Rudder (bytes 4-5: i16, 0.0001 rad)
      const pos = i16(data, 4);
      if (pos !== undefined) {
        values.push({ path: 'steering.rudderAngle', value: pos * 0.0001 });
      }
      break;
    }

    case 127250: {
      // Vessel Heading: 1-2 Heading (u16, 0.0001 rad), 7 bits 0-1 Reference (0=True, 1=Mag)
      const hdg = u16(data, 1);
      const ref = data.length > 7 ? data[7]! & 0x03 : 1;
      if (hdg !== undefined) {
        const path = ref === 0 ? 'navigation.headingTrue' : 'navigation.headingMagnetic';
        values.push({ path, value: hdg * 0.0001 });
      }
      break;
    }

    case 128259: {
      // Speed Water Referenced: 1-2 STW (u16, 0.01 m/s)
      const stw = u16(data, 1);
      if (stw !== undefined) {
        values.push({ path: 'navigation.speedThroughWater', value: stw * 0.01 });
      }
      break;
    }

    case 128267: {
      // Water Depth: 1-4 Depth (u32, 0.01 m), 5-6 Offset (i16, 0.001 m)
      const depth = u32(data, 1);
      const offset = i16(data, 5);
      if (depth !== undefined) {
        const dMeters = depth * 0.01;
        values.push({ path: 'environment.depth.belowTransducer', value: dMeters });
        if (offset !== undefined) {
          const offM = offset * 0.001;
          values.push({ path: 'environment.depth.surfaceToTransducer', value: offM });
          values.push({ path: 'environment.depth.belowSurface', value: dMeters + offM });
        }
      }
      break;
    }

    case 129025: {
      // Position, Rapid Update: 0-3 Lat (i32, 1e-7 deg), 4-7 Lon (i32, 1e-7 deg)
      const lat = i32(data, 0);
      const lon = i32(data, 4);
      if (lat !== undefined && lon !== undefined) {
        values.push({
          path: 'navigation.position',
          value: { latitude: lat * 1e-7, longitude: lon * 1e-7 },
        });
      }
      break;
    }

    case 129026: {
      // COG & SOG Rapid: 1 bits 0-1 Ref, 2-3 COG (u16, 0.0001 rad), 4-5 SOG (u16, 0.01 m/s)
      const cog = u16(data, 2);
      const sog = u16(data, 4);
      const ref = data.length > 1 ? data[1]! & 0x03 : 0;
      if (cog !== undefined) {
        const path = ref === 1 ? 'navigation.courseOverGroundMagnetic' : 'navigation.courseOverGroundTrue';
        values.push({ path, value: cog * 0.0001 });
      }
      if (sog !== undefined) {
        values.push({ path: 'navigation.speedOverGround', value: sog * 0.01 });
      }
      break;
    }

    case 130306: {
      // Wind Data: 1-2 Speed (u16, 0.01 m/s), 3-4 Angle (u16, 0.0001 rad), 5 bits 0-2 Ref (2=Apparent, 3=True boat)
      const spd = u16(data, 1);
      const ang = u16(data, 3);
      const ref = data.length > 5 ? data[5]! & 0x07 : 2;
      if (spd !== undefined) {
        values.push({
          path: ref === 2 ? 'environment.wind.speedApparent' : 'environment.wind.speedTrue',
          value: spd * 0.01,
        });
      }
      if (ang !== undefined) {
        let rad = ang * 0.0001;
        if (rad > Math.PI) rad -= 2 * Math.PI;
        values.push({
          path: ref === 2 ? 'environment.wind.angleApparent' : 'environment.wind.angleTrueWater',
          value: rad,
        });
      }
      break;
    }

    case 130310: {
      // Environmental Parameters: 1-2 Water Temp (u16, 0.01 K), 3-4 Outside Air Temp (u16, 0.01 K), 5-6 Pressure (u16, 100 Pa)
      const wt = u16(data, 1);
      const at = u16(data, 3);
      const pr = u16(data, 5);
      if (wt !== undefined) values.push({ path: 'environment.water.temperature', value: wt * 0.01 });
      if (at !== undefined) values.push({ path: 'environment.outside.temperature', value: at * 0.01 });
      if (pr !== undefined) values.push({ path: 'environment.outside.pressure', value: pr * 100 });
      break;
    }

    case 130311: {
      // Environmental Parameters (newer): 1 temp src, 2-3 temp (0.01K), 6-7 pressure (100Pa)
      const tempSrc = data.length > 1 ? data[1]! & 0x3f : 0;
      const temp = u16(data, 2);
      const pr = u16(data, 6);
      if (temp !== undefined) {
        const path = tempSrc === 0 ? 'environment.water.temperature' : 'environment.outside.temperature';
        values.push({ path, value: temp * 0.01 });
      }
      if (pr !== undefined) {
        values.push({ path: 'environment.outside.pressure', value: pr * 100 });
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
        $source: `${sourceLabel}.${src}`,
        source: { label: sourceLabel, type: 'NMEA2000', src: String(src), pgn },
        timestamp: msg.timestamp,
        values,
      },
    ],
  };
}
