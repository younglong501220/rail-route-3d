import type * as THREE from 'three';

export type ToolMode = 'DISPATCH' | 'BUILD' | 'SIGNAL' | 'DEMOLISH';

export type WeatherMode = 'CLEAR' | 'RAIN' | 'SNOW';

export type SpeedMultiplier = 0.25 | 0.5 | 1 | 2;

export type StationId = 'CENTRAL' | 'NORTH' | 'INDUSTRIAL' | 'HARBOR';

export type TrainTypeKey = 'ICE' | 'IC' | 'COMMUTER' | 'VIP' | 'MEDICAL' | 'MAINT';

export type TrainStatus =
  | 'RUNNING'
  | 'STOPPED_SIGNAL'
  | 'STOPPED_STATION'
  | 'REPAIRING'
  | 'CRASHED'
  | 'FINISHED';

export type MissionKind = 'VIP' | 'MEDICAL' | 'REPAIR';

export interface GridCoord {
  gx: number;
  gz: number;
}

export interface StationDef {
  id: StationId;
  name: string;
  sub: string;
  cells: GridCoord[];
  labelPos: { x: number; z: number };
}

export interface SerializedCell {
  gx: number;
  gz: number;
  connections: number[];
  stem: number | null;
  branches: number[];
  switchState: number;
  hasSignal: boolean;
  signalGreen: boolean;
  stationId: StationId | null;
  isCentralMid: boolean;
  protected: boolean;
  hasFault: boolean;
}

export interface RailLayoutExport {
  version: 1;
  gridSize: number;
  exportedAt: string;
  cells: SerializedCell[];
}

export interface RailCell {
  gx: number;
  gz: number;
  connections: number[]; // 0: N, 1: E, 2: S, 3: W
  stem: number | null;
  branches: number[];
  switchState: number;
  hasSignal: boolean;
  signalGreen: boolean;
  stationId: StationId | null;
  isCentralMid: boolean;
  protected: boolean;
  hasFault: boolean;
  meshGroup: THREE.Group | null;
  signalHeadMat: THREE.MeshBasicMaterial | null;
  signalLight: THREE.PointLight | null;
  signalSprite: THREE.Sprite | null;
  switchArrow: THREE.Group | null;
  faultRing: THREE.Mesh | null;
}

export interface TrailSample {
  x: number;
  z: number;
  s: number;
}

export interface TrainSpec {
  name: string;
  speed: number;
  stationBonus: number;
  destBonus: number;
  bodyColor: number;
  stripeColor: number;
  roofColor: number;
  headlight: boolean;
  vipAura?: boolean;
  medicalBeacon?: boolean;
}

export interface TrainEntity {
  id: number;
  type: TrainTypeKey;
  name: string;
  origin: StationId;
  via: StationId | null;
  dest: StationId;
  visitedVia: boolean;
  gx: number;
  gz: number;
  inDir: number;
  outDir: number;
  t: number;
  segLength: number;
  speed: number; // current instantaneous speed (supports slippery snow inertia)
  maxSpeed: number;
  slidingWarningShown?: boolean;
  cars: THREE.Group[];
  trail: TrailSample[];
  totalDist: number;
  state: TrainStatus;
  stopTimer: number;
  hadRedStop: boolean;
  missionId: number | null;
  targetCell: GridCoord | null;
  labelEl: HTMLDivElement | null;
  flashPhase: number;
}

export interface MissionEntity {
  id: number;
  kind: MissionKind;
  title: string;
  desc: string;
  timer: number;
  maxTime: number;
  reward: number;
  trainId: number;
  targetCell?: GridCoord;
  failedNoStop?: boolean;
}

export interface ParticleEntity {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

export interface PopupEntity {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  life: number;
}

export interface HudSnapshot {
  money: number;
  punctuality: number;
  dispatched: number;
  nextContractSec: number;
  weather: WeatherMode;
  missions: Array<{
    id: number;
    kind: MissionKind;
    title: string;
    desc: string;
    timer: number;
    maxTime: number;
    reward: number;
    failedNoStop?: boolean;
  }>;
  trains: Array<{
    id: number;
    type: TrainTypeKey;
    name: string;
    destLabel: string;
    state: TrainStatus;
    speed: number;
  }>;
}
