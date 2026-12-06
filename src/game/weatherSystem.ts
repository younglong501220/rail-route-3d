import * as THREE from 'three';
import type { WeatherMode } from './types';

export interface WeatherSceneHandles {
  fog: THREE.FogExp2;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  outerGroundMat: THREE.MeshStandardMaterial;
  slabMat: THREE.MeshStandardMaterial;
  railSteelMat: THREE.MeshStandardMaterial;
  skyMeshMat: THREE.MeshBasicMaterial;
  sunHaloMat: THREE.SpriteMaterial;
}

const RAIN_COUNT = 900;
const SNOW_COUNT = 750;
const WEATHER_AREA = 88;
const WEATHER_HEIGHT = 38;

const COLOR_TARGETS = {
  CLEAR: {
    fog: new THREE.Color(0xd87b45),
    fogDensity: 0.0082,
    sun: new THREE.Color(0xffb56b),
    sunIntensity: 1.75,
    hemiSky: new THREE.Color(0x9fb4e8),
    hemiGround: new THREE.Color(0x4b3528),
    hemiIntensity: 0.85,
    slab: new THREE.Color(0x4b5c42),
    outer: new THREE.Color(0x3b4933),
    skyTint: new THREE.Color(0xffffff),
    sunHaloOpacity: 0.7,
    railRoughness: 0.25,
  },
  RAIN: {
    fog: new THREE.Color(0x46586e),
    fogDensity: 0.0145,
    sun: new THREE.Color(0x9db4cc),
    sunIntensity: 0.72,
    hemiSky: new THREE.Color(0x6b829e),
    hemiGround: new THREE.Color(0x2a323b),
    hemiIntensity: 0.95,
    slab: new THREE.Color(0x354332),
    outer: new THREE.Color(0x2a3528),
    skyTint: new THREE.Color(0x62748a),
    sunHaloOpacity: 0.1,
    railRoughness: 0.08,
  },
  SNOW: {
    fog: new THREE.Color(0x9ab0c7),
    fogDensity: 0.013,
    sun: new THREE.Color(0xdbeaff),
    sunIntensity: 0.98,
    hemiSky: new THREE.Color(0xc2d7ee),
    hemiGround: new THREE.Color(0x738291),
    hemiIntensity: 1.05,
    slab: new THREE.Color(0xcad8e5),
    outer: new THREE.Color(0xb7c7d6),
    skyTint: new THREE.Color(0x9fb2c7),
    sunHaloOpacity: 0.16,
    railRoughness: 0.14,
  },
} as const;

export class WeatherSystem {
  private mode: WeatherMode = 'CLEAR';
  private elapsed = 0;

  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly rainSpeeds: Float32Array;

  private readonly snowPoints: THREE.Points;
  private readonly snowPositions: Float32Array;
  private readonly snowSpeeds: Float32Array;
  private readonly snowPhases: Float32Array;
  private readonly snowTexture: THREE.CanvasTexture;

