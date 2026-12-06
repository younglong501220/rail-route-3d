import type {
  GridCoord,
  RailCell,
  RailLayoutExport,
  SerializedCell,
  StationDef,
  StationId,
} from './types';

export const GRID_SIZE = 16;
export const CELL = 4.0;

// Directions: 0: N(0,-1), 1: E(1,0), 2: S(0,1), 3: W(-1,0)
export const DX = [0, 1, 0, -1] as const;
export const DZ = [-1, 0, 1, 0] as const;
export const OPP = [2, 3, 0, 1] as const;

export function gridToWorld(gx: number, gz: number): { x: number; z: number } {
  return {
    x: (gx - (GRID_SIZE - 1) / 2) * CELL,
    z: (gz - (GRID_SIZE - 1) / 2) * CELL,
  };
}

export function worldToGrid(wx: number, wz: number): GridCoord | null {
  const gx = Math.round(wx / CELL + (GRID_SIZE - 1) / 2);
  const gz = Math.round(wz / CELL + (GRID_SIZE - 1) / 2);
  if (gx < 0 || gx >= GRID_SIZE || gz < 0 || gz >= GRID_SIZE) return null;
  return { gx, gz };
}

export function inBounds(gx: number, gz: number): boolean {
  return gx >= 0 && gx < GRID_SIZE && gz >= 0 && gz < GRID_SIZE;
}

export function createStations(): Record<StationId, StationDef> {
  const centralCells: GridCoord[] = [];
  for (let x = 7; x <= 10; x++) {
    for (let z = 6; z <= 9; z++) {
      centralCells.push({ gx: x, gz: z });
    }
  }
  return {
    CENTRAL: {
      id: 'CENTRAL',
      name: '歐洲中央車站',
      sub: '4 軌樞紐月台',
      cells: centralCells,
      labelPos: gridToWorld(8.5, 5.2),
    },
    NORTH: {
      id: 'NORTH',
      name: '北城站',
      sub: '北區幹線',
      cells: [{ gx: 2, gz: 1 }],
      labelPos: gridToWorld(2, 0.4),
    },
    INDUSTRIAL: {
      id: 'INDUSTRIAL',
      name: '工業區站',
      sub: '重工貨運',
      cells: [{ gx: 14, gz: 13 }],
      labelPos: gridToWorld(14, 13.7),
    },
    HARBOR: {
      id: 'HARBOR',
      name: '港口站',
      sub: '跨海接駁 (建軌連接)',
      cells: [{ gx: 1, gz: 13 }],
      labelPos: gridToWorld(1.5, 13.8),
    },
  };
}

export class RailNetwork {
  readonly grid: RailCell[][] = [];
  readonly stations: Record<StationId, StationDef> = createStations();

  constructor() {
    for (let x = 0; x < GRID_SIZE; x++) {
      this.grid[x] = [];
      for (let z = 0; z < GRID_SIZE; z++) {
        this.grid[x][z] = {
          gx: x,
          gz: z,
          connections: [],
          stem: null,
          branches: [],
          switchState: 0,
          hasSignal: false,
          signalGreen: true,
          stationId: null,
          isCentralMid: false,
          protected: false,
          hasFault: false,
          meshGroup: null,
          signalHeadMat: null,
          signalLight: null,
          signalSprite: null,
          switchArrow: null,
          faultRing: null,
        };
      }
    }
    this.initStarterGrid();
  }

  getCell(gx: number, gz: number): RailCell | null {
    if (!inBounds(gx, gz)) return null;
    return this.grid[gx][gz];
  }

  updateSwitchMetadata(cell: RailCell, preferredStem: number | null = null): void {
    const c = cell.connections;
    if (c.length !== 3) {
      cell.stem = null;
      cell.branches = [];
      cell.switchState = 0;
      return;
    }
    let oppPair: [number, number] | null = null;
    for (let i = 0; i < c.length; i++) {
      for (let j = i + 1; j < c.length; j++) {
        if (OPP[c[i]] === c[j]) {
          oppPair = [c[i], c[j]];
        }
      }
    }
    let stem = preferredStem;
    if (stem === null || !c.includes(stem)) {
      stem = oppPair ? oppPair[0] : c[0];
    }
    cell.stem = stem;
    cell.branches = c.filter((d) => d !== stem);
    cell.switchState = cell.switchState % 2;
  }

