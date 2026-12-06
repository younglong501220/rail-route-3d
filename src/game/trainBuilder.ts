import * as THREE from 'three';
import type { TrainSpec, TrainTypeKey } from './types';

export const TRAIN_TYPES: Record<TrainTypeKey, TrainSpec> = {
  ICE: {
    name: '白紅高鐵 (ICE)',
    speed: 7.4,
    stationBonus: 180,
    destBonus: 350,
    bodyColor: 0xf4f6f9,
    stripeColor: 0xd50000,
    roofColor: 0xc5cfd6,
    headlight: true,
  },
  IC: {
    name: '白藍城際特快',
    speed: 5.8,
    stationBonus: 140,
    destBonus: 240,
    bodyColor: 0xf0f4f8,
    stripeColor: 0x0277bd,
    roofColor: 0x7e909c,
    headlight: true,
  },
  COMMUTER: {
    name: '橘紅通勤電車',
    speed: 4.5,
    stationBonus: 100,
    destBonus: 160,
    bodyColor: 0xe64a19,
    stripeColor: 0xfff3e0,
    roofColor: 0x455a64,
    headlight: true,
  },
  VIP: {
    name: 'VIP 金色特快',
    speed: 8.1,
    stationBonus: 0,
    destBonus: 900,
    bodyColor: 0xfff8e1,
    stripeColor: 0xffb300,
    roofColor: 0xd4af37,
    headlight: true,
    vipAura: true,
  },
  MEDICAL: {
    name: '緊急醫療專列',
    speed: 7.2,
    stationBonus: 0,
    destBonus: 650,
    bodyColor: 0xfafafa,
    stripeColor: 0xd32f2f,
    roofColor: 0x1e88e5,
    headlight: true,
    medicalBeacon: true,
  },
  MAINT: {
    name: '橘色搶修工程車',
    speed: 5.5,
    stationBonus: 0,
    destBonus: 550,
    bodyColor: 0xf57c00,
    stripeColor: 0x263238,
    roofColor: 0xffb300,
    headlight: true,
  },
};

export const CAR_SPACING = 1.84;

// Shared reusable geometries to keep draw memory lean
let sharedBuilt = false;
let coachExtrudeGeo: THREE.ExtrudeGeometry;
let locoExtrudeGeo: THREE.ExtrudeGeometry;
let noseProfileGeo: THREE.ExtrudeGeometry;
let wheelGeo: THREE.CylinderGeometry;
let flangeGeo: THREE.CylinderGeometry;
let axleGeo: THREE.CylinderGeometry;

function ensureSharedGeometries(): void {
  if (sharedBuilt) return;
  sharedBuilt = true;

  // Cross-section of a realistic European rail coach (width ~0.96, height ~0.72)
  const makeCoachShape = () => {
    const s = new THREE.Shape();
    s.moveTo(-0.43, 0.0);
    s.lineTo(0.43, 0.0);
    s.lineTo(0.48, 0.1);
    s.lineTo(0.48, 0.56);
    s.quadraticCurveTo(0.47, 0.69, 0.28, 0.72);
    s.lineTo(-0.28, 0.72);
    s.quadraticCurveTo(-0.47, 0.69, -0.48, 0.56);
    s.lineTo(-0.48, 0.1);
    s.closePath();
    return s;
  };

  const coachShape = makeCoachShape();
  coachExtrudeGeo = new THREE.ExtrudeGeometry(coachShape, {
    depth: 1.48,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.018,
    bevelSegments: 2,
    steps: 1,
  });
  coachExtrudeGeo.translate(0, 0, -0.74);

  locoExtrudeGeo = new THREE.ExtrudeGeometry(coachShape, {
    depth: 1.24,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.018,
    bevelSegments: 2,
    steps: 1,
  });
  locoExtrudeGeo.translate(0, 0, -0.74);

  // Side-profile aerodynamic bullet nose for ICE / VIP (extruded along X then centered)
  const noseShape = new THREE.Shape();
  noseShape.moveTo(0.0, 0.0);
  noseShape.lineTo(0.58, 0.02);
  noseShape.quadraticCurveTo(0.66, 0.16, 0.44, 0.36);
  noseShape.quadraticCurveTo(0.24, 0.58, 0.0, 0.71);
  noseShape.closePath();

  noseProfileGeo = new THREE.ExtrudeGeometry(noseShape, {
    depth: 0.84,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 3,
    steps: 1,
  });
  // Rotate so X->Z (nose points forward +Z), Y stays up, extruded Z centers on X
  noseProfileGeo.translate(0, 0, -0.42);
  noseProfileGeo.rotateY(-Math.PI / 2);

  wheelGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.055, 14);
  wheelGeo.rotateZ(Math.PI / 2);

  flangeGeo = new THREE.CylinderGeometry(0.132, 0.132, 0.016, 14);
  flangeGeo.rotateZ(Math.PI / 2);

  axleGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.68, 8);
  axleGeo.rotateZ(Math.PI / 2);
}

