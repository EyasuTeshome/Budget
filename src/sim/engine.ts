import { PERK_BY_ID, PERK_CATALOG } from '../data/perks';
import { nextRandom } from './prng';
import {
  computeSegmentCost,
  getLineSegments,
  segmentKey,
  shouldPassengerAlight,
  shouldPassengerBoard,
  stationDistance,
} from './router';
import type {
  LineRuntime,
  MapDefinition,
  MapStation,
  PauseReason,
  PerkId,
  RunState,
  SimEvent,
  StationRuntime,
  TrainRuntime,
} from './types';

export const RUN_STATE_VERSION = 1;
export const TICK_MS = 100; // 10 logical ticks/sec
export const MAX_REPUTATION = 3;
export const BASE_TRAIN_CAPACITY = 6;
export const BASE_STATION_CAPACITY = 6;
export const BASE_OVERCROWD_TICKS = 110; // 11s at 1x
export const BASE_TRAIN_SPEED_PER_TICK = 0.068; // grid units per tick
export const BASE_DWELL_TICKS = 5;

const LINE_LABELS = ['A', 'B', 'C', 'D'];

export interface RoutePreview {
  valid: boolean;
  action: 'build' | 'extend' | 'close-loop' | 'retract' | 'reroute' | 'invalid';
  tokenDelta: number; // negative = cost, positive = refund
  reason?: string;
  fromStationId: string;
  toStationId: string;
}

function drawRng(state: RunState): number {
  const step = nextRandom(state.rngState);
  state.rngState = step.nextState;
  return step.value;
}

export function getStationMap(map: MapDefinition): Map<string, MapStation> {
  const m = new Map<string, MapStation>();
  for (const s of map.stations) m.set(s.id, s);
  return m;
}

export function getPerkStacks(state: RunState, perkId: PerkId): number {
  return state.perks[perkId] ?? 0;
}

export function getStationCapacity(state: RunState): number {
  return BASE_STATION_CAPACITY + getPerkStacks(state, 'calm-commuters') * 2;
}

export function getOvercrowdLimitTicks(state: RunState): number {
  const mult = 1 + getPerkStacks(state, 'calm-commuters') * 0.35;
  return Math.round(BASE_OVERCROWD_TICKS * mult);
}

export function getTrainCapacity(state: RunState): number {
  return BASE_TRAIN_CAPACITY + getPerkStacks(state, 'express-couplers') * 2;
}

export function getTrainSpeedPerTick(state: RunState): number {
  const couplerMult = 1 + getPerkStacks(state, 'express-couplers') * 0.22;
  const fogShield = getPerkStacks(state, 'fog-shield');
  let weatherMult = 1.0;

  if (state.weather === 'rain') {
    weatherMult = fogShield > 0 ? 1.0 : 0.78;
  } else if (state.weather === 'fog') {
    weatherMult = fogShield > 0 ? 1.0 : 0.86;
  } else if (state.weather === 'clear' && fogShield > 0) {
    weatherMult = 1 + fogShield * 0.1;
  }

  return BASE_TRAIN_SPEED_PER_TICK * couplerMult * weatherMult;
}

export function getDwellTicks(state: RunState): number {
  const sig = getPerkStacks(state, 'signal-priority');
  if (sig >= 2) return 1;
  if (sig === 1) return 2;
  return BASE_DWELL_TICKS;
}

function pushEvent(state: RunState, event: Omit<SimEvent, 'tick'>): void {
  state.recentEvents.push({ ...event, tick: state.tick });
  if (state.recentEvents.length > 40) {
    state.recentEvents.shift();
  }
}

function makeTrainForLine(state: RunState, line: LineRuntime, trainIndex: number): TrainRuntime {
  const segCount = Math.max(1, getLineSegments(line).length);
  return {
    id: `train-${line.id}-${trainIndex}`,
    lineId: line.id,
    segmentIndex: trainIndex % segCount,
    progress: trainIndex === 0 ? 0.15 : 0.6,
    direction: trainIndex % 2 === 0 ? 1 : -1,
    dwellTicks: 0,
    passengers: [],
    capacity: getTrainCapacity(state),
  };
}

