import { SeededRng } from './prng';
import { computeSegmentCost, stationDistance } from './router';
import { validateMap, type MapValidationResult } from './mapValidator';
import type { MapDefinition, MapStation, StationShape, WeatherKind } from './types';

const SHAPES: readonly StationShape[] = [
  'circle',
  'triangle',
  'square',
  'diamond',
  'hex',
  'star',
];

const LINE_PALETTE = ['#D94336', '#1F64C8', '#0E8A6E', '#D47D12'];

const MAP_PREFIXES = [
  'Transit',
  'Crosswind',
  'Platform',
  'Depot',
  'Concourse',
  'Junction',
  'Overpass',
  'Signal',
];

const MAP_SUFFIXES = [
  'Spur',
  'Circuit',
  'Link',
  'Corridor',
  'Exchange',
  'Shuttle',
  'Deck',
  'Run',
];

const STATION_PREFIXES = [
  'North',
  'South',
  'East',
  'West',
  'Central',
  'Old',
  'Upper',
  'Lower',
  'Harbor',
  'Gate',
  'Bridge',
  'Civic',
];

const STATION_NOUNS = [
  'Concourse',
  'Wharf',
  'Arcade',
  'Yard',
  'Plaza',
  'Pier',
  'Siding',
  'Viaduct',
  'Terminal',
  'Basin',
  'Crossing',
  'Depot',
];

export interface GeneratedMapResult {
  map: MapDefinition;
  validation: MapValidationResult;
  attempts: number;
}

/**
 * Deterministically generates a portrait transit map and validates full
 * reachability, spacing, and budget feasibility before accepting it.
 */
export function generateValidatedMap(
  seed: number,
  options?: { stationCount?: number; lineCount?: number; cols?: number; rows?: number },
): GeneratedMapResult {
  const maxAttempts = 48;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const rng = new SeededRng((seed + attempt * 7919) >>> 0);
    const cols = options?.cols ?? rng.pick([6, 7]);
    const rows = options?.rows ?? (cols === 6 ? 9 : 10);
    const stationCount = options?.stationCount ?? (cols === 6 ? rng.int(6, 7) : rng.int(7, 9));
    const lineCount = options?.lineCount ?? (stationCount >= 8 ? 3 : 2);

    const stations: MapStation[] = [];
    const usedNames = new Set<string>();

    // Place stations with guaranteed minimum spacing (1.8 grid units) and safe margins
    let placementTries = 0;
    while (stations.length < stationCount && placementTries < 250) {
      placementTries++;
      const x = rng.int(1, cols - 2);
      const y = rng.int(1, rows - 2);
      const tooClose = stations.some((s) => Math.hypot(s.x - x, s.y - y) < 1.8);
      if (tooClose) continue;

      let name = '';
      for (let n = 0; n < 20; n++) {
        const candidate = `${rng.pick(STATION_PREFIXES)} ${rng.pick(STATION_NOUNS)}`;
        if (!usedNames.has(candidate)) {
          name = candidate;
          usedNames.add(candidate);
          break;
        }
      }
      if (!name) name = `Stop ${stations.length + 1}`;

      const idx = stations.length;
      stations.push({
        id: `G${idx + 1}`,
        name,
        x,
        y,
        shape: SHAPES[idx % SHAPES.length],
      });
    }

    if (stations.length < stationCount) {
      continue;
    }

    // Sort stations top-to-bottom so IDs read naturally in portrait layout
    stations.sort((a, b) => a.y - b.y || a.x - b.x);
    stations.forEach((s, idx) => {
      s.id = `S${idx + 1}`;
      s.shape = SHAPES[idx % SHAPES.length];
    });

    // Pick a clean central starter segment for line-a
    const midIdx = Math.floor(stations.length / 2);
    const anchor = stations[midIdx];
    let nearest = stations[0];
    let nearestDist = Infinity;
    for (const s of stations) {
      if (s.id === anchor.id) continue;
      const d = stationDistance(anchor, s);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = s;
      }
    }

    const lines = Array.from({ length: lineCount }, (_, idx) => ({
      id: `line-${String.fromCharCode(97 + idx)}`,
      color: LINE_PALETTE[idx % LINE_PALETTE.length],
      waypoints: idx === 0 ? [anchor.id, nearest.id] : [],
    }));

    // Compute exact remaining MST cost and grant comfortable puzzle headroom (+3 to +4 tokens)
    const weatherChoices: WeatherKind[][] = [
      ['clear', 'fog'],
      ['clear', 'rain'],
      ['clear', 'fog', 'rain'],
    ];

    const probeMap: MapDefinition = {
      id: `dispatch-${(seed >>> 0).toString(36)}`,
      name: `${rng.pick(MAP_PREFIXES)} ${rng.pick(MAP_SUFFIXES)}`,
      grid: { cols, rows },
      budgetTokens: 99,
      quotaPassengers: 14 + stationCount * 2,
      stations,
      lines,
      weatherPool: rng.pick(weatherChoices),
    };

    const probeValidation = validateMap(probeMap);
    if (!probeValidation.ok) continue;

    // Ensure starter segment itself isn't overly expensive and budget allows full reach + rerouting
    const starterCost = computeSegmentCost(anchor, nearest, 0);
    const budgetTokens = Math.max(8, probeValidation.mstRemainingCost + 3 + (starterCost > 1 ? 1 : 0));

    const finalMap: MapDefinition = {
      ...probeMap,
      budgetTokens,
    };

    const finalValidation = validateMap(finalMap);
    if (finalValidation.ok) {
      return { map: finalMap, validation: finalValidation, attempts: attempt };
    }
  }

  throw new Error(`Failed to generate a reachability-validated map after ${maxAttempts} attempts (seed=${seed}).`);
}
