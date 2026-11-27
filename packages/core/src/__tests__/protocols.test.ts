import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AlarmEngine,
  Nmea2000Parser,
  SignalKStore,
  buildGoFreeDataRequest,
  buildNmea0183Sentence,
  convertSI,
  encodeCanId,
  parseGoFreeBeacon,
  parseGoFreeMessage,
  parseNmea0183,
  parseVictronVenusMqtt,
  parseVictronVrmDiagnostics,
} from '../../dist/index.js';

test('NMEA 0183 parses RPM, XDR, DBT, RMC, and rejects bad checksums', () => {
  const rpm = parseNmea0183(buildNmea0183Sentence('IIRPM,E,0,3500.0,0.0,A'));
  assert.ok(rpm);
  assert.equal(rpm.updates[0]?.values[0]?.path, 'propulsion.port.revolutions');
  assert.ok(Math.abs((rpm.updates[0]?.values[0]?.value as number) - 3500 / 60) < 0.001);

  const bad = parseNmea0183('$IIRPM,E,0,3500.0,0.0,A*00');
  assert.equal(bad, null);

  const dbt = parseNmea0183(buildNmea0183Sentence('SDDBT,24.6,f,7.5,M,4.1,F'));
  assert.ok(dbt);
  assert.equal(dbt.updates[0]?.values[0]?.path, 'environment.depth.belowTransducer');
  assert.equal(dbt.updates[0]?.values[0]?.value, 7.5);

  const xdr = parseNmea0183(
    buildNmea0183Sentence('IIXDR,P,45.0,I,PortOil,C,175.0,F,PortCoolant,U,13.6,V,HouseBatt')
  );
  assert.ok(xdr);
  const paths = xdr.updates[0]!.values.map((v) => v.path);
  assert.deepEqual(paths, [
    'propulsion.port.oilPressure',
    'propulsion.port.coolantTemperature',
    'electrical.batteries.house.voltage',
  ]);

  const rmc = parseNmea0183(
    buildNmea0183Sentence('GPRMC,225000,A,3508.747,N,09002.512,W,17.4,204.0,261126,1.2,W')
  );
  assert.ok(rmc);
  const pos = rmc.updates[0]!.values.find((v) => v.path === 'navigation.position')?.value as {
    latitude: number;
    longitude: number;
  };
  assert.ok(Math.abs(pos.latitude - 35.145783) < 0.001);
  assert.ok(Math.abs(pos.longitude - -90.041867) < 0.001);
});

test('NMEA 2000 parses Actisense W2K N2K ASCII (PGN 127488 & 127505)', () => {
  const parser = new Nmea2000Parser();
  // PGN 127488 (0x1F200): inst=0 (port), RPM=3500 => raw 14000 = 0x36B0 (LE: B0 36)
  const delta = parser.parseLine('A001234.567 01FF2 1F200 00 B0 36 FF FF 7F FF FF', 'actisense-w2k');
  assert.ok(delta);
  assert.equal(delta.updates[0]!.values[0]!.path, 'propulsion.port.revolutions');
  assert.ok(Math.abs((delta.updates[0]!.values[0]!.value as number) * 60 - 3500) < 0.1);

  // PGN 127505 (0x1F211): fluidType=0 (fuel), inst=1 (stbd) -> byte0 = 0x01; level = 75% => 75/0.004 = 18750 = 0x493E (LE: 3E 49)
  const fuel = parser.parseLine('A001235.000 02FF2 1F211 01 3E 49 FF FF FF FF FF', 'actisense-w2k');
  assert.ok(fuel);
  assert.equal(fuel.updates[0]!.values[0]!.path, 'tanks.fuel.starboard.currentLevel');
  assert.ok(Math.abs((fuel.updates[0]!.values[0]!.value as number) - 0.75) < 0.001);
});