export function createRunState(map: MapDefinition, seed = 424242): RunState {
  const clonedMap: MapDefinition = JSON.parse(JSON.stringify(map));

  const stations: Record<string, StationRuntime> = {};
  for (const st of clonedMap.stations) {
    stations[st.id] = {
      id: st.id,
      waiting: [],
      overcrowdTicks: 0,
      overcrowdStrikes: 0,
      peakWaiting: 0,
      totalSpawned: 0,
      totalDelivered: 0,
      totalOvercrowdTicks: 0,
    };
  }

  const lines: LineRuntime[] = clonedMap.lines.map((line, idx) => {
    const segmentCosts: Record<string, number> = {};
    const segmentCarryCount: Record<string, number> = {};
    for (let i = 0; i < line.waypoints.length - 1; i++) {
      const k = segmentKey(line.waypoints[i], line.waypoints[i + 1]);
      // Pre-built starter segments are free (0 refund prevents token farming).
      segmentCosts[k] = 0;
      segmentCarryCount[k] = 0;
    }
    return {
      id: line.id,
      label: LINE_LABELS[idx] ?? String(idx + 1),
      color: line.color,
      waypoints: [...line.waypoints],
      isLoop: false,
      segmentCarryCount,
      segmentCosts,
    };
  });

  const initialWeather = clonedMap.weatherPool[0] ?? 'clear';

  const state: RunState = {
    version: RUN_STATE_VERSION,
    seed: seed >>> 0,
    rngState: seed >>> 0 || 1,
    map: clonedMap,
    tick: 0,
    speedMultiplier: 1,
    isPaused: false,
    pauseReason: null,
    wave: 1,
    waveTick: 0,
    waveDurationTicks: 660,
    waveQuota: clonedMap.quotaPassengers,
    waveDelivered: 0,
    score: 0,
    reputation: MAX_REPUTATION,
    maxReputation: MAX_REPUTATION,
    budgetTokens: clonedMap.budgetTokens,
    weather: initialWeather,
    weatherTicksRemaining: 190,
    activeLineId: lines[0]?.id ?? 'line-a',
    stations,
    lines,
    trains: [],
    perks: {},
    draftChoices: [],
    nextPassengerSeq: 1,
    spawnCooldownTicks: 14,
    stats: {
      deliveredTotal: 0,
      wavesCleared: 0,
      currentStreak: 0,
      longestStreak: 0,
      reroutesCount: 0,
      segmentsBuilt: 0,
      segmentsRemoved: 0,
      tokensSpentTotal: 0,
      tokensRefundedTotal: 0,
      overcrowdStrikes: 0,
      missedQuotaStrikes: 0,
      weatherEncountered: [initialWeather],
      causeOfEnd: null,
    },
    recentEvents: [],
  };

  for (const line of state.lines) {
    if (line.waypoints.length >= 2) {
      state.trains.push(makeTrainForLine(state, line, 0));
    }
  }

  // Seed 3 opening commuters so the player sees live demand right away.
  for (let i = 0; i < 3; i++) {
    spawnPassenger(state, true);
  }

  return state;
}

export function setPaused(state: RunState, paused: boolean, reason: PauseReason): void {
  if (state.pauseReason === 'gameover' || state.pauseReason === 'draft') {
    // Do not unpause out of gameover or draft through generic resume.
    if (!paused) return;
  }
  state.isPaused = paused;
  state.pauseReason = paused ? reason : null;
}

export function toggleSpeed(state: RunState): 1 | 2 {
  state.speedMultiplier = state.speedMultiplier === 1 ? 2 : 1;
  return state.speedMultiplier;
}

export function setActiveLine(state: RunState, lineId: string): void {
  if (state.lines.some((l) => l.id === lineId)) {
    state.activeLineId = lineId;
  }
}

function getLineById(state: RunState, lineId: string): LineRuntime | undefined {
  return state.lines.find((l) => l.id === lineId);
}

