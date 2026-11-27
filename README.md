# HelmSK — Cross-Platform Marine Instrument Suite

**HelmSK** is a modern, open, cross-platform marine glass-bridge instrument dashboard built around the **Signal K** data model. It runs on **iPads, iPhones, macOS, Windows, and Web** and connects directly over Wi-Fi (TCP, UDP, UDP Multicast, WebSocket, MQTT, and HTTPS) to NMEA 2000 Wi-Fi gateways, NMEA 0183 multiplexers, Navico GoFree MFDs, Signal K servers, and Victron Energy systems.

---

## Premade iPad Instrument Cluster Templates

HelmSK ships with ready-to-use marine dashboard templates optimized for landscape iPad helms (and responsive across iPhone, macOS, and Windows), with one-tap switching between **Bridge Dark**, **Daylight High-Contrast**, and **Night Vision Red** themes:

### 1. Twin-Engine Helm — Bridge Dark Theme
Port & Starboard analog tachometers with engine hours and redline arcs, centered Twin-Engine RPM Synchronizer bar, coolant temperature & oil pressure dials, fuel tank bars with live GPH burn rate, and alternator voltage sparklines.

![HelmSK Twin-Engine Helm on iPad — Bridge Dark Theme](docs/screenshots/ipad-twin-engines-bridge.png)

### 2. Navigation & Depth — Daylight High-Contrast Theme
High-visibility daylight mode for bright helm glare: depth sounder with bottom-trend sparkline, north-up compass rose with live heading pointer and COG, SOG/STW speed tiles, centered rudder angle indicator, apparent wind, WGS-84 position, and water temperature.

![HelmSK Navigation and Depth on iPad — Daylight High-Contrast Theme](docs/screenshots/ipad-navigation-daylight.png)

### 3. Victron Energy & Tanks — Night Vision Red Theme
Scotopic-safe pure black & crimson night mode displaying Victron Venus OS / VRM house battery SOC, Solar MPPT PV yield, shore power input, MultiPlus inverter AC loads, three battery banks, and fuel / fresh water / holding tank levels.

![HelmSK Victron Energy and Tanks on iPad — Night Vision Red Theme](docs/screenshots/ipad-victron-night-red.png)

### 4. Multi-Protocol Connection Manager & Twin-Engine Simulator
Configure all 6 marine protocols simultaneously (Actisense W2K-2, Yacht Devices YDWG-02, Signal K, NMEA 0183 TCP/UDP, Navico GoFree, Victron Venus MQTT & VRM Cloud) and test layouts or alarm thresholds offline with the built-in twin-engine simulator and fault injector.

![HelmSK Multi-Protocol Sources and Simulator on iPad](docs/screenshots/ipad-sources-simulator.png)

> **Tip — iPad Kiosk Bookmarks:** You can link straight to any template and theme via URL query parameters, e.g. `?tab=engines&theme=bridge`, `?tab=navigation&theme=day`, or `?tab=electrical&theme=night`.

---

## Highlights & Key Features

- **All 6 Marine Protocols Unified to Signal K:**
  - **Signal K** (WebSocket delta stream + REST full tree)
  - **NMEA 2000 Wi-Fi Gateways** — **Actisense W2K-1 / W2K-2** (`N2K ASCII` & `Actisense Raw`) and **Yacht Devices YDWG-02** (`RAW` CAN format with stateful multi-frame **Fast-Packet** reassembly)
  - **NMEA 0183** over TCP or UDP (with XOR checksum validation)
  - **Navico GoFree (Lowrance, Simrad, B&G)** via UDP Multicast auto-discovery (`239.2.1.1:2052`) + WebSocket JSON telemetry
  - **Victron Venus OS / Cerbo GX / CCGX** via local TCP MQTT (`1883`) with automatic Portal ID discovery & keepalive
  - **Victron VRM Cloud API** via HTTPS v2 REST polling
- **Runs Everywhere:**
  - **iPad & iPhone:** Native Capacitor shell with a Swift `Network.framework` socket plugin (`MarineSocketPlugin.swift`) for direct TCP/UDP/multicast connections without a bridge — *or* zero-install Safari PWA via the HelmSK Bridge on boat Wi-Fi.
  - **macOS & Windows:** Native Electron desktop app embedding the full TCP/UDP/multicast/MQTT engine (with display wake-lock while underway).
  - **Raspberry Pi / Headless Bridge:** Lightweight Node.js server (`@helmsk/bridge`) that ingests all raw marine protocols and fans out both the Web UI and a standard Signal K stream (`/signalk/v1/stream`) to every device on the boat.
