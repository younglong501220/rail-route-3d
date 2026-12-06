import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CELL, DX, DZ, evalCellCurve, GRID_SIZE, gridToWorld, OPP, RailNetwork } from './railGraph';

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export function createGlowTexture(maxAnisotropy = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export interface EnvironmentHandles {
  fog: THREE.FogExp2;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  skyMeshMat: THREE.MeshBasicMaterial;
  sunHaloMat: THREE.SpriteMaterial;
}

export function setupEnvironmentAndSky(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  glowTex: THREE.CanvasTexture
): EnvironmentHandles {
  // Mandatory studio environment map for metallic rails, glass vaults & train bodies
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  scene.environment = pmremGenerator.fromScene(roomEnv, 0.04).texture;
  roomEnv.dispose();
  pmremGenerator.dispose();

  const fog = new THREE.FogExp2(0xd87b45, 0.0082);
  scene.fog = fog;

  // Dusk Gradient Sky Dome
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 512;
  skyCanvas.height = 512;
  const ctx = skyCanvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#1f2347');
  grad.addColorStop(0.28, '#53355c');
  grad.addColorStop(0.46, '#b84f4c');
  grad.addColorStop(0.58, '#f08b3e');
  grad.addColorStop(0.68, '#ffd275');
  grad.addColorStop(1.0, '#4a3228');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const skyGeo = new THREE.SphereGeometry(180, 32, 24);
  const skyMeshMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false });
  scene.add(new THREE.Mesh(skyGeo, skyMeshMat));

  // Glowing Sunset Disc
  const sun = new THREE.Mesh(
    new THREE.CircleGeometry(14, 32),
    new THREE.MeshBasicMaterial({ color: 0xffdf8e, fog: false })
  );
  sun.position.set(-110, 26, -65);
  sun.lookAt(0, 0, 0);
  scene.add(sun);

  const sunHaloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xff9b42,
    transparent: true,
    opacity: 0.7,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const sunHalo = new THREE.Sprite(sunHaloMat);
  sunHalo.scale.set(62, 62, 1);
  sunHalo.position.copy(sun.position);
  scene.add(sunHalo);

  // Warm/Cool Lighting Rig (<= 3 shadow casters)
  const hemiLight = new THREE.HemisphereLight(0x9fb4e8, 0x4b3528, 0.85);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffb56b, 1.75);
  sunLight.position.set(-55, 28, -32);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 2048;
  sunLight.shadow.mapSize.height = 2048;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 150;
  const dCam = 48;
  sunLight.shadow.camera.left = -dCam;
  sunLight.shadow.camera.right = dCam;
  sunLight.shadow.camera.top = dCam;
  sunLight.shadow.camera.bottom = -dCam;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  const stationGlowLight = new THREE.PointLight(0xffb85c, 1.4, 24);
  stationGlowLight.position.set(6, 4.5, 2);
  scene.add(stationGlowLight);

  return { fog, sunLight, hemiLight, skyMeshMat, sunHaloMat };
}

export interface TerrainHandles {
  gridCursor: THREE.Mesh;
  outerGroundMat: THREE.MeshStandardMaterial;
  slabMat: THREE.MeshStandardMaterial;
}

