import type { QuantityKind } from '@helmsk/core';

export type WidgetKind =
  | 'dial'
  | 'digital'
  | 'tank'
  | 'sync'
  | 'compass'
  | 'rudder'
  | 'victron-flow'
  | 'position';

export type GridSpan = 3 | 4 | 6 | 8 | 12;

export interface WidgetConfig {
  id: string;
  kind: WidgetKind;
  title: string;
  path: string;
  secondaryPath?: string;
  span: GridSpan;
  quantity?: QuantityKind;
  min?: number;
  max?: number;
  warnHigh?: number;
  redHigh?: number;
  warnLow?: number;
  redLow?: number;
  decimals?: number;
  accentColor?: string;
}

export interface DashboardPage {
  id: string;
  name: string;
  widgets: WidgetConfig[];
}

export const DEFAULT_PAGES: DashboardPage[] = [
  {
    id: 'engines',
    name: 'Twin Engines',
    widgets: [
      {
        id: 'port-rpm',
        kind: 'dial',
        title: 'Port Engine RPM',
        path: 'propulsion.port.revolutions',
        secondaryPath: 'propulsion.port.runTime',
        span: 4,
        quantity: 'rpm',
        min: 0,
        max: 5000,
        warnHigh: 3800,
        redHigh: 4200,
      },
      {
        id: 'engine-sync',
        kind: 'sync',
        title: 'Twin Engine Sync',
        path: 'propulsion.port.revolutions',
        secondaryPath: 'propulsion.starboard.revolutions',
        span: 4,
      },
      {
        id: 'stbd-rpm',
        kind: 'dial',
        title: 'Starboard Engine RPM',
        path: 'propulsion.starboard.revolutions',
        secondaryPath: 'propulsion.starboard.runTime',
        span: 4,
        quantity: 'rpm',
        min: 0,
        max: 5000,
        warnHigh: 3800,
        redHigh: 4200,
      },
      {
        id: 'port-temp',
        kind: 'dial',
        title: 'Port Coolant Temp',
        path: 'propulsion.port.coolantTemperature',
        span: 3,
        quantity: 'temperature',
        min: 100,
        max: 240,
        warnHigh: 190,
        redHigh: 205,
      },
      {
        id: 'port-oil',
        kind: 'dial',
        title: 'Port Oil Pressure',
        path: 'propulsion.port.oilPressure',
        span: 3,
        quantity: 'pressure',
        min: 0,
        max: 80,
        warnLow: 25,
        redLow: 18,
      },
      {
        id: 'stbd-oil',
        kind: 'dial',
        title: 'Stbd Oil Pressure',
        path: 'propulsion.starboard.oilPressure',
        span: 3,
        quantity: 'pressure',
        min: 0,
        max: 80,
        warnLow: 25,
        redLow: 18,
      },
      {
        id: 'stbd-temp',
        kind: 'dial',
        title: 'Stbd Coolant Temp',
        path: 'propulsion.starboard.coolantTemperature',
        span: 3,
        quantity: 'temperature',
        min: 100,
        max: 240,
        warnHigh: 190,
        redHigh: 205,
      },
      {
        id: 'port-fuel',
        kind: 'tank',
        title: 'Port Fuel Tank',
        path: 'tanks.fuel.port.currentLevel',
        secondaryPath: 'propulsion.port.fuel.rate',
        span: 3,
        warnLow: 25,
        redLow: 15,
      },
      {
        id: 'port-volts',
        kind: 'digital',
        title: 'Port Alternator',
        path: 'propulsion.port.alternatorVoltage',
        span: 3,
        quantity: 'voltage',
        decimals: 1,
      },
      {
        id: 'stbd-volts',
        kind: 'digital',
        title: 'Stbd Alternator',
        path: 'propulsion.starboard.alternatorVoltage',
        span: 3,
        quantity: 'voltage',
        decimals: 1,
      },
      {
        id: 'stbd-fuel',
        kind: 'tank',
        title: 'Stbd Fuel Tank',
        path: 'tanks.fuel.starboard.currentLevel',
        secondaryPath: 'propulsion.starboard.fuel.rate',
        span: 3,
        warnLow: 25,
        redLow: 15,
      },
    ],
  },
  {
    id: 'navigation',
    name: 'Nav & Depth',
    widgets: [
      {
        id: 'nav-depth',
        kind: 'digital',
        title: 'Depth Below Transducer',
        path: 'environment.depth.belowTransducer',
        span: 4,
        quantity: 'depth',
        decimals: 1,
      },
      {
        id: 'nav-compass',
        kind: 'compass',
        title: 'Heading & Course',
        path: 'navigation.headingMagnetic',
        secondaryPath: 'navigation.courseOverGroundTrue',
        span: 4,
      },
      {
        id: 'nav-sog',
        kind: 'digital',
        title: 'Speed Over Ground',
        path: 'navigation.speedOverGround',
        span: 4,
        quantity: 'speed',
        decimals: 1,
      },
      {
        id: 'nav-rudder',
        kind: 'rudder',
        title: 'Rudder Angle',
        path: 'steering.rudderAngle',
        span: 4,
      },
      {
        id: 'nav-stw',
        kind: 'digital',
        title: 'Speed Through Water',
        path: 'navigation.speedThroughWater',
        span: 4,
        quantity: 'speed',
        decimals: 1,
      },
      {
        id: 'nav-wind',
        kind: 'digital',
        title: 'Apparent Wind Speed',
        path: 'environment.wind.speedApparent',
        secondaryPath: 'environment.wind.angleApparent',
        span: 4,
        quantity: 'speed',
        decimals: 1,
      },
      {
        id: 'nav-pos',
        kind: 'position',
        title: 'GNSS Position',
        path: 'navigation.position',
        span: 6,
      },
      {
        id: 'nav-water-temp',
        kind: 'digital',
        title: 'River / Sea Water Temp',
        path: 'environment.water.temperature',
        span: 6,
        quantity: 'temperature',
        decimals: 1,
      },
    ],
  },
  {
    id: 'electrical',
    name: 'Victron & Tanks',
    widgets: [
      {
        id: 'victron-overview',
        kind: 'victron-flow',
        title: 'Victron Energy System (Venus OS / VRM)',
        path: 'electrical.batteries.house.capacity.stateOfCharge',
        span: 12,
      },
      {
        id: 'house-volt',
        kind: 'digital',
        title: 'House Battery Bank',
        path: 'electrical.batteries.house.voltage',
        secondaryPath: 'electrical.batteries.house.current',
        span: 4,
        quantity: 'voltage',
        decimals: 2,
      },
      {
        id: 'port-batt',
        kind: 'digital',
        title: 'Port Start Battery',
        path: 'electrical.batteries.port.voltage',
        span: 4,
        quantity: 'voltage',
        decimals: 2,
      },
      {
        id: 'stbd-batt',
        kind: 'digital',
        title: 'Stbd Start Battery',
        path: 'electrical.batteries.starboard.voltage',
        span: 4,
        quantity: 'voltage',
        decimals: 2,
      },
      {
        id: 'tank-fuel-p',
        kind: 'tank',
        title: 'Port Fuel (100 gal)',
        path: 'tanks.fuel.port.currentLevel',
        span: 3,
        warnLow: 25,
        redLow: 15,
      },
      {
        id: 'tank-fuel-s',
        kind: 'tank',
        title: 'Stbd Fuel (100 gal)',
        path: 'tanks.fuel.starboard.currentLevel',
        span: 3,
        warnLow: 25,
        redLow: 15,
      },
      {
        id: 'tank-fresh',
        kind: 'tank',
        title: 'Fresh Water (50 gal)',
        path: 'tanks.freshWater.0.currentLevel',
        span: 3,
        warnLow: 20,
        redLow: 10,
      },
      {
        id: 'tank-holding',
        kind: 'tank',
        title: 'Holding Tank (30 gal)',
        path: 'tanks.blackWater.0.currentLevel',
        span: 3,
        warnHigh: 75,
        redHigh: 90,
      },
    ],
  },
];