test('NMEA 2000 reassembles Yacht Devices YDWG-02 Fast-Packet PGN 127489 + alarms', () => {
  const parser = new Nmea2000Parser();
  const canIdHex = encodeCanId(127489, 17, 2).toString(16).toUpperCase().padStart(8, '0');

  // Build 26-byte PGN 127489 payload:
  // inst=1 (stbd), oilPress=45 PSI (~310300 Pa -> 3103 = 0x0C1F), coolant=175F (352.59K -> 35259 = 0x89BB)
  // altVolt=13.80V (1380 = 0x0564), runTime=414h (1490400s = 0x0016BBE0), status1 bit 2 (lowOilPressure = 0x0004)
  const payload = new Uint8Array(26).fill(0xff);
  payload[0] = 1; // stbd
  payload[1] = 0x1f;
  payload[2] = 0x0c; // oil pressure
  payload[5] = 0xbb;
  payload[6] = 0x89; // coolant temp
  payload[7] = 0x64;
  payload[8] = 0x05; // alternator voltage
  payload[11] = 0xe0;
  payload[12] = 0xbd;
  payload[13] = 0x16;
  payload[14] = 0x00; // 414h = 1490400s = 0x0016BDE0
  payload[20] = 0x04;
  payload[21] = 0x00; // lowOilPressure flag

  const hex = (arr: number[]) => arr.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

  // Split into 4 Fast-Packet frames (seq=1):
  // Frame 0: [0x20, len=26, bytes 0..5]
  // Frame 1: [0x21, bytes 6..12]
  // Frame 2: [0x22, bytes 13..19]
  // Frame 3: [0x23, bytes 20..25, 0xFF]
  const f0 = [0x20, 26, ...payload.slice(0, 6)];
  const f1 = [0x21, ...payload.slice(6, 13)];
  const f2 = [0x22, ...payload.slice(13, 20)];
  const f3 = [0x23, ...payload.slice(20, 26), 0xff];

  assert.equal(parser.parseLine(`12:00:00.001 R ${canIdHex} ${hex(f0)}`), null);
  assert.equal(parser.parseLine(`12:00:00.002 R ${canIdHex} ${hex(f1)}`), null);
  assert.equal(parser.parseLine(`12:00:00.003 R ${canIdHex} ${hex(f2)}`), null);
  const assembled = parser.parseLine(`12:00:00.004 R ${canIdHex} ${hex(f3)}`, 'ydwg-02');

  assert.ok(assembled);
  const map = new Map(assembled.updates[0]!.values.map((v) => [v.path, v.value]));
  assert.ok(Math.abs((map.get('propulsion.starboard.alternatorVoltage') as number) - 13.8) < 0.01);
  assert.equal(map.get('propulsion.starboard.runTime'), 1490400);
  const lowOil = map.get('notifications.propulsion.starboard.lowOilPressure') as { state: string };
  assert.equal(lowOil.state, 'alarm');
});

test('Navico GoFree beacon discovery and WebSocket Data decoding', () => {
  const endpoint = parseGoFreeBeacon(
    JSON.stringify({
      Name: 'Simrad NSS evo3',
      Model: 'NSS12 evo3',
      IP: '192.168.1.42',
      Services: [{ Service: 'navico-nav-ws', Version: 1, Port: 2053 }],
    })
  );
  assert.ok(endpoint);
  assert.equal(endpoint.wsUrl, 'ws://192.168.1.42:2053');

  const req = JSON.parse(buildGoFreeDataRequest([1, 41, 112])) as { DataReq: unknown[] };
  assert.equal(req.DataReq.length, 3);

  const delta = parseGoFreeMessage(
    JSON.stringify({
      Data: [
        { id: 41, sysVal: 18.0, valid: true },
        { id: 112, inst: 0, sysVal: 3200, valid: true },
        { id: 112, inst: 1, sysVal: 3250, valid: true },
      ],
    })
  );
  assert.ok(delta);
  const map = new Map(delta.updates[0]!.values.map((v) => [v.path, v.value]));
  assert.ok(Math.abs((map.get('propulsion.port.revolutions') as number) * 60 - 3200) < 0.01);
  assert.ok(Math.abs((map.get('propulsion.starboard.revolutions') as number) * 60 - 3250) < 0.01);
});

test('Victron Venus MQTT & VRM API parsing', () => {
  const mqtt = parseVictronVenusMqtt(
    'N/c0619ab34f12/system/0/Dc/Battery/Soc',
    '{"value":87.5}'
  );
  assert.ok(mqtt);
  assert.equal(mqtt.updates[0]!.values[0]!.path, 'electrical.batteries.house.capacity.stateOfCharge');
  assert.equal(mqtt.updates[0]!.values[0]!.value, 0.875);

  const vrm = parseVictronVrmDiagnostics({
    records: [
      { code: 'bv', rawValue: 13.42, dbusPath: '/Dc/Battery/Voltage' },
      { code: 'pvp', rawValue: 280, dbusPath: '/Dc/Pv/Power' },
    ],
  });
  assert.ok(vrm);
  assert.equal(vrm.updates[0]!.values.length, 2);
});

test('AlarmEngine gates oil pressure on engine RPM and evaluates unit conversions', () => {
  const store = new SignalKStore();
  const alarms = new AlarmEngine();

  // Engine off (0 RPM) + 0 PSI oil pressure -> should NOT alarm
  store.applyDelta({
    updates: [
      {
        timestamp: new Date().toISOString(),
        values: [
          { path: 'propulsion.port.revolutions', value: 0 },
          { path: 'propulsion.port.oilPressure', value: 0 },
        ],
      },
    ],
  });
  assert.equal(alarms.evaluate(store).length, 0);

  // Engine running (1500 RPM) + 10 PSI oil pressure -> MUST alarm
  store.applyDelta({
    updates: [
      {
        timestamp: new Date().toISOString(),
        values: [
          { path: 'propulsion.port.revolutions', value: 1500 / 60 },
          { path: 'propulsion.port.oilPressure', value: 10 * 6894.757 },
        ],
      },
    ],
  });
  const triggered = alarms.evaluate(store);
  assert.equal(triggered.length, 1);
  assert.equal(triggered[0]!.ruleId, 'port-low-oil');

  // Unit conversion check: 175°F in Kelvin
  const temp = convertSI(((175 - 32) * 5) / 9 + 273.15, 'temperature', 'imperial-us');
  assert.equal(temp.formatted, '175');
  assert.equal(temp.unit, '°F');
});
