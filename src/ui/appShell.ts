import { PERK_BY_ID } from '../data/perks';
import { generateInspectorNote } from '../sim/inspectorNote';
import { getLineSegments } from '../sim/router';
import type { MapDefinition, PerkId, RunState, SaveData } from '../sim/types';
import { ICONS, weatherIcon } from './icons';

export interface ShellActions {
  onOpenMenu: () => void;
  onStartMap: (map: MapDefinition) => void;
  onStartGeneratedMap: () => void;
  onResumeSavedRun: () => void;
  onTogglePause: () => void;
  onToggleSpeed: () => void;
  onSelectLine: (lineId: string) => void;
  onRetractSegment: () => void;
  onPickPerk: (perkId: PerkId) => void;
  onRestartRun: () => void;
  onToggleSound: () => void;
  onToggleHaptics: () => void;
  onToggleHighContrast: () => void;
}

export class AppShell {
  readonly canvas: HTMLCanvasElement;
  private root: HTMLElement;
  private actions: ShellActions;
  private toastEl: HTMLElement;
  private hintEl: HTMLElement;
  private repEl: HTMLElement;
  private weatherEl: HTMLElement;
  private scoreEl: HTMLElement;
  private waveEl: HTMLElement;
  private quotaFillEl: HTMLElement;
  private timerEl: HTMLElement;
  private soundBtn: HTMLButtonElement;
  private linePillsEl: HTMLElement;
  private tokenBadgeEl: HTMLElement;
  private retractBtn: HTMLButtonElement;
  private speedBtn: HTMLButtonElement;
  private pauseBtn: HTMLButtonElement;
  private overlayEl: HTMLElement;
  private toastTimer: number | null = null;
  private lastOverlaySignature = '';

  constructor(root: HTMLElement, actions: ShellActions) {
    this.root = root;
    this.actions = actions;

    this.root.innerHTML = `
      <main class="shell" aria-label="Layover Transit Puzzle">
        <header class="hud-top">
          <div class="hud-row">
            <div class="hud-left">
              <button id="btn-menu" class="icon-btn" type="button" aria-label="Maps and Menu">${ICONS.menu}</button>
              <div id="hud-reputation" class="reputation-pips" aria-label="Reputation"></div>
            </div>
            <div class="hud-right">
              <div id="hud-weather" class="weather-pill" aria-label="Weather"></div>
              <div id="hud-score" class="score-readout" aria-label="Score">0</div>
              <button id="btn-sound" class="icon-btn" type="button" aria-label="Toggle Sound"></button>
            </div>
          </div>
          <div class="quota-bar-wrap">
            <span id="hud-wave" class="wave-label">W1 · 0/16</span>
            <div class="progress-track" aria-hidden="true">
              <div id="hud-quota-fill" class="progress-fill" style="width:0%"></div>
            </div>
            <span id="hud-timer" class="timer-label">66s</span>
          </div>
        </header>

        <section class="canvas-stage" aria-label="Transit Map Canvas">
          <canvas id="transit-canvas"></canvas>
          <div id="stage-toast" class="stage-toast" role="status" aria-live="polite"></div>
          <div id="stage-hint" class="hint-ribbon">Drag between stations to lay or retract track</div>
        </section>

        <footer class="thumb-dock" aria-label="One-Handed Controls">
          <div class="dock-row">
            <div id="line-pills" class="line-pills" role="group" aria-label="Select Transit Line"></div>
          </div>
          <div class="dock-row">
            <div id="hud-tokens" class="token-badge" aria-label="Budget Tokens"></div>
            <div class="dock-actions">
              <button id="btn-retract" class="action-btn" type="button" aria-label="Retract last segment">
                ${ICONS.undo}<span>Undo</span>
              </button>
              <button id="btn-speed" class="action-btn" type="button" aria-label="Toggle simulation speed">1x</button>
              <button id="btn-pause" class="action-btn primary" type="button" aria-label="Pause or resume"></button>
            </div>
          </div>
        </footer>

        <div id="overlay-layer" class="overlay hidden" role="dialog" aria-modal="true"></div>
      </main>
    `;

    this.canvas = this.root.querySelector('#transit-canvas') as HTMLCanvasElement;
    this.toastEl = this.root.querySelector('#stage-toast') as HTMLElement;
    this.hintEl = this.root.querySelector('#stage-hint') as HTMLElement;
    this.repEl = this.root.querySelector('#hud-reputation') as HTMLElement;
    this.weatherEl = this.root.querySelector('#hud-weather') as HTMLElement;
    this.scoreEl = this.root.querySelector('#hud-score') as HTMLElement;
    this.waveEl = this.root.querySelector('#hud-wave') as HTMLElement;
    this.quotaFillEl = this.root.querySelector('#hud-quota-fill') as HTMLElement;
    this.timerEl = this.root.querySelector('#hud-timer') as HTMLElement;
    this.soundBtn = this.root.querySelector('#btn-sound') as HTMLButtonElement;
    this.linePillsEl = this.root.querySelector('#line-pills') as HTMLElement;
    this.tokenBadgeEl = this.root.querySelector('#hud-tokens') as HTMLElement;
    this.retractBtn = this.root.querySelector('#btn-retract') as HTMLButtonElement;
    this.speedBtn = this.root.querySelector('#btn-speed') as HTMLButtonElement;
    this.pauseBtn = this.root.querySelector('#btn-pause') as HTMLButtonElement;
    this.overlayEl = this.root.querySelector('#overlay-layer') as HTMLElement;

    this.root.querySelector('#btn-menu')?.addEventListener('click', () => this.actions.onOpenMenu());
    this.soundBtn.addEventListener('click', () => this.actions.onToggleSound());
    this.retractBtn.addEventListener('click', () => this.actions.onRetractSegment());
    this.speedBtn.addEventListener('click', () => this.actions.onToggleSpeed());
    this.pauseBtn.addEventListener('click', () => this.actions.onTogglePause());
  }