export function createTerrainAndGrid(scene: THREE.Scene): TerrainHandles {
  const outerGroundMat = new THREE.MeshStandardMaterial({
    color: 0x3b4933,
    roughness: 0.95,
    metalness: 0.0,
  });
  const outerGround = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), outerGroundMat);
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.15;
  outerGround.receiveShadow = true;
  scene.add(outerGround);

  const slabMat = new THREE.MeshStandardMaterial({
    color: 0x4b5c42,
    roughness: 0.9,
    metalness: 0.0,
  });
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(GRID_SIZE * CELL + 1.2, 0.5, GRID_SIZE * CELL + 1.2),
    slabMat
  );
  slab.position.set(0, -0.25, 0);
  slab.receiveShadow = true;
  scene.add(slab);

  const gridHelper = new THREE.GridHelper(GRID_SIZE * CELL, GRID_SIZE, 0x809c72, 0x5c7252);
  gridHelper.position.y = 0.02;
  const gridMat = gridHelper.material as THREE.Material;
  gridMat.opacity = 0.34;
  gridMat.transparent = true;
  gridMat.polygonOffset = true;
  gridMat.polygonOffsetFactor = -1;
  gridMat.polygonOffsetUnits = -1;
  scene.add(gridHelper);

  // Harbor Water Basin (South-West Corner)
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(28, 22),
    new THREE.MeshStandardMaterial({
      color: 0x1c3d52,
      roughness: 0.16,
      metalness: 0.6,
    })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(-28, -0.05, 34);
  water.receiveShadow = true;
  scene.add(water);

  // Hover Grid Cursor
  const cursorMat = new THREE.MeshBasicMaterial({
    color: 0x00e676,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const gridCursor = new THREE.Mesh(
    new THREE.PlaneGeometry(CELL * 0.92, CELL * 0.92),
    cursorMat
  );
  gridCursor.rotation.x = -Math.PI / 2;
  gridCursor.position.y = 0.06;
  gridCursor.visible = false;
  scene.add(gridCursor);
  return { gridCursor, outerGroundMat, slabMat };
}

export function createCentralStation(scene: THREE.Scene, isSoftwareGl: boolean): void {
  const group = new THREE.Group();
  const minP = gridToWorld(7, 6);
  const maxP = gridToWorld(10, 9);
  const cx = (minP.x + maxP.x) / 2;
  const cz = (minP.z + maxP.z) / 2;
  const lengthX = 4 * CELL + 0.6;

  const platMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.85, metalness: 0.05 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.4, metalness: 0.6 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd180 });

  for (let pz = 5.5; pz <= 9.5; pz += 1.0) {
    const wp = gridToWorld(8.5, pz);
    const pWidth = pz === 5.5 || pz === 9.5 ? 1.5 : 1.7;
    const pMesh = new THREE.Mesh(new THREE.BoxGeometry(lengthX, 0.36, pWidth), platMat);
    pMesh.position.set(wp.x, 0.18, wp.z);
    pMesh.receiveShadow = true;
    pMesh.castShadow = true;
    group.add(pMesh);

    for (let lx = -5.5; lx <= 5.5; lx += 5.5) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.5, 8), poleMat);
      pole.position.set(wp.x + lx, 1.0, wp.z);
      group.add(pole);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), bulbMat);
      bulb.position.set(wp.x + lx, 1.8, wp.z);
      group.add(bulb);
    }
  }

  // Two Grand Glass Barrel-Vault Roofs (depthWrite: false + renderOrder for crisp interior trains)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xbfe2ff,
    transparent: true,
    opacity: isSoftwareGl ? 0.32 : 0.36,
    roughness: 0.12,
    metalness: 0.15,
    clearcoat: 1.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2a343d, metalness: 0.72, roughness: 0.35 });

  [-4.0, 4.0].forEach((zOff) => {
    const vaultRadius = 4.1;
    const vaultGeo = new THREE.CylinderGeometry(
      vaultRadius,
      vaultRadius,
      lengthX,
      24,
      1,
      true,
      -Math.PI / 2,
      Math.PI
    );
    const vault = new THREE.Mesh(vaultGeo, glassMat);
    vault.rotation.set(0, 0, Math.PI / 2);
    vault.position.set(cx, 1.8, cz + zOff);
    vault.renderOrder = 8;
    group.add(vault);

    for (let rx = -lengthX / 2; rx <= lengthX / 2 + 0.1; rx += lengthX / 4) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(vaultRadius + 0.04, 0.14, 8, 24, Math.PI),
        steelMat
      );
      rib.rotation.y = Math.PI / 2;
      rib.position.set(cx + rx, 1.8, cz + zOff);
      rib.castShadow = true;
      group.add(rib);

      [-vaultRadius, vaultRadius].forEach((czSide) => {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.85, 0.22), steelMat);
        col.position.set(cx + rx, 0.92, cz + zOff + czSide);
        col.castShadow = true;
        group.add(col);
      });
    }
  });

  // Classical European Sandstone Headhouse
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xc9b194, roughness: 0.8, metalness: 0.0 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3b4d59, roughness: 0.55, metalness: 0.25 });
  const hallPos = gridToWorld(8.5, 4.7);

  const hall = new THREE.Mesh(new THREE.BoxGeometry(14.5, 3.6, 2.4), stoneMat);
  hall.position.set(hallPos.x, 1.8, hallPos.z);
  hall.castShadow = true;
  hall.receiveShadow = true;
  group.add(hall);

  const mansard = new THREE.Mesh(new THREE.BoxGeometry(15.0, 1.1, 2.7), roofMat);
  mansard.position.set(hallPos.x, 4.1, hallPos.z);
  mansard.castShadow = true;
  group.add(mansard);

  const clockBase = new THREE.Mesh(new THREE.BoxGeometry(3.2, 5.8, 2.8), stoneMat);
  clockBase.position.set(hallPos.x, 2.9, hallPos.z);
  clockBase.castShadow = true;
  group.add(clockBase);

  const clockFaceMat = new THREE.MeshBasicMaterial({ color: 0xffe4a0 });
  const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.72, 20), clockFaceMat);
  clockFace.position.set(hallPos.x, 4.5, hallPos.z - 1.42);
  clockFace.rotation.y = Math.PI;
  group.add(clockFace);

  const clockFaceFront = new THREE.Mesh(new THREE.CircleGeometry(0.72, 20), clockFaceMat);
  clockFaceFront.position.set(hallPos.x, 4.5, hallPos.z + 1.42);
  group.add(clockFaceFront);

  scene.add(group);
}