- **Marine-First Instrumentation UI:**
  - **3 Marine Lighting Themes:** *Bridge Dark* (dusk/helm), *Daylight High-Contrast* (bright sun readable), and *Night Vision Red* (pure black/crimson scotopic-safe mode).
  - **3 Unit Systems:** *US Imperial* (`MPH / °F / PSI / ft / GPH`), *Nautical* (`kn / °F / PSI / m / GPH`), and *Metric* (`km/h / °C / bar / m / L/h`).
  - **Customize Mode:** Add, resize (`3 / 4 / 6 / 12` columns), reorder, or remove widgets on any page, bound to any live Signal K path — saved automatically to `localStorage`.
  - **Smart Marine Alarm Engine:** Monitors coolant over-temp, RPM-gated low oil pressure (suppressed while engine is off `< 250 RPM`), shallow water, low battery voltage, low fuel, plus NMEA 2000 PGN `127489` discrete engine fault bitfields, with one-tap acknowledge/mute.
  - **Built-in Twin-Engine Boat Simulator & Fault Injector:** Pre-tuned to a twin-454 V8 cruiser (*M/V The Dam Beaver*, 1990 Chris-Craft 320 Express) with interactive throttles, lever sync lock, shore-power toggle, and one-click fault injection (Low Oil, Overheat, Shallow Water) so you can test layouts and alarms away from the boat.

---

## System Architecture

```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │                       ONBOARD MARINE SOURCES                        │
  │  Actisense W2K-2 · Yacht Devices YDWG-02 · NMEA 0183 TCP/UDP Mux    │
  │  Navico GoFree MFD · Signal K Server · Victron Venus MQTT / VRM API │
  └───────────────┬─────────────────────────────────────┬───────────────┘
                  │ Direct TCP / UDP / Multicast / MQTT │ Direct WS / HTTPS
                  ▼                                     ▼
  ┌───────────────────────────────────┐   ┌─────────────────────────────┐
  │   @helmsk/bridge (Node.js)        │   │  apps/mobile (iOS/iPadOS)   │
  │   or embedded in apps/desktop     │   │  Capacitor + Swift          │
  │   (macOS / Windows Electron)      │   │  MarineSocketPlugin.swift   │
  │                                   │   │  (Apple Network.framework)  │
  │  • Raw TCP / UDP / Multicast      │   └─────────────┬───────────────┘
  │  • Zero-dep MQTT 3.1.1 (Venus)    │                 │
  │  • VRM HTTPS Poller               │                 │
  │  • @helmsk/core PGN & 0183 engine │                 │
  └───────────────┬───────────────────┘                 │
                  │ WebSocket (/ws/helmsk & /signalk/v1/stream)
                  ▼                                     ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │                apps/web — HelmSK React/TypeScript UI                │
  │  Twin-Engine Dials · Sync Bar · Compass · Rudder · Victron Flow     │
  │  Customize Mode · Alarm Banner · Raw Bus Monitor · Signal K Tree    │
  └─────────────────────────────────────────────────────────────────────┘
```

---

## Monorepo Layout

```text
helm-sk/
├── packages/
│   ├── core/          # @helmsk/core — zero-dependency TypeScript engine:
│   │                  #   SignalKStore, NMEA 0183, NMEA 2000 Fast-Packet + PGN decoder,
│   │                  #   Navico GoFree, Victron Venus MQTT & VRM, AlarmEngine, Simulator
│   └── bridge/        # @helmsk/bridge — Node.js TCP/UDP/Multicast/MQTT/HTTPS server,
│                      #   Signal K WebSocket stream, REST API, and static Web UI host
├── apps/
│   ├── web/           # @helmsk/web — Vite + React 19 + TypeScript marine dashboard (PWA)
│   ├── desktop/       # @helmsk/desktop — Electron wrapper for macOS & Windows
│   └── mobile/        # @helmsk/mobile — Capacitor iOS/iPadOS shell + MarineSocketPlugin.swift
├── package.json       # npm workspaces root scripts
└── tsconfig.base.json # Shared strict TypeScript config
```

