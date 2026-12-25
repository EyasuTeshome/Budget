import { describe, expect, it } from 'vitest';
import bundledMapsJson from '../src/data/maps.json';
import {
  applyDraftPerk,
  applyRouteAction,
  createRunState,
  previewRouteAction,
  retractLastSegment,
  setPaused,
  stepTick,
} from '../src/sim/engine';
import { generateInspectorNote } from '../src/sim/inspectorNote';
import { generateValidatedMap } from '../src/sim/mapGenerator';
import { validateMap } from '../src/sim/mapValidator';
import { computeSegmentCost, isStationReachable } from '../src/sim/router';
import type { MapDefinition } from '../src/sim/types';
import {
  loadSaveData,
  saveActiveRunSnapshot,
  updateRecordsAndUnlocks,
} from '../src/storage/persistence';

const BUNDLED_MAPS = bundledMapsJson as MapDefinition[];

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('Maps & Reachability Validator', () => {
  it('validates all 3 hand-crafted maps in maps.json', () => {
    expect(BUNDLED_MAPS.map((m) => m.name)).toEqual([
      'Terminal Hop',
      'Harbor Loop',
      'Night Relay',
    ]);

    for (const map of BUNDLED_MAPS) {
      const res = validateMap(map);
      expect(res.ok, `${map.name}: ${res.errors.join(', ')}`).toBe(true);
      expect(res.mstRemainingCost).toBeLessThanOrEqual(map.budgetTokens);
      expect(res.minStationSpacing).toBeGreaterThanOrEqual(1.35);
    }
  });

  it('rejects maps with insufficient budget to reach all stations', () => {
    const broken: MapDefinition = {
      ...BUNDLED_MAPS[0],
      budgetTokens: 1,
    };
    const res = validateMap(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('Insufficient budgetTokens'))).toBe(true);
  });

  it('generates deterministic, reachability-validated local maps across seeds', () => {
    const seeds = [101, 2025, 99991, 424242];
    for (const seed of seeds) {
      const a = generateValidatedMap(seed);
      const b = generateValidatedMap(seed);
      expect(a.validation.ok).toBe(true);
      expect(a.map).toEqual(b.map);
      expect(validateMap(a.map).ok).toBe(true);
    }
  });
});

