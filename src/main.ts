import './styles/main.css';
import bundledMapsJson from './data/maps.json';
import { SoundEngine } from './audio/soundEngine';
import { DragController } from './input/dragController';
import { TransitCanvasRenderer } from './render/canvasRenderer';
import {
  applyDraftPerk,
  createRunState,
  retractLastSegment,
  setActiveLine,
  setPaused,
  stepTick,
  TICK_MS,
  toggleSpeed,
  type RoutePreview,
} from './sim/engine';
import { generateValidatedMap } from './sim/mapGenerator';
import type { MapDefinition, PerkId, RunState, SimEvent } from './sim/types';
import {
  loadSaveData,
  saveActiveRunSnapshot,
  triggerHaptic,
  updateRecordsAndUnlocks,
  writeSaveData,
} from './storage/persistence';
import { AppShell } from './ui/appShell';

const BUNDLED_MAPS = bundledMapsJson as MapDefinition[];

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) throw new Error('Missing #app root element.');

  const save = loadSaveData();
  const sound = new SoundEngine(save.settings.soundEnabled);

  let currentRun: RunState | null = null;
  let menuOpen = true;
  let accumulatorMs = 0;
  let lastFrameMs = performance.now();
  let ticksSincePersist = 0;

  const ensureRunForBackdrop = (): RunState => {
    if (currentRun) return currentRun;
    if (save.activeRun) return save.activeRun;
    return createRunState(BUNDLED_MAPS[0], 10101);
  };

  const handleEvents = (events: SimEvent[]) => {
    if (!currentRun || events.length === 0) return;

    for (const ev of events) {
      switch (ev.kind) {
        case 'delivered':
          sound.playDeliver();
          break;
        case 'overcrowd-warning': {
          const st = currentRun.map.stations.find((s) => s.id === ev.stationId);
          sound.playWarning();
          shell.showToast(`Crowding at ${st?.name ?? ev.stationId}!`, 'warn');
          break;
        }
        case 'strike': {
          sound.playStrike();
          triggerHaptic(save.settings, [35, 30, 50]);
          const reason =
            ev.detail === 'overcrowding'
              ? `Strike! Platform overcrowded`
              : `Strike! Wave quota missed`;
          shell.showToast(reason, 'danger');
          saveActiveRunSnapshot(save, currentRun);
          break;
        }
        case 'wave-clear': {
          sound.playWaveClear();
          triggerHaptic(save.settings, [20, 25, 25]);
          const unlocked = updateRecordsAndUnlocks(save, currentRun, false);
          saveActiveRunSnapshot(save, currentRun);
          if (unlocked.length > 0) {
            const nextMap = BUNDLED_MAPS.find((m) => m.id === unlocked[0]);
            shell.showToast(`Unlocked ${nextMap?.name ?? unlocked[0]}!`, 'positive');
          } else {
            shell.showToast(`Wave ${currentRun.wave} Cleared! +2 Tokens`, 'positive');
          }
          break;
        }
        case 'weather-change':
          shell.showToast(`Weather shift: ${ev.detail}`, 'neutral');
          break;
        case 'gameover':
          sound.playStrike();
          updateRecordsAndUnlocks(save, currentRun, true);
          saveActiveRunSnapshot(save, null);
          break;
        default:
          break;
      }
    }
  };

  const syncUi = () => {
    const viewRun = ensureRunForBackdrop();
    shell.syncHud(viewRun, save);

    if (menuOpen) {
      shell.renderMenuOverlay(BUNDLED_MAPS, save);
    } else if (currentRun?.pauseReason === 'draft') {
      shell.renderDraftOverlay(currentRun);
    } else if (currentRun?.pauseReason === 'gameover') {
      shell.renderGameOverOverlay(currentRun, save);
    } else if (currentRun?.isPaused) {
      shell.renderPauseOverlay(currentRun, save);
    } else {
      shell.hideOverlay();
    }
  };

  const startNewRun = (map: MapDefinition) => {
    const seed = ((Date.now() & 0xffffffff) ^ (Math.floor(Math.random() * 0xffffffff))) >>> 0;
    currentRun = createRunState(map, seed || 777);
    menuOpen = false;
    accumulatorMs = 0;
    ticksSincePersist = 0;
    drag.resetVisual();
    saveActiveRunSnapshot(save, currentRun);
    sound.playClick();
    shell.showToast(`${map.name} · Dispatch Active`, 'neutral');
    syncUi();
  };

  const shell = new AppShell(root, {
    onOpenMenu: () => {
      sound.playClick();
      if (currentRun && currentRun.pauseReason !== 'gameover' && currentRun.pauseReason !== 'draft') {
        setPaused(currentRun, true, 'user');
        saveActiveRunSnapshot(save, currentRun);
      }
      menuOpen = true;
      syncUi();
    },
    onStartMap: (map) => startNewRun(map),
    onStartGeneratedMap: () => {
      const seed = (Date.now() ^ 0x5f3759df) >>> 0;
      const { map } = generateValidatedMap(seed);
      startNewRun(map);
    },
    onResumeSavedRun: () => {
      if (!save.activeRun) return;
      currentRun = JSON.parse(JSON.stringify(save.activeRun)) as RunState;
      menuOpen = false;
      accumulatorMs = 0;
      drag.resetVisual();
      if (currentRun.pauseReason !== 'draft' && currentRun.pauseReason !== 'gameover') {
        setPaused(currentRun, false, null);
      }
      sound.playClick();
      shell.showToast(`Resumed ${currentRun.map.name}`, 'positive');
      syncUi();
    },
    onTogglePause: () => {
      if (!currentRun) return;
      if (currentRun.pauseReason === 'draft' || currentRun.pauseReason === 'gameover') return;
      sound.playClick();
      const nextPaused = !currentRun.isPaused;
      setPaused(currentRun, nextPaused, nextPaused ? 'user' : null);
      accumulatorMs = 0;
      saveActiveRunSnapshot(save, currentRun);
      syncUi();
    },
    onToggleSpeed: () => {
      if (!currentRun) return;
      sound.playClick();
      const speed = toggleSpeed(currentRun);
      shell.showToast(`Speed ${speed}x`, 'neutral');
      syncUi();
    },
    onSelectLine: (lineId) => {
      if (!currentRun) return;
      sound.playClick();
      setActiveLine(currentRun, lineId);
      syncUi();
    },
    onRetractSegment: () => {
      if (!currentRun) return;
      const res = retractLastSegment(currentRun, currentRun.activeLineId);
      if (res && res.valid) {
        sound.playTrackRefund();
        triggerHaptic(save.settings, 15);
        shell.showToast(
          res.tokenDelta > 0 ? `Retracted · +${res.tokenDelta} Token` : 'Segment removed',
          'warn',
        );
        saveActiveRunSnapshot(save, currentRun);
        syncUi();
      }
    },
    onPickPerk: (perkId: PerkId) => {
      if (!currentRun) return;
      if (applyDraftPerk(currentRun, perkId)) {
        sound.playPerkPick();
        triggerHaptic(save.settings, 18);
        accumulatorMs = 0;
        saveActiveRunSnapshot(save, currentRun);
        shell.showToast(`Wave ${currentRun.wave} underway`, 'positive');
        syncUi();
      }
    },
    onRestartRun: () => {
      if (!currentRun) return;
      startNewRun(currentRun.map);
    },
    onToggleSound: () => {
      save.settings.soundEnabled = !save.settings.soundEnabled;
      sound.setEnabled(save.settings.soundEnabled);
      if (save.settings.soundEnabled) sound.playClick();
      writeSaveData(save);
      syncUi();
    },
    onToggleHaptics: () => {
      save.settings.hapticsEnabled = !save.settings.hapticsEnabled;
      triggerHaptic(save.settings, 14);
      writeSaveData(save);
      syncUi();
    },
    onToggleHighContrast: () => {
      save.settings.highContrast = !save.settings.highContrast;
      sound.playClick();
      writeSaveData(save);
      syncUi();
    },
  });

  const renderer = new TransitCanvasRenderer(shell.canvas);
  const drag = new DragController(shell.canvas, renderer, {
    getState: () => (menuOpen ? null : currentRun),
    onSnap: () => {
      sound.playSnap();
      triggerHaptic(save.settings, 10);
    },
    onRouteApplied: (result: RoutePreview) => {
      if (!currentRun) return;
      if (result.action === 'retract') {
        sound.playTrackRefund();
        triggerHaptic(save.settings, 14);
        shell.showToast(
          result.tokenDelta > 0 ? `Refunded +${result.tokenDelta} token` : 'Segment removed',
          'warn',
        );
      } else {
        sound.playTrackBuild();
        triggerHaptic(save.settings, 18);
        const msg =
          result.action === 'close-loop'
            ? `Loop closed (${result.tokenDelta} tokens)`
            : result.action === 'reroute'
              ? `Rerouted (${result.tokenDelta >= 0 ? '+' : ''}${result.tokenDelta} tokens)`
              : `Track laid (${result.tokenDelta} token${Math.abs(result.tokenDelta) === 1 ? '' : 's'})`;
        shell.showToast(msg, 'positive');
      }
      saveActiveRunSnapshot(save, currentRun);
      syncUi();
    },
    onRouteRejected: (result: RoutePreview) => {
      sound.playInvalid();
      triggerHaptic(save.settings, [15, 20, 15]);
      if (result.reason) {
        shell.showToast(result.reason, 'warn');
      }
    },
    onVisualChange: () => {
      // Immediate visual responsiveness handled by RAF loop
    },
  });

  // Pause-safe visibilitychange & lifecycle snapshot hooks
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && currentRun) {
      if (!currentRun.isPaused && currentRun.pauseReason === null) {
        setPaused(currentRun, true, 'visibility');
      }
      saveActiveRunSnapshot(save, currentRun);
      accumulatorMs = 0;
      syncUi();
    }
  });

  window.addEventListener('pagehide', () => {
    if (currentRun) {
      saveActiveRunSnapshot(save, currentRun);
    }
  });

  // Deterministic fixed-timestep simulation loop decoupled from render FPS
  const frame = (nowMs: number) => {
    const rawDelta = Math.max(0, Math.min(250, nowMs - lastFrameMs));
    lastFrameMs = nowMs;

    if (!menuOpen && currentRun && !currentRun.isPaused) {
      accumulatorMs += rawDelta * currentRun.speedMultiplier;
      let steps = 0;
      const maxStepsPerFrame = 6;

      while (accumulatorMs >= TICK_MS && steps < maxStepsPerFrame && !currentRun.isPaused) {
        const events = stepTick(currentRun);
        handleEvents(events);
        accumulatorMs -= TICK_MS;
        steps++;
        ticksSincePersist++;
      }

      if (steps > 0) {
        // Periodically checkpoint active run every ~4 seconds of sim time
        if (ticksSincePersist >= 40) {
          ticksSincePersist = 0;
          saveActiveRunSnapshot(save, currentRun);
        }
        syncUi();
      }
    } else {
      accumulatorMs = 0;
    }

    const renderState = ensureRunForBackdrop();
    renderer.render(renderState, drag.visual, {
      highContrast: save.settings.highContrast,
      alpha: Math.min(1, accumulatorMs / TICK_MS),
      timeMs: nowMs,
    });

    requestAnimationFrame(frame);
  };

  syncUi();
  requestAnimationFrame(frame);

  // Register offline service worker (safe in both dev and production builds)
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Offline / restricted origin guard — never throw unhandled rejections
      });
    });
  }
}

bootstrap();
