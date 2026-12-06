import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RailwaySoundManager } from '../audio/RailwaySoundManager';
import { CELL, DX, DZ, evalCellCurve, GRID_SIZE, gridToWorld, OPP, RailNetwork, worldToGrid } from './railGraph';
import {
  createCentralStation,
  createGlowTexture,
  createLandmarks,
  createTerrainAndGrid,
  detectSoftwareWebGL,
  setupEnvironmentAndSky,
  TrackRenderer,
} from './sceneBuilder';
import { CAR_SPACING, createTrainCarsMesh, TRAIN_TYPES } from './trainBuilder';
import type {
  GridCoord,
  HudSnapshot,
  MissionEntity,
  ParticleEntity,
  PopupEntity,
  RailCell,
  SpeedMultiplier,
  StationId,
  ToolMode,
  TrailSample,
  TrainEntity,
  TrainTypeKey,
  WeatherMode,
} from './types';
import { WeatherSystem } from './weatherSystem';

// Reusable math scratch vectors (zero allocation inside animation loop)
const _projVec = new THREE.Vector3();
const _hitPt = new THREE.Vector3();

export interface EngineCallbacks {
  onHudSync: (snapshot: HudSnapshot) => void;
  onAlert: (message: string, variant: 'info' | 'success' | 'danger') => void;
  onUpgradeChange: (upgrades: { autoSignal: boolean; autoSwitch: boolean }) => void;
  onContextLostChange: (lost: boolean) => void;
}

export class RailRouteEngine {
  readonly sound = new RailwaySoundManager();
  readonly network = new RailNetwork();

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly isSoftwareGl: boolean;
  private readonly glowTex: THREE.CanvasTexture;
  private readonly trackRenderer: TrackRenderer;
  private readonly weatherSystem: WeatherSystem;
  private readonly gridCursor: THREE.Mesh;
  private readonly trainsGroup = new THREE.Group();

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private stationBadges: Record<StationId, HTMLDivElement> = {} as Record<StationId, HTMLDivElement>;

  // Simulation State
  private money = 10000;
  private dispatched = 0;
  private onTimeCount = 0;
  private totalCompleted = 0;
  private speedMult: SpeedMultiplier = 1;
  private weather: WeatherMode = 'CLEAR';
  private tool: ToolMode = 'DISPATCH';
  private upgrades = { autoSignal: false, autoSwitch: false };

  private trains: TrainEntity[] = [];
  private missions: MissionEntity[] = [];
  private particles: ParticleEntity[] = [];
  private popups: PopupEntity[] = [];

  private nextTrainId = 1;
  private nextMissionId = 1;
  private spawnTimer = 1.5;
  private vipOfferTimer = 22;
  private emergencyTimer = 32;
  private uiSyncTimer = 0;

  // Pointer interaction state
  private pointerDownPos = { x: 0, y: 0 };
  private isDraggingBuild = false;
  private didDragAcrossCells = false;
  private lastBuildCell: GridCoord | null = null;
  private prevBuildCell: GridCoord | null = null;
  private lastHoverRaycast = 0;

  // Loop & lifecycle
  private frameId = 0;
  private lastTime = performance.now();
  private disposed = false;

  constructor(
    private readonly mountEl: HTMLDivElement,
    private readonly labelsEl: HTMLDivElement,
    private readonly callbacks: EngineCallbacks
  ) {
    this.isSoftwareGl = detectSoftwareWebGL();
    const width = mountEl.clientWidth || window.innerWidth;
    const height = mountEl.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 280);
    this.camera.position.set(-14, 34, 42);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mountEl.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.455;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 88;
    this.controls.target.set(4, 0, 1);

    this.glowTex = createGlowTexture(this.renderer.capabilities.getMaxAnisotropy());
    const envHandles = setupEnvironmentAndSky(this.scene, this.renderer, this.glowTex);
    const terrainHandles = createTerrainAndGrid(this.scene);
    this.gridCursor = terrainHandles.gridCursor;
    createCentralStation(this.scene, this.isSoftwareGl);
    createLandmarks(this.scene);
    this.trackRenderer = new TrackRenderer(this.scene, this.network, this.glowTex);
    this.scene.add(this.trainsGroup);

    this.weatherSystem = new WeatherSystem(this.scene, {
      ...envHandles,
      outerGroundMat: terrainHandles.outerGroundMat,
      slabMat: terrainHandles.slabMat,
      railSteelMat: this.trackRenderer.railSteelMat,
    });

    this.createStationBadges();
    this.bindEvents();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Starter trains
    this.spawnTrain('ICE', 'NORTH', 'INDUSTRIAL');
    window.setTimeout(() => {
      if (!this.disposed) this.spawnTrain('COMMUTER', 'INDUSTRIAL', 'NORTH');
    }, 3200);

