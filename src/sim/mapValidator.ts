import { computeSegmentCost, stationDistance } from './router';
import type { MapDefinition, StationShape, WeatherKind } from './types';

export interface MapValidationResult {
  ok: boolean;
  errors: string[];
  mstRemainingCost: number;
  minStationSpacing: number;
  initialConnectedCount: number;
}

const VALID_SHAPES = new Set<StationShape>([
  'circle',
  'triangle',
  'square',
  'diamond',
  'hex',
  'star',
]);

const VALID_WEATHER = new Set<WeatherKind>(['clear', 'fog', 'rain']);

class UnionFind {
  private parent: Map<string, string> = new Map();

  constructor(ids: string[]) {
    for (const id of ids) this.parent.set(id, id);
  }

  find(x: string): string {
    const p = this.parent.get(x);
    if (!p || p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }

  union(a: string, b: string): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    this.parent.set(ra, rb);
    return true;
  }

  componentCount(): number {
    const roots = new Set<string>();
    for (const key of this.parent.keys()) {
      roots.add(this.find(key));
    }
    return roots.size;
  }
}

/**
 * Validates map schema, station touch spacing, waypoint integrity,
 * and budget-constrained full network reachability (Kruskal MST <= budgetTokens).
 */
export function validateMap(map: MapDefinition): MapValidationResult {
  const errors: string[] = [];

  if (!map.id || typeof map.id !== 'string') errors.push('Missing map id.');
  if (!map.name || typeof map.name !== 'string') errors.push('Missing map name.');

  if (!map.grid || map.grid.cols < 4 || map.grid.rows < 6) {
    errors.push('Grid must be at least 4x6 for portrait layout.');
  }

  if (typeof map.budgetTokens !== 'number' || map.budgetTokens < 1) {
    errors.push('budgetTokens must be >= 1.');
  }

  if (typeof map.quotaPassengers !== 'number' || map.quotaPassengers < 4) {
    errors.push('quotaPassengers must be >= 4.');
  }

  if (!Array.isArray(map.weatherPool) || map.weatherPool.length === 0) {
    errors.push('weatherPool must contain at least one weather state.');
  } else {
    for (const w of map.weatherPool) {
      if (!VALID_WEATHER.has(w)) errors.push(`Invalid weather kind: ${String(w)}`);
    }
  }

  if (!Array.isArray(map.stations) || map.stations.length < 4) {
    errors.push('Map must contain at least 4 stations.');
  }

  const stationById = new Map<string, (typeof map.stations)[number]>();
  const coordSet = new Set<string>();
  let minStationSpacing = Infinity;

  for (const st of map.stations ?? []) {
    if (!st.id || stationById.has(st.id)) {
      errors.push(`Duplicate or empty station id: ${st.id}`);
    }
    stationById.set(st.id, st);

    if (!VALID_SHAPES.has(st.shape)) {
      errors.push(`Invalid shape "${String(st.shape)}" on station ${st.id}`);
    }

    if (
      st.x < 0 ||
      st.x >= map.grid.cols ||
      st.y < 0 ||
      st.y >= map.grid.rows
    ) {
      errors.push(`Station ${st.id} out of grid bounds (${st.x}, ${st.y}).`);
    }

    const ck = `${st.x},${st.y}`;
    if (coordSet.has(ck)) {
      errors.push(`Overlapping station coordinates at (${ck}).`);
    }
    coordSet.add(ck);
  }

  const stations = map.stations ?? [];
  for (let i = 0; i < stations.length; i++) {
    for (let j = i + 1; j < stations.length; j++) {
      const d = stationDistance(stations[i], stations[j]);
      if (d < minStationSpacing) minStationSpacing = d;
    }
  }
  if (stations.length >= 2 && minStationSpacing < 1.35) {
    errors.push(
      `Stations are too close (${minStationSpacing.toFixed(2)} grid units); minimum spacing is 1.35 for one-thumb hitboxes.`,
    );
  }

  if (!Array.isArray(map.lines) || map.lines.length < 1) {
    errors.push('Map must define at least 1 transit line.');
  }

  const uf = new UnionFind(stations.map((s) => s.id));
  const lineIds = new Set<string>();

  for (const line of map.lines ?? []) {
    if (!line.id || lineIds.has(line.id)) {
      errors.push(`Duplicate or empty line id: ${line.id}`);
    }
    lineIds.add(line.id);

    if (!/^#[0-9a-fA-F]{6}$/.test(line.color)) {
      errors.push(`Invalid hex color on line ${line.id}: ${line.color}`);
    }

    for (let i = 0; i < line.waypoints.length; i++) {
      const wp = line.waypoints[i];
      if (!stationById.has(wp)) {
        errors.push(`Line ${line.id} references unknown station ${wp}.`);
      }
      if (i > 0) {
        const prev = line.waypoints[i - 1];
        if (prev === wp) {
          errors.push(`Line ${line.id} has consecutive duplicate waypoint ${wp}.`);
        } else if (stationById.has(prev) && stationById.has(wp)) {
          uf.union(prev, wp);
        }
      }
    }
  }

  const initialConnectedCount = stations.length > 0 ? uf.componentCount() : 0;

  // Kruskal MST for remaining unconnected stations weighted by segment token cost
  const edges: Array<{ a: string; b: string; cost: number; dist: number }> = [];
  for (let i = 0; i < stations.length; i++) {
    for (let j = i + 1; j < stations.length; j++) {
      const a = stations[i];
      const b = stations[j];
      edges.push({
        a: a.id,
        b: b.id,
        cost: computeSegmentCost(a, b, 0),
        dist: stationDistance(a, b),
      });
    }
  }
  edges.sort((e1, e2) => e1.cost - e2.cost || e1.dist - e2.dist);

  let mstRemainingCost = 0;
  for (const edge of edges) {
    if (uf.union(edge.a, edge.b)) {
      mstRemainingCost += edge.cost;
    }
  }

  if (stations.length > 0 && uf.componentCount() !== 1) {
    errors.push('Stations cannot be connected into a single reachable network.');
  }

  if (mstRemainingCost > map.budgetTokens) {
    errors.push(
      `Insufficient budgetTokens (${map.budgetTokens}) to connect all stations (minimum spanning cost is ${mstRemainingCost}).`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    mstRemainingCost,
    minStationSpacing: Number.isFinite(minStationSpacing) ? minStationSpacing : 0,
    initialConnectedCount,
  };
}