/**
 * Evaluates what a pointer drag from `fromStationId` to `toStationId` on `lineId`
 * would do, along with the exact token cost/refund delta.
 */
export function previewRouteAction(
  state: RunState,
  lineId: string,
  fromStationId: string,
  toStationId: string,
): RoutePreview {
  const base: RoutePreview = {
    valid: false,
    action: 'invalid',
    tokenDelta: 0,
    fromStationId,
    toStationId,
  };

  if (fromStationId === toStationId) {
    return { ...base, reason: 'Select another station' };
  }
  const line = getLineById(state, lineId);
  const stMap = getStationMap(state.map);
  const fromSt = stMap.get(fromStationId);
  const toSt = stMap.get(toStationId);
  if (!line || !fromSt || !toSt) {
    return { ...base, reason: 'Unknown station or line' };
  }

  const refundStacks = getPerkStacks(state, 'track-refund');
  const wp = line.waypoints;
  const segCost = computeSegmentCost(fromSt, toSt, refundStacks);

  // Case 1: Empty line -> build first segment
  if (wp.length === 0) {
    if (state.budgetTokens < segCost) {
      return { ...base, tokenDelta: -segCost, reason: `Need ${segCost} tokens` };
    }
    return { ...base, valid: true, action: 'build', tokenDelta: -segCost };
  }

  const first = wp[0];
  const last = wp[wp.length - 1];

  // Case 2: Retract closing segment of a loop
  if (
    line.isLoop &&
    ((fromStationId === last && toStationId === first) ||
      (fromStationId === first && toStationId === last))
  ) {
    const k = segmentKey(first, last);
    const refund = line.segmentCosts[k] ?? 0;
    return { ...base, valid: true, action: 'retract', tokenDelta: refund };
  }

  // Case 3: Retract tail segment (drag backwards from last -> second-to-last)
  if (!line.isLoop && wp.length >= 2 && fromStationId === last && toStationId === wp[wp.length - 2]) {
    const k = segmentKey(fromStationId, toStationId);
    const refund = line.segmentCosts[k] ?? 0;
    return { ...base, valid: true, action: 'retract', tokenDelta: refund };
  }

  // Case 4: Retract head segment (drag from first -> second)
  if (!line.isLoop && wp.length >= 2 && fromStationId === first && toStationId === wp[1]) {
    const k = segmentKey(fromStationId, toStationId);
    const refund = line.segmentCosts[k] ?? 0;
    return { ...base, valid: true, action: 'retract', tokenDelta: refund };
  }

  // Case 5: Close a loop (from tail -> head or head -> tail, length >= 3)
  if (
    !line.isLoop &&
    wp.length >= 3 &&
    ((fromStationId === last && toStationId === first) ||
      (fromStationId === first && toStationId === last))
  ) {
    if (state.budgetTokens < segCost) {
      return { ...base, tokenDelta: -segCost, reason: `Need ${segCost} tokens` };
    }
    return { ...base, valid: true, action: 'close-loop', tokenDelta: -segCost };
  }

  // Case 6: Extend from tail or head to an unvisited station on this line
  if (!line.isLoop && (fromStationId === last || fromStationId === first)) {
    if (wp.includes(toStationId)) {
      return { ...base, reason: 'Already on this line' };
    }
    if (state.budgetTokens < segCost) {
      return { ...base, tokenDelta: -segCost, reason: `Need ${segCost} tokens` };
    }
    return { ...base, valid: true, action: 'extend', tokenDelta: -segCost };
  }

  // Case 7: Mid-line reroute from an interior station (trims tail past interior station, refunds, then connects)
  const fromIdx = wp.indexOf(fromStationId);
  if (!line.isLoop && fromIdx > 0 && fromIdx < wp.length - 1 && !wp.includes(toStationId)) {
    let refund = 0;
    for (let i = fromIdx; i < wp.length - 1; i++) {
      refund += line.segmentCosts[segmentKey(wp[i], wp[i + 1])] ?? 0;
    }
    const netDelta = refund - segCost;
    if (state.budgetTokens + netDelta < 0) {
      return { ...base, tokenDelta: netDelta, reason: `Need ${-netDelta} more tokens` };
    }
    return { ...base, valid: true, action: 'reroute', tokenDelta: netDelta };
  }

  if (line.isLoop) {
    return { ...base, reason: 'Retract closing link to edit loop' };
  }

  return { ...base, reason: `Drag from Line ${line.label} end` };
}