export function createLandmarks(scene: THREE.Scene): void {
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xbda88e, roughness: 0.82 });
  const darkRoof = new THREE.MeshStandardMaterial({ color: 0x32404a, roughness: 0.52, metalness: 0.2 });
  const brickMat = new THREE.MeshStandardMaterial({ color: 0x9c5543, roughness: 0.84 });

  // 1. North City Station (2,1)
  const nPos = gridToWorld(2, 0.25);
  const northGroup = new THREE.Group();
  northGroup.position.set(nPos.x, 0, nPos.z);
  const nHouse = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.1, 1.8), stoneMat);
  nHouse.position.y = 1.05;
  nHouse.castShadow = true;
  northGroup.add(nHouse);
  const nRoof = new THREE.Mesh(new THREE.ConeGeometry(3.3, 1.3, 4), darkRoof);
  nRoof.rotation.y = Math.PI / 4;
  nRoof.position.y = 2.75;
  nRoof.castShadow = true;
  northGroup.add(nRoof);
  const nTrim = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.25, 2.0), darkRoof);
  nTrim.position.y = 2.1;
  northGroup.add(nTrim);
  scene.add(northGroup);

  // 2. Harbor Station (1,13) + Crane
  const hPos = gridToWorld(1, 14.1);
  const harborGroup = new THREE.Group();
  harborGroup.position.set(hPos.x, 0, hPos.z);
  const hHouse = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 1.8, 1.8),
    new THREE.MeshStandardMaterial({ color: 0x5c768d, roughness: 0.68 })
  );
  hHouse.position.y = 0.9;
  hHouse.castShadow = true;
  harborGroup.add(hHouse);
  const hRoof = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.35, 2.1), darkRoof);
  hRoof.position.y = 1.95;
  harborGroup.add(hRoof);
  const craneMat = new THREE.MeshStandardMaterial({ color: 0xe68a00, roughness: 0.45, metalness: 0.3 });
  const craneBase = new THREE.Mesh(new THREE.BoxGeometry(0.8, 3.8, 0.8), craneMat);
  craneBase.position.set(-4.2, 1.9, 1.5);
  craneBase.castShadow = true;
  harborGroup.add(craneBase);
  const craneArm = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.45, 0.45), craneMat);
  craneArm.position.set(-2.6, 3.8, 1.5);
  craneArm.rotation.z = 0.2;
  craneArm.castShadow = true;
  harborGroup.add(craneArm);
  scene.add(harborGroup);

  // 3. Industrial Station (14,13)
  const iPos = gridToWorld(14.5, 14.3);
  const indGroup = new THREE.Group();
  indGroup.position.set(iPos.x, 0, iPos.z);
  const factory = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.5, 2.8), brickMat);
  factory.position.y = 1.25;
  factory.castShadow = true;
  indGroup.add(factory);
  const facRoof = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.3, 3.0), darkRoof);
  facRoof.position.y = 2.6;
  indGroup.add(facRoof);
  [-1.4, 0.8].forEach((sx) => {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.48, 5.2, 10), brickMat);
    stack.position.set(sx, 2.6, 0.6);
    stack.castShadow = true;
    indGroup.add(stack);
  });
  scene.add(indGroup);

  // 4. Gothic Twin-Spire Cathedral
  const cath = new THREE.Group();
  const cathMat = new THREE.MeshStandardMaterial({ color: 0xb7a694, roughness: 0.82 });
  const spireMat = new THREE.MeshStandardMaterial({ color: 0x394947, roughness: 0.5, metalness: 0.2 });
  const nave = new THREE.Mesh(new THREE.BoxGeometry(9, 6.2, 14), cathMat);
  nave.position.set(0, 3.1, 0);
  nave.castShadow = true;
  cath.add(nave);

  const naveRoof = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 14, 3), spireMat);
  naveRoof.rotation.x = Math.PI / 2;
  naveRoof.scale.set(1.0, 1.0, 0.7);
  naveRoof.position.set(0, 7.2, 0);
  cath.add(naveRoof);

  [-3.1, 3.1].forEach((tx) => {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(2.6, 11.5, 2.6), cathMat);
    tower.position.set(tx, 5.75, 6.2);
    tower.castShadow = true;
    cath.add(tower);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(1.75, 8.2, 8), spireMat);
    spire.position.set(tx, 15.5, 6.2);
    spire.castShadow = true;
    cath.add(spire);
  });

  const rose = new THREE.Mesh(
    new THREE.CircleGeometry(1.45, 20),
    new THREE.MeshBasicMaterial({ color: 0xffb74d })
  );
  rose.position.set(0, 5.2, 7.05);
  cath.add(rose);

  cath.position.set(16, 0, -40);
  cath.rotation.y = -0.35;
  scene.add(cath);

  // 5. European Skyline & Observation Tower
  const winMat = new THREE.MeshBasicMaterial({ color: 0xffd580 });
  const bColors = [0xa88f7a, 0x8f6b58, 0xb59c82, 0x7b7d85];
  const cityBlocks: Array<[number, number, number, number, number]> = [
    [-32, -38, 6, 9, 6],
    [-22, -40, 5, 12, 5],
    [-12, -39, 7, 7, 6],
    [-2, -41, 6, 10, 6],
    [30, -37, 6, 11, 6],
    [38, -26, 6, 8, 6],
    [40, -12, 6, 10, 7],
    [40, 4, 6, 8, 6],
    [39, 20, 6, 9, 6],
    [-40, -18, 6, 8, 6],
    [-41, -4, 6, 11, 6],
    [-39, 10, 5, 7, 5],
  ];
  cityBlocks.forEach(([bx, bz, w, h, d], idx) => {
    const bMat = new THREE.MeshStandardMaterial({
      color: bColors[idx % bColors.length],
      roughness: 0.85,
    });
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bMat);
    b.position.set(bx, h / 2, bz);
    b.castShadow = true;
    b.receiveShadow = true;
    scene.add(b);

    const rf = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.9, d + 0.3), darkRoof);
    rf.position.set(bx, h + 0.45, bz);
    scene.add(rf);

    const wStrip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, h * 0.55, d + 0.08), winMat);
    wStrip.position.set(bx, h * 0.52, bz);
    scene.add(wStrip);
  });

  const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.1, 18, 10), stoneMat);
  towerBase.position.set(-34, 9, -28);
  towerBase.castShadow = true;
  scene.add(towerBase);
  const towerSpire = new THREE.Mesh(new THREE.ConeGeometry(1.3, 7, 10), darkRoof);
  towerSpire.position.set(-34, 21.5, -28);
  scene.add(towerSpire);

  // 6. Instanced Lush Trees around Perimeter & Yard Pockets
  const treePositions: Array<{ x: number; z: number; scale: number; tint: number }> = [];
  const palette = [0x3b6e3c, 0x4c8544, 0x2e5932];
  for (let i = 0; i < 65; i++) {
    const ang = (i / 65) * Math.PI * 2;
    const rad = 35 + (i % 5) * 3.5;
    const tx = Math.cos(ang) * rad;
    const tz = Math.sin(ang) * rad;
    if (tx < -12 && tz > 18) continue;
    treePositions.push({
      x: tx,
      z: tz,
      scale: 0.9 + (i % 3) * 0.3,
      tint: palette[i % palette.length],
    });
  }
  [
    [0.4, 0.4],
    [0.4, 3.4],
    [15.4, 0.5],
    [15.4, 3.5],
    [11.5, 3.5],
    [6.5, 11.2],
    [11.2, 11.2],
  ].forEach(([gx, gz], idx) => {
    const wp = gridToWorld(gx, gz);
    treePositions.push({
      x: wp.x,
      z: wp.z,
      scale: 0.85,
      tint: palette[idx % palette.length],
    });
  });

  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.1, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.92 });
  const crownGeo = new THREE.IcosahedronGeometry(0.95, 1);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84 });

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
  const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, treePositions.length);
  trunkInst.castShadow = true;
  crownInst.castShadow = true;

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  treePositions.forEach((tp, idx) => {
    dummy.position.set(tp.x, 0.55 * tp.scale, tp.z);
    dummy.scale.setScalar(tp.scale);
    dummy.rotation.y = idx * 0.7;
    dummy.updateMatrix();
    trunkInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(tp.x, 1.65 * tp.scale, tp.z);
    dummy.scale.setScalar(tp.scale);
    dummy.updateMatrix();
    crownInst.setMatrixAt(idx, dummy.matrix);
    crownInst.setColorAt(idx, tmpColor.setHex(tp.tint));
  });
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  crownInst.computeBoundingSphere();

  scene.add(trunkInst);
  scene.add(crownInst);
}

