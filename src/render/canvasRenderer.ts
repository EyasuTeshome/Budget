import { getOvercrowdLimitTicks, getStationCapacity, getStationMap, type RoutePreview } from '../sim/engine';
import { getLineSegments, isStationReachable, segmentKey } from '../sim/router';
import type { MapDefinition, MapStation, RunState, StationShape } from '../sim/types';

export interface CanvasMetrics {
  width: number;
  height: number;
  dpr: number;
  cellSize: number;
  offsetX: number;
  offsetY: number;
  stationRadius: number;
  hitRadius: number;
}

export interface DragVisualState {
  active: boolean;
  fromStationId: string | null;
  hoverStationId: string | null;
  pointerX: number;
  pointerY: number;
  preview: RoutePreview | null;
}

export interface RenderOptions {
  highContrast: boolean;
  alpha: number; // [0, 1] interpolation factor between ticks
  timeMs: number;
}

/**
 * Computes responsive grid-to-canvas transform that guarantees comfortable touch hitboxes
 * and zero edge clipping on narrow portrait viewports (e.g. 320x568 / 360x640).
 */
export function computeCanvasMetrics(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  map: MapDefinition,
): CanvasMetrics {
  const padX = Math.max(24, Math.min(36, cssWidth * 0.08));
  const padTop = Math.max(26, Math.min(40, cssHeight * 0.065));
  const padBottom = Math.max(32, Math.min(46, cssHeight * 0.085));

  const usableW = Math.max(120, cssWidth - padX * 2);
  const usableH = Math.max(180, cssHeight - padTop - padBottom);

  const spanX = Math.max(1, map.grid.cols - 1);
  const spanY = Math.max(1, map.grid.rows - 1);

  const cellSize = Math.min(usableW / spanX, usableH / spanY);
  const gridPixelW = spanX * cellSize;
  const gridPixelH = spanY * cellSize;

  const offsetX = (cssWidth - gridPixelW) / 2;
  const offsetY = padTop + (usableH - gridPixelH) / 2;

  const stationRadius = Math.max(12, Math.min(18, cellSize * 0.27));
  // Generous one-thumb hitbox (>= 28px radius = 56px diameter touch target)
  const hitRadius = Math.max(28, Math.min(40, cellSize * 0.52));

  return {
    width: cssWidth,
    height: cssHeight,
    dpr,
    cellSize,
    offsetX,
    offsetY,
    stationRadius,
    hitRadius,
  };
}

export function gridToCanvas(
  metrics: CanvasMetrics,
  gx: number,
  gy: number,
): { x: number; y: number } {
  return {
    x: metrics.offsetX + gx * metrics.cellSize,
    y: metrics.offsetY + gy * metrics.cellSize,
  };
}

export function findStationAtPoint(
  metrics: CanvasMetrics,
  stations: readonly MapStation[],
  px: number,
  py: number,
  radiusScale = 1.0,
): MapStation | null {
  let closest: MapStation | null = null;
  let bestDist = metrics.hitRadius * radiusScale;

  for (const st of stations) {
    const pos = gridToCanvas(metrics, st.x, st.y);
    const d = Math.hypot(pos.x - px, pos.y - py);
    if (d <= bestDist) {
      bestDist = d;
      closest = st;
    }
  }
  return closest;
}