function clampTrainsForLine(state: RunState, line: LineRuntime, indexShift = 0): void {
  const segs = getLineSegments(line);
  if (segs.length === 0) {
    // Disembark passengers safely at their nearest station before removing idle line trains
    const remainingTrains: TrainRuntime[] = [];
    for (const t of state.trains) {
      if (t.lineId !== line.id) {
        remainingTrains.push(t);
        continue;
      }
      const fallbackStation = state.map.stations[0]?.id;
      if (fallbackStation && t.passengers.length > 0) {
        const st = state.stations[fallbackStation];
        if (st) {
          st.waiting.push(...t.passengers);
        }
      }
    }
    state.trains = remainingTrains;
    return;
  }

  let count = 0;
  for (const train of state.trains) {
    if (train.lineId !== line.id) continue;
    count++;
    train.segmentIndex = Math.max(0, Math.min(segs.length - 1, train.segmentIndex + indexShift));
    train.progress = Math.max(0, Math.min(1, train.progress));
  }

  if (count === 0) {
    state.trains.push(makeTrainForLine(state, line, 0));
  }
}

/**
 * Applies a validated drag route edit (build, extend, close-loop, retract, or reroute)
 * with exact token accounting and safe train clamping.
 */
export function applyRouteAction(
  state: RunState,
  lineId: string,
  fromStationId: string,
  toStationId: string,
): RoutePreview {
  const preview = previewRouteAction(state, lineId, fromStationId, toStationId);
  if (!preview.valid) return preview;

  const line = getLineById(state, lineId)!;
  const stMap = getStationMap(state.map);
  const fromSt = stMap.get(fromStationId)!;
  const toSt = stMap.get(toStationId)!;
  const refundStacks = getPerkStacks(state, 'track-refund');
  const segCost = computeSegmentCost(fromSt, toSt, refundStacks);
  const key = segmentKey(fromStationId, toStationId);

  if (preview.action === 'build') {
    line.waypoints = [fromStationId, toStationId];
    line.isLoop = false;
    line.segmentCosts[key] = segCost;
    line.segmentCarryCount[key] = 0;
    state.budgetTokens -= segCost;
    state.stats.segmentsBuilt++;
    state.stats.tokensSpentTotal += segCost;
    clampTrainsForLine(state, line, 0);
    pushEvent(state, { kind: 'track-built', lineId, value: segCost });
    return preview;
  }

  if (preview.action === 'close-loop') {
    line.isLoop = true;
    line.segmentCosts[key] = segCost;
    line.segmentCarryCount[key] = 0;
    state.budgetTokens -= segCost;
    state.stats.segmentsBuilt++;
    state.stats.tokensSpentTotal += segCost;
    pushEvent(state, { kind: 'track-built', lineId, value: segCost, detail: 'loop' });
    return preview;
  }

  if (preview.action === 'extend') {
    const isPrepend = fromStationId === line.waypoints[0];
    if (isPrepend) {
      line.waypoints.unshift(toStationId);
    } else {
      line.waypoints.push(toStationId);
    }
    line.segmentCosts[key] = segCost;
    line.segmentCarryCount[key] = 0;
    state.budgetTokens -= segCost;
    state.stats.segmentsBuilt++;
    state.stats.tokensSpentTotal += segCost;
    clampTrainsForLine(state, line, isPrepend ? 1 : 0);
    pushEvent(state, { kind: 'track-built', lineId, value: segCost });
    return preview;
  }

  if (preview.action === 'retract') {
    const refund = line.segmentCosts[key] ?? 0;
    delete line.segmentCosts[key];
    delete line.segmentCarryCount[key];
    state.budgetTokens += refund;
    state.stats.segmentsRemoved++;
    state.stats.tokensRefundedTotal += refund;
    state.stats.reroutesCount++;

    if (line.isLoop) {
      line.isLoop = false;
      clampTrainsForLine(state, line, 0);
    } else if (fromStationId === line.waypoints[line.waypoints.length - 1]) {
      line.waypoints.pop();
      if (line.waypoints.length < 2) line.waypoints = [];
      clampTrainsForLine(state, line, 0);
    } else {
      line.waypoints.shift();
      if (line.waypoints.length < 2) line.waypoints = [];
      clampTrainsForLine(state, line, -1);
    }

    pushEvent(state, { kind: 'track-removed', lineId, value: refund });
    return preview;
  }

  if (preview.action === 'reroute') {
    const fromIdx = line.waypoints.indexOf(fromStationId);
    let refund = 0;
    for (let i = fromIdx; i < line.waypoints.length - 1; i++) {
      const rmKey = segmentKey(line.waypoints[i], line.waypoints[i + 1]);
      refund += line.segmentCosts[rmKey] ?? 0;
      delete line.segmentCosts[rmKey];
      delete line.segmentCarryCount[rmKey];
      state.stats.segmentsRemoved++;
    }
    line.waypoints = line.waypoints.slice(0, fromIdx + 1);
    line.waypoints.push(toStationId);
    line.segmentCosts[key] = segCost;
    line.segmentCarryCount[key] = 0;
    state.budgetTokens += refund - segCost;
    state.stats.tokensRefundedTotal += refund;
    state.stats.tokensSpentTotal += segCost;
    state.stats.segmentsBuilt++;
    state.stats.reroutesCount++;
    clampTrainsForLine(state, line, 0);
    pushEvent(state, { kind: 'track-built', lineId, value: segCost, detail: 'reroute' });
    return preview;
  }

  return preview;
}

