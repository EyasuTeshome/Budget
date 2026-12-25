import type { LineRuntime, MapStation } from './types';

export function segmentKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function stationDistance(a: MapStation, b: MapStation): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Computes integer token cost for laying a track segment between two stations.
 * Short crisp hops cost 1 token; medium hops cost 2; long express spans cost 3.
 * Track Refund perk discounts multi-token spans by 1 per stack (minimum 1).
 */
export function computeSegmentCost(
  a: MapStation,
  b: MapStation,
  trackRefundStacks = 0,
): number {
  const dist = stationDistance(a, b);
  let baseCost = 1;
  if (dist > 4.6) {
    baseCost = 3;
  } else if (dist > 2.95) {
    baseCost = 2;
  }
  if (baseCost >= 2 && trackRefundStacks > 0) {
    return Math.max(1, baseCost - trackRefundStacks);
  }
  return baseCost;
}

export function getLineSegments(line: Pick<LineRuntime, 'waypoints' | 'isLoop'>): Array<[string, string]> {
  const segs: Array<[string, string]> = [];
  const wp = line.waypoints;
  if (wp.length < 2) return segs;
  for (let i = 0; i < wp.length - 1; i++) {
    segs.push([wp[i], wp[i + 1]]);
  }
  if (line.isLoop && wp.length >= 3) {
    segs.push([wp[wp.length - 1], wp[0]]);
  }
  return segs;
}

export interface GraphEdge {
  to: string;
  lineId: string;
}

export function buildTransitGraph(lines: readonly LineRuntime[]): Map<string, GraphEdge[]> {
  const adj = new Map<string, GraphEdge[]>();
  const addEdge = (from: string, to: string, lineId: string) => {
    let list = adj.get(from);
    if (!list) {
      list = [];
      adj.set(from, list);
    }
    list.push({ to, lineId });
  };

  for (const line of lines) {
    for (const [a, b] of getLineSegments(line)) {
      addEdge(a, b, line.id);
      addEdge(b, a, line.id);
    }
  }
  return adj;
}

/**
 * Shortest hop distance from every reachable station to `targetStationId`
 * across the entire connected transit network (supporting multi-line transfers).
 */
export function computeHopDistancesTo(
  lines: readonly LineRuntime[],
  targetStationId: string,
): Map<string, number> {
  const adj = buildTransitGraph(lines);
  const dist = new Map<string, number>();
  dist.set(targetStationId, 0);
  const queue: string[] = [targetStationId];
  let head = 0;

  while (head < queue.length) {
    const curr = queue[head++];
    const d = dist.get(curr)!;
    const neighbors = adj.get(curr);
    if (!neighbors) continue;
    for (const edge of neighbors) {
      if (!dist.has(edge.to)) {
        dist.set(edge.to, d + 1);
        queue.push(edge.to);
      }
    }
  }
  return dist;
}

export function isStationReachable(
  lines: readonly LineRuntime[],
  fromId: string,
  targetId: string,
): boolean {
  if (fromId === targetId) return true;
  const dist = computeHopDistancesTo(lines, targetId);
  return dist.has(fromId);
}

/**
 * Determines whether a passenger waiting at `currentStationId` heading to `targetStationId`
 * should board a train operating on `trainLine`.
 */
export function shouldPassengerBoard(
  lines: readonly LineRuntime[],
  trainLine: LineRuntime,
  currentStationId: string,
  targetStationId: string,
): boolean {
  if (currentStationId === targetStationId) return false;
  if (trainLine.waypoints.length < 2) return false;

  // Direct reach on this line is always preferred
  if (trainLine.waypoints.includes(targetStationId)) {
    return true;
  }

  // Otherwise check if any station served by this line is strictly closer to target
  const distMap = computeHopDistancesTo(lines, targetStationId);
  const currentDist = distMap.get(currentStationId);
  if (currentDist === undefined) return false;

  for (const stopId of trainLine.waypoints) {
    const stopDist = distMap.get(stopId);
    if (stopDist !== undefined && stopDist < currentDist) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether a passenger aboard `trainLine` arriving at `currentStationId`
 * should alight — either because they reached their destination or because transferring
 * at this hub brings them strictly closer via another line.
 */
export function shouldPassengerAlight(
  lines: readonly LineRuntime[],
  trainLine: LineRuntime,
  currentStationId: string,
  targetStationId: string,
): 'deliver' | 'transfer' | 'stay' {
  if (currentStationId === targetStationId) {
    return 'deliver';
  }
  // If this train's line directly serves the destination, stay aboard.
  if (trainLine.waypoints.includes(targetStationId)) {
    return 'stay';
  }

  // Check whether staying on this line reaches an even closer station than currentStationId.
  const distMap = computeHopDistancesTo(lines, targetStationId);
  const hereDist = distMap.get(currentStationId);
  if (hereDist === undefined) {
    return 'stay';
  }

  let bestOtherStopOnLine = hereDist;
  for (const stopId of trainLine.waypoints) {
    const d = distMap.get(stopId);
    if (d !== undefined && d < bestOtherStopOnLine) {
      bestOtherStopOnLine = d;
    }
  }

  // If no other stop on this line is strictly closer, alight here to transfer!
  if (bestOtherStopOnLine >= hereDist) {
    // Only alight if another line actually leaves from this station toward the target.
    const adj = buildTransitGraph(lines);
    const edges = adj.get(currentStationId) ?? [];
    const hasBetterOtherLine = edges.some(
      (e) => e.lineId !== trainLine.id && (distMap.get(e.to) ?? Infinity) < hereDist,
    );
    if (hasBetterOtherLine) {
      return 'transfer';
    }
  }

  return 'stay';
}
