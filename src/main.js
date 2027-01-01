import * as THREE from 'three';
import { BOAT_CATALOG, CAMERA_MODES, WEATHER_KEYS, WEATHER_PRESETS, WORLD_CONFIG } from './core/config.js';
import { QUALITY_PRESETS, SettingsManager, detectHardwareTier } from './core/settings.js';
import { AssetLibrary } from './core/assetLoader.js';
import { CHUNK_LENGTH, RiverWorldData } from './world/riverSpline.js';
import { evaluateRiverWave } from './world/water.js';
import { WorldStreamer } from './world/chunkStreamer.js';
import { buildWildlife } from './world/wildlife.js';
import { BoatPhysics } from './physics/boatPhysics.js';
import { attachBoatLights, EffectsSystem } from './fx/effects.js';
import { CockpitRig } from './fx/cockpitRig.js';
import { AudioEngine } from './audio/audioEngine.js';
import { HudManager } from './ui/hud.js';

function lerpAngle(a, b, t) {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * t;
}

class PadmaFuryApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.settings = new SettingsManager();
    this.river = new RiverWorldData(null, { infinite: true });
    this.hud = new HudManager(this.river, this.settings);

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !this.settings.values.isTouchDevice,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      });
    } catch (err) {
      console.error('WebGL initialization failed:', err);
      this.hud.setLoading(1, 'WebGL unavailable on this device');
      return;
    }

    this.hardwareTier = detectHardwareTier(this.renderer.getContext());
    this.autoTier = this.hardwareTier;
    this.activeQualityTier = this.settings.resolveQualityTier(this.autoTier);

    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.contextLost = false;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.hud.showBanner(this.hud.t().hud.webglLost, 4.0);
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.needsStaticRender = true;
      this.clock.getDelta();
    });

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / Math.max(1, window.innerHeight), 0.22, 950);
    this.scene.add(this.camera);
    this.lastFov = 62;

    // Player boat world container (holds BOTH pre-built exterior hulls AND bespoke 3D cockpit interiors!)
    this.boatRoot = new THREE.Group();
    this.boatRoot.name = 'PlayerBoatRoot';
    this.boatRoot.rotation.order = 'YXZ';
    this.scene.add(this.boatRoot);

    this.fleetEntries = new Map();
    this.cockpit = new CockpitRig(this.boatRoot, this.camera);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envCache = new Map();

    this.assets = new AssetLibrary();
    this.physics = new BoatPhysics(this.river);
    this.audio = new AudioEngine();
    this.audio.applySettings(this.settings.values);

    // State
    this.appState = 'loading';
    this.selectedBoatId = 'hydroplane';
    this.selectedMode = 'voyage';
    this.selectedWeather = 'day';
    this.cameraMode = 'chase';
    this.prevNonDriverCam = 'chase';
    this.marinaHelmPreview = false;
    this.lightsOn = false;
    this.settingsOpen = false;
    this.guideOpen = false;
    this.needsStaticRender = true;

    this.game = {
      mode: 'voyage',
      infinite: true,
      sector: 1,
      nextGate: 0,
      score: 0,
      coins: 0,
      combo: 1,
      maxCombo: 1,
      comboTimer: 0,
      elapsed: 0,
      timeLeft: WORLD_CONFIG.timeTrialStartSec,
      rank: 1,
      finished: false,
    };

    // Inputs
    this.keys = new Set();
    this.touch = { throttle: 0, brakeHeld: false, gasHeld: false, steerBtn: 0, analogSteer: 0, analogActive: false, boost: false };
    this.orbit = { yaw: 0.55, pitch: 0.26, dist: 15.5, dragging: false, pointerId: null, lastX: 0, lastY: 0 };
    this.marinaYawOffset = 0;

    // Smooth eye-comfort camera state
    this.camPos = new THREE.Vector3(0, 12, 65);
    this.camLook = new THREE.Vector3(0, 2, 20);
    this.camYaw = Math.PI;
    this._targetPos = new THREE.Vector3();
    this._targetLook = new THREE.Vector3();

    // FPS telemetry & Auto-Quality governor
    this.clock = new THREE.Clock();
    this.worldTime = 0;
    this.fpsSmoothed = 60;
    this.lowFpsTimer = 0;

    this._initLightsAndSky();
    this._applyQualitySettings();
    this._bindEvents();
    this._boot();
  }

  _initLightsAndSky() {
    const w = WEATHER_PRESETS.day;
    this.scene.fog = new THREE.FogExp2(w.fogColor, w.fogDensity);
    this.scene.background = new THREE.Color(w.skyHorizon);

    this.hemiLight = new THREE.HemisphereLight(w.hemiSky, w.hemiGround, w.hemiIntensity);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(w.sunColor, w.sunIntensity);
    this.sunLight.position.set(...w.sunPos);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 18;
    this.sunLight.shadow.camera.far = 360;
    const d = 105;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Quality-Scalable Procedural Atmospheric Sky Dome (0-octave fast gradient on Low, crisp drifting clouds on Med/High/Ultra!)
    const skyGeo = new THREE.SphereGeometry(900, 28, 16);
    this.skyUniforms = {
      uTime: { value: 0 },
      uCloudQuality: { value: 1 },
      uTop: { value: new THREE.Color(w.skyTop) },
      uMid: { value: new THREE.Color(w.skyMid) },
      uHorizon: { value: new THREE.Color(w.skyHorizon) },
      uSunDir: { value: new THREE.Vector3(...w.sunPos).normalize() },
      uSunColor: { value: new THREE.Color(w.sunColor) },
      uCloudDensity: { value: w.cloudDensity },
      uCloudColor: { value: new THREE.Color(w.cloudColor) },
      uCloudShadow: { value: new THREE.Color(w.cloudShadow) },
      uStars: { value: w.stars },
      uMoon: { value: w.moon },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform int uCloudQuality;
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uCloudDensity;
        uniform vec3 uCloudColor;
        uniform vec3 uCloudShadow;
        uniform float uStars;
        uniform float uMoon;
        varying vec3 vDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float fbmFast(vec2 p) {
          return 0.62 * noise(p) + 0.38 * noise(p * 2.13);
        }
        float fbmRich(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          for (int i = 0; i < 3; i++) {
            v += a * noise(p);
            p *= 2.07;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
          col = mix(col, uTop, smoothstep(0.18, 0.92, h));

          float sunDot = max(dot(dir, uSunDir), 0.0);
          col += uSunColor * pow(sunDot, 260.0) * (1.75 - uMoon * 0.9);
          col += uSunColor * pow(sunDot, 10.0) * (0.26 - uMoon * 0.14);

          if (uStars > 0.01 && dir.y > 0.05) {
            vec2 sp = floor(dir.xz / max(0.09, dir.y) * 90.0);
            float sh = hash(sp);
            float star = step(0.994, sh) * smoothstep(0.05, 0.35, dir.y);
            col += vec3(0.9, 0.95, 1.0) * star * uStars;
          }

          if (uMoon > 0.01) {
            float m = smoothstep(0.9965, 0.9985, sunDot);
            col = mix(col, vec3(0.95, 0.97, 1.0) * 1.15, m * uMoon);
          }

          if (uCloudQuality >= 1 && dir.y > 0.03) {
            vec2 cUv = dir.xz / (dir.y + 0.20) * 1.4 + vec2(uTime * 0.01, uTime * 0.005);
            float n = uCloudQuality >= 2 ? fbmRich(cUv) : fbmFast(cUv);
            float thresh = mix(0.68, 0.28, uCloudDensity);
            float cloud = smoothstep(thresh, thresh + 0.28, n);
            vec3 cCol = mix(uCloudShadow, uCloudColor, clamp(n * 1.3, 0.0, 1.0));
            cCol += uSunColor * pow(sunDot, 5.0) * 0.22;
            float fade = smoothstep(0.03, 0.22, dir.y);
            col = mix(col, cCol, cloud * fade * 0.84);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);
  }

  /**
   * Pre-bakes physically matched HDR reflection cubemaps for all 4 weather presets
   * in ~6ms on GPU — zero 6MB .hdr network downloads, zero mid-game weather freeze!
   */
  _bakeWeatherEnvironments() {
    const probeScene = new THREE.Scene();
    const sphereGeo = new THREE.SphereGeometry(20, 16, 12);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3() },
        uSunCol: { value: new THREE.Color() },
      },
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        varying vec3 vPos;
        void main() {
          vec3 d = normalize(vPos);
          vec3 c = d.y >= 0.0
            ? mix(uHorizon, uTop, pow(d.y, 0.6))
            : mix(uHorizon * 0.65, uGround, clamp(-d.y * 2.0, 0.0, 1.0));
          c += uSunCol * pow(max(dot(d, uSunDir), 0.0), 32.0) * 1.4;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    probeScene.add(new THREE.Mesh(sphereGeo, mat));

    for (const key of WEATHER_KEYS) {
      const w = WEATHER_PRESETS[key];
      mat.uniforms.uTop.value.setHex(w.skyTop);
      mat.uniforms.uHorizon.value.setHex(w.skyHorizon);
      mat.uniforms.uGround.value.setHex(w.waterShallow);
      mat.uniforms.uSunDir.value.set(...w.sunPos).normalize();
      mat.uniforms.uSunCol.value.setHex(w.sunColor);
      const rt = this.pmrem.fromScene(probeScene, 0.04);
      this.envCache.set(key, rt.texture);
    }
    sphereGeo.dispose();
    mat.dispose();
  }

  _prebuildFleet() {
    for (const def of BOAT_CATALOG) {
      const mesh = this.assets.cloneNormalized(`boat_${def.id}`, { length: def.length, bottomAtZero: true });
      if (!mesh) continue;
      mesh.position.y = -def.draft;
      if (def.bowSign < 0) mesh.rotation.y = Math.PI;
      const lightsRig = attachBoatLights(mesh, def, this.assets);
      mesh.visible = false;
      this.boatRoot.add(mesh);
      this.fleetEntries.set(def.id, { def, mesh, lightsRig });
    }
    this.cockpit.initFromAssets(this.assets);
  }

  async _boot() {
    this.hud.setLoading(0.02, 'initializing');
    await this.assets.loadAll((pct, label) => this.hud.setLoading(pct * 0.94, label));

    this.hud.setLoading(0.96, this.hud.t().compilingShaders);
    this._bakeWeatherEnvironments();

    this.world = new WorldStreamer(this.scene, this.river, this.assets, WEATHER_PRESETS[this.selectedWeather]);
    this.world.resetWorld({ seed: this.river.seed, infinite: true, raceActive: false });
    this.wildlife = buildWildlife(this.scene, this.river, this.assets);
    this.fx = new EffectsSystem(this.scene, this.assets);

    this._prebuildFleet();
    this._applyWeather(this.selectedWeather, false);
    this._applyQualitySettings();

    // Pre-compile ALL fleet & 3D cockpit shaders during loading so switching boats or pressing F never stutters!
    for (const entry of this.fleetEntries.values()) entry.mesh.visible = true;
    this.cockpit.setAllVisibleForPrecompile(true);
    this.renderer.compile(this.scene, this.camera);
    this.cockpit.setAllVisibleForPrecompile(false);
    for (const entry of this.fleetEntries.values()) entry.mesh.visible = false;

    this._setPlayerBoat(this.selectedBoatId);
    this.physics.reset(this._getBoatDef(this.selectedBoatId));
    this.camYaw = this.physics.yaw;

    this._refreshSelectors();
    this.hud.setModeActive(this.selectedMode);
    this.hud.setLoading(1.0, 'ready');

    this.appState = 'menu';
    this.hud.updateScreens('menu');
    this.hud.hideLoading();

    this.clock.getDelta();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  _applyQualitySettings() {
    if (!this.renderer) return;
    this.activeQualityTier = this.settings.resolveQualityTier(this.autoTier);
    const preset = QUALITY_PRESETS[this.activeQualityTier] || QUALITY_PRESETS.medium;

    const dpr = Math.min(window.devicePixelRatio || 1, preset.dprCap);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    if (this.renderer.shadowMap.enabled !== preset.shadows) {
      this.renderer.shadowMap.enabled = preset.shadows;
      this.sunLight.castShadow = preset.shadows;
      this.scene.traverse((o) => {
        if (o.isMesh && o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => { m.needsUpdate = true; });
        }
      });
    }

    if (this.camera.far !== preset.farClip) {
      this.camera.far = preset.farClip;
      this.camera.updateProjectionMatrix();
    }
    if (this.skyDome) {
      const s = (preset.farClip * 0.92) / 900;
      this.skyDome.scale.setScalar(s);
    }
    if (this.skyUniforms) {
      this.skyUniforms.uCloudQuality.value = preset.skyClouds;
    }
    if (this.world) {
      this.world.waterUniforms.uQualityLayers.value = preset.waterLayers;
      this.world.setQualityTier(this.activeQualityTier);
    }
    this.fx?.setQuality(preset);
    this.needsStaticRender = true;
  }

  _refreshSelectors() {
    this.hud.buildSelectors({
      selectedBoat: this.selectedBoatId,
      selectedMode: this.selectedMode,
      selectedWeather: this.selectedWeather,
      selectedCam: this.cameraMode,
      marinaHelmPreview: this.marinaHelmPreview,
      onBoat: (id) => {
        this.audio.unlock();
        this._setPlayerBoat(id);
      },
      onMode: (m) => {
        this.audio.unlock();
        this.selectedMode = m;
        this.hud.setModeActive(m);
      },
      onWeather: (w) => {
        this.audio.unlock();
        this._applyWeather(w, true);
      },
      onCam: (c) => this.setCameraMode(c, false),
    });
  }

  _getBoatDef(id) {
    return BOAT_CATALOG.find((b) => b.id === id) || BOAT_CATALOG[0];
  }

  _syncHullAndCockpitVisibility() {
    const showCockpit =
      (this.appState === 'playing' || this.appState === 'paused')
        ? this.cameraMode === 'cockpit'
        : this.appState === 'menu' && this.marinaHelmPreview;

    for (const [id, entry] of this.fleetEntries.entries()) {
      entry.mesh.visible = id === this.selectedBoatId && !showCockpit;
    }
    this.cockpit.root.visible = showCockpit;
  }

  _setPlayerBoat(id) {
    this.selectedBoatId = id;
    const def = this._getBoatDef(id);
    this.physics.boat = def;
    this.physics.hull = def.maxHull;
    this.physics.maxHull = def.maxHull;
    this.cockpit.setBoat(id);
    this._syncHullAndCockpitVisibility();
    this.hud.updateBoatCard(id);
    this.needsStaticRender = true;
  }

  setCameraMode(camId, notify = false) {
    if (!CAMERA_MODES.includes(camId)) return;
    if (this.cameraMode !== 'cockpit') this.prevNonDriverCam = this.cameraMode;
    this.cameraMode = camId;
    this.cockpit.resetHead();
    this._syncHullAndCockpitVisibility();
    this.hud.setCameraActive(camId);
    this.needsStaticRender = true;
    if (notify && this.appState === 'playing') {
      this.hud.showBanner(this.hud.t().cameras[camId].toUpperCase(), 0.9);
    }
  }

  toggleDriverView() {
    if (this.appState === 'menu') {
      this.marinaHelmPreview = !this.marinaHelmPreview;
      this._syncHullAndCockpitVisibility();
      this.hud.updateTranslations(this.selectedBoatId, this.selectedMode, this.selectedWeather, this.marinaHelmPreview);
      return;
    }
    if (this.appState !== 'playing') return;
    if (this.cameraMode === 'cockpit') {
      this.setCameraMode(this.prevNonDriverCam || 'chase', true);
    } else {
      this.setCameraMode('cockpit', true);
    }
  }

  _applyWeather(weatherId, notify = false) {
    this.selectedWeather = weatherId;
    const w = WEATHER_PRESETS[weatherId] || WEATHER_PRESETS.day;
    this.hud.setWeatherActive(weatherId);

    this.renderer.toneMappingExposure = w.exposure;
    this.scene.fog.color.setHex(w.fogColor);
    this.scene.fog.density = w.fogDensity;
    this.scene.background.setHex(w.skyHorizon);

    this.hemiLight.color.setHex(w.hemiSky);
    this.hemiLight.groundColor.setHex(w.hemiGround);
    this.hemiLight.intensity = w.hemiIntensity;

    this.sunLight.color.setHex(w.sunColor);
    this.sunLight.intensity = w.sunIntensity;

    this.skyUniforms.uTop.value.setHex(w.skyTop);
    this.skyUniforms.uMid.value.setHex(w.skyMid);
    this.skyUniforms.uHorizon.value.setHex(w.skyHorizon);
    this.skyUniforms.uSunDir.value.set(...w.sunPos).normalize();
    this.skyUniforms.uSunColor.value.setHex(w.sunColor);
    this.skyUniforms.uCloudDensity.value = w.cloudDensity;
    this.skyUniforms.uCloudColor.value.setHex(w.cloudColor);
    this.skyUniforms.uCloudShadow.value.setHex(w.cloudShadow);
    this.skyUniforms.uStars.value = w.stars;
    this.skyUniforms.uMoon.value = w.moon;

    if (this.world) {
      const u = this.world.waterUniforms;
      u.uWaveScale.value = w.waveScale;
      u.uRain.value = w.rainIntensity;
      u.uSunDir.value.set(...w.sunPos).normalize();
      u.uSunColor.value.setHex(w.sunColor);
      u.uSkyColor.value.setHex(w.skyHorizon);
      u.uSkyTop.value.setHex(w.skyTop);
      u.uShallowColor.value.setHex(w.waterShallow);
      u.uDeepColor.value.setHex(w.waterDeep);
      u.uFoamColor.value.setHex(w.waterFoam);
      u.uFogColor.value.setHex(w.fogColor);
      u.uFogDensity.value = w.fogDensity;
    }

    this.lightsOn = w.lightsDefault;
    this.hud.setLightsActive(this.lightsOn);

    const envTex = this.envCache.get(weatherId);
    if (envTex) this.scene.environment = envTex;

    this.needsStaticRender = true;
    if (notify && this.appState === 'playing') {
      this.hud.showBanner(this.hud.t().weather[weatherId].toUpperCase(), 1.1);
    }
  }

  startVoyage() {
    this.audio.unlock();
    this.closeOverlays();
    if (this.appState === 'menu' && this.marinaHelmPreview) {
      this.cameraMode = 'cockpit';
    }
    this.marinaHelmPreview = false;

    // Every launch creates a BRAND-NEW procedural river route!
    // Infinite streaming river in Voyage, Time Trial & Free Cruise; finite 16-gate sprint in Race!
    const isRace = this.selectedMode === 'race';
    const isInfinite = !isRace;
    const freshSeed = ((Date.now() & 0xfffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    this.world?.resetWorld({ seed: freshSeed, infinite: isInfinite, raceActive: isRace });
    this.wildlife?.resetAroundStart();

    const def = this._getBoatDef(this.selectedBoatId);
    this.physics.reset(def);
    this.cockpit.resetHead();
    this.fx?.resetWake();

    this.game = {
      mode: this.selectedMode,
      infinite: isInfinite,
      sector: 1,
      nextGate: 0,
      score: 0,
      coins: 0,
      combo: 1,
      maxCombo: 1,
      comboTimer: 0,
      elapsed: 0,
      timeLeft: WORLD_CONFIG.timeTrialStartSec,
      rank: 1,
      finished: false,
    };

    this.camYaw = this.physics.yaw;
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    this.camPos.set(this.physics.x - fx * 14, 6.4, this.physics.z - fz * 14);
    this.camLook.set(this.physics.x + fx * 14, 1.5, this.physics.z + fz * 14);

    this.appState = 'playing';
    this._syncHullAndCockpitVisibility();
    this.hud.setCameraActive(this.cameraMode);
    this.hud.syncLayoutFromSettings();
    this.hud.updateScreens('playing');
    this.hud.setModeActive(this.selectedMode);
    const modeName = this.hud.t().modes[this.selectedMode].name.toUpperCase();
    const routeLbl = `${this.hud.t().hud.routeTag} #${this.river.routeCode}${isInfinite ? ' · ∞' : ''}`;
    this.hud.showBanner(`${modeName} · ${routeLbl}`, 2.0);
    this.audio.playFoghorn();
    this.clock.getDelta();
  }

  togglePause() {
    if (this.settingsOpen || this.guideOpen) {
      this.closeOverlays();
      return;
    }
    if (this.appState === 'playing') {
      this.appState = 'paused';
      this.audio.updateContinuous(false, 0, 1, false, false, 0, false, this.worldTime);
      this.hud.updateScreens('paused');
    } else if (this.appState === 'paused') {
      this.appState = 'playing';
      this.clock.getDelta();
      this.hud.updateScreens('playing');
    }
  }

  toggleSettingsModal(forceState = null) {
    const next = forceState !== null ? forceState : !this.settingsOpen;
    this.settingsOpen = next;
    if (next && this.appState === 'playing') {
      this.audio.updateContinuous(false, 0, 1, false, false, 0, false, this.worldTime);
    } else if (!next) {
      this.clock.getDelta();
    }
    this.hud.openSettings(next);
  }

  toggleGuideModal(forceState = null) {
    const next = forceState !== null ? forceState : !this.guideOpen;
    this.guideOpen = next;
    if (!next) this.clock.getDelta();
    this.hud.openGuide(next);
  }

  closeOverlays() {
    if (this.settingsOpen) {
      this.settingsOpen = false;
      this.hud.openSettings(false);
    }
    if (this.guideOpen) {
      this.guideOpen = false;
      this.hud.openGuide(false);
    }
    this.clock.getDelta();
  }

  goToGarage() {
    this.closeOverlays();
    this.appState = 'menu';
    this.marinaHelmPreview = false;
    this.cameraMode = 'chase';
    this.prevNonDriverCam = 'chase';
    this.fx?.resetWake();
    this.world?.resetWorld({ seed: null, infinite: true, raceActive: false });
    this.wildlife?.resetAroundStart();
    this.physics.reset(this._getBoatDef(this.selectedBoatId));
    this.camYaw = this.physics.yaw;
    this._syncHullAndCockpitVisibility();
    this.hud.setCameraActive(this.cameraMode);
    this.hud.updateRecordBadge(this.selectedMode);
    this.hud.updateTranslations(this.selectedBoatId, this.selectedMode, this.selectedWeather, false);
    this.hud.updateScreens('menu');
    this.needsStaticRender = true;
  }

  _recoverBoat() {
    if (this.appState !== 'playing') return;
    this.physics.recoverToChannel();
    this.camYaw = this.physics.yaw;
    this.cockpit.resetHead();
    this.fx?.resetWake();
    this.hud.showBanner(this.hud.t().hud.recovered, 1.1);
  }

  _endVoyage(titleKey) {
    if (this.game.finished) return;
    this.game.finished = true;
    this.appState = 'results';
    this._syncHullAndCockpitVisibility();
    this.audio.updateContinuous(false, 0, 1, false, false, 0, false, this.worldTime);

    const hullPct = (this.physics.hull / Math.max(1, this.physics.maxHull)) * 100;
    const isWin = titleKey === 'finish';
    let stars = 0;
    if (isWin) {
      stars = this.game.elapsed <= WORLD_CONFIG.parGold || this.game.rank === 1 ? 3 : this.game.elapsed <= WORLD_CONFIG.parSilver ? 2 : 1;
      this.audio.playFinish();
    } else {
      this.audio.playImpact(20);
    }

    const finalScore = this.game.score + (isWin ? Math.round(hullPct * 5) : 0);
    const { isNewBest } = this.settings.recordVoyageResult({
      mode: this.game.mode,
      score: finalScore,
      elapsed: this.game.elapsed,
      stars,
      coins: this.game.coins,
      isWin,
    });

    this.hud.showResults({
      titleKey,
      score: finalScore,
      elapsed: this.game.elapsed,
      topSpeedMs: this.physics.topSpeed,
      coins: this.game.coins,
      hullPct,
      airTime: this.physics.airTimeTotal,
      rank: this.game.rank,
      maxCombo: this.game.maxCombo,
      stars,
      isRace: this.game.mode === 'race',
      isNewBest,
    });
    this.hud.updateScreens('results');
    this.needsStaticRender = true;
  }

  _bindSettingsControls() {
    const bindSeg = (id, fn) => {
      document.querySelectorAll(`#${id} button`).forEach((btn) => {
        btn.addEventListener('click', () => {
          this.audio.unlock();
          fn(btn.getAttribute('data-val'));
          this.hud.syncSettingsModalUI();
          this.hud.syncLayoutFromSettings();
        });
      });
    };

    bindSeg('opt-quality', (v) => {
      this.settings.set('quality', v);
      this.autoTier = this.hardwareTier;
      this._applyQualitySettings();
    });
    bindSeg('opt-units', (v) => this.settings.set('speedUnit', v));
    bindSeg('opt-fps', (v) => this.settings.set('showFps', v === 'on'));
    bindSeg('opt-map', (v) => this.settings.set('showMinimap', v === 'on'));
    bindSeg('opt-touch-mode', (v) => this.settings.set('touchMode', v));
    bindSeg('opt-touch-vis', (v) => this.settings.set('touchVisibility', v));
    bindSeg('opt-assist', (v) => this.settings.set('handlingAssist', v === 'on'));
    bindSeg('opt-seat-height', (v) => {
      this.settings.set('driverSeatHigh', v === 'high');
      this.needsStaticRender = true;
    });
    bindSeg('opt-shake', (v) => this.settings.set('cameraShake', parseFloat(v)));
    bindSeg('opt-lookahead', (v) => this.settings.set('driverLookAhead', v === 'on'));

    const bindSlider = (id, fn) => {
      const el = document.getElementById(id);
      el?.addEventListener('input', () => {
        fn(parseFloat(el.value));
        this.hud.syncSettingsModalUI();
      });
    };

    bindSlider('opt-sens', (v) => this.settings.set('steerSensitivity', v / 100));
    bindSlider('opt-fov', (v) => {
      this.settings.set('fovOffset', v);
      this.needsStaticRender = true;
    });
    bindSlider('opt-vol-master', (v) => {
      this.settings.set('masterVolume', v / 100);
      this.audio.applySettings(this.settings.values);
    });
    bindSlider('opt-vol-engine', (v) => {
      this.settings.set('engineVolume', v / 100);
      this.audio.applySettings(this.settings.values);
    });
    bindSlider('opt-vol-amb', (v) => {
      this.settings.set('ambienceVolume', v / 100);
      this.audio.applySettings(this.settings.values);
    });

    document.getElementById('btn-settings-reset')?.addEventListener('click', () => {
      this.settings.resetDefaults();
      this.autoTier = this.hardwareTier;
      this.audio.applySettings(this.settings.values);
      this._applyQualitySettings();
      this.hud.syncSettingsModalUI();
      this.hud.syncLayoutFromSettings();
    });
    document.getElementById('btn-settings-close')?.addEventListener('click', () => this.toggleSettingsModal(false));
    document.getElementById('btn-settings-x')?.addEventListener('click', () => this.toggleSettingsModal(false));
  }

  _bindEvents() {
    this._bindSettingsControls();

    window.addEventListener('resize', () => {
      if (!this.renderer) return;
      this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
      this.camera.updateProjectionMatrix();
      this._applyQualitySettings();
      this.hud.syncLayoutFromSettings();
    });

    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) {
        this.keys.add(e.code);
        return;
      }
      this.keys.add(e.code);
      this.audio.unlock();

      if (e.code === 'Escape' || e.code === 'KeyP') {
        this.togglePause();
      } else if (e.code === 'KeyO') {
        this.toggleSettingsModal();
      } else if (e.code === 'KeyC' && this.appState === 'playing') {
        const idx = (CAMERA_MODES.indexOf(this.cameraMode) + 1) % CAMERA_MODES.length;
        this.setCameraMode(CAMERA_MODES[idx], true);
      } else if (e.code === 'KeyF') {
        this.toggleDriverView();
      } else if (e.code === 'KeyE' && this.appState === 'playing') {
        this._recoverBoat();
      } else if (e.code.startsWith('Digit') && this.appState === 'playing') {
        const n = parseInt(e.code.slice(5), 10) - 1;
        if (n >= 0 && n < CAMERA_MODES.length) this.setCameraMode(CAMERA_MODES[n], true);
      } else if (e.code === 'KeyV') {
        const idx = (WEATHER_KEYS.indexOf(this.selectedWeather) + 1) % WEATHER_KEYS.length;
        this._applyWeather(WEATHER_KEYS[idx], true);
      } else if (e.code === 'KeyH') {
        this.audio.playFoghorn();
        this.wildlife?.scatterNear(this.physics.x, this.physics.z);
      } else if (e.code === 'KeyL') {
        this.lightsOn = !this.lightsOn;
        this.hud.setLightsActive(this.lightsOn);
      } else if (e.code === 'KeyR' && (this.appState === 'playing' || this.appState === 'paused')) {
        this.startVoyage();
      } else if (e.code === 'Enter' && this.appState === 'menu' && !this.settingsOpen && !this.guideOpen) {
        this.startVoyage();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.touch.gasHeld = false;
      this.touch.brakeHeld = false;
      this.touch.steerBtn = 0;
      this.touch.analogSteer = 0;
      this.touch.analogActive = false;
      this.touch.boost = false;
      this.hud.setSteerNubVisual(0);
      this.orbit.dragging = false;
    });

    // Canvas drag: 360° boat turntable in Marina, Orbit camera, OR Driver POV cockpit free-look!
    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      if (this.appState !== 'menu' && this.cameraMode !== 'orbit' && this.cameraMode !== 'cockpit') return;
      this.orbit.dragging = true;
      this.orbit.pointerId = e.pointerId;
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.orbit.dragging || (this.orbit.pointerId !== null && e.pointerId !== this.orbit.pointerId)) return;
      const dx = e.clientX - this.orbit.lastX;
      const dy = e.clientY - this.orbit.lastY;
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;

      if (this.appState === 'menu' && !this.marinaHelmPreview) {
        this.marinaYawOffset -= dx * 0.008;
      } else if (this.cameraMode === 'cockpit' || (this.appState === 'menu' && this.marinaHelmPreview)) {
        this.cockpit.freeLookYaw = THREE.MathUtils.clamp(this.cockpit.freeLookYaw - dx * 0.0055, -0.85, 0.85);
        this.cockpit.freeLookPitch = THREE.MathUtils.clamp(this.cockpit.freeLookPitch - dy * 0.0045, -0.35, 0.45);
      } else {
        this.orbit.yaw -= dx * 0.007;
        this.orbit.pitch = THREE.MathUtils.clamp(this.orbit.pitch + dy * 0.005, 0.08, 1.25);
      }
    });
    window.addEventListener('pointerup', (e) => {
      if (this.orbit.pointerId === null || e.pointerId === this.orbit.pointerId) {
        this.orbit.dragging = false;
        this.orbit.pointerId = null;
      }
    });
    this.canvas.addEventListener('wheel', (e) => {
      if (this.cameraMode === 'orbit') {
        this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + e.deltaY * 0.015, 7, 46);
      }
    }, { passive: true });

    // UI Buttons
    document.getElementById('btn-launch')?.addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-marina-helm')?.addEventListener('click', () => this.toggleDriverView());
    document.getElementById('btn-settings-title')?.addEventListener('click', () => this.toggleSettingsModal(true));
    document.getElementById('btn-hud-settings')?.addEventListener('click', () => this.toggleSettingsModal(true));
    document.getElementById('btn-pause-options')?.addEventListener('click', () => this.toggleSettingsModal(true));
    document.getElementById('btn-guide-title')?.addEventListener('click', () => this.toggleGuideModal(true));
    document.getElementById('btn-guide-close')?.addEventListener('click', () => this.toggleGuideModal(false));

    document.getElementById('btn-resume')?.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-restart')?.addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-play-again')?.addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-garage')?.addEventListener('click', () => this.goToGarage());
    document.getElementById('btn-results-garage')?.addEventListener('click', () => this.goToGarage());
    document.getElementById('btn-hud-pause')?.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-hud-driver')?.addEventListener('click', () => this.toggleDriverView());
    document.getElementById('btn-hud-cam')?.addEventListener('click', () => {
      const idx = (CAMERA_MODES.indexOf(this.cameraMode) + 1) % CAMERA_MODES.length;
      this.setCameraMode(CAMERA_MODES[idx], true);
    });
    document.getElementById('btn-hud-recover')?.addEventListener('click', () => this._recoverBoat());
    document.getElementById('btn-hud-horn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playFoghorn();
      this.wildlife?.scatterNear(this.physics.x, this.physics.z);
    });
    document.getElementById('btn-hud-lights')?.addEventListener('click', () => {
      this.lightsOn = !this.lightsOn;
      this.hud.setLightsActive(this.lightsOn);
    });

    document.getElementById('btn-sound-title')?.addEventListener('click', () => {
      this.audio.unlock();
      const nextMuted = !this.settings.values.muted;
      this.settings.set('muted', nextMuted);
      this.audio.setMuted(nextMuted);
      document.getElementById('btn-sound-title')?.classList.toggle('active', !nextMuted);
    });
    document.getElementById('btn-sound-title')?.classList.toggle('active', !this.settings.values.muted);

    document.getElementById('btn-lang')?.addEventListener('click', () => {
      this.hud.lang = this.hud.lang === 'en' ? 'bn' : 'en';
      this._refreshSelectors();
    });

    // 1-Tap In-Game Steering Switcher: Classic Left/Right Buttons <-> Analog Wheel!
    document.getElementById('btn-touch-style')?.addEventListener('click', () => {
      this.audio.unlock();
      const cur = this.settings.values.touchMode;
      const next = cur === 'buttons' ? 'joystick' : 'buttons';
      this.settings.set('touchMode', next);
      this.touch.steerBtn = 0;
      this.touch.analogSteer = 0;
      this.touch.analogActive = false;
      this.hud.setSteerNubVisual(0);
      this.hud.syncSettingsModalUI();
      this.hud.syncLayoutFromSettings();
      const msg = next === 'buttons' ? this.hud.t().hud.steerModePads : this.hud.t().hud.steerModeWheel;
      this.hud.showBanner(msg, 1.15);
    });

    // Virtual Proportional Analog Steering Wheel / Stick!
    const wheelPad = document.getElementById('steer-wheel-pad');
    let wheelPtr = null;
    const updateWheelFromEvent = (e) => {
      if (!wheelPad) return;
      const rect = wheelPad.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const maxR = Math.max(24, rect.width * 0.42);
      const normX = THREE.MathUtils.clamp((e.clientX - cx) / maxR, -1, 1);
      // Screen left (normX < 0) -> steer +1 (port/left); Screen right (normX > 0) -> steer -1 (starboard/right)
      this.touch.analogSteer = -normX;
      this.touch.analogActive = true;
      this.hud.setSteerNubVisual(normX);
    };
    if (wheelPad) {
      wheelPad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.audio.unlock();
        wheelPtr = e.pointerId;
        wheelPad.setPointerCapture?.(e.pointerId);
        updateWheelFromEvent(e);
      });
      wheelPad.addEventListener('pointermove', (e) => {
        if (wheelPtr !== e.pointerId) return;
        updateWheelFromEvent(e);
      });
      const releaseWheel = (e) => {
        if (wheelPtr !== null && e.pointerId !== undefined && e.pointerId !== wheelPtr) return;
        wheelPtr = null;
        this.touch.analogSteer = 0;
        this.touch.analogActive = false;
        this.hud.setSteerNubVisual(0);
      };
      wheelPad.addEventListener('pointerup', releaseWheel);
      wheelPad.addEventListener('pointercancel', releaseWheel);
    }

    // Touch Pedals & Classic Steer Buttons
    const hold = (id, down, up) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);
        el.classList.add('held');
        this.audio.unlock();
        down();
      });
      const finish = () => {
        el.classList.remove('held');
        up();
      };
      el.addEventListener('pointerup', finish);
      el.addEventListener('pointercancel', finish);
      el.addEventListener('lostpointercapture', finish);
    };
    hold('t-gas', () => (this.touch.gasHeld = true), () => (this.touch.gasHeld = false));
    hold('t-brake', () => (this.touch.brakeHeld = true), () => (this.touch.brakeHeld = false));
    hold('t-left', () => (this.touch.steerBtn = 1), () => (this.touch.steerBtn = 0));
    hold('t-right', () => (this.touch.steerBtn = -1), () => (this.touch.steerBtn = 0));
    hold('t-boost', () => (this.touch.boost = true), () => (this.touch.boost = false));
  }

  _readInput() {
    const autoGas = this.settings.values.touchMode === 'autogas' && this.settings.shouldShowTouchControls();
    let throttle = autoGas ? 1 : 0;
    if (this.touch.gasHeld) throttle = 1;
    if (this.touch.brakeHeld) throttle = -1;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle = 1;
    else if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle = -1;

    let steer = this.touch.analogActive ? this.touch.analogSteer : this.touch.steerBtn;
    let analogSteer = this.touch.analogActive;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
      steer = 1;
      analogSteer = false;
    } else if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
      steer = -1;
      analogSteer = false;
    }

    const boost = this.touch.boost || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Space');
    return { throttle, steer, analogSteer, boost };
  }

  _checkGatesAndPickups(dt) {
    if (this.game.comboTimer > 0) {
      this.game.comboTimer -= dt;
      if (this.game.comboTimer <= 0) this.game.combo = 1;
    }

    const g = this.river.getGateByIndex(this.game.nextGate);
    if (g) {
      const dist = Math.hypot(this.physics.x - g.x, this.physics.z - g.z);
      const passedAlongRiver = this.physics.z <= g.z - 8 && Math.abs(this.physics.x - g.x) < 46;
      if (dist < g.halfSpan + 7.5 || passedAlongRiver) {
        const isPerfect = dist < g.halfSpan * 0.48;
        this.game.nextGate += 1;
        this.game.combo = Math.min(8, this.game.combo + 1);
        this.game.maxCombo = Math.max(this.game.maxCombo, this.game.combo);
        this.game.comboTimer = 6.5;
        const pts = (isPerfect ? 220 : 150) * this.game.combo;
        this.game.score += pts;
        this.game.timeLeft += WORLD_CONFIG.checkpointBonusSec;
        this.physics.boost = Math.min(100, this.physics.boost + (isPerfect ? 34 : 25));
        this.audio.playGate();
        this.fx.burstSplash(g.x, 0.5, g.z, 0.9);
        const lbl = isPerfect ? this.hud.t().hud.perfectGate : this.hud.t().hud.checkpoint;
        this.hud.showBanner(`${lbl} · +${pts}`, 1.25);

        if (!this.game.infinite && g.isFinish) {
          this._endVoyage('finish');
        }
      }
    }

    // Track infinite sector progression (+300 exploration bonus every 900m new river sector!)
    if (this.game.infinite) {
      const curSector = Math.floor(Math.max(0, this.physics.progressM) / CHUNK_LENGTH) + 1;
      if (curSector > this.game.sector) {
        this.game.sector = curSector;
        this.game.score += 300;
        const q = this.physics.cachedQuery || this.river.query(this.physics.x, this.physics.z);
        const biomeNames = this.hud.lang === 'bn'
          ? ['সবুজ গিরিখাত', 'সেতু ও ফেরি ঘাট', 'পদ্মা ডেল্টা']
          : ['EMERALD GORGE', 'BRIDGE & GHAT', 'PADMA DELTA'];
        const bName = biomeNames[q.biome] || biomeNames[0];
        this.hud.showBanner(`${this.hud.t().hud.sectorReach} ${curSector} · ${bName} · +300`, 1.9);
      }
    }

    for (const p of this.world?.pickups || []) {
      if (p.collected) continue;
      if (Math.hypot(this.physics.x - p.x, this.physics.z - p.z) < 5.6) {
        p.collected = true;
        p.group.visible = false;
        if (p.type === 'coin') {
          this.game.coins += 1;
          this.game.score += 50 * this.game.combo;
          this.game.comboTimer = Math.max(this.game.comboTimer, 4.0);
          this.audio.playCoin();
        } else if (p.type === 'fuel') {
          this.physics.fuel = Math.min(100, this.physics.fuel + p.value);
          this.game.score += 80;
          this.audio.playPickup();
          this.hud.showBanner(this.hud.t().hud.refuel, 1.0);
        } else if (p.type === 'repair') {
          this.physics.hull = Math.min(this.physics.maxHull, this.physics.hull + p.value);
          this.game.score += 80;
          this.audio.playPickup();
          this.hud.showBanner(this.hud.t().hud.repair, 1.0);
        } else {
          this.game.coins += 5;
          this.physics.boost = Math.min(100, this.physics.boost + 45);
          this.game.score += 180;
          this.audio.playPickup();
        }
      }
    }

    for (const br of this.world?.boostRings || []) {
      if (br.cooldown <= 0 && Math.hypot(this.physics.x - br.x, this.physics.z - br.z) < br.radius + 2.4) {
        br.cooldown = 3.0;
        this.physics.boost = 100;
        this.physics.vx += Math.sin(this.physics.yaw) * 18;
        this.physics.vz += Math.cos(this.physics.yaw) * 18;
        this.game.score += 120;
        this.audio.playBoost();
        this.hud.showBanner(this.hud.t().hud.boostReady, 1.0);
      }
    }

    for (const tp of this.world?.turboPads || []) {
      if (tp.cooldown <= 0 && Math.hypot(this.physics.x - tp.x, this.physics.z - tp.z) < (tp.radius || 6.4)) {
        tp.cooldown = 2.5;
        this.physics.boost = Math.min(100, this.physics.boost + 35);
        this.physics.vx += Math.sin(this.physics.yaw) * 22;
        this.physics.vz += Math.cos(this.physics.yaw) * 22;
        this.game.score += 150;
        this.audio.playBoost();
        this.hud.showBanner('TURBO PAD! +150', 0.9);
      }
    }

    if (this.game.mode === 'race') {
      let rank = 1;
      for (const rv of this.world?.rivals || []) {
        if (rv.progressM > this.physics.progressM) rank += 1;
      }
      this.game.rank = rank;
    }

    if (this.game.mode !== 'cruise') {
      if (this.physics.hull <= 0) this._endVoyage('wrecked');
      else if (this.physics.fuel <= 0 && Math.hypot(this.physics.vx, this.physics.vz) < 2.2) this._endVoyage('outOfFuel');
      else if (this.game.mode === 'timetrial' && this.game.timeLeft <= 0) this._endVoyage('timeUp');
    }
  }

  _updateCamera(dt, weather) {
    const p = this.physics;
    const speedMag = Math.hypot(p.vx, p.vz);

    // Direct, single-stage camera heading follow:
    // Tracks boat yaw responsively without cascaded velYaw + double-lerp pendulum lag,
    // so Left/Right taps respond on frame 1 and settle cleanly without horizon dizziness!
    const camYawRate = this.cameraMode === 'close' ? 12.5 : 10.5;
    this.camYaw = lerpAngle(this.camYaw, p.yaw, Math.min(1, dt * camYawRate));

    const cfx = Math.sin(this.camYaw);
    const cfz = Math.cos(this.camYaw);
    const bfx = Math.sin(p.yaw);
    const bfz = Math.cos(p.yaw);
    const portX = Math.cos(this.camYaw);
    const portZ = -Math.sin(this.camYaw);
    const fovOff = this.settings.values.fovOffset || 0;
    const shakeScale = this.settings.values.cameraShake ?? 0.7;

    const useCockpitCam =
      (this.appState === 'playing' && this.cameraMode === 'cockpit') ||
      (this.appState === 'menu' && this.marinaHelmPreview);

    let targetFov = 60 + fovOff;

    if (useCockpitCam) {
      const dc = p.boat?.driverCam || { fov: 75 };
      targetFov = dc.fov + fovOff + (p.boosting ? 5 : 0);
      const nextFov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4.8));
      if (Math.abs(nextFov - this.lastFov) > 0.05) {
        this.camera.fov = nextFov;
        this.lastFov = nextFov;
        this.camera.updateProjectionMatrix();
      }
      this.cockpit.applyDriverCamera(dt, p, this.worldTime, this.settings, this.orbit.dragging);
    } else {
      if (this.appState === 'menu') {
        const aspect = window.innerWidth / Math.max(1, window.innerHeight);
        const portraitZoom = aspect < 1.0 ? 1.0 / Math.max(0.54, aspect * 1.08) : 1.0;
        const ang = (this.orbit.dragging ? 0 : this.worldTime * 0.18) + 0.62 + this.marinaYawOffset;
        const boatLenScale = Math.max(0.82, (p.boat?.length || 7.4) / 7.4);
        const dist = 11.4 * boatLenScale * portraitZoom;
        this._targetPos.set(
          p.x + Math.sin(ang) * dist,
          3.9 * Math.sqrt(portraitZoom) + Math.sin(this.worldTime * 0.4) * 0.4,
          p.z + Math.cos(ang) * dist
        );
        const portraitShiftY = aspect < 0.85 ? -1.45 : 0.85;
        this._targetLook.set(p.x - (aspect > 1.2 ? 0.8 : 0.0), portraitShiftY, p.z);
        this.camPos.lerp(this._targetPos, Math.min(1, dt * 5));
        this.camLook.lerp(this._targetLook, Math.min(1, dt * 5));
        targetFov = 54;
      } else {
        targetFov = 60 + fovOff + Math.min(12, (speedMag / 55) * 10) + (p.boosting ? 5 : 0);

        if (this.cameraMode === 'chase') {
          const back = 13.0 + Math.min(3.2, speedMag * 0.052);
          const up = 4.9 + Math.min(1.6, speedMag * 0.024);
          this._targetPos.set(p.x - cfx * back, Math.max(2.3, p.y * 0.55 + up), p.z - cfz * back);
          this._targetLook.set(p.x + bfx * 16.5, p.y * 0.55 + 1.35, p.z + bfz * 16.5);
        } else if (this.cameraMode === 'close') {
          this._targetPos.set(p.x - cfx * 8.2, Math.max(1.7, p.y * 0.55 + 2.85), p.z - cfz * 8.2);
          this._targetLook.set(p.x + bfx * 17.5, p.y * 0.55 + 1.15, p.z + bfz * 17.5);
          targetFov += 4;
        } else if (this.cameraMode === 'side') {
          this._targetPos.set(p.x - portX * 14.0 - cfx * 2.5, Math.max(2.2, p.y * 0.55 + 3.9), p.z - portZ * 14.0 - cfz * 2.5);
          this._targetLook.set(p.x + bfx * 3.5, p.y * 0.55 + 1.0, p.z + bfz * 3.5);
        } else if (this.cameraMode === 'aerial') {
          this._targetPos.set(p.x - cfx * 20, 42, p.z - cfz * 20);
          this._targetLook.set(p.x + bfx * 20, 0, p.z + bfz * 20);
          targetFov = 58 + fovOff * 0.5;
        } else {
          const cy = Math.cos(this.orbit.pitch);
          this._targetPos.set(
            p.x + Math.sin(this.orbit.yaw + p.yaw) * cy * this.orbit.dist,
            Math.max(1.8, p.y + Math.sin(this.orbit.pitch) * this.orbit.dist + 2.0),
            p.z + Math.cos(this.orbit.yaw + p.yaw) * cy * this.orbit.dist
          );
          this._targetLook.set(p.x, p.y * 0.55 + 1.1, p.z);
        }

        const xzFollow = Math.min(1, dt * 18.5);
        const yFollow = Math.min(1, dt * 7.5);
        this.camPos.x += (this._targetPos.x - this.camPos.x) * xzFollow;
        this.camPos.z += (this._targetPos.z - this.camPos.z) * xzFollow;
        this.camPos.y += (this._targetPos.y - this.camPos.y) * yFollow;
        this.camLook.x += (this._targetLook.x - this.camLook.x) * xzFollow;
        this.camLook.z += (this._targetLook.z - this.camLook.z) * xzFollow;
        this.camLook.y += (this._targetLook.y - this.camLook.y) * yFollow;
      }

      const nextFov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4.5));
      if (Math.abs(nextFov - this.lastFov) > 0.05) {
        this.camera.fov = nextFov;
        this.lastFov = nextFov;
        this.camera.updateProjectionMatrix();
      }

      const shake = this.physics.screenShake * 0.22 * shakeScale;
      this.camera.position.set(
        this.camPos.x + Math.sin(this.worldTime * 39) * shake,
        this.camPos.y + Math.cos(this.worldTime * 47) * shake,
        this.camPos.z + Math.sin(this.worldTime * 31) * shake
      );
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.camLook);
    }

    const wp = weather.sunPos;
    this.sunLight.position.set(p.x + wp[0] * 0.65, wp[1] * 0.85, p.z + wp[2] * 0.65);
    this.sunLight.target.position.set(p.x, 0, p.z);
    this.sunLight.target.updateMatrixWorld();
    this.skyDome.position.set(p.x, 0, p.z);
  }

  _updateAutoQualityGovernor(rawDt) {
    if (rawDt <= 0 || rawDt > 0.5) return;
    const instFps = 1.0 / rawDt;
    this.fpsSmoothed = THREE.MathUtils.lerp(this.fpsSmoothed, instFps, 0.08);

    if (this.appState === 'playing' && this.settings.values.quality === 'auto') {
      if (this.fpsSmoothed < 34) {
        this.lowFpsTimer += rawDt;
        if (this.lowFpsTimer > 1.5) {
          this.lowFpsTimer = 0;
          if (this.autoTier === 'ultra') this.autoTier = 'high';
          else if (this.autoTier === 'high') this.autoTier = 'medium';
          else if (this.autoTier === 'medium') this.autoTier = 'low';
          else return;
          this._applyQualitySettings();
        }
      } else {
        this.lowFpsTimer = Math.max(0, this.lowFpsTimer - rawDt * 0.5);
      }
    }
  }

  _frame() {
    if (this.contextLost) return;

    // Freeze heavy 3D rendering while Paused or reading Options/Guide modals (0% GPU/battery drain!)
    const modalPaused = this.appState === 'paused' || this.settingsOpen || this.guideOpen;
    if (modalPaused) {
      if (this.needsStaticRender) {
        this.needsStaticRender = false;
        this.renderer.render(this.scene, this.camera);
      }
      return;
    }

    const rawDt = this.clock.getDelta();
    this._updateAutoQualityGovernor(rawDt);
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    const weather = WEATHER_PRESETS[this.selectedWeather] || WEATHER_PRESETS.day;

    this.worldTime += dt;
    this.skyUniforms.uTime.value = this.worldTime;

    const gNext = this.river.getGateByIndex(this.game.nextGate);

    if (this.appState === 'menu') {
      const q = this.physics.cachedQuery || this.river.query(this.physics.x, this.physics.z);
      const wh = evaluateRiverWave(this.physics.x, this.physics.z, this.worldTime, q.rapids, weather.waveScale);
      this.boatRoot.position.set(this.physics.x, wh, this.physics.z);
      this.boatRoot.rotation.set(
        Math.sin(this.worldTime * 1.4) * 0.028,
        this.physics.yaw + Math.sin(this.worldTime * 0.45) * 0.03,
        Math.cos(this.worldTime * 1.15) * 0.032
      );
      this.world?.update(this.worldTime, dt, 0, weather, weather.waveScale, this.physics.z, false, 0, 0);
      this.wildlife?.update(this.worldTime, dt, null, this.physics.z);
      this.cockpit.update(
        dt,
        this.marinaHelmPreview,
        this.physics,
        this.game,
        weather,
        gNext,
        this.worldTime,
        this.settings,
        this.world?.traffic || null,
        this.river.boulders
      );
    } else if (this.appState === 'playing') {
      this.game.elapsed += dt;
      if (this.game.mode === 'timetrial') this.game.timeLeft -= dt;

      // Stream fresh infinite river chunks seamlessly ahead beyond fog horizon!
      this.world?.ensureAhead(this.physics.z);

      const input = this._readInput();
      const trafficList = [
        ...(this.world?.traffic || []),
        ...(this.world?.rivals?.filter((r) => r.mesh.visible) || []),
      ];

      this.physics.step(
        dt,
        input,
        this.worldTime,
        weather,
        trafficList,
        this.game.mode,
        {
          onBump: (x, z) => {
            this.audio.playSplash();
            this.fx?.burstSplash(x, 0.3, z, 0.55);
          },
          onImpact: (x, z, dmg) => {
            this.audio.playImpact(dmg);
            this.fx?.burstSplash(x, 0.45, z, Math.min(1.6, 0.55 + dmg * 0.09));
            this.cockpit.triggerSpray(0.65);
            const dmgText = this.game.mode === 'cruise' ? '' : ` -${Math.round(dmg)}`;
            this.hud.showBanner(`${this.hud.t().hud.collisionHit}${dmgText}`, 0.85);
          },
          onSplash: (x, z, airSec, impact) => {
            this.audio.playSplash();
            this.fx?.burstSplash(x, 0.25, z, 1.3 + Math.min(1.1, impact * 0.045));
            this.cockpit.triggerSpray(0.85);
            const bonus = Math.round(airSec * 140);
            this.game.score += bonus;
            this.hud.showBanner(`${this.hud.t().hud.airtime} ${airSec.toFixed(1)}s · +${bonus}`, 1.25);
          },
          onNearMiss: () => {
            this.game.score += 120 * this.game.combo;
            this.physics.boost = Math.min(100, this.physics.boost + 15);
            this.audio.playNearMiss();
            this.hud.showBanner(`${this.hud.t().hud.nearMiss} · +${120 * this.game.combo}`, 1.0);
          },
        },
        this.settings.values
      );

      this.boatRoot.position.set(this.physics.x, this.physics.y, this.physics.z);
      this.boatRoot.rotation.set(this.physics.pitch, this.physics.yaw, this.physics.roll);

      this.world?.update(
        this.worldTime,
        dt,
        this.game.nextGate,
        weather,
        weather.waveScale,
        this.physics.z,
        this.game.mode === 'race',
        this.game.elapsed,
        this.physics.progressM
      );
      this.wildlife?.update(this.worldTime, dt, (sx, sz) => this.fx?.burstSplash(sx, 0.1, sz, 0.4), this.physics.z);
      this.fx?.update(dt, this.physics, weather, this.camera.position, () => this.audio.playThunder());
      this._checkGatesAndPickups(dt);

      this.hud.updateLive(
        dt,
        this.physics,
        this.game,
        this.world?.traffic || [],
        this.world?.rivals || [],
        this.world?.pickups || [],
        this.fx?.lightningFlash || 0,
        this.fpsSmoothed,
        this.activeQualityTier
      );

      this.cockpit.update(
        dt,
        this.cameraMode === 'cockpit',
        this.physics,
        this.game,
        weather,
        gNext,
        this.worldTime,
        this.settings,
        trafficList,
        this.river.boulders
      );
    } else if (this.appState === 'results') {
      const wh = evaluateRiverWave(this.physics.x, this.physics.z, this.worldTime, 0.2, weather.waveScale);
      this.boatRoot.position.y = wh;
    }

    const activeEntry = this.fleetEntries.get(this.selectedBoatId);
    if (activeEntry && activeEntry.mesh.visible) {
      activeEntry.lightsRig?.update(this.lightsOn, this.worldTime);
    }

    if (this.fx) {
      this.sunLight.intensity = weather.sunIntensity + this.fx.lightningFlash * 5.0;
    }

    const speedMag = Math.hypot(this.physics.vx, this.physics.vz);
    this.audio.updateContinuous(
      this.appState === 'playing',
      speedMag,
      this.physics.boat ? this.physics.boat.enginePitch : 1.0,
      this.physics.boosting,
      this.physics.inRapids,
      weather.rainIntensity,
      this.lightsOn && Boolean(this.physics.boat?.hasSiren),
      this.worldTime
    );

    this._updateCamera(dt, weather);
    this.renderer.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  window.__padmaFury = new PadmaFuryApp();
});