---

## Quick Start

### Prerequisites
- **Node.js 22+** (tested on Node 24) and **npm**
- **Xcode** (only required if compiling the native iOS/iPadOS Capacitor app)

### 1. Install, Test & Build
```bash
git clone <your-repo-url>
cd helm-sk
npm install
npm test        # Runs @helmsk/core protocol, Fast-Packet & alarm unit tests
npm run build   # Builds core, web, bridge, and desktop packages
```

### 2. Run on Web + Boat Wi-Fi (iPad, iPhone, macOS, Windows, Raspberry Pi)
```bash
npm start
```
HelmSK starts on port `3080` and prints your local LAN addresses:
- **On the host Mac/Windows/Pi:** Open `http://localhost:3080`
- **On an iPad or iPhone on the same Wi-Fi:** Open `http://<host-lan-ip>:3080` in Safari, then tap **Share → Add to Home Screen** for a fullscreen, chrome-free helm display.
- **Standard Signal K clients** can also subscribe directly to `ws://<host-lan-ip>:3080/signalk/v1/stream`.

For live development with hot module reload:
```bash
npm run dev
```

### 3. Run as a Native macOS or Windows Desktop App (Electron)
```bash
npm run build
npm run dev:desktop
```
The Electron app embeds `@helmsk/bridge` directly in its main process (no separate server terminal required) and activates OS display wake-lock while open.

### 4. Build the Native iOS / iPadOS App (Direct TCP/UDP without a Bridge)
```bash
npm run build
cd apps/mobile
npx cap add ios      # First time only
npx cap sync ios
npx cap open ios     # Opens Xcode project with MarineSocketPlugin.swift
```
`apps/mobile/ios/App/App/MarineSocketPlugin.swift` exposes Apple's `Network.framework` (`NWConnection`, `NWListener`, and `NWConnectionGroup`) to JavaScript so iPads and iPhones can connect directly to Actisense W2K-2, Yacht Devices YDWG-02, NMEA 0183 TCP/UDP, Victron Venus MQTT, and Navico GoFree multicast beacons.

> **iOS Info.plist note:** When archiving for an iPad/iPhone, ensure `NSLocalNetworkUsageDescription` is set in Xcode and enable the **Multicast Networking** entitlement (`com.apple.developer.networking.multicast`) if using Navico GoFree UDP multicast auto-discovery.

---

## Protocol Setup & Reference

Open the **Sources & Bus** tab in HelmSK to enable, add, or configure any combination of sources simultaneously:

### 1. Actisense W2K-1 / W2K-2 (NMEA 2000 Wi-Fi Gateway)
- Connect to the W2K Wi-Fi (default `192.168.4.1`), open its web UI, and enable a **TCP Data Server** (e.g., port `60001`) set to **`N2K ASCII`** (or `Actisense Raw` / `NMEA 0183`).
- In HelmSK → **Sources & Bus**, enable **Actisense W2K-2** with host `192.168.4.1`, port `60001`, protocol `tcp`.

### 2. Yacht Devices YDWG-02 (NMEA 2000 Wi-Fi Gateway)
- Configure a TCP or UDP server on the YDWG-02 in **`RAW`** mode (default port `1457`).
- HelmSK parses the 29-bit CAN IDs and automatically reassembles multi-frame **Fast-Packet** messages (such as 26-byte PGN `127489`).

### Supported NMEA 2000 PGNs

| PGN | Description | Signal K Paths Mapped |
|---:|---|---|
| `127488` | Engine Parameters, Rapid Update | `propulsion.<port\|starboard>.revolutions`, `boostPressure`, `drive.trimState` |
| `127489` | Engine Parameters, Dynamic *(Fast-Packet)* | `oilPressure`, `oilTemperature`, `coolantTemperature`, `alternatorVoltage`, `fuel.rate`, `runTime`, `coolantPressure`, `fuel.pressure`, plus all 16 discrete alarm flags (`notifications.propulsion.*`) |
| `127505` | Fluid Level | `tanks.<fuel\|freshWater\|wasteWater\|blackWater\|liveWell\|lubrication>.<id>.currentLevel` & `capacity` |
| `127508` | Battery Status | `electrical.batteries.<port\|starboard\|house>.voltage`, `current`, `temperature` |
| `127245` | Rudder | `steering.rudderAngle` |
| `127250` | Vessel Heading | `navigation.headingMagnetic` / `headingTrue` |
| `128259` | Speed, Water Referenced | `navigation.speedThroughWater` |
| `128267` | Water Depth | `environment.depth.belowTransducer`, `surfaceToTransducer`, `belowSurface` |
| `129025` | Position, Rapid Update | `navigation.position` (`latitude`, `longitude`) |
| `129026` | COG & SOG, Rapid Update | `navigation.courseOverGroundTrue/Magnetic`, `navigation.speedOverGround` |
| `130306` | Wind Data | `environment.wind.speedApparent/True`, `angleApparent/TrueWater` |
| `130310` / `130311` | Environmental Parameters | `environment.water.temperature`, `environment.outside.temperature`, `pressure` |