/**
 * One-tap thumb retract button: removes the closing loop link or tail segment of the active line
 * and refunds its tokens.
 */
export function retractLastSegment(state: RunState, lineId: string): RoutePreview | null {
  const line = getLineById(state, lineId);
  if (!line || line.waypoints.length < 2) return null;
  if (line.isLoop) {
    return applyRouteAction(
      state,
      lineId,
      line.waypoints[line.waypoints.length - 1],
      line.waypoints[0],
    );
  }
  return applyRouteAction(
    state,
    lineId,
    line.waypoints[line.waypoints.length - 1],
    line.waypoints[line.waypoints.length - 2],
  );
}

function getConnectedStationIds(state: RunState): string[] {
  const set = new Set<string>();
  for (const line of state.lines) {
    if (line.waypoints.length >= 2) {
      for (const wp of line.waypoints) set.add(wp);
    }
  }
  return Array.from(set);
}

function spawnPassenger(state: RunState, preferConnectedOrigin = false): void {
  const allStations = state.map.stations;
  if (allStations.length < 2) return;

  const connected = getConnectedStationIds(state);
  let originId: string;

  if (preferConnectedOrigin && connected.length > 0 && drawRng(state) < 0.72) {
    originId = connected[Math.floor(drawRng(state) * connected.length)];
  } else {
    originId = allStations[Math.floor(drawRng(state) * allStations.length)].id;
  }

  const candidates = allStations.filter((s) => s.id !== originId);
  const target = candidates[Math.floor(drawRng(state) * candidates.length)];
  if (!target) return;

  const rt = state.stations[originId];
  if (!rt) return;

  const pax = {
    id: `p-${state.nextPassengerSeq++}`,
    originStationId: originId,
    targetStationId: target.id,
    spawnTick: state.tick,
    transfers: 0,
  };

  rt.waiting.push(pax);
  rt.totalSpawned++;
  if (rt.waiting.length > rt.peakWaiting) {
    rt.peakWaiting = rt.waiting.length;
  }
}