  showToast(text: string, tone: 'neutral' | 'positive' | 'warn' | 'danger' = 'neutral'): void {
    this.toastEl.textContent = text;
    this.toastEl.className = `stage-toast visible ${tone}`;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 2200);
  }

  syncHud(state: RunState, save: SaveData): void {
    // Reputation pips
    let repHtml = '';
    for (let i = 0; i < state.maxReputation; i++) {
      const lost = i >= state.reputation ? ' lost' : '';
      repHtml += `<span class="rep-pip${lost}" title="Reputation"></span>`;
    }
    this.repEl.innerHTML = repHtml;

    // Weather badge
    const shielded = (state.perks['fog-shield'] ?? 0) > 0;
    this.weatherEl.className = `weather-pill${shielded ? ' shielded' : ''}`;
    this.weatherEl.innerHTML = `${weatherIcon(state.weather)}<span>${state.weather}</span>`;

    // Score & sound button
    this.scoreEl.textContent = state.score.toLocaleString();
    this.soundBtn.innerHTML = save.settings.soundEnabled ? ICONS.soundOn : ICONS.soundOff;
    this.soundBtn.setAttribute(
      'aria-pressed',
      save.settings.soundEnabled ? 'true' : 'false',
    );

    // Quota & timer
    this.waveEl.textContent = `W${state.wave} · ${state.waveDelivered}/${state.waveQuota}`;
    const pct = Math.min(100, Math.round((state.waveDelivered / Math.max(1, state.waveQuota)) * 100));
    this.quotaFillEl.style.width = `${pct}%`;

    const secsLeft = Math.max(0, Math.ceil((state.waveDurationTicks - state.waveTick) / 10));
    this.timerEl.textContent = `${secsLeft}s`;
    this.timerEl.className = `timer-label${secsLeft <= 12 ? ' urgent' : ''}`;

    // Tokens
    this.tokenBadgeEl.innerHTML = `${ICONS.token}<span>${state.budgetTokens}</span>`;
    this.tokenBadgeEl.className = `token-badge${state.budgetTokens <= 1 ? ' low' : ''}`;

    // Line selector pills
    const pillsKey = state.lines
      .map((l) => `${l.id}:${l.waypoints.length}:${l.isLoop ? 1 : 0}:${l.id === state.activeLineId ? 1 : 0}`)
      .join('|');
    if (this.linePillsEl.dataset.key !== pillsKey) {
      this.linePillsEl.dataset.key = pillsKey;
      this.linePillsEl.innerHTML = state.lines
        .map((line) => {
          const selected = line.id === state.activeLineId ? ' selected' : '';
          const segCount = getLineSegments(line).length;
          const badge = line.isLoop ? 'LOOP' : `${segCount}`;
          return `
            <button
              type="button"
              class="line-pill${selected}"
              data-line-id="${line.id}"
              aria-pressed="${line.id === state.activeLineId ? 'true' : 'false'}"
            >
              <span class="line-swatch" style="background:${line.color}"></span>
              <span>Line ${line.label}</span>
              <span class="line-loop-tag">${badge}</span>
            </button>
          `;
        })
        .join('');

      this.linePillsEl.querySelectorAll<HTMLButtonElement>('.line-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.lineId;
          if (id) this.actions.onSelectLine(id);
        });
      });
    }

    // Active line retract enabled?
    const activeLine = state.lines.find((l) => l.id === state.activeLineId);
    this.retractBtn.disabled = !activeLine || activeLine.waypoints.length < 2;

    // Speed & Pause buttons
    this.speedBtn.textContent = `${state.speedMultiplier}x`;
    this.speedBtn.className = `action-btn${state.speedMultiplier === 2 ? ' primary' : ''}`;
    this.pauseBtn.innerHTML = state.isPaused ? ICONS.play : ICONS.pause;

    // Contextual one-line helper hint (disappears once player has built 2+ segments)
    if (state.stats.segmentsBuilt >= 2) {
      this.hintEl.style.display = 'none';
    } else {
      this.hintEl.style.display = 'block';
      this.hintEl.textContent =
        activeLine && activeLine.waypoints.length === 0
          ? `Drag between stops to start Line ${activeLine.label}`
          : `Drag dashed stop to extend · pull back to refund`;
    }
  }

  hideOverlay(): void {
    this.lastOverlaySignature = '';
    this.overlayEl.classList.add('hidden');
    this.overlayEl.innerHTML = '';
  }

  renderMenuOverlay(maps: readonly MapDefinition[], save: SaveData): void {
    const sig = `menu:${save.bestScore}:${save.unlockedMaps.join(',')}:${save.activeRun?.map.id ?? 'none'}:${save.activeRun?.tick ?? 0}:${JSON.stringify(save.settings)}`;
    if (this.lastOverlaySignature === sig) return;
    this.lastOverlaySignature = sig;

    const resumeHtml = save.activeRun
      ? `
        <button id="btn-resume-snapshot" type="button" class="map-card resume-card">
          <div class="map-card-top">
            <span class="map-card-name">Resume: ${save.activeRun.map.name}</span>
            <span class="tag-chip">W${save.activeRun.wave} · ${save.activeRun.score} pts</span>
          </div>
          <div class="map-card-meta">
            <span>Saved offline snapshot · ${save.activeRun.budgetTokens} tokens · ${save.activeRun.reputation}/${save.activeRun.maxReputation} rep</span>
          </div>
        </button>
      `
      : '';

    const mapsHtml = maps
      .map((m, idx) => {
        const unlocked = save.unlockedMaps.includes(m.id);
        const rec = save.mapRecords[m.id];
        const unlockReq = idx > 0 ? `Clear W1 on ${maps[idx - 1].name}` : '';
        return `
          <button
            type="button"
            class="map-card"
            data-map-id="${m.id}"
            ${unlocked ? '' : 'disabled'}
          >
            <div class="map-card-top">
              <span class="map-card-name">${m.name}</span>
              ${
                unlocked
                  ? `<span class="tag-chip">${rec ? `Best ${rec.bestScore}` : `${m.stations.length} stops`}</span>`
                  : `<span class="tag-chip">${ICONS.lock} Locked</span>`
              }
            </div>
            <div class="map-card-meta">
              <span>${m.stations.length} stations</span>
              <span>·</span>
              <span>${m.budgetTokens} tokens</span>
              <span>·</span>
              <span>Quota ${m.quotaPassengers}</span>
              <span>·</span>
              <span>${unlocked ? m.weatherPool.join('/') : unlockReq}</span>
            </div>
          </button>
        `;
      })
      .join('');

    this.overlayEl.classList.remove('hidden');
    this.overlayEl.innerHTML = `
      <div class="sheet">
        <div class="sheet-header">
          <div>
            <p class="kicker">OFFLINE TRANSIT ROGUELIKE</p>
            <h1 class="sheet-title">Layover</h1>
            <p class="sheet-subtitle">Drag between stations with one thumb. Clear wave quotas before 3 strikes.</p>
          </div>
          <div class="score-readout" title="All-Time Best">BEST ${save.bestScore.toLocaleString()}</div>
        </div>

        <div class="map-list">
          ${resumeHtml}
          ${mapsHtml}
          <button id="btn-gen-map" type="button" class="map-card">
            <div class="map-card-top">
              <span class="map-card-name">Procedural Dispatch</span>
              <span class="tag-chip">${ICONS.shuffle} Verified</span>
            </div>
            <div class="map-card-meta">
              <span>Locally generated &amp; reachability-validated offline corridor</span>
            </div>
          </button>
        </div>

        <div class="settings-compact" role="group" aria-label="Quick Settings">
          <button id="tgl-sound" type="button" class="compact-toggle${save.settings.soundEnabled ? ' on' : ''}">
            <span class="compact-toggle-label">Audio</span>
            <span class="compact-toggle-state">${save.settings.soundEnabled ? 'ON' : 'MUTED'}</span>
          </button>
          <button id="tgl-haptics" type="button" class="compact-toggle${save.settings.hapticsEnabled ? ' on' : ''}">
            <span class="compact-toggle-label">Haptics</span>
            <span class="compact-toggle-state">${save.settings.hapticsEnabled ? 'ON' : 'OFF'}</span>
          </button>
          <button id="tgl-contrast" type="button" class="compact-toggle${save.settings.highContrast ? ' on' : ''}">
            <span class="compact-toggle-label">Contrast</span>
            <span class="compact-toggle-state">${save.settings.highContrast ? 'HIGH' : 'PAPER'}</span>
          </button>
        </div>
      </div>
    `;

    this.overlayEl
      .querySelector('#btn-resume-snapshot')
      ?.addEventListener('click', () => this.actions.onResumeSavedRun());

    this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-map-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = maps.find((m) => m.id === btn.dataset.mapId);
        if (found) this.actions.onStartMap(found);
      });
    });

    this.overlayEl
      .querySelector('#btn-gen-map')
      ?.addEventListener('click', () => this.actions.onStartGeneratedMap());

    this.bindSettingsButtons();
  }

  renderPauseOverlay(state: RunState, save: SaveData): void {
    const sig = `pause:${state.pauseReason}:${state.wave}:${state.score}:${JSON.stringify(save.settings)}`;
    if (this.lastOverlaySignature === sig) return;
    this.lastOverlaySignature = sig;

    const reasonText =
      state.pauseReason === 'visibility'
        ? 'Auto-paused when tab left focus. Snapshot saved offline.'
        : 'Tick loop halted cleanly. Resume anytime — progress is saved locally.';

    const perksHtml = Object.entries(state.perks)
      .filter(([, count]) => (count ?? 0) > 0)
      .map(([id, count]) => {
        const def = PERK_BY_ID[id as PerkId];
        return `<span class="tag-chip">${def?.name ?? id} ×${count}</span>`;
      })
      .join('');

    this.overlayEl.classList.remove('hidden');
    this.overlayEl.innerHTML = `
      <div class="sheet">
        <div class="sheet-header">
          <div>
            <p class="kicker">SERVICE PAUSED · ${state.map.name.toUpperCase()}</p>
            <h2 class="sheet-title">Wave ${state.wave} Hold</h2>
            <p class="sheet-subtitle">${reasonText}</p>
          </div>
        </div>

        ${perksHtml ? `<div class="perk-strip">${perksHtml}</div>` : ''}

        <div class="settings-grid">
          <div class="toggle-row">
            <span>Procedural Audio</span>
            <button id="tgl-sound" type="button" class="toggle-btn${save.settings.soundEnabled ? ' on' : ''}">
              ${save.settings.soundEnabled ? 'ON' : 'MUTED'}
            </button>
          </div>
          <div class="toggle-row">
            <span>Haptic Feedback</span>
            <button id="tgl-haptics" type="button" class="toggle-btn${save.settings.hapticsEnabled ? ' on' : ''}">
              ${save.settings.hapticsEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
          <div class="toggle-row">
            <span>High-Contrast Paper</span>
            <button id="tgl-contrast" type="button" class="toggle-btn${save.settings.highContrast ? ' on' : ''}">
              ${save.settings.highContrast ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        <div class="sheet-actions">
          <button id="btn-pause-resume" type="button" class="action-btn primary">Resume</button>
          <button id="btn-pause-restart" type="button" class="action-btn">Restart</button>
          <button id="btn-pause-maps" type="button" class="action-btn">Maps</button>
        </div>
      </div>
    `;

    this.overlayEl
      .querySelector('#btn-pause-resume')
      ?.addEventListener('click', () => this.actions.onTogglePause());
    this.overlayEl
      .querySelector('#btn-pause-restart')
      ?.addEventListener('click', () => this.actions.onRestartRun());
    this.overlayEl
      .querySelector('#btn-pause-maps')
      ?.addEventListener('click', () => this.actions.onOpenMenu());

    this.bindSettingsButtons();
  }

  renderDraftOverlay(state: RunState): void {
    const sig = `draft:${state.wave}:${state.draftChoices.join(',')}`;
    if (this.lastOverlaySignature === sig) return;
    this.lastOverlaySignature = sig;

    const cardsHtml = state.draftChoices
      .map((perkId) => {
        const def = PERK_BY_ID[perkId];
        const stacks = state.perks[perkId] ?? 0;
        return `
          <button type="button" class="perk-card" data-perk-id="${perkId}">
            <div class="perk-head">
              <span class="perk-name">${def.name}</span>
              <span class="tag-chip">${def.tag}${stacks > 0 ? ` · LV${stacks + 1}` : ''}</span>
            </div>
            <p class="perk-summary">${def.summary}</p>
          </button>
        `;
      })
      .join('');

    this.overlayEl.classList.remove('hidden');
    this.overlayEl.innerHTML = `
      <div class="sheet">
        <div class="sheet-header">
          <div>
            <p class="kicker">WAVE ${state.wave} QUOTA CLEARED · +2 TOKENS</p>
            <h2 class="sheet-title">Draft Transit Upgrade</h2>
            <p class="sheet-subtitle">Pick 1 dispatch perk before Wave ${state.wave + 1} begins.</p>
          </div>
        </div>
        <div class="perk-list">${cardsHtml}</div>
      </div>
    `;

    this.overlayEl.querySelectorAll<HTMLButtonElement>('[data-perk-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.perkId as PerkId | undefined;
        if (id) this.actions.onPickPerk(id);
      });
    });
  }

  renderGameOverOverlay(state: RunState, save: SaveData): void {
    const sig = `gameover:${state.tick}:${state.score}`;
    if (this.lastOverlaySignature === sig) return;
    this.lastOverlaySignature = sig;

    const note = generateInspectorNote(state);

    this.overlayEl.classList.remove('hidden');
    this.overlayEl.innerHTML = `
      <div class="sheet">
        <div class="sheet-header">
          <div>
            <p class="kicker">INSPECTOR NOTE · ${note.dispatchCode}</p>
            <h2 class="sheet-title">${note.verdictTitle}</h2>
            <p class="sheet-subtitle">${note.summary}</p>
          </div>
          <div class="grade-stamp" aria-label="Grade ${note.grade}">${note.grade}</div>
        </div>

        <div class="note-metrics">
          <div class="metric-box">
            <div class="metric-label">Score / Best</div>
            <div class="metric-val">${state.score.toLocaleString()} / ${save.bestScore.toLocaleString()}</div>
          </div>
          <div class="metric-box">
            <div class="metric-label">Delivered</div>
            <div class="metric-val">${note.metrics.deliveredTotal} riders</div>
          </div>
          <div class="metric-box">
            <div class="metric-label">Longest Streak</div>
            <div class="metric-val">${note.metrics.longestStreak} wave${note.metrics.longestStreak === 1 ? '' : 's'}</div>
          </div>
          <div class="metric-box">
            <div class="metric-label">Wasted Tokens</div>
            <div class="metric-val">${note.metrics.wastedTokens}</div>
          </div>
        </div>

        <ul class="note-bullets">
          <li><strong>Bottleneck:</strong> ${note.bottleneckLine}</li>
          <li><strong>Capital:</strong> ${note.efficiencyLine}</li>
          <li><strong>Streak:</strong> ${note.streakLine}</li>
        </ul>

        <div class="note-rec">
          <strong>Field Note:</strong> ${note.recommendation}
        </div>

        <div class="sheet-actions">
          <button id="btn-over-replay" type="button" class="action-btn primary">Replay Map</button>
          <button id="btn-over-maps" type="button" class="action-btn">Map Board</button>
        </div>
      </div>
    `;

    this.overlayEl
      .querySelector('#btn-over-replay')
      ?.addEventListener('click', () => this.actions.onRestartRun());
    this.overlayEl
      .querySelector('#btn-over-maps')
      ?.addEventListener('click', () => this.actions.onOpenMenu());
  }

  private bindSettingsButtons(): void {
    this.overlayEl
      .querySelector('#tgl-sound')
      ?.addEventListener('click', () => this.actions.onToggleSound());
    this.overlayEl
      .querySelector('#tgl-haptics')
      ?.addEventListener('click', () => this.actions.onToggleHaptics());
    this.overlayEl
      .querySelector('#tgl-contrast')
      ?.addEventListener('click', () => this.actions.onToggleHighContrast());
  }
}
