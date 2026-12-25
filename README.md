# Layover

**Layover** is an offline-first, one-handed mobile transit-line puzzle roguelike built in modular TypeScript + HTML5 Canvas as a standalone Progressive Web App (zero external network calls, zero backend, zero accounts).

> **Previous Project Archived:** The earlier Budget Tracker PWA previously in this repository is archived intact in [`archive/budget-tracker/`](./archive/budget-tracker/) and on the `archive/budget-tracker` branch.

## Features

- **One-Thumb Portrait Ergonomics (9:16 + Safe-Area Insets):** Drag directly between stations on the Canvas to lay, extend, close loops, reroute, or pull back segments for immediate `budgetTokens` refunds.
- **Deterministic, Pause-Safe Tick Loop:** Fixed `100ms` logical ticks driven by a serializable Mulberry32 PRNG, decoupled from 60fps Canvas rendering. Automatically pauses and checkpoints to `localStorage` on `visibilitychange` and `pagehide`.
- **Bundled Maps + Local Reachability Validator:**
  - 3 hand-validated corridors in `src/data/maps.json`: **Terminal Hop**, **Harbor Loop**, and **Night Relay**.
  - On-device **Procedural Dispatch** generator (`src/sim/mapGenerator.ts`) and CLI runner (`npm run generate-map`) that validate station spacing and Kruskal MST budget-reachability before accepting any map.
- **Wave Clear Perk Draft:** Clearing a wave quota pauses simulation and opens a 3-card perk draft (*Express Couplers*, *Track Refund*, *Calm Commuters*, *Fog Shield*, *Reserve Train*, *Signal Priority*, *Inspector Pass*).
- **Post-Run Inspector Note:** Deterministic local summary generator analyzing bottleneck station, longest clean streak, and wasted tokens.
- **Procedural Web Audio & Haptics:** Toggleable Web Audio clicks/chimes (zero external audio files) and feature-detected vibration guard.
- **Offline-First Persistence & PWA:** Saves best scores, unlocked maps, settings, and active run snapshots in `localStorage` (`layover_save_v1`). Custom service worker (`public/sw.js`) precaches all built assets automatically on `npm run build`.

## Project Structure

```text
├── archive/budget-tracker/   # Archived prior budget tracker project
├── public/
│   ├── manifest.webmanifest  # Standalone portrait PWA manifest
│   ├── sw.js                 # Offline-first service worker + precache list
│   └── icon*.{svg,png}       # Vector & raster app icons
├── scripts/
│   └── generate-map.ts       # CLI validator & procedural map generator
├── src/
│   ├── audio/soundEngine.ts  # Procedural Web Audio synthesizer
│   ├── data/
│   │   ├── maps.json         # 3 hand-validated maps
│   │   └── perks.ts          # Wave Clear draft perk catalog
│   ├── input/dragController.ts
│   ├── render/canvasRenderer.ts
│   ├── sim/
│   │   ├── engine.ts         # Deterministic fixed-tick simulation engine
│   │   ├── inspectorNote.ts  # Post-run deterministic report generator
│   │   ├── mapGenerator.ts   # Reachability-validated local map generator
│   │   ├── mapValidator.ts   # Schema, spacing & Kruskal MST validator
│   │   ├── prng.ts           # Serializable Mulberry32 PRNG
│   │   ├── router.ts         # Segment costs & multi-line BFS routing
│   │   └── types.ts
│   ├── storage/persistence.ts
│   ├── styles/main.css
│   ├── ui/{appShell.ts,icons.ts}
│   └── main.ts
└── tests/simulation.test.ts  # Automated Vitest suite
```

## Scripts

```bash
npm install
npm run dev           # Local Vite dev server
npm run build         # Typecheck + production bundle + SW precache injection
npm run preview       # Preview production PWA locally (port 4173)
npm test              # Run deterministic simulation, map & persistence tests
npm run generate-map  # Validate maps.json and emit a verified procedural map
```

## Verification Checklist

- [ ] **Touch drag hitboxes:** On a 360x640 / 390x844 mobile viewport, verify stations snap reliably within `>= 56px` touch targets, floating cost/refund badges stay above the thumb, pulling backwards along a line end refunds tokens, and dragging never triggers page scroll (`touch-action: none`).
- [ ] **Zero-console-errors offline reload:** Build with `npm run build`, serve via `npm run preview`, load once so `sw.js` activates and caches all assets, switch DevTools Network to **Offline**, reload mid-run, and confirm zero console/network errors and clean mid-run resume from `localStorage`.
- [ ] **Layout clipping on small viewports:** Verify `320x568` (SE) and `360x640` portrait viewports display the top HUD, full map canvas (no clipped station labels or waiting pips), bottom one-thumb line dock, and scrollable Wave Draft / Inspector Note overlays with safe-area padding intact.