function triggerStrike(
  state: RunState,
  cause: 'overcrowding' | 'missed_quota',
  stationId?: string,
): void {
  state.reputation = Math.max(0, state.reputation - 1);
  state.stats.currentStreak = 0;

  if (cause === 'overcrowding') {
    state.stats.overcrowdStrikes++;
  } else {
    state.stats.missedQuotaStrikes++;
  }

  pushEvent(state, {
    kind: 'strike',
    stationId,
    value: state.reputation,
    detail: cause,
  });

  if (state.reputation <= 0) {
    state.stats.causeOfEnd = cause;
    state.isPaused = true;
    state.pauseReason = 'gameover';
    pushEvent(state, { kind: 'gameover', detail: cause });
  }
}

function buildDraftChoices(state: RunState): PerkId[] {
  const eligible = PERK_CATALOG.filter((p) => {
    const current = getPerkStacks(state, p.id);
    if (current >= p.maxStacks) return false;
    if (p.id === 'express-car') {
      const hasActiveLine = state.lines.some((l) => l.waypoints.length >= 2);
      if (!hasActiveLine) return false;
    }
    return true;
  });

  const pool = eligible.length >= 3 ? [...eligible] : [...PERK_CATALOG];
  const picked: PerkId[] = [];

  while (picked.length < 3 && pool.length > 0) {
    const totalWeight = pool.reduce((sum, p) => sum + p.weight, 0);
    let r = drawRng(state) * totalWeight;
    let chosenIdx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].weight;
      if (r <= 0) {
        chosenIdx = i;
        break;
      }
    }
    const [chosen] = pool.splice(chosenIdx, 1);
    picked.push(chosen.id);
  }

  return picked;
}

function handleWaveCleared(state: RunState): void {
  state.stats.wavesCleared++;
  state.stats.currentStreak++;
  if (state.stats.currentStreak > state.stats.longestStreak) {
    state.stats.longestStreak = state.stats.currentStreak;
  }

  const timeRemaining = Math.max(0, state.waveDurationTicks - state.waveTick);
  const waveBonus = 250 * state.wave + Math.round(timeRemaining * 1.2);
  state.score += waveBonus;
  state.budgetTokens += 2; // Wave expansion allowance

  state.draftChoices = buildDraftChoices(state);
  state.isPaused = true;
  state.pauseReason = 'draft';

  pushEvent(state, {
    kind: 'wave-clear',
    value: waveBonus,
    detail: `Wave ${state.wave}`,
  });
}

export function applyDraftPerk(state: RunState, perkId: PerkId): boolean {
  if (state.pauseReason !== 'draft') return false;
  if (!state.draftChoices.includes(perkId)) return false;
  if (!PERK_BY_ID[perkId]) return false;

  state.perks[perkId] = (state.perks[perkId] ?? 0) + 1;

  if (perkId === 'express-couplers') {
    const newCap = getTrainCapacity(state);
    for (const train of state.trains) {
      train.capacity = newCap;
    }
  } else if (perkId === 'track-refund') {
    state.budgetTokens += 3;
  } else if (perkId === 'express-car') {
    // Pick busiest active line (most waypoints / waiting riders)
    const activeLines = state.lines.filter((l) => l.waypoints.length >= 2);
    if (activeLines.length > 0) {
      activeLines.sort((a, b) => {
        const loadA = a.waypoints.reduce((s, id) => s + (state.stations[id]?.waiting.length ?? 0), 0);
        const loadB = b.waypoints.reduce((s, id) => s + (state.stations[id]?.waiting.length ?? 0), 0);
        return loadB - loadA || b.waypoints.length - a.waypoints.length;
      });
      const targetLine = activeLines[0];
      const existingCount = state.trains.filter((t) => t.lineId === targetLine.id).length;
      state.trains.push(makeTrainForLine(state, targetLine, existingCount));
    }
  } else if (perkId === 'transfer-hub') {
    if (state.reputation < state.maxReputation) {
      state.reputation += 1;
    } else {
      state.budgetTokens += 3;
    }
  }

  pushEvent(state, { kind: 'perk-picked', detail: perkId });

  // Advance to next wave cleanly
  state.wave += 1;
  state.waveTick = 0;
  state.waveDelivered = 0;
  state.waveQuota = Math.round(state.map.quotaPassengers * (1 + (state.wave - 1) * 0.25));
  state.waveDurationTicks = 660 + (state.wave - 1) * 60;
  state.draftChoices = [];
  state.isPaused = false;
  state.pauseReason = null;

  return true;
}

