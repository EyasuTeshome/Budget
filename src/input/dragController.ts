import { applyRouteAction, previewRouteAction, type RoutePreview } from '../sim/engine';
import type { RunState } from '../sim/types';
import {
  findStationAtPoint,
  type DragVisualState,
  type TransitCanvasRenderer,
} from '../render/canvasRenderer';

export interface DragControllerCallbacks {
  getState: () => RunState | null;
  onSnap: () => void;
  onRouteApplied: (result: RoutePreview) => void;
  onRouteRejected: (result: RoutePreview) => void;
  onVisualChange: () => void;
}

/**
 * One-handed touch & pointer drag controller for laying, extending, looping,
 * rerouting, and retracting transit segments directly on the HTML5 Canvas.
 */
export class DragController {
  private canvas: HTMLCanvasElement;
  private renderer: TransitCanvasRenderer;
  private cb: DragControllerCallbacks;
  private activePointerId: number | null = null;

  readonly visual: DragVisualState = {
    active: false,
    fromStationId: null,
    hoverStationId: null,
    pointerX: 0,
    pointerY: 0,
    preview: null,
  };

  constructor(
    canvas: HTMLCanvasElement,
    renderer: TransitCanvasRenderer,
    callbacks: DragControllerCallbacks,
  ) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.cb = callbacks;
    this.bind();
  }

  private getLocalPoint(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.activePointerId !== null) return;
    const state = this.cb.getState();
    if (!state) return;
    if (state.pauseReason === 'draft' || state.pauseReason === 'gameover') return;

    const metrics = this.renderer.getMetrics();
    if (!metrics) return;

    const pt = this.getLocalPoint(e);
    const hit = findStationAtPoint(metrics, state.map.stations, pt.x, pt.y, 1.08);
    if (!hit) return;

    e.preventDefault();
    this.activePointerId = e.pointerId;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support capture
    }

    this.visual.active = true;
    this.visual.fromStationId = hit.id;
    this.visual.hoverStationId = hit.id;
    this.visual.pointerX = pt.x;
    this.visual.pointerY = pt.y;
    this.visual.preview = null;

    this.cb.onSnap();
    this.cb.onVisualChange();
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId || !this.visual.active) return;
    const state = this.cb.getState();
    const metrics = this.renderer.getMetrics();
    if (!state || !metrics || !this.visual.fromStationId) return;

    e.preventDefault();
    const pt = this.getLocalPoint(e);
    this.visual.pointerX = pt.x;
    this.visual.pointerY = pt.y;

    const hit = findStationAtPoint(metrics, state.map.stations, pt.x, pt.y, 1.15);
    const nextHoverId = hit ? hit.id : null;

    if (nextHoverId !== this.visual.hoverStationId) {
      this.visual.hoverStationId = nextHoverId;
      if (nextHoverId && nextHoverId !== this.visual.fromStationId) {
        this.cb.onSnap();
      }
    }

    if (nextHoverId && nextHoverId !== this.visual.fromStationId) {
      this.visual.preview = previewRouteAction(
        state,
        state.activeLineId,
        this.visual.fromStationId,
        nextHoverId,
      );
    } else {
      this.visual.preview = null;
    }

    this.cb.onVisualChange();
  };

  private handlePointerEnd = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    const state = this.cb.getState();

    const fromId = this.visual.fromStationId;
    const toId = this.visual.hoverStationId;

    this.resetVisual();
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic capture release
    }

    if (state && fromId && toId && fromId !== toId) {
      const result = applyRouteAction(state, state.activeLineId, fromId, toId);
      if (result.valid) {
        this.cb.onRouteApplied(result);
      } else {
        this.cb.onRouteRejected(result);
      }
    }
    this.cb.onVisualChange();
  };

  resetVisual(): void {
    this.activePointerId = null;
    this.visual.active = false;
    this.visual.fromStationId = null;
    this.visual.hoverStationId = null;
    this.visual.preview = null;
  }

  private bind(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown, { passive: false });
    this.canvas.addEventListener('pointermove', this.handlePointerMove, { passive: false });
    this.canvas.addEventListener('pointerup', this.handlePointerEnd);
    this.canvas.addEventListener('pointercancel', this.handlePointerEnd);
  }

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerEnd);
    this.canvas.removeEventListener('pointercancel', this.handlePointerEnd);
  }
}