describe('Simulation Engine & Core Loop', () => {
  it('is strictly deterministic for identical seeds and inputs', () => {
    const map = BUNDLED_MAPS[0];
    const runA = createRunState(map, 123456);
    const runB = createRunState(map, 123456);

    applyRouteAction(runA, 'line-a', 'T4', 'T5');
    applyRouteAction(runB, 'line-a', 'T4', 'T5');

    for (let i = 0; i < 120; i++) {
      stepTick(runA);
      stepTick(runB);
    }

    expect(runA).toEqual(runB);
  });

  it('does not advance ticks while paused', () => {
    const run = createRunState(BUNDLED_MAPS[0], 555);
    setPaused(run, true, 'visibility');
    const beforeTick = run.tick;
    for (let i = 0; i < 20; i++) {
      stepTick(run);
    }
    expect(run.tick).toBe(beforeTick);
    expect(run.pauseReason).toBe('visibility');
  });

  it('charges tokens on extend and refunds exact tokens on retract', () => {
    const map = BUNDLED_MAPS[0];
    const run = createRunState(map, 888);
    const startTokens = run.budgetTokens;

    const t4 = map.stations.find((s) => s.id === 'T4')!;
    const t5 = map.stations.find((s) => s.id === 'T5')!;
    const expectedCost = computeSegmentCost(t4, t5, 0);

    const preview = previewRouteAction(run, 'line-a', 'T4', 'T5');
    expect(preview.valid).toBe(true);
    expect(preview.tokenDelta).toBe(-expectedCost);

    applyRouteAction(run, 'line-a', 'T4', 'T5');
    expect(run.budgetTokens).toBe(startTokens - expectedCost);

    // Retract via reverse drag (T5 -> T4)
    const retractRes = applyRouteAction(run, 'line-a', 'T5', 'T4');
    expect(retractRes.valid).toBe(true);
    expect(retractRes.action).toBe('retract');
    expect(retractRes.tokenDelta).toBe(expectedCost);
    expect(run.budgetTokens).toBe(startTokens);
  });

  it('supports one-tap retractLastSegment and closing loops', () => {
    const run = createRunState(BUNDLED_MAPS[0], 999);
    const initialBudget = run.budgetTokens;

    applyRouteAction(run, 'line-a', 'T4', 'T2');
    const closeLoop = applyRouteAction(run, 'line-a', 'T2', 'T1');
    expect(closeLoop.valid).toBe(true);
    expect(closeLoop.action).toBe('close-loop');
    expect(run.lines[0].isLoop).toBe(true);

    const opened = retractLastSegment(run, 'line-a');
    expect(opened?.valid).toBe(true);
    expect(run.lines[0].isLoop).toBe(false);

    retractLastSegment(run, 'line-a');
    expect(run.budgetTokens).toBe(initialBudget);
  });

  it('routes passengers across multi-line transfers and completes waves into a 3-card draft', () => {
    const run = createRunState(BUNDLED_MAPS[0], 314159);
    // Connect full Terminal Hop across Line A and Line B with transfer at T4
    applyRouteAction(run, 'line-a', 'T4', 'T5');
    applyRouteAction(run, 'line-a', 'T5', 'T6');
    applyRouteAction(run, 'line-b', 'T3', 'T4');
    applyRouteAction(run, 'line-b', 'T4', 'T2');

    expect(isStationReachable(run.lines, 'T3', 'T6')).toBe(true);
    expect(isStationReachable(run.lines, 'T1', 'T2')).toBe(true);

    // Advance simulation until Wave 1 clears or max ticks reached
    let cleared = false;
    for (let i = 0; i < 700; i++) {
      stepTick(run);
      if (run.pauseReason === 'draft') {
        cleared = true;
        break;
      }
    }

    expect(cleared).toBe(true);
    expect(run.draftChoices.length).toBe(3);
    expect(new Set(run.draftChoices).size).toBe(3);

    const chosen = run.draftChoices[0];
    const applied = applyDraftPerk(run, chosen);
    expect(applied).toBe(true);
    expect(run.wave).toBe(2);
    expect(run.isPaused).toBe(false);
    expect(run.perks[chosen]).toBe(1);
  });

  it('triggers 3-strike game over and produces a deterministic Inspector Note', () => {
    const run = createRunState(BUNDLED_MAPS[0], 7777);
    // Leave most stations disconnected and fast-forward until 3 strikes end the run
    for (let i = 0; i < 2500 && run.pauseReason !== 'gameover'; i++) {
      stepTick(run);
    }

    expect(run.pauseReason).toBe('gameover');
    expect(run.reputation).toBe(0);
    expect(run.stats.causeOfEnd).not.toBeNull();

    const noteA = generateInspectorNote(run);
    const noteB = generateInspectorNote(run);
    expect(noteA).toEqual(noteB);
    expect(noteA.dispatchCode).toMatch(/^INSP-\d{4}-[SABCD]$/);
    expect(noteA.bottleneckLine.length).toBeGreaterThan(10);
    expect(noteA.metrics.wastedTokens).toBeGreaterThanOrEqual(run.budgetTokens);
  });
});

describe('Persistence & Snapshot Resume', () => {
  it('saves and resumes active run snapshots cleanly paused in localStorage', () => {
    const mem = createMemoryStorage();
    const save = loadSaveData(mem);
    expect(save.unlockedMaps).toEqual(['terminal-hop']);

    const run = createRunState(BUNDLED_MAPS[0], 42);
    applyRouteAction(run, 'line-a', 'T4', 'T5');
    stepTick(run);
    stepTick(run);
    run.stats.wavesCleared = 1;
    run.score = 1450;

    const newlyUnlocked = updateRecordsAndUnlocks(save, run, false, mem);
    expect(newlyUnlocked).toEqual(['harbor-loop']);

    saveActiveRunSnapshot(save, run, mem);

    const reloaded = loadSaveData(mem);
    expect(reloaded.bestScore).toBe(1450);
    expect(reloaded.unlockedMaps).toContain('harbor-loop');
    expect(reloaded.activeRun).not.toBeNull();
    expect(reloaded.activeRun?.isPaused).toBe(true);
    expect(reloaded.activeRun?.tick).toBe(2);
    expect(reloaded.activeRun?.lines[0].waypoints).toEqual(['T1', 'T4', 'T5']);
  });
});