  constructor(
    scene: THREE.Scene,
    private readonly handles: WeatherSceneHandles
  ) {
    // 1. Slanted Rain Streaks (LineSegments)
    this.rainPositions = new Float32Array(RAIN_COUNT * 6);
    this.rainSpeeds = new Float32Array(RAIN_COUNT);
    for (let i = 0; i < RAIN_COUNT; i++) {
      const x = (Math.random() - 0.5) * WEATHER_AREA;
      const y = Math.random() * WEATHER_HEIGHT;
      const z = (Math.random() - 0.5) * WEATHER_AREA;
      this.rainSpeeds[i] = 28 + Math.random() * 10;
      const idx = i * 6;
      this.rainPositions[idx] = x;
      this.rainPositions[idx + 1] = y;
      this.rainPositions[idx + 2] = z;
      this.rainPositions[idx + 3] = x - 0.18;
      this.rainPositions[idx + 4] = y - 1.15;
      this.rainPositions[idx + 5] = z + 0.08;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xaad4ff,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);

    // 2. Drifting Snowflakes (Points + Procedural Radial Texture)
    this.snowTexture = this.createSnowflakeTexture();
    this.snowPositions = new Float32Array(SNOW_COUNT * 3);
    this.snowSpeeds = new Float32Array(SNOW_COUNT);
    this.snowPhases = new Float32Array(SNOW_COUNT);
    for (let i = 0; i < SNOW_COUNT; i++) {
      const idx = i * 3;
      this.snowPositions[idx] = (Math.random() - 0.5) * WEATHER_AREA;
      this.snowPositions[idx + 1] = Math.random() * WEATHER_HEIGHT;
      this.snowPositions[idx + 2] = (Math.random() - 0.5) * WEATHER_AREA;
      this.snowSpeeds[i] = 2.6 + Math.random() * 2.2;
      this.snowPhases[i] = Math.random() * Math.PI * 2;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    const snowMat = new THREE.PointsMaterial({
      color: 0xf4f9ff,
      map: this.snowTexture,
      size: 0.55,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.snowPoints.visible = false;
    this.snowPoints.frustumCulled = false;
    scene.add(this.snowPoints);
  }

  private createSnowflakeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(235,245,255,0.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  setMode(mode: WeatherMode): void {
    this.mode = mode;
    this.rainLines.visible = mode === 'RAIN';
    this.snowPoints.visible = mode === 'SNOW';
  }

  getMode(): WeatherMode {
    return this.mode;
  }

  update(rawDt: number): void {
    this.elapsed += rawDt;
    const target = COLOR_TARGETS[this.mode];
    const alpha = 1 - Math.exp(-2.4 * rawDt);

    // Smooth atmospheric transitions
    this.handles.fog.color.lerp(target.fog, alpha);
    this.handles.fog.density = THREE.MathUtils.damp(
      this.handles.fog.density,
      target.fogDensity,
      2.4,
      rawDt
    );
    this.handles.sunLight.color.lerp(target.sun, alpha);
    this.handles.sunLight.intensity = THREE.MathUtils.damp(
      this.handles.sunLight.intensity,
      target.sunIntensity,
      2.4,
      rawDt
    );
    this.handles.hemiLight.color.lerp(target.hemiSky, alpha);
    this.handles.hemiLight.groundColor.lerp(target.hemiGround, alpha);
    this.handles.hemiLight.intensity = THREE.MathUtils.damp(
      this.handles.hemiLight.intensity,
      target.hemiIntensity,
      2.4,
      rawDt
    );
    this.handles.slabMat.color.lerp(target.slab, alpha);
    this.handles.outerGroundMat.color.lerp(target.outer, alpha);
    this.handles.skyMeshMat.color.lerp(target.skyTint, alpha);
    this.handles.sunHaloMat.opacity = THREE.MathUtils.damp(
      this.handles.sunHaloMat.opacity,
      target.sunHaloOpacity,
      2.4,
      rawDt
    );
    this.handles.railSteelMat.roughness = THREE.MathUtils.damp(
      this.handles.railSteelMat.roughness,
      target.railRoughness,
      2.4,
      rawDt
    );

    if (this.mode === 'RAIN') {
      const posAttr = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < RAIN_COUNT; i++) {
        const idx = i * 6;
        const dy = this.rainSpeeds[i] * rawDt;
        const dx = -4.2 * rawDt;
        const dz = 1.8 * rawDt;
        this.rainPositions[idx] += dx;
        this.rainPositions[idx + 1] -= dy;
        this.rainPositions[idx + 2] += dz;
        this.rainPositions[idx + 3] += dx;
        this.rainPositions[idx + 4] -= dy;
        this.rainPositions[idx + 5] += dz;

        if (this.rainPositions[idx + 4] < 0) {
          const rx = (Math.random() - 0.5) * WEATHER_AREA;
          const ry = WEATHER_HEIGHT - Math.random() * 4;
          const rz = (Math.random() - 0.5) * WEATHER_AREA;
          this.rainPositions[idx] = rx;
          this.rainPositions[idx + 1] = ry;
          this.rainPositions[idx + 2] = rz;
          this.rainPositions[idx + 3] = rx - 0.18;
          this.rainPositions[idx + 4] = ry - 1.15;
          this.rainPositions[idx + 5] = rz + 0.08;
        }
      }
      posAttr.needsUpdate = true;
    } else if (this.mode === 'SNOW') {
      const posAttr = this.snowPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < SNOW_COUNT; i++) {
        const idx = i * 3;
        const phase = this.snowPhases[i];
        this.snowPositions[idx] += Math.sin(this.elapsed * 1.4 + phase) * 1.25 * rawDt;
        this.snowPositions[idx + 1] -= this.snowSpeeds[i] * rawDt;
        this.snowPositions[idx + 2] += Math.cos(this.elapsed * 1.1 + phase) * 0.95 * rawDt;

        if (this.snowPositions[idx + 1] < 0.08) {
          this.snowPositions[idx] = (Math.random() - 0.5) * WEATHER_AREA;
          this.snowPositions[idx + 1] = WEATHER_HEIGHT - Math.random() * 3;
          this.snowPositions[idx + 2] = (Math.random() - 0.5) * WEATHER_AREA;
        }
      }
      posAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    this.rainLines.geometry.dispose();
    (this.rainLines.material as THREE.Material).dispose();
    this.snowPoints.geometry.dispose();
    (this.snowPoints.material as THREE.Material).dispose();
    this.snowTexture.dispose();
  }
}