function drawShapePath(
  ctx: CanvasRenderingContext2D,
  shape: StationShape,
  x: number,
  y: number,
  r: number,
): void {
  ctx.beginPath();
  switch (shape) {
    case 'circle':
      ctx.arc(x, y, r, 0, Math.PI * 2);
      break;
    case 'square': {
      const s = r * 0.86;
      ctx.roundRect(x - s, y - s, s * 2, s * 2, Math.max(2, r * 0.22));
      break;
    }
    case 'triangle': {
      const h = r * 1.1;
      ctx.moveTo(x, y - h);
      ctx.lineTo(x + h * 0.92, y + h * 0.72);
      ctx.lineTo(x - h * 0.92, y + h * 0.72);
      ctx.closePath();
      break;
    }
    case 'diamond': {
      const d = r * 1.12;
      ctx.moveTo(x, y - d);
      ctx.lineTo(x + d, y);
      ctx.lineTo(x, y + d);
      ctx.lineTo(x - d, y);
      ctx.closePath();
      break;
    }
    case 'hex': {
      const hr = r * 1.04;
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const vx = x + Math.cos(a) * hr;
        const vy = y + Math.sin(a) * hr;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      break;
    }
    case 'star': {
      const outer = r * 1.14;
      const inner = r * 0.54;
      for (let i = 0; i < 10; i++) {
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const rad = i % 2 === 0 ? outer : inner;
        const vx = x + Math.cos(a) * rad;
        const vy = y + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      break;
    }
  }
}

export class TransitCanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private metrics: CanvasMetrics | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context.');
    }
    this.ctx = ctx;
  }

  getMetrics(): CanvasMetrics | null {
    return this.metrics;
  }

  resize(map: MapDefinition): CanvasMetrics {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(240, rect.width || 360);
    const cssH = Math.max(300, rect.height || 520);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    this.metrics = computeCanvasMetrics(cssW, cssH, dpr, map);
    return this.metrics;
  }

  render(state: RunState, drag: DragVisualState, options: RenderOptions): void {
    const metrics = this.resize(state.map);
    const ctx = this.ctx;
    const { width, height, dpr } = metrics;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Background paper canvas (warm archival transit parchment or high-contrast ivory)
    const bgColor = options.highContrast ? '#FFFFFF' : '#F5F1E8';
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, width, height);

    // Subtle map-specific topographic contour / water accent (pure vector, calm editorial feel)
    this.drawMapBackdrop(ctx, state, metrics, options.highContrast);

    // Subtle alignment registration dots at grid intersections
    this.drawRegistrationDots(ctx, state.map, metrics, options.highContrast);

    const stMap = getStationMap(state.map);

    // 2. Shared-corridor offset map so overlapping lines sit cleanly side-by-side
    const segmentLines = new Map<string, string[]>();
    for (const line of state.lines) {
      for (const [a, b] of getLineSegments(line)) {
        const k = segmentKey(a, b);
        const list = segmentLines.get(k) ?? [];
        if (!list.includes(line.id)) list.push(line.id);
        segmentLines.set(k, list);
      }
    }

    // 3. Draw transit lines (inactive lines slightly recessed, active line bold)
    const orderedLines = [...state.lines].sort((a, b) =>
      a.id === state.activeLineId ? 1 : b.id === state.activeLineId ? -1 : 0,
    );

    for (const line of orderedLines) {
      const isSelected = line.id === state.activeLineId;
      const segs = getLineSegments(line);
      if (segs.length === 0) continue;

      for (const [aId, bId] of segs) {
        const stA = stMap.get(aId);
        const stB = stMap.get(bId);
        if (!stA || !stB) continue;

        const pA = gridToCanvas(metrics, stA.x, stA.y);
        const pB = gridToCanvas(metrics, stB.x, stB.y);
        const k = segmentKey(aId, bId);
        const shared = segmentLines.get(k) ?? [line.id];
        const laneIdx = shared.indexOf(line.id);
        const laneOffset = (laneIdx - (shared.length - 1) / 2) * 7;

        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * laneOffset;
        const ny = (dx / len) * laneOffset;

        // Crisp paper halo under selected line so crossings remain readable
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.strokeStyle = bgColor;
        ctx.lineWidth = isSelected ? 10 : 8.5;
        ctx.beginPath();
        ctx.moveTo(pA.x + nx, pA.y + ny);
        ctx.lineTo(pB.x + nx, pB.y + ny);
        ctx.stroke();

        ctx.strokeStyle = line.color;
        ctx.globalAlpha = isSelected ? 1 : 0.82;
        ctx.lineWidth = isSelected ? 6.5 : 5;
        ctx.beginPath();
        ctx.moveTo(pA.x + nx, pA.y + ny);
        ctx.lineTo(pB.x + nx, pB.y + ny);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Active drag-to-route ghost wire & snap feedback
    if (drag.active && drag.fromStationId) {
      this.drawDragPreview(ctx, state, drag, metrics, stMap);
    }

    // 5. Trains gliding along their segments
    this.drawTrains(ctx, state, metrics, stMap, segmentLines);

    // 6. Stations, overcrowding rings, waiting passenger pips, and short labels
    this.drawStations(ctx, state, drag, metrics, stMap, options.highContrast);

    // 7. Weather atmosphere overlay (fog bands or diagonal rain streaks)
    this.drawWeatherOverlay(ctx, state, metrics, options.timeMs);

    ctx.restore();
  }

  private drawMapBackdrop(
    ctx: CanvasRenderingContext2D,
    state: RunState,
    metrics: CanvasMetrics,
    highContrast: boolean,
  ): void {
    if (highContrast) return;
    const { width, height } = metrics;

    ctx.save();
    if (state.map.id === 'harbor-loop') {
      // Subtle harbor water basin curve on lower-right / upper-left
      ctx.fillStyle = 'rgba(31, 100, 200, 0.065)';
      ctx.beginPath();
      ctx.moveTo(width, height * 0.25);
      ctx.quadraticCurveTo(width * 0.62, height * 0.48, width * 0.78, height);
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();
    } else if (state.map.id === 'night-relay') {
      // Subtle dusk rail-yard corridor band
      ctx.fillStyle = 'rgba(24, 28, 36, 0.045)';
      ctx.fillRect(0, height * 0.36, width, height * 0.28);
    } else {
      // Terminal Hop clean airport concourse rings
      ctx.strokeStyle = 'rgba(24, 28, 36, 0.045)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(width * 0.5, height * 0.48, Math.min(width, height) * 0.36, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawRegistrationDots(
    ctx: CanvasRenderingContext2D,
    map: MapDefinition,
    metrics: CanvasMetrics,
    highContrast: boolean,
  ): void {
    ctx.save();
    ctx.fillStyle = highContrast ? 'rgba(24, 28, 36, 0.16)' : 'rgba(24, 28, 36, 0.11)';
    for (let gx = 0; gx < map.grid.cols; gx++) {
      for (let gy = 0; gy < map.grid.rows; gy++) {
        const p = gridToCanvas(metrics, gx, gy);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawDragPreview(
    ctx: CanvasRenderingContext2D,
    state: RunState,
    drag: DragVisualState,
    metrics: CanvasMetrics,
    stMap: Map<string, MapStation>,
  ): void {
    const fromSt = drag.fromStationId ? stMap.get(drag.fromStationId) : undefined;
    if (!fromSt) return;

    const activeLine = state.lines.find((l) => l.id === state.activeLineId);
    const lineColor = activeLine?.color ?? '#181C24';
    const fromPos = gridToCanvas(metrics, fromSt.x, fromSt.y);

    const hoverSt = drag.hoverStationId ? stMap.get(drag.hoverStationId) : undefined;
    const targetPos = hoverSt
      ? gridToCanvas(metrics, hoverSt.x, hoverSt.y)
      : { x: drag.pointerX, y: drag.pointerY };

    const preview = drag.preview;
    const isRetract = preview?.action === 'retract';
    const isInvalid = preview !== null && !preview.valid;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    ctx.setLineDash(isRetract ? [6, 6] : [10, 6]);
    ctx.strokeStyle = isInvalid ? '#B91C1C' : isRetract ? '#D47D12' : lineColor;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(fromPos.x, fromPos.y);
    ctx.lineTo(targetPos.x, targetPos.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Snap halo on hovered station
    if (hoverSt && hoverSt.id !== fromSt.id) {
      ctx.strokeStyle = isInvalid ? '#B91C1C' : isRetract ? '#D47D12' : lineColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(targetPos.x, targetPos.y, metrics.stationRadius + 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Floating token cost/refund badge positioned cleanly above midpoint (stays visible above thumb!)
    if (preview && hoverSt && hoverSt.id !== fromSt.id) {
      const midX = (fromPos.x + targetPos.x) / 2;
      const midY = Math.max(24, (fromPos.y + targetPos.y) / 2 - 22);

      let label = '';
      if (!preview.valid) {
        label = preview.reason ?? 'Blocked';
      } else if (preview.action === 'retract') {
        label = preview.tokenDelta > 0 ? `REFUND +${preview.tokenDelta}` : 'REMOVE';
      } else if (preview.action === 'close-loop') {
        label = `LOOP ${preview.tokenDelta}`;
      } else if (preview.action === 'reroute') {
        label =
          preview.tokenDelta >= 0
            ? `REROUTE +${preview.tokenDelta}`
            : `REROUTE ${preview.tokenDelta}`;
      } else {
        label = `COST ${preview.tokenDelta}`;
      }

      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(label).width;
      const pillW = tw + 16;
      const pillH = 22;
      const clampedX = Math.max(pillW / 2 + 8, Math.min(metrics.width - pillW / 2 - 8, midX));

      ctx.fillStyle = !preview.valid ? '#991B1B' : isRetract ? '#92400E' : '#181C24';
      ctx.beginPath();
      ctx.roundRect(clampedX - pillW / 2, midY - pillH / 2, pillW, pillH, 11);
      ctx.fill();

      ctx.fillStyle = '#F5F1E8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, clampedX, midY + 0.5);
    }

    ctx.restore();
  }

  private drawTrains(
    ctx: CanvasRenderingContext2D,
    state: RunState,
    metrics: CanvasMetrics,
    stMap: Map<string, MapStation>,
    segmentLines: Map<string, string[]>,
  ): void {
    for (const train of state.trains) {
      const line = state.lines.find((l) => l.id === train.lineId);
      if (!line) continue;
      const segs = getLineSegments(line);
      if (segs.length === 0) continue;

      const idx = Math.max(0, Math.min(segs.length - 1, train.segmentIndex));
      const [aId, bId] = segs[idx];
      const stA = stMap.get(aId);
      const stB = stMap.get(bId);
      if (!stA || !stB) continue;

      const pA = gridToCanvas(metrics, stA.x, stA.y);
      const pB = gridToCanvas(metrics, stB.x, stB.y);

      const k = segmentKey(aId, bId);
      const shared = segmentLines.get(k) ?? [line.id];
      const laneIdx = shared.indexOf(line.id);
      const laneOffset = (laneIdx - (shared.length - 1) / 2) * 7;

      const dx = pB.x - pA.x;
      const dy = pB.y - pA.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * laneOffset;
      const ny = (dx / len) * laneOffset;

      const x = pA.x + dx * train.progress + nx;
      const y = pA.y + dy * train.progress + ny;
      const angle = Math.atan2(dy * train.direction, dx * train.direction);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      const carW = 24;
      const carH = 13;

      // Subtle elevation shadow
      ctx.fillStyle = 'rgba(24, 28, 36, 0.22)';
      ctx.beginPath();
      ctx.roundRect(-carW / 2 + 1, -carH / 2 + 2, carW, carH, 4);
      ctx.fill();

      // Train body
      ctx.fillStyle = line.color;
      ctx.strokeStyle = '#181C24';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-carW / 2, -carH / 2, carW, carH, 4);
      ctx.fill();
      ctx.stroke();

      // Headlight notch on front
      ctx.fillStyle = '#F5F1E8';
      ctx.fillRect(carW / 2 - 3.5, -3, 2, 6);

      // Passenger load dots inside carriage
      const shown = Math.min(6, train.passengers.length);
      for (let i = 0; i < shown; i++) {
        const col = Math.floor(i / 2);
        const row = i % 2;
        const dotX = -carW / 2 + 5 + col * 5;
        const dotY = row === 0 ? -2.6 : 2.6;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(dotX, dotY, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  private drawStations(
    ctx: CanvasRenderingContext2D,
    state: RunState,
    drag: DragVisualState,
    metrics: CanvasMetrics,
    stMap: Map<string, MapStation>,
    highContrast: boolean,
  ): void {
    const activeLine = state.lines.find((l) => l.id === state.activeLineId);
    const activeEndpoints = new Set<string>();
    if (activeLine && activeLine.waypoints.length > 0 && !activeLine.isLoop) {
      activeEndpoints.add(activeLine.waypoints[0]);
      activeEndpoints.add(activeLine.waypoints[activeLine.waypoints.length - 1]);
    }

    const stCap = getStationCapacity(state);
    const overcrowdLimit = getOvercrowdLimitTicks(state);

    for (const st of state.map.stations) {
      const rt = state.stations[st.id];
      const pos = gridToCanvas(metrics, st.x, st.y);
      const r = metrics.stationRadius;

      // 1. Overcrowding warning progress ring
      if (rt && rt.overcrowdTicks > 0) {
        const ratio = Math.min(1, rt.overcrowdTicks / overcrowdLimit);
        ctx.save();
        ctx.strokeStyle = 'rgba(185, 28, 28, 0.18)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 6.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = ratio > 0.65 ? '#B91C1C' : '#D97706';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 6.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Endpoint affordance pulse ring when not dragging (shows where thumb can pull)
      if (!drag.active && activeLine && activeEndpoints.has(st.id)) {
        ctx.save();
        ctx.strokeStyle = activeLine.color;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 5.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Station body
      ctx.save();
      drawShapePath(ctx, st.shape, pos.x, pos.y, r);
      ctx.fillStyle = highContrast ? '#FFFFFF' : '#FCFBF7';
      ctx.fill();
      ctx.lineWidth = drag.fromStationId === st.id ? 3.5 : 2.6;
      ctx.strokeStyle = drag.fromStationId === st.id ? (activeLine?.color ?? '#181C24') : '#181C24';
      ctx.stroke();

      // Station short ID inside node
      ctx.fillStyle = '#181C24';
      ctx.font = `700 ${Math.max(9, Math.round(r * 0.64))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.id, pos.x, pos.y + 0.5);
      ctx.restore();

      // 4. Waiting passenger destination-shape pips arranged cleanly along the right/top arc
      if (rt && rt.waiting.length > 0) {
        const maxShown = 8;
        const shown = rt.waiting.slice(0, maxShown);
        const startX = pos.x + r + 8;
        const baseY = pos.y - 6;

        for (let i = 0; i < shown.length; i++) {
          const pax = shown[i];
          const targetSt = stMap.get(pax.targetStationId);
          if (!targetSt) continue;

          const col = i % 4;
          const row = Math.floor(i / 4);
          // Flip left if station is near right edge of portrait canvas
          const flipLeft = pos.x > metrics.width * 0.72;
          const px = flipLeft ? pos.x - r - 8 - col * 10 : startX + col * 10;
          const py = baseY + row * 10.5;

          const reachable = isStationReachable(state.lines, st.id, pax.targetStationId);
          ctx.save();
          drawShapePath(ctx, targetSt.shape, px, py, 3.8);
          ctx.fillStyle = reachable ? '#181C24' : '#B45309';
          ctx.fill();
          if (!reachable) {
            ctx.strokeStyle = '#FEF3C7';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
          ctx.restore();
        }

        if (rt.waiting.length > maxShown) {
          const overflow = `+${rt.waiting.length - maxShown}`;
          const flipLeft = pos.x > metrics.width * 0.72;
          ctx.save();
          ctx.fillStyle = rt.waiting.length > stCap ? '#B91C1C' : '#181C24';
          ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = flipLeft ? 'right' : 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(overflow, flipLeft ? pos.x - r - 8 : startX, baseY + 21);
          ctx.restore();
        }
      }

      // 5. Crisp station name underneath with paper halo so crossing tracks stay legible
      ctx.save();
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const labelY = pos.y + r + 6;
      const clampedLabelX = Math.max(46, Math.min(metrics.width - 46, pos.x));
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = highContrast ? '#FFFFFF' : '#F5F1E8';
      ctx.strokeText(st.name, clampedLabelX, labelY);
      ctx.fillStyle = highContrast ? '#111827' : '#3E434D';
      ctx.fillText(st.name, clampedLabelX, labelY);
      ctx.restore();
    }
  }

  private drawWeatherOverlay(
    ctx: CanvasRenderingContext2D,
    state: RunState,
    metrics: CanvasMetrics,
    timeMs: number,
  ): void {
    const { width, height } = metrics;
    const shield = (state.perks['fog-shield'] ?? 0) > 0;
    const t = state.isPaused ? 0 : timeMs * 0.001;

    if (state.weather === 'fog') {
      ctx.save();
      const alpha = shield ? 0.08 : 0.18;
      for (let i = 0; i < 3; i++) {
        const y = ((height * (0.2 + i * 0.3) + Math.sin(t * 0.4 + i) * 14) % height);
        const grad = ctx.createLinearGradient(0, y - 34, 0, y + 34);
        grad.addColorStop(0, 'rgba(226, 232, 240, 0)');
        grad.addColorStop(0.5, `rgba(214, 221, 229, ${alpha})`);
        grad.addColorStop(1, 'rgba(226, 232, 240, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, y - 34, width, 68);
      }
      ctx.restore();
    } else if (state.weather === 'rain') {
      ctx.save();
      ctx.strokeStyle = shield ? 'rgba(31, 100, 200, 0.1)' : 'rgba(31, 100, 200, 0.22)';
      ctx.lineWidth = 1.2;
      const count = 26;
      for (let i = 0; i < count; i++) {
        const seedX = ((i * 73.1) % width);
        const seedY = ((i * 119.7 + t * 240) % (height + 40)) - 20;
        ctx.beginPath();
        ctx.moveTo(seedX, seedY);
        ctx.lineTo(seedX - 5, seedY + 14);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}
