import type { RawPacketEvent, SignalKDelta } from './types.js';
import { buildNmea0183Sentence } from './protocols/nmea0183.js';

export interface SimulatorControls {
  portThrottle: number; // 0..1 (0 = 650 RPM idle, 1 = 4200 RPM WOT)
  stbdThrottle: number; // 0..1
  faultPortOil: boolean;
  faultStbdTemp: boolean;
  faultShallow: boolean;
  shoreConnected: boolean;
}

/**
 * Realistic twin-engine boat simulator modeled on M/V The Dam Beaver
 * (1990 Chris-Craft 320 Express — Twin Crusader 454 V8s, 200 gal fuel,
 * Memphis Lower Mississippi River RM 735, plus Victron MultiPlus/SmartSolar).
 */
export class MarineSimulator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private tick = 0;
  private portHoursSec = 402.4 * 3600;
  private stbdHoursSec = 414.1 * 3600;
  private portFuel = 0.74;
  private stbdFuel = 0.71;
  private freshWater = 0.82;
  private holding = 0.24;
  private houseSoc = 0.91;
  private lat = 35.1458;
  private lon = -90.0419;
  private headingDeg = 204;

  public controls: SimulatorControls = {
    portThrottle: 0.68, // ~3,100 RPM cruise
    stbdThrottle: 0.69,
    faultPortOil: false,
    faultStbdTemp: false,
    faultShallow: false,
    shoreConnected: false,
  };

  start(
    onDelta: (delta: SignalKDelta) => void,
    onRaw?: (packet: RawPacketEvent) => void,
    intervalMs = 500
  ): void {
    this.stop();
    const step = () => {
      this.tick += 1;
      const dt = intervalMs / 1000;
      const wobble = Math.sin(this.tick * 0.31);
      const wobble2 = Math.cos(this.tick * 0.23);

      const portRpm = 620 + this.controls.portThrottle * 3580 + wobble * 18;
      const stbdRpm = 620 + this.controls.stbdThrottle * 3580 + wobble2 * 22;
      const avgThrottle = (this.controls.portThrottle + this.controls.stbdThrottle) / 2;

      // Speed curve matching Aug 2026 survey trial run (4 mph @ 600, 20 mph @ 3500, 30 mph @ 4200)
      const sogMph = Math.max(0, 3.2 + Math.pow(avgThrottle, 1.35) * 27.2 + wobble * 0.25);
      const sogMs = sogMph / 2.236936;

      // Oil pressure (PSI -> Pa) & coolant temp (°F -> K)
      const portOilPsi = this.controls.faultPortOil
        ? 11 + wobble * 1.2
        : 32 + this.controls.portThrottle * 24 + wobble * 0.8;
      const stbdOilPsi = 33 + this.controls.stbdThrottle * 23 + wobble2 * 0.8;

      const portTempF = 166 + this.controls.portThrottle * 14 + wobble * 0.6;
      const stbdTempF = this.controls.faultStbdTemp
        ? 214 + wobble2 * 1.5
        : 168 + this.controls.stbdThrottle * 13 + wobble2 * 0.6;

      // Fuel burn rate (GPH -> m³/s)
      const portGph = 1.4 + Math.pow(this.controls.portThrottle, 2.1) * 21;
      const stbdGph = 1.4 + Math.pow(this.controls.stbdThrottle, 2.1) * 21;
      this.portFuel = Math.max(0.04, this.portFuel - (portGph / 3600 / 100) * dt * 12);
      this.stbdFuel = Math.max(0.04, this.stbdFuel - (stbdGph / 3600 / 100) * dt * 12);

      this.portHoursSec += dt;
      this.stbdHoursSec += dt;

      // Gently drift downriver on the Mississippi
      this.headingDeg = (204 + Math.sin(this.tick * 0.08) * 6 + 360) % 360;
      const hdgRad = (this.headingDeg * Math.PI) / 180;
      this.lat += (Math.cos(hdgRad) * sogMs * dt) / 111320;
      this.lon += (Math.sin(hdgRad) * sogMs * dt) / (111320 * Math.cos((this.lat * Math.PI) / 180));

      const depthFt = this.controls.faultShallow
        ? 3.8 + wobble * 0.3
        : 24.5 + Math.sin(this.tick * 0.14) * 5.2;
      const depthM = depthFt * 0.3048;

      // Victron electrical state
      const solarW = this.controls.shoreConnected ? 18 : 245 + wobble * 16;
      const shoreW = this.controls.shoreConnected ? 1180 + wobble * 25 : 0;
      const acLoadW = 420 + wobble2 * 30;
      const houseV = this.controls.shoreConnected ? 13.7 : 13.15 + wobble * 0.05;
      const houseA = this.controls.shoreConnected ? 22.4 : -6.8 + solarW / houseV;
      this.houseSoc = Math.max(0.25, Math.min(1, this.houseSoc + (houseA * dt) / 360000));

      const nowIso = new Date().toISOString();

      onDelta({
        context: 'vessels.self',
        updates: [
          {
            $source: 'sim.actisense-emu1',
            source: { label: 'Actisense EMU-1 (Sim)', type: 'NMEA2000', pgn: 127488 },
            timestamp: nowIso,
            values: [
              { path: 'propulsion.port.revolutions', value: portRpm / 60 },
              { path: 'propulsion.starboard.revolutions', value: stbdRpm / 60 },
              { path: 'propulsion.port.oilPressure', value: portOilPsi * 6894.757 },
              { path: 'propulsion.starboard.oilPressure', value: stbdOilPsi * 6894.757 },
              { path: 'propulsion.port.coolantTemperature', value: ((portTempF - 32) * 5) / 9 + 273.15 },
              { path: 'propulsion.starboard.coolantTemperature', value: ((stbdTempF - 32) * 5) / 9 + 273.15 },
              { path: 'propulsion.port.alternatorVoltage', value: 13.8 + wobble * 0.06 },
              { path: 'propulsion.starboard.alternatorVoltage', value: 13.9 + wobble2 * 0.06 },
              { path: 'propulsion.port.fuel.rate', value: portGph / (3600 * 264.172) },
              { path: 'propulsion.starboard.fuel.rate', value: stbdGph / (3600 * 264.172) },
              { path: 'propulsion.port.runTime', value: this.portHoursSec },
              { path: 'propulsion.starboard.runTime', value: this.stbdHoursSec },
              { path: 'tanks.fuel.port.currentLevel', value: this.portFuel },
              { path: 'tanks.fuel.starboard.currentLevel', value: this.stbdFuel },
              { path: 'tanks.freshWater.0.currentLevel', value: this.freshWater },
              { path: 'tanks.blackWater.0.currentLevel', value: this.holding },
              { path: 'electrical.batteries.port.voltage', value: 13.7 + wobble * 0.04 },
              { path: 'electrical.batteries.starboard.voltage', value: 13.8 + wobble2 * 0.04 },
            ],
          },
          {
            $source: 'sim.navico-gofree',
            source: { label: 'Navico GoFree (Sim)', type: 'NavicoGoFree' },
            timestamp: nowIso,
            values: [
              { path: 'navigation.speedOverGround', value: sogMs },
              { path: 'navigation.speedThroughWater', value: Math.max(0, sogMs - 0.85) },
              { path: 'navigation.headingMagnetic', value: hdgRad },
              { path: 'navigation.courseOverGroundTrue', value: hdgRad },
              { path: 'navigation.position', value: { latitude: this.lat, longitude: this.lon } },
              { path: 'environment.depth.belowTransducer', value: depthM },
              { path: 'environment.water.temperature', value: 294.26 }, // 70°F
              { path: 'environment.wind.speedApparent', value: 5.4 + wobble * 0.6 },
              { path: 'environment.wind.angleApparent', value: ((28 + wobble2 * 8) * Math.PI) / 180 },
              { path: 'steering.rudderAngle', value: (Math.sin(this.tick * 0.12) * 5 * Math.PI) / 180 },
            ],
          },
          {
            $source: 'sim.victron-venus',
            source: { label: 'Victron Cerbo GX (Sim)', type: 'VictronVenus' },
            timestamp: nowIso,
            values: [
              { path: 'electrical.batteries.house.voltage', value: houseV },
              { path: 'electrical.batteries.house.current', value: houseA },
              { path: 'electrical.batteries.house.power', value: houseV * houseA },
              { path: 'electrical.batteries.house.capacity.stateOfCharge', value: this.houseSoc },
              { path: 'electrical.solar.0.power', value: solarW },
              { path: 'electrical.ac.shore.power', value: shoreW },
              { path: 'electrical.ac.load.power', value: acLoadW },
              {
                path: 'electrical.inverters.0.inverterMode',
                value: this.controls.shoreConnected ? 'Float (Shore)' : 'Inverting',
              },
            ],
          },
        ],
      });

      if (onRaw) {
        const now = Date.now();
        // Emit realistic sample bus traffic for the Raw Bus Monitor
        const pRpmHex = Math.round(portRpm * 4)
          .toString(16)
          .padStart(4, '0')
          .toUpperCase();
        const lo = pRpmHex.slice(2, 4);
        const hi = pRpmHex.slice(0, 2);
        onRaw({
          connectionId: 'sim-dam-beaver',
          protocol: 'actisense-w2k',
          timestamp: now,
          direction: 'rx',
          raw: `A${(now % 86400000).toString().padStart(8, '0')} 01FF2 1F200 00 ${lo} ${hi} FF FF 7F FF FF`,
          decodedPaths: ['propulsion.port.revolutions'],
        });

        if (this.tick % 2 === 0) {
          onRaw({
            connectionId: 'sim-dam-beaver',
            protocol: 'nmea0183-tcp',
            timestamp: now,
            direction: 'rx',
            raw: buildNmea0183Sentence(
              `SDDBT,${depthFt.toFixed(1)},f,${depthM.toFixed(1)},M,${(depthM / 1.8288).toFixed(1)},F`
            ),
            decodedPaths: ['environment.depth.belowTransducer'],
          });
        } else {
          onRaw({
            connectionId: 'sim-dam-beaver',
            protocol: 'victron-venus',
            timestamp: now,
            direction: 'rx',
            raw: `N/c0619ab34f12/system/0/Dc/Battery/Soc {"value":${(this.houseSoc * 100).toFixed(1)}}`,
            decodedPaths: ['electrical.batteries.house.capacity.stateOfCharge'],
          });
        }
      }
    };

    step();
    this.timer = setInterval(step, intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
