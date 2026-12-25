export type StationShape =
  | 'circle'
  | 'triangle'
  | 'square'
  | 'diamond'
  | 'hex'
  | 'star';

export type WeatherKind = 'clear' | 'fog' | 'rain';

export interface GridSpec {
  cols: number;
  rows: number;
}

export interface MapStation {
  id: string;
  name: string;
  x: number;
  y: number;
  shape: StationShape;
}

export interface MapLine {
  id: string;
  color: string;
  waypoints: string[];
}

export interface MapDefinition {
  id: string;
  name: string;
  grid: GridSpec;
  budgetTokens: number;
  quotaPassengers: number;
  stations: MapStation[];
  lines: MapLine[];
  weatherPool: WeatherKind[];
}

export interface Passenger {
  id: string;
  originStationId: string;
  targetStationId: string;
  spawnTick: number;
  transfers: number;
}

export interface StationRuntime {
  id: string;
  waiting: Passenger[];
  overcrowdTicks: number;
  overcrowdStrikes: number;
  peakWaiting: number;
  totalSpawned: number;
  totalDelivered: number;
  totalOvercrowdTicks: number;
}

export interface LineRuntime {
  id: string;
  label: string;
  color: string;
  waypoints: string[];
  /** True when last waypoint connects back to waypoints[0] as a closed ring. */
  isLoop: boolean;
  /** Number of passengers carried across each undirected segment key ("A|B"). */
  segmentCarryCount: Record<string, number>;
  /** Exact token cost paid per undirected segment key ("A|B") for exact refunds. */
  segmentCosts: Record<string, number>;
}

export interface TrainRuntime {
  id: string;
  lineId: string;
  /** Index of segment in line waypoints: connects waypoints[segmentIndex] -> waypoints[next]. */
  segmentIndex: number;
  /** Normalized progress along current segment [0, 1]. */
  progress: number;
  /** Direction along waypoints (+1 forward, -1 reverse). */
  direction: 1 | -1;
  /** Remaining ticks spent stopped at a station for boarding/alighting. */
  dwellTicks: number;
  passengers: Passenger[];
  capacity: number;
}

export type PerkId =
  | 'express-couplers'
  | 'track-refund'
  | 'calm-commuters'
  | 'fog-shield'
  | 'express-car'
  | 'signal-priority'
  | 'transfer-hub';

export interface PerkDefinition {
  id: PerkId;
  name: string;
  tag: string;
  summary: string;
  maxStacks: number;
  weight: number;
}

export type PauseReason = 'user' | 'visibility' | 'draft' | 'gameover' | 'menu' | null;

export interface RunStats {
  deliveredTotal: number;
  wavesCleared: number;
  currentStreak: number;
  longestStreak: number;
  reroutesCount: number;
  segmentsBuilt: number;
  segmentsRemoved: number;
  tokensSpentTotal: number;
  tokensRefundedTotal: number;
  overcrowdStrikes: number;
  missedQuotaStrikes: number;
  weatherEncountered: WeatherKind[];
  causeOfEnd: 'overcrowding' | 'missed_quota' | null;
}

export interface SimEvent {
  tick: number;
  kind:
    | 'track-built'
    | 'track-removed'
    | 'delivered'
    | 'boarded'
    | 'transfer'
    | 'overcrowd-warning'
    | 'strike'
    | 'wave-clear'
    | 'perk-picked'
    | 'weather-change'
    | 'gameover';
  stationId?: string;
  lineId?: string;
  value?: number;
  detail?: string;
}

export interface FloatingToast {
  id: number;
  stationId?: string;
  x?: number;
  y?: number;
  text: string;
  tone: 'positive' | 'warn' | 'danger' | 'neutral';
  createdTick: number;
}

export interface RunState {
  version: number;
  seed: number;
  rngState: number;
  map: MapDefinition;
  tick: number;
  speedMultiplier: 1 | 2;
  isPaused: boolean;
  pauseReason: PauseReason;
  wave: number;
  waveTick: number;
  waveDurationTicks: number;
  waveQuota: number;
  waveDelivered: number;
  score: number;
  reputation: number;
  maxReputation: number;
  budgetTokens: number;
  weather: WeatherKind;
  weatherTicksRemaining: number;
  activeLineId: string;
  stations: Record<string, StationRuntime>;
  lines: LineRuntime[];
  trains: TrainRuntime[];
  perks: Partial<Record<PerkId, number>>;
  draftChoices: PerkId[];
  nextPassengerSeq: number;
  spawnCooldownTicks: number;
  stats: RunStats;
  recentEvents: SimEvent[];
}

export interface AppSettings {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  highContrast: boolean;
}

export interface MapBestRecord {
  bestScore: number;
  bestWave: number;
  runsPlayed: number;
}

export interface SaveData {
  version: number;
  bestScore: number;
  unlockedMaps: string[];
  mapRecords: Record<string, MapBestRecord>;
  settings: AppSettings;
  activeRun: RunState | null;
}

export interface InspectorNote {
  dispatchCode: string;
  verdictTitle: string;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  summary: string;
  bottleneckLine: string;
  efficiencyLine: string;
  streakLine: string;
  recommendation: string;
  metrics: {
    bottleneckStationName: string;
    bottleneckPeak: number;
    longestStreak: number;
    wastedTokens: number;
    deliveredTotal: number;
    wavesCleared: number;
  };
}