  linkCells(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    protectedFlag = false,
    preferredStemOnTarget: number | null = null
  ): boolean {
    const dx = x2 - x1;
    const dz = z2 - z1;
    if (Math.abs(dx) + Math.abs(dz) !== 1) return false;
    const c1 = this.getCell(x1, z1);
    const c2 = this.getCell(x2, z2);
    if (!c1 || !c2) return false;

    let d1to2 = -1;
    for (let d = 0; d < 4; d++) {
      if (DX[d] === dx && DZ[d] === dz) d1to2 = d;
    }
    if (d1to2 === -1) return false;
    const d2to1 = OPP[d1to2];

    let changed = false;
    if (!c1.connections.includes(d1to2)) {
      c1.connections.push(d1to2);
      changed = true;
    }
    if (!c2.connections.includes(d2to1)) {
      c2.connections.push(d2to1);
      changed = true;
    }
    if (protectedFlag) {
      c1.protected = true;
      c2.protected = true;
    }
    this.updateSwitchMetadata(c1);
    this.updateSwitchMetadata(c2, preferredStemOnTarget);
    return changed;
  }

  linkPath(points: Array<[number, number]>, protectedFlag = false): void {
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, z1] = points[i];
      const [x2, z2] = points[i + 1];
      const sx = x2 - x1;
      const sz = z2 - z1;
      const stepX = sx === 0 ? 0 : Math.sign(sx);
      const stepZ = sz === 0 ? 0 : Math.sign(sz);
      let cx = x1;
      let cz = z1;
      while (cx !== x2 || cz !== z2) {
        const nx = cx + stepX;
        const nz = cz + stepZ;
        this.linkCells(cx, cz, nx, nz, protectedFlag);
        cx = nx;
        cz = nz;
      }
    }
  }

  getExitDir(cell: RailCell, inDir: number): number | null {
    const conns = cell.connections;
    if (conns.length <= 1) return null;
    if (conns.length === 2) {
      return conns[0] === inDir ? conns[1] : conns[0];
    }
    if (conns.length === 3) {
      if (inDir === cell.stem) {
        return cell.branches[cell.switchState];
      }
      return cell.stem;
    }
    if (conns.length === 4) {
      return OPP[inDir];
    }
    return null;
  }

  private initStarterGrid(): void {
    this.stations.NORTH.cells.forEach(({ gx, gz }) => {
      this.grid[gx][gz].stationId = 'NORTH';
      this.grid[gx][gz].protected = true;
    });
    this.stations.INDUSTRIAL.cells.forEach(({ gx, gz }) => {
      this.grid[gx][gz].stationId = 'INDUSTRIAL';
      this.grid[gx][gz].protected = true;
    });
    this.stations.HARBOR.cells.forEach(({ gx, gz }) => {
      this.grid[gx][gz].stationId = 'HARBOR';
      this.grid[gx][gz].protected = true;
    });
    for (let x = 7; x <= 10; x++) {
      for (let z = 6; z <= 9; z++) {
        this.grid[x][z].stationId = 'CENTRAL';
        this.grid[x][z].protected = true;
        if (x === 8 || x === 9) this.grid[x][z].isCentralMid = true;
      }
    }

    this.linkPath(
      [
        [2, 1],
        [2, 6],
        [14, 6],
        [14, 13],
      ],
      true
    );

    this.linkPath(
      [
        [5, 6],
        [5, 7],
        [13, 7],
        [13, 6],
      ],
      true
    );
    this.updateSwitchMetadata(this.grid[5][6], 3);
    this.updateSwitchMetadata(this.grid[13][6], 1);

    this.linkPath(
      [
        [7, 8],
        [10, 8],
      ],
      true
    );
    this.linkPath(
      [
        [7, 9],
        [10, 9],
      ],
      true
    );

    this.linkPath(
      [
        [1, 13],
        [3, 13],
      ],
      true
    );

    const starterSignals: Array<[number, number]> = [
      [4, 6],
      [6, 6],
      [6, 7],
      [11, 6],
      [11, 7],
      [14, 7],
    ];
    starterSignals.forEach(([sx, sz]) => {
      this.grid[sx][sz].hasSignal = true;
      this.grid[sx][sz].signalGreen = true;
    });
  }

  exportLayoutToJson(): string {
    const cells: SerializedCell[] = [];
    for (let x = 0; x < GRID_SIZE; x++) {
      for (let z = 0; z < GRID_SIZE; z++) {
        const c = this.grid[x][z];
        if (
          c.connections.length === 0 &&
          !c.hasSignal &&
          !c.stationId &&
          !c.protected &&
          !c.hasFault
        ) {
          continue;
        }
        cells.push({
          gx: c.gx,
          gz: c.gz,
          connections: [...c.connections],
          stem: c.stem,
          branches: [...c.branches],
          switchState: c.switchState,
          hasSignal: c.hasSignal,
          signalGreen: c.signalGreen,
          stationId: c.stationId,
          isCentralMid: c.isCentralMid,
          protected: c.protected,
          hasFault: c.hasFault,
        });
      }
    }
    const payload: RailLayoutExport = {
      version: 1,
      gridSize: GRID_SIZE,
      exportedAt: new Date().toISOString(),
      cells,
    };
    return JSON.stringify(payload, null, 2);
  }

  importLayoutFromJson(jsonStr: string): { ok: boolean; error?: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      return { ok: false, error: 'JSON 格式無效，無法解析佈局檔案。' };
    }

    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: '佈局檔案結構不正確。' };
    }

    const data = parsed as Partial<RailLayoutExport>;
    if (data.gridSize !== GRID_SIZE || !Array.isArray(data.cells)) {
      return { ok: false, error: `佈局網格尺寸不相容（需為 ${GRID_SIZE}×${GRID_SIZE}）。` };
    }

    const validStationIds = new Set<StationId>(['CENTRAL', 'NORTH', 'INDUSTRIAL', 'HARBOR']);
    const validated: SerializedCell[] = [];

    for (const raw of data.cells) {
      if (!raw || typeof raw !== 'object') {
        return { ok: false, error: '佈局中包含無效的格子資料。' };
      }
      const { gx, gz, connections } = raw;
      if (
        typeof gx !== 'number' ||
        typeof gz !== 'number' ||
        !inBounds(gx, gz) ||
        !Array.isArray(connections)
      ) {
        return { ok: false, error: '佈局座標或連接資料超出範圍。' };
      }
      const cleanConns = Array.from(
        new Set(connections.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 3))
      );
      const stId =
        raw.stationId && validStationIds.has(raw.stationId) ? raw.stationId : null;

      validated.push({
        gx,
        gz,
        connections: cleanConns,
        stem: typeof raw.stem === 'number' && cleanConns.includes(raw.stem) ? raw.stem : null,
        branches: Array.isArray(raw.branches)
          ? raw.branches.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 3)
          : [],
        switchState: typeof raw.switchState === 'number' ? raw.switchState % 2 : 0,
        hasSignal: Boolean(raw.hasSignal),
        signalGreen: raw.signalGreen !== undefined ? Boolean(raw.signalGreen) : true,
        stationId: stId,
        isCentralMid: Boolean(raw.isCentralMid),
        protected: Boolean(raw.protected),
        hasFault: Boolean(raw.hasFault),
      });
    }

    // Reset all grid cells first
    for (let x = 0; x < GRID_SIZE; x++) {
      for (let z = 0; z < GRID_SIZE; z++) {
        const c = this.grid[x][z];
        c.connections = [];
        c.stem = null;
        c.branches = [];
        c.switchState = 0;
        c.hasSignal = false;
        c.signalGreen = true;
        c.stationId = null;
        c.isCentralMid = false;
        c.protected = false;
        c.hasFault = false;
      }
    }

    // Ensure core station tags stay intact
    this.stations.NORTH.cells.forEach(({ gx, gz }) => {
      this.grid[gx][gz].stationId = 'NORTH';
      this.grid[gx][gz].protected = true;
    });
    this.stations.INDUSTRIAL.cells.forEach(({ gx, gz }) => {
      this.grid[gx][gz].stationId = 'INDUSTRIAL';
      this.grid[gx][gz].protected = true;
    });
    this.stations.HARBOR.cells.forEach(({ gx, gz }) => {
      this.grid[gx][gz].stationId = 'HARBOR';
      this.grid[gx][gz].protected = true;
    });
    for (let x = 7; x <= 10; x++) {
      for (let z = 6; z <= 9; z++) {
        this.grid[x][z].stationId = 'CENTRAL';
        this.grid[x][z].protected = true;
        if (x === 8 || x === 9) this.grid[x][z].isCentralMid = true;
      }
    }

    // Apply loaded cells
    for (const item of validated) {
      const c = this.grid[item.gx][item.gz];
      c.connections = [...item.connections];
      c.switchState = item.switchState;
      c.hasSignal = item.hasSignal;
      c.signalGreen = item.signalGreen;
      c.protected = c.protected || item.protected;
      c.hasFault = item.hasFault;
      if (item.stationId && !c.stationId) c.stationId = item.stationId;
      if (item.isCentralMid) c.isCentralMid = true;
      this.updateSwitchMetadata(c, item.stem);
    }

    return { ok: true };
  }

  findPathToTarget(
    startGx: number,
    startGz: number,
    startOutDir: number,
    targetCheckFn: (cell: RailCell) => boolean,
    ignoreSwitchState = true
  ): number | false {
    const queue: Array<{ gx: number; gz: number; inDir: number; dist: number }> = [];
    const visited = new Set<string>();

    const nx = startGx + DX[startOutDir];
    const nz = startGz + DZ[startOutDir];
    const firstCell = this.getCell(nx, nz);
    if (!firstCell || !firstCell.connections.includes(OPP[startOutDir])) return false;

    queue.push({ gx: nx, gz: nz, inDir: OPP[startOutDir], dist: 1 });
    visited.add(`${nx},${nz},${OPP[startOutDir]}`);

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const cell = this.getCell(cur.gx, cur.gz);
      if (!cell) continue;
      if (targetCheckFn(cell)) return cur.dist;

      let exits: number[] = [];
      if (cell.connections.length === 2) {
        exits = [cell.connections[0] === cur.inDir ? cell.connections[1] : cell.connections[0]];
      } else if (cell.connections.length === 3 && cell.stem !== null) {
        if (cur.inDir === cell.stem) {
          exits = ignoreSwitchState ? [...cell.branches] : [cell.branches[cell.switchState]];
        } else {
          exits = [cell.stem];
        }
      } else if (cell.connections.length === 4) {
        exits = [OPP[cur.inDir]];
      }

      for (const outD of exits) {
        const tx = cur.gx + DX[outD];
        const tz = cur.gz + DZ[outD];
        const nextC = this.getCell(tx, tz);
        const nextIn = OPP[outD];
        if (nextC && nextC.connections.includes(nextIn)) {
          const key = `${tx},${tz},${nextIn}`;
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({ gx: tx, gz: tz, inDir: nextIn, dist: cur.dist + 1 });
          }
        }
      }
    }
    return false;
  }

  isStationConnectedToCentral(stationId: StationId): boolean {
    if (stationId === 'CENTRAL') return true;
    const st = this.stations[stationId];
    if (!st) return false;
    const c = st.cells[0];
    const cell = this.getCell(c.gx, c.gz);
    if (!cell || cell.connections.length === 0) return false;
    for (const dir of cell.connections) {
      if (this.findPathToTarget(c.gx, c.gz, dir, (tc) => tc.stationId === 'CENTRAL', true)) {
        return true;
      }
    }
    return false;
  }

  getConnectedOuterStations(): StationId[] {
    return (['NORTH', 'INDUSTRIAL', 'HARBOR'] as StationId[]).filter((id) =>
      this.isStationConnectedToCentral(id)
    );
  }
}

export function evalCellCurve(
  gx: number,
  gz: number,
  inDir: number,
  outDir: number,
  t: number
): { x: number; z: number; tx: number; tz: number } {
  const center = gridToWorld(gx, gz);
  const half = CELL * 0.5;
  const p0 = { x: center.x + DX[inDir] * half, z: center.z + DZ[inDir] * half };
  const p2 = { x: center.x + DX[outDir] * half, z: center.z + DZ[outDir] * half };
  const p1 = { x: center.x, z: center.z };

  const omt = 1 - t;
  const x = omt * omt * p0.x + 2 * omt * t * p1.x + t * t * p2.x;
  const z = omt * omt * p0.z + 2 * omt * t * p1.z + t * t * p2.z;
  const dx = 2 * omt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
  const dz = 2 * omt * (p1.z - p0.z) + 2 * t * (p2.z - p1.z);
  const len = Math.hypot(dx, dz) || 1;
  return { x, z, tx: dx / len, tz: dz / len };
}
