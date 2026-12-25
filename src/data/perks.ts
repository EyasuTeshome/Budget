import type { PerkDefinition, PerkId } from '../sim/types';

export const PERK_CATALOG: readonly PerkDefinition[] = [
  {
    id: 'express-couplers',
    name: 'Express Couplers',
    tag: 'SPEED + CAP',
    summary: '+22% train speed and +2 seats per train across all active lines.',
    maxStacks: 3,
    weight: 1.5,
  },
  {
    id: 'track-refund',
    name: 'Track Refund',
    tag: 'BUDGET',
    summary: '+3 Budget Tokens immediately, and long spans (cost 2+) cost 1 token less.',
    maxStacks: 2,
    weight: 1.5,
  },
  {
    id: 'calm-commuters',
    name: 'Calm Commuters',
    tag: 'CROWD',
    summary: '+2 station platform capacity and +35% overcrowding grace timer.',
    maxStacks: 3,
    weight: 1.5,
  },
  {
    id: 'fog-shield',
    name: 'Fog Shield',
    tag: 'WEATHER',
    summary: 'Cancels fog & rain delays completely and adds +10% clear-sky speed.',
    maxStacks: 2,
    weight: 1.4,
  },
  {
    id: 'express-car',
    name: 'Reserve Train',
    tag: 'FLEET',
    summary: 'Deploys an extra train onto your busiest active line right away.',
    maxStacks: 3,
    weight: 1.1,
  },
  {
    id: 'signal-priority',
    name: 'Signal Priority',
    tag: 'TIMING',
    summary: 'Halves station dwell time and increases delivery score by +25%.',
    maxStacks: 2,
    weight: 1.0,
  },
  {
    id: 'transfer-hub',
    name: 'Inspector Pass',
    tag: 'REPUTATION',
    summary: 'Restores +1 Reputation strike (or grants +3 Budget Tokens if full).',
    maxStacks: 3,
    weight: 0.9,
  },
];

export const PERK_BY_ID: Record<PerkId, PerkDefinition> = PERK_CATALOG.reduce(
  (acc, perk) => {
    acc[perk.id] = perk;
    return acc;
  },
  {} as Record<PerkId, PerkDefinition>,
);
