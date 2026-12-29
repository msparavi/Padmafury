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
import { AudioEngine } from './audio/audioEngine.js';
import { HudManager } from './ui/hud.js';

class PadmaFuryApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.35, 3200);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envCache = new Map();

    this.assets = new AssetLibrary();
    this.river = new RiverWorldData();
    this.physics = new BoatPhysics(this.river);
    this.audio = new AudioEngine();
    this.hud = new HudManager(this.river);

    // State
    this.appState = 'loading'; // loading | menu | playing | paused | results
    this.selectedBoatId = 'hydroplane';
    this.selectedMode = 'voyage';
    this.selectedWeather = 'day';
    this.cameraMode = 'chase';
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

    // Active boat 3D mesh container
    this.boatRoot = new THREE.Group();
    this.boatRoot.name = 'PlayerBoatRoot';
    this.scene.add(this.boatRoot);
    this.boatModel = null;
    this.boatLightsRig = null;

    // Timers
    this.clock = new THREE.Clock();
    this.worldTime = 0;
    this.prevBoatX = 0;
    this.prevBoatZ = 0;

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

    // Procedural Sky Gradient Dome (always frames horizon smoothly!)
    const skyGeo = new THREE.SphereGeometry(2400, 28, 16);
    this.skyUniforms = {
      uTop: { value: new THREE.Color(w.skyTop) },
      uHorizon: { value: new THREE.Color(w.skyHorizon) },
      uSunDir: { value: new THREE.Vector3(...w.sunPos).normalize() },
      uSunColor: { value: new THREE.Color(w.sunColor) },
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
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uTop, pow(h, 0.52));
          float sunDot = max(dot(normalize(vDir), uSunDir), 0.0);
          col += uSunColor * pow(sunDot, 220.0) * 1.4;
          col += uSunColor * pow(sunDot, 10.0) * 0.22;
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

    // Build terrain, GLSL flowing river water, landmarks, wildlife, traffic & FX
    this.terrain = createTerrainMesh(this.river, this.assets);
    this.scene.add(this.terrain);

    this.water = createRiverWater(this.river, this.assets, WEATHER_PRESETS[this.selectedWeather]);
    this.scene.add(this.water);

    this.landmarks = buildLandmarksAndProps(this.scene, this.river, this.assets);
    this.wildlife = buildWildlife(this.scene, this.river, this.assets);
    this.trafficSys = buildTrafficAndRivals(this.scene, this.river, this.assets);
    this.fx = new EffectsSystem(this.scene);

    // Apply initial HDRI environment
    this._applyWeather(this.selectedWeather, false);

    // Spawn initial selected boat
    this._setPlayerBoat(this.selectedBoatId);
    this.physics.reset(this._getBoatDef(this.selectedBoatId));
    this.prevBoatX = this.physics.x;
    this.prevBoatZ = this.physics.z;

    // Build HUD selectors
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
      onCam: (c) => {
        this.cameraMode = c;
        this.hud.setCameraActive(c);
      },
    });
    this.hud.setModeActive(this.selectedMode);

    this.appState = 'menu';
    this.hud.updateScreens('menu');
    this.hud.hideLoading();

    this.renderer.setAnimationLoop(() => this._frame());
  }

  _getBoatDef(id) {
    return BOAT_CATALOG.find((b) => b.id === id) || BOAT_CATALOG[0];
  }

  _setPlayerBoat(id) {
    this.selectedBoatId = id;
    const def = this._getBoatDef(id);
    if (this.boatModel) {
      this.boatRoot.remove(this.boatModel);
      this.boatModel = null;
    }
    const mesh = this.assets.cloneNormalized(`boat_${id}`, { length: def.length, bottomAtZero: true });
    if (mesh) {
      mesh.position.y = -def.draft;
      if (def.bowSign < 0) mesh.rotation.y = Math.PI;
      this.boatLightsRig = attachBoatLights(mesh, def);
      this.boatRoot.add(mesh);
      this.boatModel = mesh;
    }
    this.physics.boat = def;
    this.physics.hull = def.maxHull;
    this.physics.maxHull = def.maxHull;
    this.hud.updateBoatCard(id);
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
    this.skyUniforms.uHorizon.value.setHex(w.skyHorizon);
    this.skyUniforms.uSunDir.value.set(...w.sunPos).normalize();
    this.skyUniforms.uSunColor.value.setHex(w.sunColor);

    if (this.water) {
      const u = this.water.userData.uniforms;
      u.uWaveScale.value = w.waveScale;
      u.uRain.value = w.rainIntensity;
      u.uSunDir.value.set(...w.sunPos).normalize();
      u.uSunColor.value.setHex(w.sunColor);
      u.uSkyColor.value.setHex(w.skyHorizon);
      u.uShallowColor.value.setHex(w.waterShallow);
      u.uDeepColor.value.setHex(w.waterDeep);
      u.uFoamColor.value.setHex(w.waterFoam);
      u.uFogColor.value.setHex(w.fogColor);
      u.uFogDensity.value = w.fogDensity;
    }

    this.lightsOn = w.lightsDefault;
    this.hud.setLightsActive(this.lightsOn);

    // Load HDRI asynchronously & cache PMREM for photorealistic reflections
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
    this.landmarks.resetPickups();
    this.trafficSys.resetRivals(this.selectedMode === 'race');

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

    // Place camera smoothly behind stern immediately
    const fx = Math.sin(this.physics.yaw);
    const fz = Math.cos(this.physics.yaw);
    this.camPos.set(this.physics.x - fx * 15, 7.2, this.physics.z - fz * 15);
    this.camLook.set(this.physics.x + fx * 12, 1.5, this.physics.z + fz * 12);

    this.appState = 'playing';
    this.hud.updateScreens('playing');
    this.hud.setModeActive(this.selectedMode);
    this.hud.showBanner(this.hud.t().modes[this.selectedMode].name.toUpperCase(), 1.8);
    this.audio.playFoghorn();
  }

  togglePause() {
    if (this.appState === 'playing') {
      this.appState = 'paused';
      this.hud.updateScreens('paused');
    } else if (this.appState === 'paused') {
      this.appState = 'playing';
      this.hud.updateScreens('playing');
    }
  }

  goToGarage() {
    this.appState = 'menu';
    this.trafficSys.resetRivals(false);
    this.physics.reset(this._getBoatDef(this.selectedBoatId));
    this.hud.updateScreens('menu');
  }

  _endVoyage(titleKey) {
    if (this.game.finished) return;
    this.game.finished = true;
    this.appState = 'results';
    const hullPct = (this.physics.hull / Math.max(1, this.physics.maxHull)) * 100;
    const isWin = titleKey === 'finish';
    let stars = 0;
    if (isWin) {
      stars = this.game.elapsed <= WORLD_CONFIG.parGold || this.game.rank === 1 ? 3 : this.game.elapsed <= WORLD_CONFIG.parSilver ? 2 : 1;
      this.audio.playFinish();
    } else {
      this.audio.playImpact(25);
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
      this.camera.aspect = window.innerWidth / window.innerHeight;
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
        this.cameraMode = CAMERA_MODES[idx];
        this.hud.setCameraActive(this.cameraMode);
        this.hud.showBanner(this.hud.t().cameras[this.cameraMode].toUpperCase(), 0.9);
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

    // Pointer drag & wheel for Orbit camera
    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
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
      this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + e.deltaY * 0.015, 7, 46);
    }, { passive: true });

    // UI Buttons
    document.getElementById('btn-launch').addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-resume').addEventListener('click', () => this.togglePause());
    document.getElementById('btn-restart').addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-play-again').addEventListener('click', () => this.startVoyage());
    document.getElementById('btn-garage').addEventListener('click', () => this.goToGarage());
    document.getElementById('btn-results-garage').addEventListener('click', () => this.goToGarage());
    document.getElementById('btn-hud-pause').addEventListener('click', () => this.togglePause());
    document.getElementById('btn-hud-horn').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playFoghorn();
      this.wildlife?.scatterNear(this.physics.x, this.physics.z);
    });
    document.getElementById('btn-hud-lights').addEventListener('click', () => {
      this.lightsOn = !this.lightsOn;
      this.hud.setLightsActive(this.lightsOn);
    });
    document.getElementById('btn-hud-weather').addEventListener('click', () => {
      const idx = (WEATHER_KEYS.indexOf(this.selectedWeather) + 1) % WEATHER_KEYS.length;
      this._applyWeather(WEATHER_KEYS[idx], true);
    });

    const toggleMute = () => {
      this.audio.unlock();
      this.audio.setMuted(!this.audio.muted);
      document.getElementById('btn-sound-title').classList.toggle('active', !this.audio.muted);
      document.getElementById('btn-hud-sound').classList.toggle('active', !this.audio.muted);
    };
    document.getElementById('btn-sound-title').addEventListener('click', toggleMute);
    document.getElementById('btn-hud-sound').addEventListener('click', toggleMute);

    document.getElementById('btn-lang').addEventListener('click', () => {
      this.hud.lang = this.hud.lang === 'en' ? 'bn' : 'en';
      this.hud.buildSelectors({
        selectedBoat: this.selectedBoatId,
        selectedMode: this.selectedMode,
        selectedWeather: this.selectedWeather,
        selectedCam: this.cameraMode,
        onBoat: (id) => this._setPlayerBoat(id),
        onMode: (m) => {
          this.selectedMode = m;
          this.hud.setModeActive(m);
        },
        onWeather: (w) => this._applyWeather(w, true),
        onCam: (c) => {
          this.cameraMode = c;
          this.hud.setCameraActive(c);
        },
      });
    });

    // Touch controls binding
    const hold = (id, down, up) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.audio.unlock(); down(); });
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
    // Combo decay
    if (this.game.comboTimer > 0) {
      this.game.comboTimer -= dt;
      if (this.game.comboTimer <= 0) this.game.combo = 1;
    }

    // Active checkpoint gate detection
    const g = this.river.gates[this.game.nextGate];
    if (g) {
      const dist = Math.hypot(this.physics.x - g.x, this.physics.z - g.z);
      if (dist < g.halfSpan + 4.5) {
        this.game.nextGate += 1;
        this.game.combo = Math.min(8, this.game.combo + 1);
        this.game.maxCombo = Math.max(this.game.maxCombo, this.game.combo);
        this.game.comboTimer = 6.5;
        this.game.score += 150 * this.game.combo;
        this.game.timeLeft += WORLD_CONFIG.checkpointBonusSec;
        this.physics.boost = Math.min(100, this.physics.boost + 24);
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

    // Pickups (coins, fuel, hull repair, crates)
    for (const p of this.landmarks.pickups) {
      if (p.collected) continue;
      if (Math.hypot(this.physics.x - p.x, this.physics.z - p.z) < 5.2) {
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

    // Turbo boost rings
    for (const br of this.landmarks.boostRings) {
      if (br.cooldown <= 0 && Math.hypot(this.physics.x - br.x, this.physics.z - br.z) < br.radius + 1.8) {
        br.cooldown = 3.0;
        this.physics.boost = 100;
        this.physics.vx += Math.sin(this.physics.yaw) * 18;
        this.physics.vz += Math.cos(this.physics.yaw) * 18;
        this.game.score += 120;
        this.audio.playBoost();
        this.hud.showBanner(this.hud.t().hud.boostReady, 1.0);
      }
    }

    // Update live race rank!
    if (this.game.mode === 'race') {
      let rank = 1;
      for (const rv of this.trafficSys.rivals) {
        if (rv.t > this.physics.riverT) rank += 1;
      }
      this.game.rank = rank;
    }

    // Failure checks (skip in cruise mode)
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
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);

    if (this.appState === 'menu') {
      // Hero live marina orbit showcasing the selected 3D GLB boat & river backdrop
      const ang = this.worldTime * 0.24 + 0.55;
      const dist = 12.2;
      const targetPos = new THREE.Vector3(p.x + Math.sin(ang) * dist, 4.4 + Math.sin(this.worldTime * 0.4) * 0.6, p.z + Math.cos(ang) * dist);
      this.camPos.lerp(targetPos, Math.min(1, dt * 4));
      this.camLook.lerp(new THREE.Vector3(p.x - 1.2, 1.2, p.z), Math.min(1, dt * 4));
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 54, dt * 3);
      this.camera.updateProjectionMatrix();
    } else {
      const speedMag = Math.hypot(p.vx, p.vz);
      const targetPos = new THREE.Vector3();
      const targetLook = new THREE.Vector3();
      let targetFov = 60 + Math.min(16, (speedMag / 55) * 14) + (p.boosting ? 7 : 0);

      if (this.cameraMode === 'chase') {
        const back = 13.8 + Math.min(4.2, speedMag * 0.06);
        const up = 5.4 + Math.min(2.2, speedMag * 0.03);
        targetPos.set(p.x - fx * back, Math.max(2.0, p.y + up), p.z - fz * back);
        targetLook.set(p.x + fx * 15, p.y + 1.5, p.z + fz * 15);
      } else if (this.cameraMode === 'close') {
        targetPos.set(p.x - fx * 8.6, Math.max(1.5, p.y + 3.0), p.z - fz * 8.6);
        targetLook.set(p.x + fx * 18, p.y + 1.1, p.z + fz * 18);
        targetFov += 4;
      } else if (this.cameraMode === 'cockpit') {
        targetPos.set(p.x + fx * (p.boat.length * 0.12), p.y + 2.35, p.z + fz * (p.boat.length * 0.12));
        targetLook.set(p.x + fx * 38, p.y + 0.9, p.z + fz * 38);
        targetFov = 72 + (p.boosting ? 8 : 0);
      } else if (this.cameraMode === 'side') {
        targetPos.set(p.x + rx * 14.5 - fx * 2.5, Math.max(2.2, p.y + 4.0), p.z + rz * 14.5 - fz * 2.5);
        targetLook.set(p.x + fx * 3.5, p.y + 1.0, p.z + fz * 3.5);
      } else if (this.cameraMode === 'aerial') {
        targetPos.set(p.x - fx * 20, 42, p.z - fz * 20);
        targetLook.set(p.x + fx * 20, 0, p.z + fz * 20);
        targetFov = 58;
      } else {
        // Free orbit cam
        const cy = Math.cos(this.orbit.pitch);
        targetPos.set(
          p.x + Math.sin(this.orbit.yaw + p.yaw) * cy * this.orbit.dist,
          Math.max(1.8, p.y + Math.sin(this.orbit.pitch) * this.orbit.dist + 2.0),
          p.z + Math.cos(this.orbit.yaw + p.yaw) * cy * this.orbit.dist
        );
        targetLook.set(p.x, p.y + 1.2, p.z);
      }

      const lerpAmt = this.cameraMode === 'cockpit' ? 0.52 : Math.min(1, dt * 6.5);
      this.camPos.lerp(targetPos, lerpAmt);
      this.camLook.lerp(targetLook, Math.min(1, dt * 9.0));
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4));
      this.camera.updateProjectionMatrix();
    }

    // Subtle impact/splashdown screen shake
    const shake = this.physics.screenShake * 0.45;
    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake,
      this.camPos.y + (Math.random() - 0.5) * shake,
      this.camPos.z + (Math.random() - 0.5) * shake
    );
    this.camera.lookAt(this.camLook);

    // Keep shadow frustum & sky dome centered on player boat
    const wp = weather.sunPos;
    this.sunLight.position.set(p.x + wp[0] * 0.65, wp[1] * 0.85, p.z + wp[2] * 0.65);
    this.sunLight.target.position.set(p.x, 0, p.z);
    this.sunLight.target.updateMatrixWorld();
    this.skyDome.position.set(p.x, 0, p.z);
  }

  _frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const weather = WEATHER_PRESETS[this.selectedWeather] || WEATHER_PRESETS.day;

    if (this.appState !== 'paused') {
      this.worldTime += dt;
    }

    // Animate water shader time
    if (this.water) {
      this.water.userData.uniforms.uTime.value = this.worldTime;
    }

    if (this.appState === 'menu') {
      // Gentle wave bobbing at marina
      const q = this.river.query(this.physics.x, this.physics.z);
      const wh = evaluateRiverWave(this.physics.x, this.physics.z, this.worldTime, q.rapids, weather.waveScale);
      this.boatRoot.position.set(this.physics.x, wh, this.physics.z);
      this.boatRoot.rotation.set(
        Math.sin(this.worldTime * 1.6) * 0.035,
        this.physics.yaw + Math.sin(this.worldTime * 0.5) * 0.04,
        Math.cos(this.worldTime * 1.3) * 0.04
      );
      this.trafficSys.update(this.worldTime, dt, weather.waveScale, false, 0, 0);
      this.landmarks.update(this.worldTime, dt, 0, weather, weather.waveScale);
      this.wildlife.update(this.worldTime, dt);
      this.fx.update(dt, this.physics, weather, this.camera.position, () => {});
    } else if (this.appState === 'playing') {
      this.game.elapsed += dt;
      if (this.game.mode === 'timetrial') this.game.timeLeft -= dt;

      const input = this._readInput();
      this.physics.step(dt, input, this.worldTime, weather, [...this.trafficSys.traffic, ...this.trafficSys.rivals.filter((r) => r.mesh.visible)], this.game.mode, {
        onImpact: (x, z, dmg) => {
          this.audio.playImpact(dmg);
          this.fx.burstSplash(x, 0.4, z, Math.min(1.6, dmg * 0.1));
        },
        onSplash: (x, z, airSec, impact) => {
          this.audio.playSplash();
          this.fx.burstSplash(x, 0.25, z, 1.35 + Math.min(1.2, impact * 0.05));
          const bonus = Math.round(airSec * 140);
          this.game.score += bonus;
          this.hud.showBanner(`${this.hud.t().hud.airtime} ${airSec.toFixed(1)}s · +${bonus}`, 1.25);
        },
      });

      this.boatRoot.position.set(this.physics.x, this.physics.y, this.physics.z);
      this.boatRoot.rotation.order = 'YXZ';
      this.boatRoot.rotation.set(this.physics.pitch, this.physics.yaw, this.physics.roll);

      this.trafficSys.update(this.worldTime, dt, weather.waveScale, this.game.mode === 'race', this.game.elapsed, this.physics.riverT);
      this.landmarks.update(this.worldTime, dt, this.game.nextGate, weather, weather.waveScale);
      this.wildlife.update(this.worldTime, dt);
      this.fx.update(dt, this.physics, weather, this.camera.position, () => this.audio.playThunder());
      this._checkGatesAndPickups(dt);

      this.hud.updateLive(dt, this.physics, this.game, this.trafficSys.traffic, this.trafficSys.rivals, this.landmarks.pickups, this.fx.lightningFlash);
    } else if (this.appState === 'results') {
      // Gentle post-finish coasting bob
      const wh = evaluateRiverWave(this.physics.x, this.physics.z, this.worldTime, 0.2, weather.waveScale);
      this.boatRoot.position.y = wh;
      this.wildlife.update(this.worldTime, dt);
    }

    if (this.boatLightsRig) {
      this.boatLightsRig.update(this.lightsOn, this.worldTime);
    }

    // Lightning illumination spike
    if (this.fx) {
      this.sunLight.intensity = weather.sunIntensity + this.fx.lightningFlash * 5.0;
    }

    // Web Audio continuous soundscape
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