function createBogie(
  steelMat: THREE.Material,
  darkIronMat: THREE.Material
): THREE.Group {
  const bogie = new THREE.Group();

  // Two wheelsets sitting right on rail gauge x = +-0.34
  [-0.17, 0.17].forEach((zOff) => {
    const axle = new THREE.Mesh(axleGeo, darkIronMat);
    axle.position.set(0, 0.15, zOff);
    bogie.add(axle);

    [-0.34, 0.34].forEach((xOff) => {
      const wheel = new THREE.Mesh(wheelGeo, steelMat);
      wheel.position.set(xOff, 0.15, zOff);
      bogie.add(wheel);

      const flange = new THREE.Mesh(flangeGeo, steelMat);
      flange.position.set(xOff - Math.sign(xOff) * 0.026, 0.15, zOff);
      bogie.add(flange);
    });
  });

  // Bogie sideframes + primary suspension blocks
  [-0.41, 0.41].forEach((xSide) => {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.54), darkIronMat);
    frame.position.set(xSide, 0.18, 0);
    bogie.add(frame);
  });

  const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.16), darkIronMat);
  bolster.position.set(0, 0.21, 0);
  bogie.add(bolster);

  return bogie;
}

function createPantograph(steelMat: THREE.Material, insulatorMat: THREE.Material): THREE.Group {
  const panto = new THREE.Group();

  [-0.14, 0.14].forEach((x) => {
    [-0.12, 0.12].forEach((z) => {
      const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.06, 6), insulatorMat);
      ins.position.set(x, 0.03, z);
      panto.add(ins);
    });
  });

  const baseFrame = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.26), steelMat);
  baseFrame.position.y = 0.06;
  panto.add(baseFrame);

  // Lower arm tilted backward
  const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.03), steelMat);
  lowerArm.position.set(0, 0.14, -0.04);
  lowerArm.rotation.x = -0.55;
  panto.add(lowerArm);

  // Upper arm tilted forward
  const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.22, 0.028), steelMat);
  upperArm.position.set(0, 0.26, -0.02);
  upperArm.rotation.x = 0.65;
  panto.add(upperArm);

  // Collector contact bow
  const bow = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.025, 0.07), steelMat);
  bow.position.set(0, 0.34, 0.06);
  panto.add(bow);

  return panto;
}

function addPassengerWindowsAndDoors(
  car: THREE.Group,
  windowMat: THREE.Material,
  doorMat: THREE.Material,
  frameMat: THREE.Material,
  zOffsets: number[]
): void {
  // Passenger windows along both flanks
  zOffsets.forEach((z) => {
    [-0.486, 0.486].forEach((x) => {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.23, 0.21), frameMat);
      frame.position.set(x, 0.67, z);
      car.add(frame);

      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.19, 0.175), windowMat);
      pane.position.set(x + Math.sign(x) * 0.004, 0.67, z);
      car.add(pane);
    });
  });

  // Boarding doors near car ends
  [-0.56, 0.56].forEach((zDoor) => {
    [-0.487, 0.487].forEach((x) => {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.44, 0.16), doorMat);
      door.position.set(x, 0.54, zDoor);
      car.add(door);

      const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.16, 0.08), windowMat);
      doorGlass.position.set(x + Math.sign(x) * 0.004, 0.66, zDoor);
      car.add(doorGlass);
    });
  });
}

