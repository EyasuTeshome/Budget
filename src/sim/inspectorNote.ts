import { hashString } from './prng';
import type { InspectorNote, RunState } from './types';

const VERDICTS_HIGH = [
  'Precision Timetable Clearance',
  'Commuter Gold Commendation',
  'Express Corridor Citation',
];

const VERDICTS_MID = [
  'Field Service Audit Complete',
  'Regional Dispatch Review',
  'Line Operations Summary',
];

const VERDICTS_LOW = [
  'Emergency Platform Inquiry',
  'Service Disruption Notice',
  'Overload Incident Dossier',
];

const BOTTLENECK_TEMPLATES = [
  (name: string, peak: number) =>
    `Primary platform strain recorded at ${name} (peak queue: ${peak} commuters).`,
  (name: string, peak: number) =>
    `Crowding centered on ${name}, hitting ${peak} waiting riders during peak transfer load.`,
  (name: string, peak: number) =>
    `${name} served as the run's choke point with up to ${peak} passengers awaiting dispatch.`,
];

const EFFICIENCY_CLEAN_TEMPLATES = [
  (wasted: number) =>
    `Track capital stayed sharp — only ${wasted} unspent/idle tokens logged at shutdown.`,
  (wasted: number) =>
    `Minimal idle steel (${wasted} wasted tokens); nearly every corridor pulled active ridership.`,
];

const EFFICIENCY_WASTE_TEMPLATES = [
  (wasted: number) =>
    `Audit flagged ${wasted} wasted tokens across idle spurs and unspent track reserve.`,
  (wasted: number) =>
    `${wasted} tokens sat unused or carried zero riders — retract cold spurs to fund busy hubs.`,
];

const STREAK_STRONG_TEMPLATES = [
  (streak: number) =>
    `Maintained an unbroken ${streak}-wave clean dispatch streak without a single strike.`,
  (streak: number) =>
    `Held steady for ${streak} consecutive clean waves under shifting network weather.`,
];

const STREAK_SHORT_TEMPLATES = [
  (streak: number) =>
    streak > 0
      ? `Longest clean streak reached ${streak} wave${streak === 1 ? '' : 's'} before service pressure mounted.`
      : `Service pressure struck before the first clean wave streak could settle.`,
  (streak: number) =>
    streak > 0
      ? `Logged a best streak of ${streak} strike-free wave${streak === 1 ? '' : 's'} on this corridor.`
      : `Early congestion interrupted the opening wave before a streak could form.`,
];

const RECOMMENDATIONS: Record<'overcrowding' | 'missed_quota' | 'balanced', string[]> = {
  overcrowding: [
    'Close a loop or add a second line into the bottleneck station to split dwell pressure.',
    'Draft Calm Commuters or Express Couplers early when central hubs begin stacking riders.',
    'Retract low-traffic spurs for full token refunds and double-serve high-demand platforms.',
  ],
  missed_quota: [
    'Keep hops short to save tokens, and prioritize Express Couplers or Signal Priority for faster cycles.',
    'Avoid long deadhead spans in rain or fog — Fog Shield eliminates weather slowdowns.',
    'Check transfer hubs so riders never wait on unconnected target shapes.',
  ],
  balanced: [
    'Try closing an outer ring on Line B to turn single-track shuttles into continuous loops.',
    'Use active-run pauses between waves to retract stale spurs and rebalance transfer hubs.',
  ],
};

/**
 * Deterministically builds a post-run railway inspector's report from live run stats.
 */
export function generateInspectorNote(state: RunState): InspectorNote {
  // 1. Identify bottleneck station
  let bottleneckStation = state.map.stations[0];
  let bottleneckScore = -1;
  let bottleneckPeak = 0;

  for (const st of state.map.stations) {
    const rt = state.stations[st.id];
    if (!rt) continue;
    const severity = rt.overcrowdStrikes * 1000 + rt.totalOvercrowdTicks * 5 + rt.peakWaiting * 2;
    if (severity > bottleneckScore) {
      bottleneckScore = severity;
      bottleneckStation = st;
      bottleneckPeak = rt.peakWaiting;
    }
  }

  // 2. Calculate wasted tokens: unused tokens remaining + built segments that carried 0 riders
  let idleSegmentTokens = 0;
  for (const line of state.lines) {
    for (const [segKey, cost] of Object.entries(line.segmentCosts)) {
      const carried = line.segmentCarryCount[segKey] ?? 0;
      if (carried === 0) {
        idleSegmentTokens += cost;
      }
    }
  }
  const wastedTokens = state.budgetTokens + idleSegmentTokens;

  // 3. Determine grade
  const { wavesCleared, deliveredTotal, longestStreak, causeOfEnd } = state.stats;
  let grade: InspectorNote['grade'] = 'D';
  if (wavesCleared >= 5 || deliveredTotal >= 110) grade = 'S';
  else if (wavesCleared >= 3 || deliveredTotal >= 65) grade = 'A';
  else if (wavesCleared >= 2 || deliveredTotal >= 36) grade = 'B';
  else if (wavesCleared >= 1 || deliveredTotal >= 18) grade = 'C';

  // 4. Deterministic template selection seeded by run stats
  const signature = `${state.map.id}:${state.seed}:${state.tick}:${deliveredTotal}:${wavesCleared}:${wastedTokens}:${bottleneckStation.id}`;
  const h = hashString(signature);
  const pick = <T>(arr: readonly T[], salt: number): T => arr[(h + salt) % arr.length];

  const verdictTitle =
    grade === 'S' || grade === 'A'
      ? pick(VERDICTS_HIGH, 1)
      : grade === 'B' || grade === 'C'
        ? pick(VERDICTS_MID, 3)
        : pick(VERDICTS_LOW, 5);

  const bottleneckLine = pick(BOTTLENECK_TEMPLATES, 7)(bottleneckStation.name, bottleneckPeak);
  const efficiencyLine =
    wastedTokens <= 3
      ? pick(EFFICIENCY_CLEAN_TEMPLATES, 11)(wastedTokens)
      : pick(EFFICIENCY_WASTE_TEMPLATES, 13)(wastedTokens);
  const streakLine =
    longestStreak >= 2
      ? pick(STREAK_STRONG_TEMPLATES, 17)(longestStreak)
      : pick(STREAK_SHORT_TEMPLATES, 19)(longestStreak);

  const recBucket =
    causeOfEnd === 'overcrowding'
      ? RECOMMENDATIONS.overcrowding
      : causeOfEnd === 'missed_quota'
        ? RECOMMENDATIONS.missed_quota
        : RECOMMENDATIONS.balanced;
  const recommendation = pick(recBucket, 23);

  const causeText =
    causeOfEnd === 'overcrowding'
      ? 'platform overcrowding'
      : causeOfEnd === 'missed_quota'
        ? 'missed timetable quota'
        : 'manual dispatch closure';

  const summary = `Cleared ${wavesCleared} wave${wavesCleared === 1 ? '' : 's'} on ${state.map.name}, delivering ${deliveredTotal} riders before ${causeText}.`;
  const dispatchCode = `INSP-${(h % 9000 + 1000).toString()}-${grade}`;

  return {
    dispatchCode,
    verdictTitle,
    grade,
    summary,
    bottleneckLine,
    efficiencyLine,
    streakLine,
    recommendation,
    metrics: {
      bottleneckStationName: bottleneckStation.name,
      bottleneckPeak,
      longestStreak,
      wastedTokens,
      deliveredTotal,
      wavesCleared,
    },
  };
}