### 3. NMEA 0183 (TCP or UDP)
- Configure host & port (commonly TCP `10110` or UDP `10110`).
- **Supported sentences** (with XOR `*XX` checksum validation): `RPM`, `XDR` (temp, oil/baro pressure, voltage, current, tank level, rudder), `DBT`, `DPT`, `RMC`, `GGA`, `VTG`, `HDG`, `HDM`, `HDT`, `MWV`, `MTW`, `VHW`, `RSA`.

### 4. Navico GoFree (Lowrance, Simrad, B&G)
- **Auto-Discovery:** Leave the MFD IP blank in HelmSK; the bridge joins UDP multicast `239.2.1.1:2052`, reads the MFD service beacon, and opens the `navico-nav-ws` WebSocket automatically.
- **Direct IP:** Or enter your MFD's IP address and WebSocket port (`2053`) directly.
- Subscribes to GoFree Data IDs for depth, SOG, STW, COG, heading, rudder, apparent wind, water temp, house voltage, and twin-engine RPM, oil pressure, coolant temp, alternator voltage, and fuel level.

### 5. Victron Venus OS / Cerbo GX / CCGX (Local MQTT)
- Enable **MQTT on LAN (Plaintext)** in Venus OS (*Settings → Services → MQTT on LAN*).
- Point HelmSK to `venus.local` (or the GX device IP), port `1883`.
- HelmSK's zero-dependency MQTT 3.1.1 client automatically discovers your GX `<portalId>`, sends periodic `R/<portalId>/keepalive` pulses, and decodes battery SOC/V/A/W, Solar MPPT PV, AC Shore & Load power, MultiPlus inverter/charger state, and tanks.

### 6. Victron VRM Cloud API
- Generate a Personal Access Token in VRM (*Preferences → Integrations → Access Tokens*) and note your numeric Installation ID.
- Enter both in the **Victron VRM Cloud API** card to poll `/v2/installations/<id>/diagnostics` over HTTPS every 10 seconds.

### 7. Signal K Server
- Enter your Signal K WebSocket endpoint (e.g., `ws://192.168.1.50:3000/signalk/v1/stream?subscribe=all`) to consume any upstream Signal K server directly.

---

## Bridge REST & WebSocket API

When running `@helmsk/bridge` (default port `3080`, override with `PORT=...`):

| Endpoint | Protocol | Description |
|---|---|---|
| `GET /` | HTTP | Serves the built HelmSK React/PWA dashboard (`apps/web/dist`) |
| `WS /signalk/v1/stream` | WebSocket | Standard Signal K delta stream for third-party marine clients |
| `WS /ws/helmsk` | WebSocket | Live HelmSK UI telemetry, raw bus frames, alarms, and connection control |
| `GET /api/health` | HTTP JSON | Bridge status, version, and local LAN URLs |
| `GET /api/snapshot` | HTTP JSON | Current full Signal K key/value store snapshot |
| `GET / POST / DELETE /api/connections` | HTTP JSON | List, upsert, or delete marine protocol connections |
| `POST /api/simulator` | HTTP JSON | Update twin-engine simulator throttles, shore power, or fault states |

---

## Testing & Verification

```bash
npm test       # Unit tests for NMEA 0183, Actisense N2K ASCII, YDWG Fast-Packet, GoFree, Victron, Alarms
npm run typecheck
npm run build
```

---

## Safety Notice

HelmSK is designed as a supplementary digital instrument display. Always maintain dedicated, independent marine navigation instruments and keep original analog engine gauges wired in parallel as a primary backup when underway.
