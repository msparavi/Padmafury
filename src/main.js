import * as THREE from 'three';
import { BOAT_CATALOG, CAMERA_MODES, WEATHER_KEYS, WEATHER_PRESETS, WORLD_CONFIG } from './core/config.js';
import { AssetLibrary } from './core/assetLoader.js';
import { RiverWorldData } from './world/riverSpline.js';
import { createRiverWater, createTerrainMesh, evaluateRiverWave } from './world/water.js';
import { buildLandmarksAndProps } from './world/landmarks.js';
import { buildWildlife } from './world/wildlife.js';
import { buildTrafficAndRivals } from './world/traffic.js';
import { BoatPhysics } from './physics/boatPhysics.js';
import { attachBoatLights, EffectsSystem } from './fx/effects.js';
import { CockpitRig } from './fx/cockpitRig.js';
import { AudioEngine } from './audio/audioEngine.js';
import { HudManager } from './ui/hud.js';

class PadmaFuryApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.river = new RiverWorldData();
    this.hud = new HudManager(this.river);

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      });
    } catch (err) {
      console.error('WebGL initialization failed:', err);
      this.hud.setLoading(1, 'WebGL unavailable on this device');
      return;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.contextLost = false;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.hud.showBanner(this.hud.t().hud.webglLost, 4.0);
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.clock.getDelta();
    });

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 3400);
    this.scene.add(this.camera); // Required so camera-attached Driver CockpitRig renders!
    this.lastFov = 62;

    this.cockpit = new CockpitRig(this.camera);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envCache = new Map();

    this.assets = new AssetLibrary();
    this.physics = new BoatPhysics(this.river);
    this.audio = new AudioEngine();

    // State
    this.appState = 'loading'; // loading | menu | playing | paused | results
    this.selectedBoatId = 'hydroplane';
    this.selectedMode = 'voyage';
    this.selectedWeather = 'day';
    this.cameraMode = 'chase';
    this.prevNonDriverCam = 'chase';
    this.lightsOn = false;

    this.game = {
      mode: 'voyage',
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

    // Input
    this.keys = new Set();
    this.touch = { throttle: 0, steer: 0, boost: false };
    this.orbit = { yaw: 0.45, pitch: 0.28, dist: 16.5, dragging: false, lastX: 0, lastY: 0 };

    // Smooth camera state
    this.camPos = new THREE.Vector3(0, 12, 65);
    this.camLook = new THREE.Vector3(0, 2, 20);
    this.camPitchSmoothed = 0;
    this.camRollSmoothed = 0;

    // Active boat 3D mesh container
    this.boatRoot = new THREE.Group();
    this.boatRoot.name = 'PlayerBoatRoot';
    this.boatRoot.rotation.order = 'YXZ';
    this.scene.add(this.boatRoot);
    this.boatModel = null;
    this.boatLightsRig = null;

    // Timers & scratch vectors
    this.clock = new THREE.Clock();
    this.worldTime = 0;
    this.prevBoatX = 0;
    this.prevBoatZ = 0;
    this._targetPos = new THREE.Vector3();
    this._targetLook = new THREE.Vector3();

    this._initLightsAndSky();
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
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 420;
    const d = 115;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Rich Procedural Atmospheric Sky Dome: 3-stop gradient, drifting FBM clouds, sun/moon glow & stars!
    const skyGeo = new THREE.SphereGeometry(2500, 32, 20);
    this.skyUniforms = {
      uTime: { value: 0 },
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
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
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
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.05;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
          col = mix(col, uTop, smoothstep(0.18, 0.92, h));

          // Sun disc + warm atmospheric scattering halo
          float sunDot = max(dot(dir, uSunDir), 0.0);
          col += uSunColor * pow(sunDot, 280.0) * (1.8 - uMoon * 0.9);
          col += uSunColor * pow(sunDot, 10.0) * (0.28 - uMoon * 0.14);

          // Twinkling night starfield
          if (uStars > 0.01 && dir.y > 0.04) {
            vec2 sp = floor(dir.xz / max(0.08, dir.y) * 95.0);
            float sh = hash(sp);
            float twinkle = 0.72 + 0.28 * sin(uTime * 2.4 + sh * 40.0);
            float star = step(0.994, sh) * twinkle * smoothstep(0.04, 0.35, dir.y);
            col += vec3(0.88, 0.94, 1.0) * star * uStars;
          }

          // Soft moon disc at night
          if (uMoon > 0.01) {
            float m = smoothstep(0.9965, 0.9985, sunDot);
            col = mix(col, vec3(0.95, 0.97, 1.0) * 1.15, m * uMoon);
          }

          // Layered drifting clouds
          if (dir.y > 0.02) {
            vec2 cUv = dir.xz / (dir.y + 0.18) * 1.45 + vec2(uTime * 0.011, uTime * 0.006);
            float n = fbm(cUv);
            float thresh = mix(0.68, 0.28, uCloudDensity);
            float cloud = smoothstep(thresh, thresh + 0.28, n);
            float shade = fbm(cUv + vec2(0.45, 0.3));
            vec3 cCol = mix(uCloudShadow, uCloudColor, clamp(shade * 1.25, 0.0, 1.0));
            cCol += uSunColor * pow(sunDot, 5.0) * 0.24;
            float fade = smoothstep(0.02, 0.22, dir.y);
            col = mix(col, cCol, cloud * fade * 0.85);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyDome);
  }

  async _boot() {
    this.hud.setLoading(0.02, 'initializing');
    await this.assets.loadAll((pct, label) => this.hud.setLoading(pct, label));

    this.terrain = createTerrainMesh(this.river, this.assets);
    this.scene.add(this.terrain);

    this.water = createRiverWater(this.river, this.assets, WEATHER_PRESETS[this.selectedWeather]);
    this.scene.add(this.water);

    this.landmarks = buildLandmarksAndProps(this.scene, this.river, this.assets);
    this.wildlife = buildWildlife(this.scene, this.river, this.assets);
    this.trafficSys = buildTrafficAndRivals(this.scene, this.river, this.assets);
    this.fx = new EffectsSystem(this.scene, this.assets);

    this._applyWeather(this.selectedWeather, false);

    this._setPlayerBoat(this.selectedBoatId);
    this.physics.reset(this._getBoatDef(this.selectedBoatId));
    this.prevBoatX = this.physics.x;
    this.prevBoatZ = this.physics.z;

    this._refreshSelectors();
    this.hud.setModeActive(this.selectedMode);

    this.appState = 'menu';
    this.hud.updateScreens('menu');
    this.hud.hideLoading();

    this.clock.getDelta();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  _refreshSelectors() {
    this.hud.buildSelectors({
      selectedBoat: this.selectedBoatId,
      selectedMode: this.selectedMode,
      selectedWeather: this.selectedWeather,
      selectedCam: this.cameraMode,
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

  _setPlayerBoat(id) {
    this.selectedBoatId = id;
    const def = this._getBoatDef(id);
    if (this.boatLightsRig) {
      this.boatLightsRig.dispose?.();
      this.boatLightsRig = null;
    }
    if (this.boatModel) {
      this.boatRoot.remove(this.boatModel);
      this.boatModel = null;
    }
    const mesh = this.assets.cloneNormalized(`boat_${id}`, { length: def.length, bottomAtZero: true });
    if (mesh) {
      mesh.position.y = -def.draft;
      if (def.bowSign < 0) mesh.rotation.y = Math.PI;
      this.boatLightsRig = attachBoatLights(mesh, def, this.assets);
      this.boatRoot.add(mesh);
      this.boatModel = mesh;
    }
    this.physics.boat = def;
    this.physics.hull = def.maxHull;
    this.physics.maxHull = def.maxHull;
    this.cockpit.setStyle(def.driverCam?.style || 'racing', Boolean(def.hasSiren));
    this.hud.updateBoatCard(id);
  }

  setCameraMode(camId, notify = false) {
    if (!CAMERA_MODES.includes(camId)) return;
    if (this.cameraMode !== 'cockpit') this.prevNonDriverCam = this.cameraMode;
    this.cameraMode = camId;
    this.hud.setCameraActive(camId);
    if (notify && this.appState === 'playing') {
      this.hud.showBanner(this.hud.t().cameras[camId].toUpperCase(), 0.9);
    }
  }

  toggleDriverView() {
    if (this.appState !== 'playing') return;
    if (this.cameraMode === 'cockpit') {
      this.setCameraMode(this.prevNonDriverCam || 'chase', true);
    } else {
      this.setCameraMode('cockpit', true);
    }
  }

  async _applyWeather(weatherId, notify = false) {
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

    if (this.water) {
      const u = this.water.userData.uniforms;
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

    if (this.envCache.has(weatherId)) {
      this.scene.environment = this.envCache.get(weatherId);
    } else {
      const hdr = await this.assets.loadHDRI(weatherId, w.hdri);
      if (hdr && this.selectedWeather === weatherId) {
        const envRT = this.pmrem.fromEquirectangular(hdr);
        this.envCache.set(weatherId, envRT.texture);
        this.scene.environment = envRT.texture;
      }
    }

    if (notify && this.appState === 'playing') {
      this.hud.showBanner(this.hud.t().weather[weatherId].toUpperCase(), 1.1);
    }
  }

  startVoyage() {
    this.audio.unlock();
    const def = this._getBoatDef(this.selectedBoatId);
    this.physics.reset(def);
    this.prevBoatX = this.physics.x;
    this.prevBoatZ = this.physics.z;
    this.fx?.resetWake();
    this.landmarks?.resetPickups();
    this.trafficSys?.resetRivals(this.selectedMode === 'race');

    this.game = {
      mode: this.selectedMode,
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

    const fx = Math.sin(this.physics.yaw);
    const fz = Math.cos(this.physics.yaw);
    this.camPos.set(this.physics.x - fx * 14, 6.6, this.physics.z - fz * 14);
    this.camLook.set(this.physics.x + fx * 14, 1.5, this.physics.z + fz * 14);
    this.camPitchSmoothed = 0;
    this.camRollSmoothed = 0;

    this.hud.setCameraActive(this.cameraMode);
    this.appState = 'playing';
    this.hud.updateScreens('playing');
    this.hud.setModeActive(this.selectedMode);
    this.hud.showBanner(this.hud.t().modes[this.selectedMode].name.toUpperCase(), 1.8);
    this.audio.playFoghorn();
    this.clock.getDelta();
  }

  togglePause() {
    if (this.appState === 'playing') {
      this.appState = 'paused';
      this.hud.updateScreens('paused');
    } else if (this.appState === 'paused') {
      this.appState = 'playing';
      this.clock.getDelta();
      this.hud.updateScreens('playing');
    }
  }

  goToGarage() {
    this.appState = 'menu';
    this.cockpit.root.visible = false;
    this.fx?.resetWake();
    this.trafficSys?.resetRivals(false);
    this.physics.reset(this._getBoatDef(this.selectedBoatId));
    this.hud.updateScreens('menu');
  }

  _recoverBoat() {
    if (this.appState !== 'playing') return;
    this.physics.recoverToChannel();
    this.fx?.resetWake();
    this.hud.showBanner(this.hud.t().hud.recovered, 1.1);
  }

  _endVoyage(titleKey) {
    if (this.game.finished) return;
    this.game.finished = true;
    this.appState = 'results';
    this.cockpit.root.visible = false;
    const hullPct = (this.physics.hull / Math.max(1, this.physics.maxHull)) * 100;
    const isWin = titleKey === 'finish';
    let stars = 0;
    if (isWin) {
      stars = this.game.elapsed <= WORLD_CONFIG.parGold || this.game.rank === 1 ? 3 : this.game.elapsed <= WORLD_CONFIG.parSilver ? 2 : 1;
      this.audio.playFinish();
    } else {
      this.audio.playImpact(20);
    }

    this.hud.showResults({
      titleKey,
      score: this.game.score + (isWin ? Math.round(hullPct * 5) : 0),
      elapsed: this.game.elapsed,
      topSpeedKts: this.physics.topSpeed * 1.9438,
      coins: this.game.coins,
      hullPct,
      airTime: this.physics.airTimeTotal,
      rank: this.game.rank,
      maxCombo: this.game.maxCombo,
      stars,
      isRace: this.game.mode === 'race',
    });
    this.hud.updateScreens('results');
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      if (!this.renderer) return;
      this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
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

      if (e.code === 'KeyP' || e.code === 'Escape') {
        this.togglePause();
      } else if (e.code === 'KeyC' && this.appState === 'playing') {
        const idx = (CAMERA_MODES.indexOf(this.cameraMode) + 1) % CAMERA_MODES.length;
        this.setCameraMode(CAMERA_MODES[idx], true);
      } else if (e.code === 'KeyF' && this.appState === 'playing') {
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
      } else if (e.code === 'Enter' && this.appState === 'menu') {
        this.startVoyage();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // Clear stuck keys if tab loses focus
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.touch.throttle = 0;
      this.touch.steer = 0;
      this.touch.boost = false;
      this.orbit.dragging = false;
    });

    // Pointer drag & wheel for Orbit camera
    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      if (this.cameraMode !== 'orbit' && this.appState !== 'menu') return;
      this.orbit.dragging = true;
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.orbit.dragging) return;
      const dx = e.clientX - this.orbit.lastX;
      const dy = e.clientY - this.orbit.lastY;
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;
      this.orbit.yaw -= dx * 0.007;
      this.orbit.pitch = THREE.MathUtils.clamp(this.orbit.pitch + dy * 0.005, 0.08, 1.25);
    });
    window.addEventListener('pointerup', () => {
      this.orbit.dragging = false;
    });
    this.canvas.addEventListener('wheel', (e) => {
      if (this.cameraMode === 'orbit') {
        this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + e.deltaY * 0.015, 7, 46);
      }
    }, { passive: true });

    // UI Buttons
    document.getElementById('btn-launch')?.addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-restart')?.addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-play-again')?.addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-garage')?.addEventListener('click', () => this.goToGarage());
    document.getElementById('btn-results-garage')?.addEventListener('click', () => this.goToGarage());
    document.getElementById('btn-hud-pause')?.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-hud-driver')?.addEventListener('click', () => this.toggleDriverView());
    document.getElementById('btn-hud-recover')?.addEventListener('click', () => this._recoverBoat());
    document.getElementById('btn-hud-controls')?.addEventListener('click', () => this.hud.toggleTouchPads());
    document.getElementById('btn-hud-horn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playFoghorn();
      this.wildlife?.scatterNear(this.physics.x, this.physics.z);
    });
    document.getElementById('btn-hud-lights')?.addEventListener('click', () => {
      this.lightsOn = !this.lightsOn;
      this.hud.setLightsActive(this.lightsOn);
    });
    document.getElementById('btn-hud-weather')?.addEventListener('click', () => {
      const idx = (WEATHER_KEYS.indexOf(this.selectedWeather) + 1) % WEATHER_KEYS.length;
      this._applyWeather(WEATHER_KEYS[idx], true);
    });

    const toggleMute = () => {
      this.audio.unlock();
      this.audio.setMuted(!this.audio.muted);
      document.getElementById('btn-sound-title')?.classList.toggle('active', !this.audio.muted);
      document.getElementById('btn-hud-sound')?.classList.toggle('active', !this.audio.muted);
    };
    document.getElementById('btn-sound-title')?.addEventListener('click', toggleMute);
    document.getElementById('btn-hud-sound')?.addEventListener('click', toggleMute);

    document.getElementById('btn-lang')?.addEventListener('click', () => {
      this.hud.lang = this.hud.lang === 'en' ? 'bn' : 'en';
      this._refreshSelectors();
    });

    // Touch / On-screen driving pad bindings
    const hold = (id, down, up) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);
        this.audio.unlock();
        down();
      });
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    };
    hold('t-gas', () => (this.touch.throttle = 1), () => (this.touch.throttle = 0));
    hold('t-brake', () => (this.touch.throttle = -1), () => (this.touch.throttle = 0));
    hold('t-left', () => (this.touch.steer = 1), () => (this.touch.steer = 0));
    hold('t-right', () => (this.touch.steer = -1), () => (this.touch.steer = 0));
    hold('t-boost', () => (this.touch.boost = true), () => (this.touch.boost = false));
  }

  _readInput() {
    let throttle = this.touch.throttle;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle = 1;
    else if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle = -1;

    let steer = this.touch.steer;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer = 1;
    else if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer = -1;

    const boost = this.touch.boost || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Space');
    return { throttle, steer, boost };
  }

  _checkGatesAndPickups(dt) {
    if (this.game.comboTimer > 0) {
      this.game.comboTimer -= dt;
      if (this.game.comboTimer <= 0) this.game.combo = 1;
    }

    // Active checkpoint gate detection (generous radial OR crossed spline progress line!)
    const g = this.river.gates[this.game.nextGate];
    if (g) {
      const dist = Math.hypot(this.physics.x - g.x, this.physics.z - g.z);
      const passedAlongRiver = this.physics.riverT >= g.t + 0.004 && Math.abs(this.physics.x - g.x) < 42;
      if (dist < g.halfSpan + 7.5 || passedAlongRiver) {
        this.game.nextGate += 1;
        this.game.combo = Math.min(8, this.game.combo + 1);
        this.game.maxCombo = Math.max(this.game.maxCombo, this.game.combo);
        this.game.comboTimer = 6.5;
        this.game.score += 150 * this.game.combo;
        this.game.timeLeft += WORLD_CONFIG.checkpointBonusSec;
        this.physics.boost = Math.min(100, this.physics.boost + 26);
        this.audio.playGate();
        this.fx.burstSplash(g.x, 0.5, g.z, 0.9);
        this.hud.showBanner(`${this.hud.t().hud.checkpoint} · +${150 * this.game.combo}`, 1.25);

        if (this.game.nextGate >= this.river.gates.length) {
          if (this.game.mode === 'cruise') {
            this.game.nextGate = 0;
            this.landmarks.resetPickups();
          } else {
            this._endVoyage('finish');
          }
        }
      }
    }

    // Pickups
    for (const p of this.landmarks.pickups) {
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

    // Boost rings
    for (const br of this.landmarks.boostRings) {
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

    if (this.game.mode === 'race') {
      let rank = 1;
      for (const rv of this.trafficSys.rivals) {
        if (rv.t > this.physics.riverT) rank += 1;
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
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const portX = Math.cos(p.yaw);
    const portZ = -Math.sin(p.yaw);
    let targetFov = 60;
    let applyDriverTilt = false;

    if (this.appState === 'menu') {
      const ang = this.worldTime * 0.24 + 0.55;
      const dist = 12.2;
      this._targetPos.set(
        p.x + Math.sin(ang) * dist,
        4.4 + Math.sin(this.worldTime * 0.4) * 0.55,
        p.z + Math.cos(ang) * dist
      );
      this._targetLook.set(p.x - 1.0, 1.15, p.z);
      this.camPos.lerp(this._targetPos, Math.min(1, dt * 4));
      this.camLook.lerp(this._targetLook, Math.min(1, dt * 4));
      targetFov = 54;
    } else {
      const speedMag = Math.hypot(p.vx, p.vz);
      targetFov = 60 + Math.min(15, (speedMag / 55) * 13) + (p.boosting ? 7 : 0);

      if (this.cameraMode === 'chase') {
        const back = 13.6 + Math.min(4.0, speedMag * 0.06);
        const up = 5.2 + Math.min(2.1, speedMag * 0.03);
        this._targetPos.set(p.x - fx * back, Math.max(2.0, p.y + up), p.z - fz * back);
        this._targetLook.set(p.x + fx * 16, p.y + 1.4, p.z + fz * 16);
      } else if (this.cameraMode === 'close') {
        this._targetPos.set(p.x - fx * 8.4, Math.max(1.5, p.y + 2.9), p.z - fz * 8.4);
        this._targetLook.set(p.x + fx * 18, p.y + 1.1, p.z + fz * 18);
        targetFov += 4;
      } else if (this.cameraMode === 'cockpit') {
        const dc = p.boat?.driverCam || { eyeY: 1.9, eyeZ: 0.6, fov: 72 };
        this._targetPos.set(p.x + fx * dc.eyeZ, p.y + dc.eyeY, p.z + fz * dc.eyeZ);
        this._targetLook.set(p.x + fx * 42, p.y + dc.eyeY - 1.15 - p.pitch * 10, p.z + fz * 42);
        targetFov = dc.fov + (p.boosting ? 7 : 0);
        applyDriverTilt = true;
      } else if (this.cameraMode === 'side') {
        // True starboard (-port) broadside view!
        this._targetPos.set(p.x - portX * 14.5 - fx * 2.5, Math.max(2.2, p.y + 4.0), p.z - portZ * 14.5 - fz * 2.5);
        this._targetLook.set(p.x + fx * 3.5, p.y + 1.0, p.z + fz * 3.5);
      } else if (this.cameraMode === 'aerial') {
        this._targetPos.set(p.x - fx * 20, 42, p.z - fz * 20);
        this._targetLook.set(p.x + fx * 20, 0, p.z + fz * 20);
        targetFov = 58;
      } else {
        const cy = Math.cos(this.orbit.pitch);
        this._targetPos.set(
          p.x + Math.sin(this.orbit.yaw + p.yaw) * cy * this.orbit.dist,
          Math.max(1.8, p.y + Math.sin(this.orbit.pitch) * this.orbit.dist + 2.0),
          p.z + Math.cos(this.orbit.yaw + p.yaw) * cy * this.orbit.dist
        );
        this._targetLook.set(p.x, p.y + 1.2, p.z);
      }

      if (this.cameraMode === 'cockpit') {
        this.camPos.copy(this._targetPos);
        this.camLook.lerp(this._targetLook, Math.min(1, dt * 16));
      } else {
        this.camPos.lerp(this._targetPos, Math.min(1, dt * 6.5));
        this.camLook.lerp(this._targetLook, Math.min(1, dt * 9.0));
      }
    }

    const nextFov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4.5));
    if (Math.abs(nextFov - this.lastFov) > 0.05) {
      this.camera.fov = nextFov;
      this.lastFov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    const shake = this.physics.screenShake * 0.42;
    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake,
      this.camPos.y + (Math.random() - 0.5) * shake,
      this.camPos.z + (Math.random() - 0.5) * shake
    );
    this.camera.lookAt(this.camLook);

    // Subtle damped banking tilt in Driver View for visceral boat feel!
    if (applyDriverTilt) {
      this.camRollSmoothed = THREE.MathUtils.lerp(this.camRollSmoothed, -p.roll * 0.65, Math.min(1, dt * 8));
      this.camera.rotateZ(this.camRollSmoothed);
    }

    // Keep shadow frustum & sky dome centered on player boat
    const wp = weather.sunPos;
    this.sunLight.position.set(p.x + wp[0] * 0.65, wp[1] * 0.85, p.z + wp[2] * 0.65);
    this.sunLight.target.position.set(p.x, 0, p.z);
    this.sunLight.target.updateMatrixWorld();
    this.skyDome.position.set(p.x, 0, p.z);
  }

  _frame() {
    if (this.contextLost) return;
    const dt = Math.min(0.05, Math.max(0.001, this.clock.getDelta()));
    const weather = WEATHER_PRESETS[this.selectedWeather] || WEATHER_PRESETS.day;

    if (this.appState !== 'paused') {
      this.worldTime += dt;
    }

    this.skyUniforms.uTime.value = this.worldTime;
    if (this.water) {
      this.water.userData.uniforms.uTime.value = this.worldTime;
    }

    const gNext = this.river.gates[Math.min(15, this.game.nextGate)];
    const distNext = gNext ? Math.round(Math.hypot(gNext.x - this.physics.x, gNext.z - this.physics.z)) : 0;

    if (this.appState === 'menu') {
      const q = this.river.query(this.physics.x, this.physics.z);
      const wh = evaluateRiverWave(this.physics.x, this.physics.z, this.worldTime, q.rapids, weather.waveScale);
      this.boatRoot.position.set(this.physics.x, wh, this.physics.z);
      this.boatRoot.rotation.set(
        Math.sin(this.worldTime * 1.5) * 0.032,
        this.physics.yaw + Math.sin(this.worldTime * 0.45) * 0.035,
        Math.cos(this.worldTime * 1.2) * 0.036
      );
      this.trafficSys?.update(this.worldTime, dt, weather.waveScale, false, 0, 0);
      this.landmarks?.update(this.worldTime, dt, 0, weather, weather.waveScale);
      this.wildlife?.update(this.worldTime, dt);
      this.cockpit.root.visible = false;
    } else if (this.appState === 'playing') {
      this.game.elapsed += dt;
      if (this.game.mode === 'timetrial') this.game.timeLeft -= dt;

      const input = this._readInput();
      const trafficList = [
        ...(this.trafficSys?.traffic || []),
        ...(this.trafficSys?.rivals?.filter((r) => r.mesh.visible) || []),
      ];

      this.physics.step(dt, input, this.worldTime, weather, trafficList, this.game.mode, {
        onBump: () => {
          this.audio.playSplash();
        },
        onImpact: (x, z, dmg) => {
          this.audio.playImpact(dmg);
          this.fx?.burstSplash(x, 0.4, z, Math.min(1.4, dmg * 0.09));
          this.cockpit.triggerSpray(0.55);
        },
        onSplash: (x, z, airSec, impact) => {
          this.audio.playSplash();
          this.fx?.burstSplash(x, 0.25, z, 1.3 + Math.min(1.1, impact * 0.045));
          this.cockpit.triggerSpray(0.85);
          const bonus = Math.round(airSec * 140);
          this.game.score += bonus;
          this.hud.showBanner(`${this.hud.t().hud.airtime} ${airSec.toFixed(1)}s · +${bonus}`, 1.25);
        },
      });

      this.boatRoot.position.set(this.physics.x, this.physics.y, this.physics.z);
      this.boatRoot.rotation.set(this.physics.pitch, this.physics.yaw, this.physics.roll);

      this.trafficSys?.update(this.worldTime, dt, weather.waveScale, this.game.mode === 'race', this.game.elapsed, this.physics.riverT);
      this.landmarks?.update(this.worldTime, dt, this.game.nextGate, weather, weather.waveScale);
      this.wildlife?.update(this.worldTime, dt, (sx, sz) => this.fx?.burstSplash(sx, 0.1, sz, 0.4));
      this.fx?.update(dt, this.physics, weather, this.camera.position, () => this.audio.playThunder());
      this._checkGatesAndPickups(dt);

      this.hud.updateLive(
        dt,
        this.physics,
        this.game,
        this.trafficSys?.traffic || [],
        this.trafficSys?.rivals || [],
        this.landmarks?.pickups || [],
        this.fx?.lightningFlash || 0
      );

      this.cockpit.update(dt, this.cameraMode === 'cockpit', this.physics, this.game, weather, distNext, this.worldTime, this.lightsOn);
    } else if (this.appState === 'results') {
      const wh = evaluateRiverWave(this.physics.x, this.physics.z, this.worldTime, 0.2, weather.waveScale);
      this.boatRoot.position.y = wh;
      this.wildlife?.update(this.worldTime, dt);
      this.cockpit.root.visible = false;
    }

    if (this.boatLightsRig) {
      this.boatLightsRig.update(this.lightsOn, this.worldTime);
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
  window.__padmaFury = new PadmaFuryApp();
});