function handleTrainArrival(
  state: RunState,
  train: TrainRuntime,
  line: LineRuntime,
  stationId: string,
): void {
  const st = state.stations[stationId];
  if (!st) return;

  const sigStacks = getPerkStacks(state, 'signal-priority');
  const scoreMult = 1 + sigStacks * 0.25;

  // 1. Alight passengers (deliver or transfer)
  const staying = [];
  let deliveredHere = 0;
  let transferredHere = 0;

  for (const pax of train.passengers) {
    const decision = shouldPassengerAlight(state.lines, line, stationId, pax.targetStationId);
    if (decision === 'deliver') {
      deliveredHere++;
      st.totalDelivered++;
      state.waveDelivered++;
      state.stats.deliveredTotal++;
      const pts = Math.round((100 + pax.transfers * 20) * scoreMult);
      state.score += pts;
    } else if (decision === 'transfer') {
      transferredHere++;
      st.waiting.push({ ...pax, transfers: pax.transfers + 1 });
      if (st.waiting.length > st.peakWaiting) {
        st.peakWaiting = st.waiting.length;
      }
    } else {
      staying.push(pax);
    }
  }
  train.passengers = staying;

  if (deliveredHere > 0) {
    pushEvent(state, { kind: 'delivered', stationId, lineId: line.id, value: deliveredHere });
  }
  if (transferredHere > 0) {
    pushEvent(state, { kind: 'transfer', stationId, lineId: line.id, value: transferredHere });
  }

  // 2. Board waiting passengers whose route benefits from this line
  let boardedHere = 0;
  if (train.passengers.length < train.capacity && st.waiting.length > 0) {
    const remainingWaiting = [];
    for (const pax of st.waiting) {
      if (
        train.passengers.length < train.capacity &&
        shouldPassengerBoard(state.lines, line, stationId, pax.targetStationId)
      ) {
        train.passengers.push(pax);
        boardedHere++;
      } else {
        remainingWaiting.push(pax);
      }
    }
    st.waiting = remainingWaiting;
  }

  if (boardedHere > 0) {
    pushEvent(state, { kind: 'boarded', stationId, lineId: line.id, value: boardedHere });
  }

  if (deliveredHere > 0 || boardedHere > 0 || transferredHere > 0) {
    train.dwellTicks = getDwellTicks(state);
  }
}

/**
 * Advances the simulation by exactly one deterministic tick.
 * Returns events generated during this tick.
 */