export function createTrainCarsMesh(
  typeKey: TrainTypeKey,
  trainsGroup: THREE.Group,
  glowTex: THREE.CanvasTexture
): THREE.Group[] {
  ensureSharedGeometries();

  const spec = TRAIN_TYPES[typeKey];
  const cars: THREE.Group[] = [];

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: spec.bodyColor,
    roughness: 0.26,
    metalness: 0.18,
    clearcoat: 0.65,
    clearcoatRoughness: 0.18,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: spec.stripeColor,
    roughness: 0.35,
    metalness: 0.2,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: spec.roofColor,
    roughness: 0.52,
    metalness: 0.35,
  });
  const windowMat = new THREE.MeshPhysicalMaterial({
    color: 0x16222f,
    emissive: 0x3b2c14,
    emissiveIntensity: 0.45,
    roughness: 0.08,
    metalness: 0.78,
    clearcoat: 1.0,
  });
  const cockpitGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x101822,
    roughness: 0.06,
    metalness: 0.85,
    clearcoat: 1.0,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x263238,
    roughness: 0.65,
    metalness: 0.3,
  });
  const doorMat = new THREE.MeshStandardMaterial({
    color: spec.bodyColor,
    roughness: 0.45,
    metalness: 0.35,
  });
  const darkIronMat = new THREE.MeshStandardMaterial({
    color: 0x1f2429,
    roughness: 0.82,
    metalness: 0.45,
  });
  const steelWheelMat = new THREE.MeshStandardMaterial({
    color: 0x9aa6b2,
    roughness: 0.28,
    metalness: 0.88,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x181a1d,
    roughness: 0.92,
    metalness: 0.05,
  });
  const insulatorMat = new THREE.MeshStandardMaterial({
    color: 0x8d4e3f,
    roughness: 0.4,
    metalness: 0.1,
  });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0xfff5b8 });
  const taillightMat = new THREE.MeshBasicMaterial({ color: 0xff2a3c });

  for (let i = 0; i < 4; i++) {
    const car = new THREE.Group();
    const isLoco = i === 0;
    const isRear = i === 3;

    // 1. Realistic Front & Rear Bogies with flanged steel wheels
    const frontBogie = createBogie(steelWheelMat, darkIronMat);
    frontBogie.position.z = 0.46;
    car.add(frontBogie);

    const rearBogie = createBogie(steelWheelMat, darkIronMat);
    rearBogie.position.z = -0.46;
    car.add(rearBogie);

    // 2. Underframe chassis & equipment boxes
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.07, 1.54), darkIronMat);
    chassis.position.set(0, 0.27, 0);
    chassis.castShadow = true;
    car.add(chassis);

    const underBox = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.12, 0.48), darkIronMat);
    underBox.position.set(0, 0.2, 0);
    car.add(underBox);

    // 3. Inter-car Ribbed Accordion Gangways (Bellows)
    if (!isLoco) {
      const frontBellows = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.56, 0.18), rubberMat);
      frontBellows.position.set(0, 0.58, 0.79);
      car.add(frontBellows);
    }
    if (!isRear) {
      const rearBellows = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.56, 0.18), rubberMat);
      rearBellows.position.set(0, 0.58, -0.79);
      car.add(rearBellows);
    }

    // 4. Car Body Architecture
    if (typeKey === 'MAINT') {
      if (isLoco) {
        // Diesel Shunter / Maintenance Locomotive
        const hood = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.48, 0.92), bodyMat);
        hood.position.set(0, 0.54, 0.24);
        hood.castShadow = true;
        car.add(hood);

        // Louvered radiator grille & exhaust
        const grille = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.28, 0.34), frameMat);
        grille.position.set(0, 0.56, 0.44);
        car.add(grille);

        const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.2, 8), darkIronMat);
        exhaust.position.set(0, 0.86, 0.32);
        car.add(exhaust);

        // Elevated Operator Cab
        const cab = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.66, 0.54), bodyMat);
        cab.position.set(0, 0.63, -0.46);
        cab.castShadow = true;
        car.add(cab);

        const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.07, 0.58), roofMat);
        cabRoof.position.set(0, 0.98, -0.46);
        car.add(cabRoof);

        const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.22, 0.56), cockpitGlassMat);
        cabGlass.position.set(0, 0.76, -0.46);
        car.add(cabGlass);

        // Safety hazard stripe along side skirt
        const hazard = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 1.54), stripeMat);
        hazard.position.set(0, 0.33, 0);
        car.add(hazard);

        // Front Buffer Beam & Buffers
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.08), stripeMat);
        beam.position.set(0, 0.31, 0.77);
        car.add(beam);
        [-0.28, 0.28].forEach((bx) => {
          const buf = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8), darkIronMat);
          buf.rotation.x = Math.PI / 2;
          buf.position.set(bx, 0.31, 0.83);
          car.add(buf);
        });
      } else {
        // Engineering Flatcars with Hydraulic Crane / Cargo
        const deck = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.1, 1.54), stripeMat);
        deck.position.set(0, 0.35, 0);
        deck.castShadow = true;
        car.add(deck);

        if (i === 1) {
          // Articulated Yellow Crane Car
          const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.24, 10), bodyMat);
          turret.position.set(0, 0.52, -0.2);
          turret.castShadow = true;
          car.add(turret);

          const boom = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.05), bodyMat);
          boom.position.set(0, 0.72, 0.22);
          boom.rotation.x = -0.32;
          boom.castShadow = true;
          car.add(boom);

          const jib = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.52), roofMat);
          jib.position.set(0, 0.8, 0.72);
          jib.rotation.x = 0.45;
          car.add(jib);
        } else {
          // Spare Rail Ties & Equipment Generator
          const gen = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.34, 0.65), bodyMat);
          gen.position.set(0, 0.56, -0.22);
          gen.castShadow = true;
          car.add(gen);

          for (let r = -0.2; r <= 0.2; r += 0.14) {
            const railLoad = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.68), steelWheelMat);
            railLoad.position.set(r, 0.44, 0.36);
            car.add(railLoad);
          }
        }
      }
    } else {
      // Passenger / High-Speed / Electric Locomotive Body (Extruded Beveled Shell)
      const shellGeo = isLoco ? locoExtrudeGeo : coachExtrudeGeo;
      const shell = new THREE.Mesh(shellGeo, bodyMat);
      shell.position.set(0, 0.3, 0);
      shell.castShadow = true;
      car.add(shell);

      // Waist Livery Stripe
      const stripeLen = isLoco ? 1.28 : 1.5;
      const stripeZ = isLoco ? -0.11 : 0;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.99, 0.11, stripeLen), stripeMat);
      stripe.position.set(0, 0.47, stripeZ);
      car.add(stripe);

      // Roof Spine + HVAC Pods
      const roofSpine = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.055, isLoco ? 1.05 : 1.32),
        roofMat
      );
      roofSpine.position.set(0, 1.045, isLoco ? -0.14 : 0);
      car.add(roofSpine);

      if (!isLoco) {
        [-0.36, 0.36].forEach((hz) => {
          const hvac = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.08, 0.28), roofMat);
          hvac.position.set(0, 1.08, hz);
          car.add(hvac);
        });
        addPassengerWindowsAndDoors(car, windowMat, doorMat, frameMat, [-0.28, 0, 0.28]);
      } else {
        // Locomotive side windows & Pantograph
        addPassengerWindowsAndDoors(car, windowMat, doorMat, frameMat, [-0.28, 0]);
        const panto = createPantograph(steelWheelMat, insulatorMat);
        panto.position.set(0, 1.06, -0.34);
        car.add(panto);

        // Front nose / cab assembly
        if (typeKey === 'ICE' || typeKey === 'VIP') {
          // Sculpted aerodynamic bullet nose
          const nose = new THREE.Mesh(noseProfileGeo, bodyMat);
          nose.position.set(0, 0.3, 0.48);
          nose.castShadow = true;
          car.add(nose);

          // Wrap-around dark cockpit windshield
          const shield = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.2, 0.28), cockpitGlassMat);
          shield.position.set(0, 0.78, 0.67);
          shield.rotation.x = 0.56;
          car.add(shield);

          // Nose livery accent
          const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.42), stripeMat);
          noseStripe.position.set(0, 0.46, 0.7);
          car.add(noseStripe);

          // Nose skirt
          const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.14, 0.22), darkIronMat);
          skirt.position.set(0, 0.26, 0.92);
          car.add(skirt);
        } else {
          // Modern European Sloped Electric Locomotive Cab (IC / Commuter / Medical)
          const cabFront = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.66, 0.34), bodyMat);
          cabFront.position.set(0, 0.64, 0.6);
          cabFront.rotation.x = -0.14;
          cabFront.castShadow = true;
          car.add(cabFront);

          const cabShield = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.24, 0.12), cockpitGlassMat);
          cabShield.position.set(0, 0.78, 0.75);
          cabShield.rotation.x = -0.14;
          car.add(cabShield);

          // Front Buffer Beam & Twin Buffers
          const beam = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.11, 0.1), darkIronMat);
          beam.position.set(0, 0.3, 0.8);
          car.add(beam);
          [-0.28, 0.28].forEach((bx) => {
            const buf = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8), darkIronMat);
            buf.rotation.x = Math.PI / 2;
            buf.position.set(bx, 0.3, 0.86);
            car.add(buf);
          });
        }
      }
    }

    // 5. Front Headlights & Rear Red Tail Lamps
    if (isLoco) {
      const noseZ =
        typeKey === 'ICE' || typeKey === 'VIP'
          ? 1.06
          : typeKey === 'MAINT'
            ? 0.72
            : 0.78;
      [-0.25, 0.25].forEach((hx) => {
        const hl = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), headlightMat);
        hl.position.set(hx, 0.44, noseZ);
        car.add(hl);
      });
      // Top marker headlight
      const topHl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), headlightMat);
      topHl.position.set(0, 0.94, typeKey === 'ICE' || typeKey === 'VIP' ? 0.56 : 0.72);
      car.add(topHl);

      if (spec.headlight) {
        const hlLight = new THREE.PointLight(
          spec.vipAura ? 0xffd54f : 0xfff0b3,
          spec.vipAura ? 2.2 : 1.35,
          spec.vipAura ? 12 : 8.5
        );
        hlLight.position.set(0, 0.85, noseZ + 0.25);
        car.add(hlLight);
        car.userData.headLight = hlLight;
      }

      if (spec.vipAura) {
        const aura = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTex,
            color: 0xffd54f,
            transparent: true,
            opacity: 0.75,
            blending: THREE.AdditiveBlending,
          })
        );
        aura.scale.set(4.5, 4.5, 1);
        aura.position.set(0, 1.05, 0);
        car.add(aura);
      }

      if (spec.medicalBeacon) {
        const beaconMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.15, 10, 10),
          new THREE.MeshBasicMaterial({ color: 0xff1744 })
        );
        beaconMesh.position.set(0, 1.2, 0.18);
        car.add(beaconMesh);
        const beaconLight = new THREE.PointLight(0xff1744, 2.0, 10);
        beaconLight.position.set(0, 1.32, 0.18);
        car.add(beaconLight);
        car.userData.beaconMesh = beaconMesh;
        car.userData.beaconLight = beaconLight;
      }

      if (typeKey === 'MAINT') {
        const amb = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xffab00 })
        );
        amb.position.set(0, 1.14, -0.46);
        car.add(amb);
        car.userData.maintBeacon = amb;
      }
    }

    if (isRear) {
      // Red tail markers on the rear coach
      [-0.3, 0.3].forEach((tx) => {
        const tl = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), taillightMat);
        tl.position.set(tx, 0.48, -0.78);
        car.add(tl);
      });
    }

    trainsGroup.add(car);
    cars.push(car);
  }

  return cars;
}