export class TrackRenderer {
  readonly railSystemGroup = new THREE.Group();
  private signalLightCount = 0;

  private readonly ballastMat = new THREE.MeshStandardMaterial({ color: 0x433e3b, roughness: 0.95 });
  private readonly sleeperMat = new THREE.MeshStandardMaterial({ color: 0x5c4230, roughness: 0.85 });
  readonly railSteelMat = new THREE.MeshStandardMaterial({
    color: 0xc8d2dc,
    metalness: 0.85,
    roughness: 0.25,
  });
  private readonly switchArrowGreenMat = new THREE.MeshBasicMaterial({ color: 0x00e676 });
  private readonly switchArrowAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb300 });
  private readonly poleMat = new THREE.MeshStandardMaterial({
    color: 0x263238,
    metalness: 0.5,
    roughness: 0.4,
  });
  private readonly bufferMat = new THREE.MeshStandardMaterial({ color: 0xd32f2f, roughness: 0.6 });

  constructor(
    scene: THREE.Scene,
    private readonly network: RailNetwork,
    private readonly glowTex: THREE.CanvasTexture
  ) {
    scene.add(this.railSystemGroup);
    this.rebuildAllTracks();
  }

  rebuildAllTracks(): void {
    for (let x = 0; x < GRID_SIZE; x++) {
      for (let z = 0; z < GRID_SIZE; z++) {
        this.rebuildCellMesh(x, z);
      }
    }
  }

  private buildTrackSegmentVisual(
    group: THREE.Group,
    gx: number,
    gz: number,
    dA: number,
    dB: number
  ): void {
    const steps = 8;
    const gaugeHalf = 0.34;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      pts.push(evalCellCurve(gx, gz, dA, dB, i / steps));
    }

    for (let i = 1; i < steps; i += 2) {
      const p = pts[i];
      const slp = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.07, 0.22), this.sleeperMat);
      slp.position.set(p.x, 0.045, p.z);
      slp.rotation.y = Math.atan2(p.tx, p.tz);
      slp.receiveShadow = true;
      group.add(slp);
    }

    for (let i = 0; i < steps; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const segLen = Math.hypot(b.x - a.x, b.z - a.z) + 0.04;
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);

      const bal = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.04, segLen), this.ballastMat);
      bal.position.set(mx, 0.02, mz);
      bal.rotation.y = yaw;
      bal.receiveShadow = true;
      group.add(bal);

      const nx = Math.cos(yaw);
      const nz = -Math.sin(yaw);
      [-gaugeHalf, gaugeHalf].forEach((off) => {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, segLen), this.railSteelMat);
        rail.position.set(mx + nx * off, 0.1, mz + nz * off);
        rail.rotation.y = yaw;
        rail.castShadow = true;
        group.add(rail);
      });
    }
  }

  rebuildCellMesh(gx: number, gz: number): void {
    const cell = this.network.getCell(gx, gz);
    if (!cell) return;

    if (cell.meshGroup) {
      if (cell.signalLight) this.signalLightCount = Math.max(0, this.signalLightCount - 1);
      this.railSystemGroup.remove(cell.meshGroup);
      cell.meshGroup = null;
      cell.signalHeadMat = null;
      cell.signalLight = null;
      cell.signalSprite = null;
      cell.switchArrow = null;
      cell.faultRing = null;
    }

    if (cell.connections.length === 0 && !cell.hasFault) return;

    const grp = new THREE.Group();
    const center = gridToWorld(gx, gz);

    if (cell.connections.length === 1) {
      const d = cell.connections[0];
      this.buildTrackSegmentVisual(grp, gx, gz, d, OPP[d]);
      const buf = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.35, 0.25), this.bufferMat);
      buf.position.set(center.x - DX[d] * 0.7, 0.2, center.z - DZ[d] * 0.7);
      buf.rotation.y = Math.atan2(DX[d], DZ[d]);
      grp.add(buf);
    } else if (cell.connections.length === 2) {
      this.buildTrackSegmentVisual(grp, gx, gz, cell.connections[0], cell.connections[1]);
    } else if (cell.connections.length === 3 && cell.stem !== null) {
      this.buildTrackSegmentVisual(grp, gx, gz, cell.stem, cell.branches[0]);
      this.buildTrackSegmentVisual(grp, gx, gz, cell.stem, cell.branches[1]);

      const activeBranch = cell.branches[cell.switchState];
      const arrowGroup = new THREE.Group();
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.72, 4),
        cell.switchState === 0 ? this.switchArrowGreenMat : this.switchArrowAmberMat
      );
      cone.rotation.x = Math.PI / 2;
      arrowGroup.add(cone);

      const dirX = -DX[cell.stem] + DX[activeBranch];
      const dirZ = -DZ[cell.stem] + DZ[activeBranch];
      arrowGroup.position.set(center.x, 0.42, center.z);
      arrowGroup.rotation.y = Math.atan2(dirX || DX[activeBranch], dirZ || DZ[activeBranch]);
      arrowGroup.userData = { interactType: 'SWITCH', gx, gz };
      cone.userData = { interactType: 'SWITCH', gx, gz };
      grp.add(arrowGroup);
      cell.switchArrow = arrowGroup;

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(2.4, 1.2, 2.4),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(center.x, 0.5, center.z);
      hit.userData = { interactType: 'SWITCH', gx, gz };
      grp.add(hit);
    } else if (cell.connections.length === 4) {
      this.buildTrackSegmentVisual(grp, gx, gz, 0, 2);
      this.buildTrackSegmentVisual(grp, gx, gz, 1, 3);
    }

    if (cell.hasSignal) {
      const sigGroup = new THREE.Group();
      sigGroup.position.set(center.x + 1.15, 0, center.z + 1.15);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.0, 8), this.poleMat);
      post.position.y = 1.0;
      post.castShadow = true;
      sigGroup.add(post);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.72, 0.35), this.poleMat);
      housing.position.y = 2.05;
      housing.castShadow = true;
      sigGroup.add(housing);

      const col = cell.signalGreen ? 0x00e676 : 0xff1744;
      const headMat = new THREE.MeshBasicMaterial({ color: col });
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), headMat);
      lamp.position.y = 2.08;
      sigGroup.add(lamp);
      cell.signalHeadMat = headMat;

      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTex,
          color: col,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
        })
      );
      sp.scale.set(1.9, 1.9, 1);
      sp.position.y = 2.08;
      sigGroup.add(sp);
      cell.signalSprite = sp;

      if (this.signalLightCount < 6) {
        const pt = new THREE.PointLight(col, 1.1, 6.5);
        pt.position.y = 2.1;
        sigGroup.add(pt);
        cell.signalLight = pt;
        this.signalLightCount++;
      }

      const sigHit = new THREE.Mesh(
        new THREE.CylinderGeometry(0.85, 0.85, 2.8, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      sigHit.position.y = 1.4;
      sigHit.userData = { interactType: 'SIGNAL', gx, gz };
      sigGroup.add(sigHit);

      grp.add(sigGroup);
    }

    if (cell.hasFault) {
      const ringGeo = new THREE.RingGeometry(0.95, 1.38, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff1744,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(center.x, 0.16, center.z);
      grp.add(ring);
      cell.faultRing = ring;
    }

    cell.meshGroup = grp;
    this.railSystemGroup.add(grp);
  }
}