export function stepTick(state: RunState): SimEvent[] {
  if (state.isPaused) return [];

  const prevEventCount = state.recentEvents.length;
  state.tick += 1;
  state.waveTick += 1;

  // 1. Weather cycle
  state.weatherTicksRemaining -= 1;
  if (state.weatherTicksRemaining <= 0) {
    const pool = state.map.weatherPool;
    if (pool.length > 1) {
      const others = pool.filter((w) => w !== state.weather);
      const nextWeather = others[Math.floor(drawRng(state) * others.length)] ?? pool[0];
      state.weather = nextWeather;
      if (!state.stats.weatherEncountered.includes(nextWeather)) {
        state.stats.weatherEncountered.push(nextWeather);
      }
      pushEvent(state, { kind: 'weather-change', detail: nextWeather });
    }
    state.weatherTicksRemaining = 180 + Math.floor(drawRng(state) * 90);
  }

  // 2. Passenger spawns
  state.spawnCooldownTicks -= 1;
  if (state.spawnCooldownTicks <= 0) {
    spawnPassenger(state, state.wave === 1 && state.waveTick < 220);
    const stationFactor = Math.max(0, state.map.stations.length - 6);
    const baseCd = Math.max(12, 26 - (state.wave - 1) * 2 - stationFactor);
    const jitter = Math.floor(drawRng(state) * 5) - 2;
    state.spawnCooldownTicks = Math.max(10, baseCd + jitter);
  }

  // 3. Move trains along their assigned lines
  const stMap = getStationMap(state.map);
  const speed = getTrainSpeedPerTick(state);

  for (const train of state.trains) {
    const line = getLineById(state, train.lineId);
    if (!line) continue;
    const segs = getLineSegments(line);
    if (segs.length === 0) continue;

    if (train.dwellTicks > 0) {
      train.dwellTicks -= 1;
      continue;
    }

    if (train.segmentIndex >= segs.length) {
      train.segmentIndex = segs.length - 1;
      train.progress = 1;
    }

    const [aId, bId] = segs[train.segmentIndex];
    const stA = stMap.get(aId);
    const stB = stMap.get(bId);
    if (!stA || !stB) continue;

    const dist = Math.max(0.75, stationDistance(stA, stB));
    const deltaProgress = speed / dist;
    train.progress += deltaProgress * train.direction;

    if (train.progress >= 1) {
      // Arrived at bId
      const segK = segmentKey(aId, bId);
      line.segmentCarryCount[segK] = (line.segmentCarryCount[segK] ?? 0) + train.passengers.length;

      handleTrainArrival(state, train, line, bId);

      if (line.isLoop) {
        train.segmentIndex = (train.segmentIndex + 1) % segs.length;
        train.progress = 0;
      } else if (train.segmentIndex < segs.length - 1) {
        train.segmentIndex += 1;
        train.progress = 0;
      } else {
        // Turn around at terminus
        train.progress = 1;
        train.direction = -1;
      }
    } else if (train.progress <= 0) {
      // Arrived at aId
      const segK = segmentKey(aId, bId);
      line.segmentCarryCount[segK] = (line.segmentCarryCount[segK] ?? 0) + train.passengers.length;

      handleTrainArrival(state, train, line, aId);

      if (line.isLoop) {
        train.segmentIndex = (train.segmentIndex - 1 + segs.length) % segs.length;
        train.progress = 1;
      } else if (train.segmentIndex > 0) {
        train.segmentIndex -= 1;
        train.progress = 1;
      } else {
        // Turn around at origin terminus
        train.progress = 0;
        train.direction = 1;
      }
    }

    if (state.isPaused) break;
  }

  // 4. Check wave quota clear
  if (!state.isPaused && state.waveDelivered >= state.waveQuota) {
    handleWaveCleared(state);
    return state.recentEvents.slice(prevEventCount);
  }

  // 5. Overcrowding timers per station
  const stCap = getStationCapacity(state);
  const overcrowdLimit = getOvercrowdLimitTicks(state);

  for (const st of state.map.stations) {
    if (state.isPaused) break;
    const rt = state.stations[st.id];
    if (!rt) continue;

    if (rt.waiting.length > stCap) {
      const prevRatio = rt.overcrowdTicks / overcrowdLimit;
      rt.overcrowdTicks += 1;
      rt.totalOvercrowdTicks += 1;
      const nextRatio = rt.overcrowdTicks / overcrowdLimit;

      if (prevRatio < 0.65 && nextRatio >= 0.65) {
        pushEvent(state, { kind: 'overcrowd-warning', stationId: st.id });
      }

      if (rt.overcrowdTicks >= overcrowdLimit) {
        rt.overcrowdTicks = 0;
        rt.overcrowdStrikes += 1;
        // Disperse up to 3 frustrated riders so recovery is possible after a strike
        rt.waiting.splice(0, Math.min(3, rt.waiting.length));
        triggerStrike(state, 'overcrowding', st.id);
      }
    } else if (rt.overcrowdTicks > 0) {
      rt.overcrowdTicks = Math.max(0, rt.overcrowdTicks - 2);
    }
  }

  // 6. Missed wave quota check
  if (!state.isPaused && state.waveTick >= state.waveDurationTicks) {
    triggerStrike(state, 'missed_quota');
    if (!state.isPaused) {
      // Grant overtime extension so player can close out the remaining passengers
      state.waveTick = Math.floor(state.waveDurationTicks * 0.55);
    }
  }

  return state.recentEvents.slice(prevEventCount);
}