    this.callbacks.onAlert(
      '歡迎來到歐洲中央調度中心！點擊畫面任意位置即可啟用純代碼鐵道合成音效。',
      'info'
    );
    this.emitHudSnapshot();
    this.scheduleNextFrame();
  }

  private createStationBadges(): void {
    (Object.values(this.network.stations) as Array<typeof this.network.stations.CENTRAL>).forEach(
      (st) => {
        const div = document.createElement('div');
        div.className = 'station-badge';
        const title = document.createElement('span');
        title.textContent = st.name;
        const sub = document.createElement('small');
        sub.textContent = st.sub;
        div.appendChild(title);
        div.appendChild(sub);
        this.labelsEl.appendChild(div);
        this.stationBadges[st.id] = div;
      }
    );
  }

  // =========================================================================
  // PUBLIC CONTROLS API (Tool, Speed, Weather, Upgrades, Export/Import)
  // =========================================================================
  setTool(toolName: ToolMode): void {
    this.sound.unlock();
    this.tool = toolName;
    if (toolName === 'BUILD') {
      this.controls.mouseButtons.LEFT = null as unknown as THREE.MOUSE;
      this.controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    } else {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      this.controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    }
  }

  setSpeedMult(mult: SpeedMultiplier): void {
    this.sound.unlock();
    this.speedMult = mult;
  }

  setWeather(mode: WeatherMode): void {
    this.sound.unlock();
    this.weather = mode;
    this.weatherSystem.setMode(mode);
    this.sound.setRainAmbience(mode === 'RAIN');

    if (mode === 'RAIN') {
      this.callbacks.onAlert(
        '雨天來襲：視線轉陰且鋼軌濕滑，全線列車巡航速度下降 22%。',
        'info'
      );
    } else if (mode === 'SNOW') {
      this.callbacks.onAlert(
        '暴雪警告：軌道結冰打滑！列車煞車距離變長，請提前切換紅燈並留意高頻軌道故障！',
        'danger'
      );
    } else {
      this.callbacks.onAlert('天候放晴：黃昏夕陽重現，全線列車恢復正常速度與煞車性能。', 'success');
    }
    this.emitHudSnapshot();
  }

  toggleSound(): boolean {
    this.sound.unlock();
    return this.sound.toggle();
  }

  exportLayoutJson(): string {
    this.sound.unlock();
    return this.network.exportLayoutToJson();
  }

  importLayoutJson(jsonStr: string): boolean {
    this.sound.unlock();
    const res = this.network.importLayoutFromJson(jsonStr);
    if (!res.ok) {
      this.callbacks.onAlert(res.error || '載入佈局失敗！', 'danger');
      return false;
    }

    // Safely clear existing trains and missions before rebuilding tracks
    for (const tr of this.trains) {
      this.removeTrain(tr);
    }
    this.trains = [];
    this.missions = [];

    this.trackRenderer.rebuildAllTracks();
    this.spawnTimer = 1.2;

    const connected = this.network.getConnectedOuterStations();
    if (connected.length >= 2) {
      this.spawnTrain('ICE', connected[0], connected[1]);
    }
    this.sound.playStationChime();
    this.callbacks.onAlert('已成功載入鐵路網佈局！路線與號誌已更新。', 'success');
    this.emitHudSnapshot();
    return true;
  }

  unlockAutoSignal(): boolean {
    this.sound.unlock();
    if (this.upgrades.autoSignal) return true;
    if (this.money < 800) {
      this.callbacks.onAlert('資金不足！解鎖自動號誌感應器需要 $800', 'danger');
      return false;
    }
    this.money -= 800;
    this.upgrades.autoSignal = true;
    this.callbacks.onUpgradeChange({ ...this.upgrades });
    this.sound.playStationChime();
    this.callbacks.onAlert('已解鎖【自動號誌感應器】！前方占線時號誌將自動轉紅燈保護。', 'success');
    this.emitHudSnapshot();
    return true;
  }

  unlockAutoSwitch(): boolean {
    this.sound.unlock();
    if (this.upgrades.autoSwitch) return true;
    if (this.money < 1200) {
      this.callbacks.onAlert('資金不足！解鎖智慧自動道岔需要 $1,200', 'danger');
      return false;
    }
    this.money -= 1200;
    this.upgrades.autoSwitch = true;
    this.callbacks.onUpgradeChange({ ...this.upgrades });
    this.sound.playStationChime();
    this.callbacks.onAlert('已解鎖【智慧自動道岔】！系統將自動引導列車駛向空閒月台與目的地。', 'success');
    this.emitHudSnapshot();
    return true;
  }

  triggerVipContract(manual = false): void {
    this.sound.unlock();
    const existing = this.missions.find((m) => m.kind === 'VIP');
    if (existing) {
      if (manual) this.callbacks.onAlert('已有進行中的 VIP 特快合約，請專心護送通行！', 'info');
      return;
    }
    const connected = this.network.getConnectedOuterStations();
    if (connected.length < 2) {
      if (manual) this.callbacks.onAlert('請先維持至少兩個站點與中央車站連通！', 'danger');
      return;
    }
    const origin = connected[Math.floor(Math.random() * connected.length)];
    const others = connected.filter((s) => s !== origin);
    const dest = others[Math.floor(Math.random() * others.length)];

    const mId = this.nextMissionId++;
    const tr = this.spawnTrain('VIP', origin, dest, mId);
    if (!tr) {
      if (manual) this.callbacks.onAlert('發車站月台目前有車占用，請稍後再接取！', 'danger');
      return;
    }
    this.missions.push({
      id: mId,
      kind: 'VIP',
      title: 'VIP 高鐵特快合約',
      desc: `${this.network.stations[origin].name} → 中央(不停靠) → ${this.network.stations[dest].name} · 零紅燈雙倍賞金`,
      timer: 45,
      maxTime: 45,
      reward: 900,
      trainId: tr.id,
      failedNoStop: false,
    });
    this.sound.playHorn();
    this.sound.playAlertSound();
    this.callbacks.onAlert(
      `VIP 金色高鐵特快發車！請清空綠燈通道 (${this.network.stations[origin].name} → ${this.network.stations[dest].name})`,
      'success'
    );
    this.emitHudSnapshot();
  }

  triggerEmergencyEvent(manual = false): void {
    this.sound.unlock();
    const hasEmerg = this.missions.some((m) => m.kind === 'MEDICAL' || m.kind === 'REPAIR');
    if (hasEmerg) {
      if (manual) this.callbacks.onAlert('已有緊急救援任務正在處理中！', 'info');
      return;
    }
    const connected = this.network.getConnectedOuterStations();
    if (connected.length < 2) return;

    // Snow causes significantly more track faults requiring maintenance
    const faultChance = this.weather === 'SNOW' ? 0.8 : 0.5;
    const doRepair = Math.random() < faultChance;
    if (doRepair) {
      const candidates: RailCell[] = [];
      for (let x = 0; x < GRID_SIZE; x++) {
        for (let z = 0; z < GRID_SIZE; z++) {
          const c = this.network.grid[x][z];
          if (c.connections.length >= 2 && !c.stationId && !c.hasFault) {
            candidates.push(c);
          }
        }
      }
      if (candidates.length === 0) return;
      const faultCell = candidates[Math.floor(Math.random() * candidates.length)];

      let depotId: StationId | null = null;
      for (const stId of connected) {
        const sc = this.network.stations[stId].cells[0];
        const cell = this.network.getCell(sc.gx, sc.gz);
        if (!cell) continue;
        for (const d of cell.connections) {
          if (
            this.network.findPathToTarget(
              sc.gx,
              sc.gz,
              d,
              (c) => c.gx === faultCell.gx && c.gz === faultCell.gz,
              true
            )
          ) {
            if (!this.isCellNearAnyTrain(sc.gx, sc.gz, 5.5)) {
              depotId = stId;
              break;
            }
          }
        }
        if (depotId) break;
      }
      if (!depotId) return;

      faultCell.hasFault = true;
      this.trackRenderer.rebuildCellMesh(faultCell.gx, faultCell.gz);

      const mId = this.nextMissionId++;
      const tr = this.spawnTrain('MAINT', depotId, depotId, mId, {
        gx: faultCell.gx,
        gz: faultCell.gz,
      });
      if (!tr) {
        faultCell.hasFault = false;
        this.trackRenderer.rebuildCellMesh(faultCell.gx, faultCell.gz);
        return;
      }
      this.missions.push({
        id: mId,
        kind: 'REPAIR',
        title: this.weather === 'SNOW' ? '積雪軌道搶修警報' : '軌道異常搶修警報',
        desc: `座標 (${faultCell.gx},${faultCell.gz}) 軌道故障，請引導橘色工程車前往修復`,
        timer: 48,
        maxTime: 48,
        reward: 550,
        trainId: tr.id,
        targetCell: { gx: faultCell.gx, gz: faultCell.gz },
      });
      this.sound.playAlertSound();
      this.callbacks.onAlert(
        `警報！座標 (${faultCell.gx},${faultCell.gz}) 軌道故障，橘色搶修工程車已出動！`,
        'danger'
      );
    } else {
      const origin = connected[Math.floor(Math.random() * connected.length)];
      const others = connected.filter((s) => s !== origin);
      const dest = others[Math.floor(Math.random() * others.length)];
      const mId = this.nextMissionId++;
      const tr = this.spawnTrain('MEDICAL', origin, dest, mId);
      if (!tr) return;

      this.missions.push({
        id: mId,
        kind: 'MEDICAL',
        title: '緊急醫療專列救援',
        desc: `${this.network.stations[origin].name} → ${this.network.stations[dest].name} · 限時清空優先通道`,
        timer: 42,
        maxTime: 42,
        reward: 650,
        trainId: tr.id,
      });
      this.sound.playHorn();
      this.sound.playAlertSound();
      this.callbacks.onAlert(
        `緊急醫療專列出發！請禮讓優先通行 (${this.network.stations[origin].name} → ${this.network.stations[dest].name})`,
        'danger'
      );
    }
    this.emitHudSnapshot();
  }

  // =========================================================================
  // SIGNAL & SWITCH CONTROLS
  // =========================================================================
  private setSignalState(cell: RailCell, isGreen: boolean, playSfx = false): void {
    if (!cell.hasSignal || cell.signalGreen === isGreen) return;
    cell.signalGreen = isGreen;
    const col = isGreen ? 0x00e676 : 0xff1744;
    if (cell.signalHeadMat) cell.signalHeadMat.color.setHex(col);
    if (cell.signalSprite) cell.signalSprite.material.color.setHex(col);
    if (cell.signalLight) cell.signalLight.color.setHex(col);
    if (playSfx) this.sound.playSwitchSound();
  }

  private toggleSwitch(cell: RailCell | null, playSfx = true): void {
    if (!cell || cell.connections.length !== 3) return;
    cell.switchState = (cell.switchState + 1) % 2;
    this.trackRenderer.rebuildCellMesh(cell.gx, cell.gz);
    if (playSfx) this.sound.playSwitchSound();
  }

  // =========================================================================
  // TRAIN SPAWNING & TRAIL FOLLOWING
  // =========================================================================
  private isCellNearAnyTrain(gx: number, gz: number, minDist = 6.0): boolean {
    const wp = gridToWorld(gx, gz);
    for (const tr of this.trains) {
      if (tr.state === 'FINISHED' || tr.state === 'CRASHED') continue;
      for (const car of tr.cars) {
        if (Math.hypot(car.position.x - wp.x, car.position.z - wp.z) < minDist) return true;
      }
    }
    return false;
  }

  private spawnTrain(
    typeKey: TrainTypeKey,
    originId: StationId,
    destId: StationId,
    missionId: number | null = null,
    targetCell: GridCoord | null = null
  ): TrainEntity | null {
    const originSt = this.network.stations[originId];
    if (!originSt) return null;
    const sc = originSt.cells[0];
    const startCell = this.network.getCell(sc.gx, sc.gz);
    if (!startCell || startCell.connections.length === 0) return null;
    if (this.isCellNearAnyTrain(sc.gx, sc.gz, 6.2)) return null;

    let outDir = startCell.connections[0];
    for (const d of startCell.connections) {
      if (targetCell) {
        if (
          this.network.findPathToTarget(
            sc.gx,
            sc.gz,
            d,
            (c) => c.gx === targetCell.gx && c.gz === targetCell.gz,
            true
          )
        ) {
          outDir = d;
          break;
        }
      } else if (
        this.network.findPathToTarget(sc.gx, sc.gz, d, (c) => c.stationId === 'CENTRAL', true)
      ) {
        outDir = d;
        break;
      }
    }
    const inDir = OPP[outDir];

    const cars = createTrainCarsMesh(typeKey, this.trainsGroup, this.glowTex);
    const trail: TrailSample[] = [];
    const startPos = evalCellCurve(sc.gx, sc.gz, inDir, outDir, 0.1);
    const backDx = -startPos.tx;
    const backDz = -startPos.tz;
    for (let i = 90; i >= 0; i--) {
      const distBack = i * 0.09;
      trail.push({
        x: startPos.x + backDx * distBack,
        z: startPos.z + backDz * distBack,
        s: -distBack,
      });
    }

    const spec = TRAIN_TYPES[typeKey];
    const labelEl = document.createElement('div');
    labelEl.className =
      'train-tag' +
      (typeKey === 'VIP'
        ? ' vip'
        : typeKey === 'MEDICAL'
          ? ' medical'
          : typeKey === 'MAINT'
            ? ' maint'
            : '');
    this.labelsEl.appendChild(labelEl);

    const train: TrainEntity = {
      id: this.nextTrainId++,
      type: typeKey,
      name: spec.name,
      origin: originId,
      via: typeKey === 'MAINT' ? null : 'CENTRAL',
      dest: destId,
      visitedVia: false,
      gx: sc.gx,
      gz: sc.gz,
      inDir,
      outDir,
      t: 0.1,
      segLength: CELL,
      speed: spec.speed * this.getWeatherSpeedFactor(),
      maxSpeed: spec.speed,
      slidingWarningShown: false,
      cars,
      trail,
      totalDist: 0,
      state: 'RUNNING',
      stopTimer: 0,
      hadRedStop: false,
      missionId,
      targetCell,
      labelEl,
      flashPhase: 0,
    };

    this.positionTrainCars(train);
    this.trains.push(train);
    return train;
  }

  private getWeatherSpeedFactor(): number {
    if (this.weather === 'RAIN') return 0.78;
    if (this.weather === 'SNOW') return 0.85;
    return 1.0;
  }

  private sampleTrailAtS(trail: TrailSample[], s: number): { x: number; z: number } {
    if (s <= trail[0].s) return trail[0];
    const last = trail[trail.length - 1];
    if (s >= last.s) return last;
    let lo = 0;
    let hi = trail.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (trail[mid].s <= s) lo = mid;
      else hi = mid;
    }
    const a = trail[lo];
    const b = trail[hi];
    const span = b.s - a.s || 1;
    const alpha = (s - a.s) / span;
    return {
      x: a.x + (b.x - a.x) * alpha,
      z: a.z + (b.z - a.z) * alpha,
    };
  }

  private positionTrainCars(train: TrainEntity): void {
    const tr = train.trail;
    if (tr.length < 2) return;
    const headS = train.totalDist;
    for (let k = 0; k < train.cars.length; k++) {
      const targetS = headS - k * CAR_SPACING;
      const p = this.sampleTrailAtS(tr, targetS);
      const pFront = this.sampleTrailAtS(tr, targetS + 0.25);
      const pBack = this.sampleTrailAtS(tr, targetS - 0.25);
      const car = train.cars[k];
      car.position.set(p.x, 0.04, p.z);
      car.rotation.y = Math.atan2(pFront.x - pBack.x, pFront.z - pBack.z);
    }
  }

  private removeTrain(train: TrainEntity): void {
    train.cars.forEach((c) => this.trainsGroup.remove(c));
    if (train.labelEl && train.labelEl.parentNode) {
      train.labelEl.parentNode.removeChild(train.labelEl);
    }
    train.state = 'FINISHED';
  }

  // =========================================================================
  // AUTOMATION SENSORS & SMART SWITCHING
  // =========================================================================
  private isBlockOccupiedAhead(
    startGx: number,
    startGz: number,
    outDir: number,
    maxDepth = 4
  ): boolean {
    let cx = startGx;
    let cz = startGz;
    let curOut = outDir;
    for (let step = 0; step < maxDepth; step++) {
      const nx = cx + DX[curOut];
      const nz = cz + DZ[curOut];
      const nextCell = this.network.getCell(nx, nz);
      if (!nextCell) break;
      const inD = OPP[curOut];
      if (!nextCell.connections.includes(inD)) break;

      for (const tr of this.trains) {
        if (tr.state === 'FINISHED' || tr.state === 'CRASHED') continue;
        if (tr.gx === nx && tr.gz === nz) return true;
        const wp = gridToWorld(nx, nz);
        for (const c of tr.cars) {
          if (Math.hypot(c.position.x - wp.x, c.position.z - wp.z) < 2.2) return true;
        }
      }
      if (nextCell.hasSignal && step > 0) break;
      const nextOut = this.network.getExitDir(nextCell, inD);
      if (nextOut === null) break;
      cx = nx;
      cz = nz;
      curOut = nextOut;
    }
    return false;
  }

  private autoAlignSwitchForTrain(train: TrainEntity, switchCell: RailCell, inDir: number): void {
    if (switchCell.connections.length !== 3 || inDir !== switchCell.stem) return;
    const targetFn = (cell: RailCell): boolean => {
      if (train.targetCell) {
        return cell.gx === train.targetCell.gx && cell.gz === train.targetCell.gz;
      }
      if (!train.visitedVia && train.via === 'CENTRAL') return cell.stationId === 'CENTRAL';
      return cell.stationId === train.dest;
    };

    const d0 = this.network.findPathToTarget(
      switchCell.gx,
      switchCell.gz,
      switchCell.branches[0],
      targetFn,
      true
    );
    const d1 = this.network.findPathToTarget(
      switchCell.gx,
      switchCell.gz,
      switchCell.branches[1],
      targetFn,
      true
    );

    let chosen = switchCell.switchState;
    if (d0 && !d1) chosen = 0;
    else if (d1 && !d0) chosen = 1;
    else if (d0 && d1) {
      const b0Occ = this.isBlockOccupiedAhead(switchCell.gx, switchCell.gz, switchCell.branches[0], 3);
      const b1Occ = this.isBlockOccupiedAhead(switchCell.gx, switchCell.gz, switchCell.branches[1], 3);
      if (b0Occ && !b1Occ) chosen = 1;
      else if (b1Occ && !b0Occ) chosen = 0;
      else chosen = d0 <= d1 ? 0 : 1;
    }
    if (chosen !== switchCell.switchState) {
      switchCell.switchState = chosen;
      this.trackRenderer.rebuildCellMesh(switchCell.gx, switchCell.gz);
    }
  }

  // =========================================================================
  // MISSIONS & VFX
  // =========================================================================
  private completeMission(missionId: number, extraMsg?: string): void {
    const idx = this.missions.findIndex((m) => m.id === missionId);
    if (idx === -1) return;
    const m = this.missions[idx];
    this.missions.splice(idx, 1);

    if (m.kind === 'VIP' && m.failedNoStop) {
      const earned = Math.round(m.reward * 0.5);
      this.money += earned;
      this.callbacks.onAlert(`VIP 專列抵達，但曾遇紅燈延誤，獲得半額賞金 +$${earned}`, 'info');
    } else {
      this.money += m.reward;
      this.onTimeCount++;
      this.totalCompleted++;
      this.callbacks.onAlert(
        extraMsg || `${m.title} 圓滿達成！獲得巨額賞金 +$${m.reward}`,
        'success'
      );
    }
    this.sound.playStationChime();
  }

  private failMission(missionId: number, reason: string): void {
    const idx = this.missions.findIndex((m) => m.id === missionId);
    if (idx === -1) return;
    const m = this.missions[idx];
    this.missions.splice(idx, 1);
    if (m.kind === 'REPAIR' && m.targetCell) {
      const fc = this.network.getCell(m.targetCell.gx, m.targetCell.gz);
      if (fc) {
        fc.hasFault = false;
        this.trackRenderer.rebuildCellMesh(fc.gx, fc.gz);
      }
    }
    this.totalCompleted++;
    this.callbacks.onAlert(`${m.title} 失敗：${reason}`, 'danger');
  }

  private spawnFloatingPopup(
    wx: number,
    wy: number,
    wz: number,
    text: string,
    variant: 'green' | 'gold' | 'danger' = 'green'
  ): void {
    const div = document.createElement('div');
    div.className =
      'float-popup' + (variant === 'gold' ? ' gold' : variant === 'danger' ? ' danger' : '');
    div.textContent = text;
    this.labelsEl.appendChild(div);
    this.popups.push({
      el: div,
      pos: new THREE.Vector3(wx, wy, wz),
      life: 1.8,
    });
  }

  private spawnCrashSparks(wx: number, wz: number): void {
    for (let i = 0; i < 48; i++) {
      const col = i % 2 === 0 ? 0xff9100 : 0xffea00;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.18, 0.18),
        new THREE.MeshBasicMaterial({ color: col })
      );
      m.position.set(wx, 0.6, wz);
      this.scene.add(m);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 8.5;
      this.particles.push({
        mesh: m,
        vx: Math.cos(ang) * spd,
        vy: 3.0 + Math.random() * 7.5,
        vz: Math.sin(ang) * spd,
        life: 0.8 + Math.random() * 0.7,
      });
    }
  }

  private spawnWeldSparks(wx: number, wz: number): void {
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.12, 0.12),
        new THREE.MeshBasicMaterial({ color: 0xffd54f })
      );
      m.position.set(wx, 0.35, wz);
      this.scene.add(m);
      const ang = Math.random() * Math.PI * 2;
      this.particles.push({
        mesh: m,
        vx: Math.cos(ang) * 3.5,
        vy: 2.5 + Math.random() * 3.5,
        vz: Math.sin(ang) * 3.5,
        life: 0.35 + Math.random() * 0.25,
      });
    }
  }

  // =========================================================================
  // SIMULATION STEP (WITH WEATHER & SNOW SLIPPERY INERTIA)
  // =========================================================================
  private updateSimulation(rawDt: number): void {
    const dt = rawDt * this.speedMult;
    const weatherFactor = this.getWeatherSpeedFactor();
    const isSnow = this.weather === 'SNOW';

    // 1. Auto-Signal Block Sensor Update (scan further ahead in snow due to longer braking!)
    if (this.upgrades.autoSignal) {
      const scanDepth = isSnow ? 4 : 3;
      for (let x = 0; x < GRID_SIZE; x++) {
        for (let z = 0; z < GRID_SIZE; z++) {
          const cell = this.network.grid[x][z];
          if (!cell.hasSignal) continue;
          let danger = false;
          for (const d of cell.connections) {
            if (this.isBlockOccupiedAhead(x, z, d, scanDepth)) {
              danger = true;
              break;
            }
          }
          this.setSignalState(cell, !danger, false);
        }
      }
    }

    // 2. Spawner & Contract Timers
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = this.trains.length < 3 ? 6.5 : 9.5;
      if (this.trains.length < 6) {
        const connected = this.network.getConnectedOuterStations();
        if (connected.length >= 2) {
          const origin = connected[Math.floor(Math.random() * connected.length)];
          const others = connected.filter((s) => s !== origin);
          const dest = others[Math.floor(Math.random() * others.length)];
          const pool: TrainTypeKey[] = ['ICE', 'IC', 'COMMUTER'];
          const tType = pool[Math.floor(Math.random() * pool.length)];
          this.spawnTrain(tType, origin, dest);
        }
      }
    }

    this.vipOfferTimer -= dt;
    if (this.vipOfferTimer <= 0) {
      this.vipOfferTimer = 26;
      this.triggerVipContract(false);
    }

    // Snow increases track maintenance frequency significantly
    const emergTickRate = isSnow ? 2.3 : this.weather === 'RAIN' ? 1.2 : 1.0;
    this.emergencyTimer -= dt * emergTickRate;
    if (this.emergencyTimer <= 0) {
      this.emergencyTimer = isSnow ? 20 : 34;
      this.triggerEmergencyEvent(false);
    }

    // 3. Mission Countdowns
    for (let i = this.missions.length - 1; i >= 0; i--) {
      const m = this.missions[i];
      m.timer -= dt;
      if (m.timer <= 0) {
        const tr = this.trains.find((t) => t.id === m.trainId);
        if (tr) this.removeTrain(tr);
        this.failMission(m.id, '超過合約時限！');
      }
    }

    // 4. Update Each Train
    let movingCount = 0;
    let speedSum = 0;

    for (let i = this.trains.length - 1; i >= 0; i--) {
      const tr = this.trains[i];
      if (tr.state === 'FINISHED') {
        this.trains.splice(i, 1);
        continue;
      }
      if (tr.state === 'CRASHED') {
        tr.stopTimer -= rawDt;
        if (tr.stopTimer <= 0) this.removeTrain(tr);
        continue;
      }

      tr.flashPhase += rawDt * 8;
      if (tr.type === 'MEDICAL' && tr.cars[0].userData.beaconLight) {
        const isRed = Math.sin(tr.flashPhase) > 0;
        const bCol = isRed ? 0xff1744 : 0x2979ff;
        (tr.cars[0].userData.beaconLight as THREE.PointLight).color.setHex(bCol);
        ((tr.cars[0].userData.beaconMesh as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(
          bCol
        );
      }
      if (tr.type === 'MAINT' && tr.cars[0].userData.maintBeacon) {
        (tr.cars[0].userData.maintBeacon as THREE.Mesh).visible = Math.sin(tr.flashPhase * 1.2) > 0;
      }

      const cell = this.network.getCell(tr.gx, tr.gz);

      if (tr.state === 'STOPPED_STATION') {
        tr.stopTimer -= dt;
        if (tr.stopTimer <= 0) tr.state = 'RUNNING';
        continue;
      }

      if (tr.state === 'REPAIRING') {
        tr.stopTimer -= dt;
        if (Math.random() < 0.35) {
          const wp = gridToWorld(tr.gx, tr.gz);
          this.spawnWeldSparks(wp.x, wp.z);
        }
        if (tr.stopTimer <= 0 && cell) {
          cell.hasFault = false;
          this.trackRenderer.rebuildCellMesh(tr.gx, tr.gz);
          const wp = gridToWorld(tr.gx, tr.gz);
          this.spawnFloatingPopup(wp.x, 1.5, wp.z, '搶修完成 +$550', 'gold');
          if (tr.missionId !== null) {
            this.completeMission(tr.missionId, '軌道異常搶修完畢！恢復全線安全通行 +$550');
          }
          this.removeTrain(tr);
        }
        continue;
      }

      // Check Red Signal or Fault Ahead (with slippery braking inertia in snow!)
      const atRedSignal = Boolean(cell && cell.hasSignal && !cell.signalGreen);
      const nextC =
        tr.outDir !== null ? this.network.getCell(tr.gx + DX[tr.outDir], tr.gz + DZ[tr.outDir]) : null;
      const faultAhead = Boolean(tr.type !== 'MAINT' && nextC && nextC.hasFault);

      const shouldBrakeForSignal = atRedSignal && tr.t >= (isSnow ? 0.3 : 0.65) && tr.t <= 0.94;
      const shouldBrakeForFault = faultAhead && tr.t >= (isSnow ? 0.38 : 0.72);

      if (shouldBrakeForSignal || shouldBrakeForFault) {
        if (isSnow && tr.speed > 0.45) {
          // Slippery snow rails: gradual deceleration -> train slides forward!
          tr.speed = Math.max(0.25, tr.speed - 4.4 * dt);
          if (!tr.slidingWarningShown && tr.t >= 0.76 && atRedSignal) {
            tr.slidingWarningShown = true;
            const wp = gridToWorld(tr.gx, tr.gz);
            this.spawnFloatingPopup(wp.x, 1.9, wp.z, '雪地打滑煞車中!', 'danger');
          }
        } else {
          tr.speed = 0;
          tr.state = 'STOPPED_SIGNAL';
          if (atRedSignal && tr.type === 'VIP' && !tr.hadRedStop) {
            tr.hadRedStop = true;
            const m = this.missions.find((x) => x.id === tr.missionId);
            if (m) m.failedNoStop = true;
            this.callbacks.onAlert('VIP 專列遇紅燈停車！雙倍獎金已取消', 'danger');
          }
          continue;
        }
      } else {
        // Accelerate back up to weather-adjusted cruise speed
        tr.slidingWarningShown = false;
        if (tr.state === 'STOPPED_SIGNAL') {
          tr.state = 'RUNNING';
        }
        const targetCruise = tr.maxSpeed * weatherFactor;
        const accel = isSnow ? 4.8 : 14.0;
        if (tr.speed < targetCruise) {
          tr.speed = Math.min(targetCruise, tr.speed + accel * dt);
        } else if (tr.speed > targetCruise) {
          tr.speed = Math.max(targetCruise, tr.speed - 10.0 * dt);
        }
      }

      if (this.upgrades.autoSwitch && tr.outDir !== null && tr.t > 0.55) {
        if (nextC && nextC.connections.length === 3) {
          this.autoAlignSwitchForTrain(tr, nextC, OPP[tr.outDir]);
        }
      }

      movingCount++;
      speedSum += tr.speed;
      const ds = tr.speed * dt;
      const dtCurve = ds / tr.segLength;
      const prevT = tr.t;
      tr.t += dtCurve;
      tr.totalDist += ds;

      if (cell && cell.isCentralMid && !tr.visitedVia && prevT < 0.5 && tr.t >= 0.5 && tr.type !== 'MAINT') {
        tr.visitedVia = true;
        const wp = gridToWorld(tr.gx, tr.gz);
        if (tr.type === 'VIP') {
          this.sound.playHorn();
          this.spawnFloatingPopup(wp.x, 2.0, wp.z, 'VIP 高速直通!', 'gold');
        } else {
          tr.state = 'STOPPED_STATION';
          tr.stopTimer = 2.0;
          tr.speed = 0;
          const bonus = TRAIN_TYPES[tr.type].stationBonus;
          this.money += bonus;
          this.onTimeCount++;
          this.totalCompleted++;
          this.sound.playStationChime();
          this.spawnFloatingPopup(wp.x, 1.8, wp.z, `準點停靠 +$${bonus}`, 'green');
        }
      }

      if (
        tr.type === 'MAINT' &&
        tr.targetCell &&
        tr.gx === tr.targetCell.gx &&
        tr.gz === tr.targetCell.gz &&
        tr.t >= 0.45
      ) {
        tr.state = 'REPAIRING';
        tr.stopTimer = 1.6;
        tr.speed = 0;
        continue;
      }

      const clampedT = Math.min(1, tr.t);
      const pos = evalCellCurve(tr.gx, tr.gz, tr.inDir, tr.outDir, clampedT);
      const lastTrail = tr.trail[tr.trail.length - 1];
      if (!lastTrail || Math.hypot(pos.x - lastTrail.x, pos.z - lastTrail.z) >= 0.08) {
        tr.trail.push({ x: pos.x, z: pos.z, s: tr.totalDist });
        if (tr.trail.length > 260) tr.trail.shift();
      }

      if (tr.t >= 1.0) {
        if (cell && cell.stationId === tr.dest && tr.visitedVia) {
          const wp = gridToWorld(tr.gx, tr.gz);
          if (tr.missionId !== null) {
            this.spawnFloatingPopup(
              wp.x,
              2.0,
              wp.z,
              tr.type === 'VIP' ? 'VIP 達陣!' : '救援抵達!',
              'gold'
            );
            this.completeMission(tr.missionId);
          } else {
            const dBonus = TRAIN_TYPES[tr.type].destBonus;
            this.money += dBonus;
            this.dispatched++;
            this.onTimeCount++;
            this.totalCompleted++;
            this.sound.playStationChime();
            this.spawnFloatingPopup(wp.x, 1.6, wp.z, `終點結算 +$${dBonus}`, 'green');
          }
          this.removeTrain(tr);
          continue;
        }

        const nx = tr.gx + DX[tr.outDir];
        const nz = tr.gz + DZ[tr.outDir];
        const enterCell = this.network.getCell(nx, nz);
        const nextIn = OPP[tr.outDir];

        if (!enterCell || !enterCell.connections.includes(nextIn)) {
          const wp = gridToWorld(tr.gx, tr.gz);
          this.money = Math.max(0, this.money - 50);
          this.totalCompleted++;
          this.spawnFloatingPopup(wp.x, 1.5, wp.z, '斷軌折返 -$50', 'danger');
          if (tr.missionId !== null) this.failMission(tr.missionId, '專列駛入未連接斷頭軌！');
          this.removeTrain(tr);
          continue;
        }

        if (enterCell.stationId === tr.dest && tr.visitedVia) {
          tr.gx = nx;
          tr.gz = nz;
          tr.inDir = nextIn;
          tr.outDir = OPP[nextIn];
          tr.t = 0.0;
          tr.segLength = CELL;
          this.positionTrainCars(tr);
          continue;
        }

        const nextOut = this.network.getExitDir(enterCell, nextIn);
        if (nextOut === null) {
          const wp = gridToWorld(nx, nz);
          if (enterCell.stationId === tr.dest) {
            const dBonus = TRAIN_TYPES[tr.type].destBonus;
            this.money += dBonus;
            this.dispatched++;
            this.sound.playStationChime();
            this.spawnFloatingPopup(wp.x, 1.6, wp.z, `抵達終點 +$${dBonus}`, 'green');
            if (tr.missionId !== null) this.completeMission(tr.missionId);
          } else {
            this.money = Math.max(0, this.money - 50);
            this.totalCompleted++;
            this.spawnFloatingPopup(wp.x, 1.5, wp.z, '駛入盡頭線 -$50', 'danger');
            if (tr.missionId !== null) this.failMission(tr.missionId, '專列誤入盡頭線！');
          }
          this.removeTrain(tr);
          continue;
        }

        tr.gx = nx;
        tr.gz = nz;
        tr.inDir = nextIn;
        tr.outDir = nextOut;
        tr.t -= 1.0;
        tr.segLength = OPP[nextIn] === nextOut ? CELL : CELL * 0.82;
      }

      this.positionTrainCars(tr);
    }

    // 5. Collision Detection
    for (let i = 0; i < this.trains.length; i++) {
      const a = this.trains[i];
      if (a.state === 'CRASHED' || a.state === 'FINISHED') continue;
      for (let j = i + 1; j < this.trains.length; j++) {
        const b = this.trains[j];
        if (b.state === 'CRASHED' || b.state === 'FINISHED') continue;
        let collided = false;
        for (const ca of a.cars) {
          for (const cb of b.cars) {
            if (Math.hypot(ca.position.x - cb.position.x, ca.position.z - cb.position.z) < 1.38) {
              collided = true;
              break;
            }
          }
          if (collided) break;
        }
        if (collided) {
          a.state = 'CRASHED';
          a.stopTimer = 1.6;
          b.state = 'CRASHED';
          b.stopTimer = 1.6;
          const cx = (a.cars[0].position.x + b.cars[0].position.x) * 0.5;
          const cz = (a.cars[0].position.z + b.cars[0].position.z) * 0.5;
          this.spawnCrashSparks(cx, cz);
          this.sound.playCrashSound();
          this.money = Math.max(0, this.money - 800);
          this.totalCompleted += 2;
          this.spawnFloatingPopup(cx, 2.2, cz, '列車碰撞 -$800!', 'danger');
          this.callbacks.onAlert('緊急事故！兩列火車發生碰撞，賠償損失 -$800！', 'danger');
          if (a.missionId !== null) this.failMission(a.missionId, '專列發生碰撞事故！');
          if (b.missionId !== null) this.failMission(b.missionId, '專列發生碰撞事故！');
        }
      }
    }

    // 6. Track Clack Sound
    const avgSpeed = movingCount > 0 ? speedSum / movingCount : 0;
    this.sound.updateTrackClack(rawDt, movingCount, avgSpeed, this.speedMult);

    // 7. Particles & Fault Ring Pulse
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= rawDt;
      p.vy -= 14 * rawDt;
      p.mesh.position.x += p.vx * rawDt;
      p.mesh.position.y = Math.max(0.05, p.mesh.position.y + p.vy * rawDt);
      p.mesh.position.z += p.vz * rawDt;
      p.mesh.scale.setScalar(Math.max(0.01, p.life));
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
      }
    }

    const pulse = 0.85 + Math.sin(performance.now() * 0.01) * 0.25;
    for (let x = 0; x < GRID_SIZE; x++) {
      for (let z = 0; z < GRID_SIZE; z++) {
        const ring = this.network.grid[x][z].faultRing;
        if (ring) ring.scale.setScalar(pulse);
      }
    }
  }

  // =========================================================================
  // 3D OVERLAY LABELS & HUD SNAPSHOT
  // =========================================================================
  private projectToScreen(wx: number, wy: number, wz: number): { x: number; y: number } | null {
    _projVec.set(wx, wy, wz).project(this.camera);
    if (_projVec.z > 1) return null;
    const w = this.mountEl.clientWidth || window.innerWidth;
    const h = this.mountEl.clientHeight || window.innerHeight;
    return {
      x: (_projVec.x * 0.5 + 0.5) * w,
      y: (-_projVec.y * 0.5 + 0.5) * h,
    };
  }

  private updateProjectedOverlays(rawDt: number): void {
    (Object.values(this.network.stations) as Array<typeof this.network.stations.CENTRAL>).forEach(
      (st) => {
        const el = this.stationBadges[st.id];
        if (!el) return;
        const conn = this.network.isStationConnectedToCentral(st.id);
        el.classList.toggle('disconnected', !conn);
        if (st.id === 'HARBOR') {
          const small = el.querySelector('small');
          if (small) {
            small.textContent = conn ? '跨海接駁 (已連線)' : '未連線 · 拖曳軌道連接';
          }
        }
        const scr = this.projectToScreen(
          st.labelPos.x,
          st.id === 'CENTRAL' ? 5.6 : 3.1,
          st.labelPos.z
        );
        if (scr) {
          el.style.display = 'block';
          el.style.left = `${scr.x}px`;
          el.style.top = `${scr.y}px`;
        } else {
          el.style.display = 'none';
        }
      }
    );

    for (const tr of this.trains) {
      if (!tr.labelEl) continue;
      const head = tr.cars[0];
      const scr = this.projectToScreen(head.position.x, 1.9, head.position.z);
      if (scr && tr.state !== 'FINISHED') {
        tr.labelEl.style.display = 'block';
        tr.labelEl.style.left = `${scr.x}px`;
        tr.labelEl.style.top = `${scr.y}px`;
        const destName =
          tr.type === 'MAINT' ? '故障點搶修' : this.network.stations[tr.dest].name;
        const m =
          tr.missionId !== null ? this.missions.find((x) => x.id === tr.missionId) : null;
        if (m) {
          const pct = Math.max(0, Math.min(100, (m.timer / m.maxTime) * 100));
          const warn = tr.hadRedStop ? ' · 延誤' : '';
          const rolePrefix =
            tr.type === 'VIP' ? 'VIP' : tr.type === 'MEDICAL' ? '急救' : '工程';
          tr.labelEl.textContent = '';
          const line = document.createElement('div');
          line.textContent = `${rolePrefix} → ${destName} (${m.timer.toFixed(1)}s)${warn}`;
          const bar = document.createElement('div');
          bar.className = 'train-timer-bar';
          const fill = document.createElement('div');
          fill.className = 'train-timer-fill';
          fill.style.width = `${pct}%`;
          bar.appendChild(fill);
          tr.labelEl.appendChild(line);
          tr.labelEl.appendChild(bar);
        } else {
          const viaStr = !tr.visitedVia && tr.via ? '中央 → ' : '';
          tr.labelEl.textContent = `${tr.name.split(' ')[0]} → ${viaStr}${destName}`;
        }
      } else {
        tr.labelEl.style.display = 'none';
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= rawDt;
      const scr = this.projectToScreen(pop.pos.x, pop.pos.y, pop.pos.z);
      if (scr) {
        pop.el.style.left = `${scr.x}px`;
        pop.el.style.top = `${scr.y}px`;
      }
      if (pop.life <= 0) {
        if (pop.el.parentNode) pop.el.parentNode.removeChild(pop.el);
        this.popups.splice(i, 1);
      }
    }

    this.uiSyncTimer += rawDt;
    if (this.uiSyncTimer >= 0.16) {
      this.uiSyncTimer = 0;
      this.emitHudSnapshot();
    }
  }

  private emitHudSnapshot(): void {
    const punctuality =
      this.totalCompleted > 0 ? Math.round((this.onTimeCount / this.totalCompleted) * 100) : 100;
    this.callbacks.onHudSync({
      money: this.money,
      punctuality,
      dispatched: this.dispatched,
      nextContractSec: Math.max(1, Math.ceil(this.vipOfferTimer)),
      weather: this.weather,
      missions: this.missions.map((m) => ({
        id: m.id,
        kind: m.kind,
        title: m.title,
        desc: m.desc,
        timer: m.timer,
        maxTime: m.maxTime,
        reward: m.reward,
        failedNoStop: m.failedNoStop,
      })),
      trains: this.trains.map((tr) => ({
        id: tr.id,
        type: tr.type,
        name: tr.name,
        destLabel:
          tr.type === 'MAINT' && tr.targetCell
            ? `(${tr.targetCell.gx},${tr.targetCell.gz})`
            : this.network.stations[tr.dest].name,
        state: tr.state,
        speed: tr.speed,
      })),
    });
  }

  // =========================================================================
  // POINTER & RAYCAST INTERACTION
  // =========================================================================
  private updatePointerNDC(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private getHoveredGridCell(e: PointerEvent): GridCoord | null {
    this.updatePointerNDC(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.raycaster.ray.intersectPlane(this.groundPlane, _hitPt)) {
      return worldToGrid(_hitPt.x, _hitPt.z);
    }
    return null;
  }

  private tryBuildLink(c1: GridCoord, c2: GridCoord, prevCell: GridCoord | null): void {
    if (Math.abs(c1.gx - c2.gx) + Math.abs(c1.gz - c2.gz) !== 1) return;
    const cell1 = this.network.getCell(c1.gx, c1.gz);
    const cell2 = this.network.getCell(c2.gx, c2.gz);
    if (!cell1 || !cell2) return;

    const dir1to2 = [0, 1, 2, 3].find((d) => DX[d] === c2.gx - c1.gx && DZ[d] === c2.gz - c1.gz);
    if (dir1to2 === undefined || cell1.connections.includes(dir1to2)) return;

    if (cell1.connections.length >= 4 || cell2.connections.length >= 4) {
      this.callbacks.onAlert('單格最多支援 4 向交叉軌道！', 'danger');
      return;
    }

    const cost = 60;
    if (this.money < cost) {
      this.callbacks.onAlert('鐵路局資金不足 ($60)！等待列車進站結算吧。', 'danger');
      return;
    }

    if (prevCell) {
      const pDir = [0, 1, 2, 3].find(
        (d) => DX[d] === prevCell.gx - c1.gx && DZ[d] === prevCell.gz - c1.gz
      );
      if (pDir !== undefined && cell1.connections.length === 2) {
        this.network.updateSwitchMetadata(cell1);
      }
    }

    const harborWasConnected = this.network.isStationConnectedToCentral('HARBOR');
    if (this.network.linkCells(c1.gx, c1.gz, c2.gx, c2.gz, false, null)) {
      this.money -= cost;
      this.sound.playBuildSound();
      this.trackRenderer.rebuildCellMesh(c1.gx, c1.gz);
      this.trackRenderer.rebuildCellMesh(c2.gx, c2.gz);
      if (!harborWasConnected && this.network.isStationConnectedToCentral('HARBOR')) {
        this.callbacks.onAlert(
          '港口站鐵路網已連通！跨海特快與貨運班次全面解鎖！',
          'success'
        );
        this.sound.playStationChime();
      }
      this.emitHudSnapshot();
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.sound.unlock();
    this.pointerDownPos = { x: e.clientX, y: e.clientY };

    if (this.tool === 'BUILD' && e.button === 0) {
      const cellPos = this.getHoveredGridCell(e);
      if (cellPos) {
        this.isDraggingBuild = true;
        this.didDragAcrossCells = false;
        this.lastBuildCell = cellPos;
        this.prevBuildCell = null;
      }
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const now = performance.now();
    if (!this.isDraggingBuild && now - this.lastHoverRaycast < 35) return;
    this.lastHoverRaycast = now;

    const cellPos = this.getHoveredGridCell(e);
    const cursorMat = this.gridCursor.material as THREE.MeshBasicMaterial;
    if (cellPos) {
      const wp = gridToWorld(cellPos.gx, cellPos.gz);
      this.gridCursor.position.set(wp.x, 0.06, wp.z);
      this.gridCursor.visible = true;
      if (this.tool === 'BUILD') cursorMat.color.setHex(0x00e676);
      else if (this.tool === 'DEMOLISH') cursorMat.color.setHex(0xff3d57);
      else if (this.tool === 'SIGNAL') cursorMat.color.setHex(0xffb300);
      else cursorMat.color.setHex(0x40c4ff);
    } else {
      this.gridCursor.visible = false;
    }

    if (this.isDraggingBuild && this.tool === 'BUILD' && cellPos && this.lastBuildCell) {
      if (cellPos.gx !== this.lastBuildCell.gx || cellPos.gz !== this.lastBuildCell.gz) {
        this.didDragAcrossCells = true;
        let cx = this.lastBuildCell.gx;
        let cz = this.lastBuildCell.gz;
        while (cx !== cellPos.gx || cz !== cellPos.gz) {
          const stepX = cx !== cellPos.gx ? Math.sign(cellPos.gx - cx) : 0;
          const stepZ = stepX === 0 && cz !== cellPos.gz ? Math.sign(cellPos.gz - cz) : 0;
          const next = { gx: cx + stepX, gz: cz + stepZ };
          this.tryBuildLink({ gx: cx, gz: cz }, next, this.prevBuildCell);
          this.prevBuildCell = { gx: cx, gz: cz };
          cx = next.gx;
          cz = next.gz;
        }
        this.lastBuildCell = cellPos;
      }
    }

    if (this.tool === 'DISPATCH' && !this.isDraggingBuild) {
      this.updatePointerNDC(e);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.trackRenderer.railSystemGroup.children, true);
      const hasInteractive = hits.some((h) => h.object.userData?.interactType);
      this.renderer.domElement.style.cursor = hasInteractive ? 'pointer' : 'grab';
    } else {
      this.renderer.domElement.style.cursor = 'crosshair';
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const draggedCells = this.didDragAcrossCells;
    this.isDraggingBuild = false;
    this.didDragAcrossCells = false;
    this.lastBuildCell = null;
    this.prevBuildCell = null;

    if (e.button !== 0) return;
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (dist > 7) return;

    this.updatePointerNDC(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.tool === 'DISPATCH') {
      const hits = this.raycaster.intersectObjects(this.trackRenderer.railSystemGroup.children, true);
      for (const h of hits) {
        const ud = h.object.userData as { interactType?: string; gx?: number; gz?: number };
        if (ud?.interactType === 'SIGNAL' && ud.gx !== undefined && ud.gz !== undefined) {
          const cell = this.network.getCell(ud.gx, ud.gz);
          if (cell) this.setSignalState(cell, !cell.signalGreen, true);
          return;
        }
        if (ud?.interactType === 'SWITCH' && ud.gx !== undefined && ud.gz !== undefined) {
          const cell = this.network.getCell(ud.gx, ud.gz);
          this.toggleSwitch(cell, true);
          return;
        }
      }
      const cp = this.getHoveredGridCell(e);
      if (cp) {
        const cell = this.network.getCell(cp.gx, cp.gz);
        if (cell?.hasSignal) this.setSignalState(cell, !cell.signalGreen, true);
        else if (cell && cell.connections.length === 3) this.toggleSwitch(cell, true);
      }
    } else if (this.tool === 'BUILD' && !draggedCells) {
      const cp = this.getHoveredGridCell(e);
      if (cp) {
        const cell = this.network.getCell(cp.gx, cp.gz);
        if (cell && cell.connections.length === 0) {
          // Prefer connecting to an adjacent stub/buffer-stop first, then any track
          let targetNeighbor: RailCell | null = null;
          for (let d = 0; d < 4; d++) {
            const nc = this.network.getCell(cp.gx + DX[d], cp.gz + DZ[d]);
            if (nc && nc.connections.length === 1) {
              targetNeighbor = nc;
              break;
            }
            if (nc && nc.connections.length > 0 && !targetNeighbor) {
              targetNeighbor = nc;
            }
          }
          if (targetNeighbor) {
            this.tryBuildLink({ gx: targetNeighbor.gx, gz: targetNeighbor.gz }, cp, null);
          }
        } else if (cell && cell.connections.length === 1) {
          this.callbacks.onAlert(
            '此為軌道端點車阻！按住左鍵從此格向旁邊空地拖曳（或直接點擊旁邊空地），即可延伸軌道移除車阻。',
            'info'
          );
        }
      }
    } else if (this.tool === 'SIGNAL') {
      const cp = this.getHoveredGridCell(e);
      if (!cp) return;
      const cell = this.network.getCell(cp.gx, cp.gz);
      if (!cell || cell.connections.length < 2) {
        this.callbacks.onAlert('請先在該格鋪設軌道後再增設號誌燈！', 'danger');
        return;
      }
      if (cell.hasSignal) {
        this.setSignalState(cell, !cell.signalGreen, true);
        return;
      }
      if (this.money < 120) {
        this.callbacks.onAlert('資金不足 ($120)！', 'danger');
        return;
      }
      this.money -= 120;
      cell.hasSignal = true;
      cell.signalGreen = true;
      this.trackRenderer.rebuildCellMesh(cp.gx, cp.gz);
      this.sound.playSwitchSound();
      this.emitHudSnapshot();
    } else if (this.tool === 'DEMOLISH') {
      const cp = this.getHoveredGridCell(e);
      if (!cp) return;
      const cell = this.network.getCell(cp.gx, cp.gz);
      if (!cell) return;
      if (cell.protected) {
        if (cell.connections.length === 1) {
          this.callbacks.onAlert(
            '此為車站月台端點車阻！若要開通，請切換至「鋪設軌道」從此格向外拖曳連接其他軌道。',
            'info'
          );
        } else {
          this.callbacks.onAlert('車站與主幹線核心軌道受保護，無法拆除！', 'danger');
        }
        return;
      }
      if (cell.hasSignal) {
        cell.hasSignal = false;
        this.money += 60;
        this.trackRenderer.rebuildCellMesh(cp.gx, cp.gz);
        this.sound.playBuildSound();
        this.emitHudSnapshot();
        return;
      }
      if (cell.connections.length > 0) {
        const dirs = [...cell.connections];
        dirs.forEach((d) => {
          const nc = this.network.getCell(cp.gx + DX[d], cp.gz + DZ[d]);
          if (nc) {
            nc.connections = nc.connections.filter((x) => x !== OPP[d]);
            this.network.updateSwitchMetadata(nc);
            this.trackRenderer.rebuildCellMesh(nc.gx, nc.gz);
          }
        });
        cell.connections = [];
        this.network.updateSwitchMetadata(cell);
        this.trackRenderer.rebuildCellMesh(cp.gx, cp.gz);
        this.money += 30;
        this.sound.playBuildSound();
        this.emitHudSnapshot();
      }
    }
  };

  private onResize = (): void => {
    const w = this.mountEl.clientWidth || window.innerWidth;
    const h = this.mountEl.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onContextLostChange(true);
  };

  private onContextRestored = (): void => {
    this.callbacks.onContextLostChange(false);
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('webglcontextlost', this.onContextLost);
    dom.addEventListener('webglcontextrestored', this.onContextRestored);
    window.addEventListener('resize', this.onResize);
  }

  // =========================================================================
  // RENDER LOOP (GPU rAF vs Software WebGL afterDraw)
  // =========================================================================
  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext();
    if (
      typeof WebGL2RenderingContext !== 'undefined' &&
      gl instanceof WebGL2RenderingContext &&
      typeof gl.fenceSync === 'function'
    ) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this.controls.update();
    this.weatherSystem.update(rawDt);
    this.updateSimulation(rawDt);
    this.updateProjectedOverlays(rawDt);
    this.renderer.render(this.scene, this.camera);

    this.scheduleNextFrame();
  };

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('webglcontextlost', this.onContextLost);
    dom.removeEventListener('webglcontextrestored', this.onContextRestored);
    window.removeEventListener('resize', this.onResize);

    this.sound.dispose();
    this.weatherSystem.dispose();
    this.controls.dispose();
    this.glowTex.dispose();
    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });
    this.renderer.dispose();
    if (dom.parentNode) dom.parentNode.removeChild(dom);
    this.labelsEl.textContent = '';
  }
}
