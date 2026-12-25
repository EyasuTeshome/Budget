import { RUN_STATE_VERSION } from '../sim/engine';
import type { AppSettings, RunState, SaveData } from '../sim/types';

export const SAVE_STORAGE_KEY = 'layover_save_v1';
export const SAVE_VERSION = 1;

const MAP_UNLOCK_ORDER = ['terminal-hop', 'harbor-loop', 'night-relay'];

export function createDefaultSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    bestScore: 0,
    unlockedMaps: ['terminal-hop'],
    mapRecords: {},
    settings: {
      soundEnabled: true,
      hapticsEnabled: true,
      highContrast: false,
    },
    activeRun: null,
  };
}

function getSafeStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadSaveData(storage?: Storage): SaveData {
  const defaults = createDefaultSaveData();
  const store = getSafeStorage(storage);
  if (!store) return defaults;

  try {
    const raw = store.getItem(SAVE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const unlocked = Array.isArray(parsed.unlockedMaps)
      ? Array.from(new Set(['terminal-hop', ...parsed.unlockedMaps.filter((x) => typeof x === 'string')]))
      : defaults.unlockedMaps;

    const settings: AppSettings = {
      soundEnabled:
        typeof parsed.settings?.soundEnabled === 'boolean'
          ? parsed.settings.soundEnabled
          : defaults.settings.soundEnabled,
      hapticsEnabled:
        typeof parsed.settings?.hapticsEnabled === 'boolean'
          ? parsed.settings.hapticsEnabled
          : defaults.settings.hapticsEnabled,
      highContrast:
        typeof parsed.settings?.highContrast === 'boolean'
          ? parsed.settings.highContrast
          : defaults.settings.highContrast,
    };

    const validActiveRun =
      parsed.activeRun &&
      parsed.activeRun.version === RUN_STATE_VERSION &&
      parsed.activeRun.map &&
      Array.isArray(parsed.activeRun.map.stations) &&
      parsed.activeRun.pauseReason !== 'gameover'
        ? parsed.activeRun
        : null;

    return {
      version: SAVE_VERSION,
      bestScore: typeof parsed.bestScore === 'number' ? Math.max(0, parsed.bestScore) : 0,
      unlockedMaps: unlocked,
      mapRecords:
        parsed.mapRecords && typeof parsed.mapRecords === 'object' ? parsed.mapRecords : {},
      settings,
      activeRun: validActiveRun,
    };
  } catch {
    return defaults;
  }
}

export function writeSaveData(data: SaveData, storage?: Storage): boolean {
  const store = getSafeStorage(storage);
  if (!store) return false;
  try {
    store.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves an active run snapshot in paused state so closing/reloading mid-run
 * always resumes cleanly without draining reputation while loading.
 */
export function saveActiveRunSnapshot(
  save: SaveData,
  run: RunState | null,
  storage?: Storage,
): SaveData {
  if (!run || run.pauseReason === 'gameover') {
    save.activeRun = null;
    writeSaveData(save, storage);
    return save;
  }

  const snapshot: RunState = JSON.parse(JSON.stringify(run));
  if (snapshot.pauseReason !== 'draft') {
    snapshot.isPaused = true;
    snapshot.pauseReason = 'user';
  }
  save.activeRun = snapshot;
  writeSaveData(save, storage);
  return save;
}

/**
 * Updates best scores, map stats, and progressive map unlocks when waves are cleared
 * or a run completes.
 */
export function updateRecordsAndUnlocks(
  save: SaveData,
  run: RunState,
  isRunEnd = false,
  storage?: Storage,
): string[] {
  const newlyUnlocked: string[] = [];

  if (run.score > save.bestScore) {
    save.bestScore = run.score;
  }

  const mapId = run.map.id;
  const existing = save.mapRecords[mapId] ?? { bestScore: 0, bestWave: 0, runsPlayed: 0 };
  save.mapRecords[mapId] = {
    bestScore: Math.max(existing.bestScore, run.score),
    bestWave: Math.max(existing.bestWave, run.stats.wavesCleared),
    runsPlayed: existing.runsPlayed + (isRunEnd ? 1 : 0),
  };

  // Unlock next hand-validated map once Wave 1 is cleared on the current map
  if (run.stats.wavesCleared >= 1) {
    const idx = MAP_UNLOCK_ORDER.indexOf(mapId);
    if (idx >= 0 && idx + 1 < MAP_UNLOCK_ORDER.length) {
      const nextId = MAP_UNLOCK_ORDER[idx + 1];
      if (!save.unlockedMaps.includes(nextId)) {
        save.unlockedMaps.push(nextId);
        newlyUnlocked.push(nextId);
      }
    }
  }

  writeSaveData(save, storage);
  return newlyUnlocked;
}

/**
 * Feature-detected vibration guard so unsupported devices (desktop, iOS Safari)
 * never throw or log console errors.
 */
export function triggerHaptic(settings: AppSettings, pattern: number | number[]): void {
  if (!settings.hapticsEnabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration errors in restricted contexts
  }
}
