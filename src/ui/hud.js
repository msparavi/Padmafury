import { I18N } from '../core/i18n.js';
import { BOAT_CATALOG, CAMERA_MODES, GAME_MODES, WEATHER_KEYS } from '../core/config.js';

export class HudManager {
  constructor(river, settings) {
    this.river = river;
    this.settings = settings;
    this.radarCanvas = document.getElementById('radar-canvas');
    this.rCtx = this.radarCanvas.getContext('2d');
    this.bannerTimer = 0;
    this.radarTick = 0;
    this._domCache = {};

    // Pre-bake river course onto an offscreen canvas ONCE at boot (cuts radar CPU by 95%!)
    this._bakeRiverMinimapCache();

    this.el = {
      loading: document.getElementById('loading-screen'),
      loadBar: document.getElementById('loading-bar'),
      loadPct: document.getElementById('loading-pct'),
      loadSub: document.getElementById('loading-subtitle'),
      title: document.getElementById('title-screen'),
      hud: document.getElementById('hud'),
      pauseModal: document.getElementById('pause-modal'),
      resultsModal: document.getElementById('results-modal'),
      settingsModal: document.getElementById('settings-modal'),
      guideModal: document.getElementById('guide-modal'),
      lightning: document.getElementById('lightning-flash'),
      damageVig: document.getElementById('damage-vignette'),
      boostVig: document.getElementById('boost-vignette'),
      boatSelector: document.getElementById('boat-selector'),
      modeSelector: document.getElementById('mode-selector'),
      weatherSelector: document.getElementById('weather-selector'),
      camStrip: document.getElementById('camera-strip'),
      gate: document.getElementById('hud-gate'),
      score: document.getElementById('hud-score'),
      coins: document.getElementById('hud-coins'),
      posWrap: document.getElementById('hud-pos-wrap'),
      posDiv: document.getElementById('hud-pos-div'),
      pos: document.getElementById('hud-pos'),
      time: document.getElementById('hud-time'),
      heading: document.getElementById('hud-heading'),
      distNext: document.getElementById('hud-dist-next'),
      wayArrow: document.getElementById('hud-way-arrow'),
      fpsBadge: document.getElementById('hud-fps'),
      speed: document.getElementById('hud-speed'),
      speedUnit: document.getElementById('hud-speed-unit'),
      speedoProg: document.getElementById('speedo-progress'),
      barFuel: document.getElementById('bar-fuel'),
      barHull: document.getElementById('bar-hull'),
      barBoost: document.getElementById('bar-boost'),
      valFuel: document.getElementById('val-fuel-hud'),
      valHull: document.getElementById('val-hull-hud'),
      valBoost: document.getElementById('val-boost-hud'),
      banner: document.getElementById('hud-banner'),
      bannerText: document.getElementById('hud-banner-text'),
      alert: document.getElementById('hud-alert'),
      alertText: document.getElementById('hud-alert-text'),
      combo: document.getElementById('hud-combo'),
      comboVal: document.getElementById('combo-val'),
      biome: document.getElementById('hud-biome'),
      btnHudLights: document.getElementById('btn-hud-lights'),
      btnHudDriver: document.getElementById('btn-hud-driver'),
      btnHudRecover: document.getElementById('btn-hud-recover'),
      btnMarinaHelm: document.getElementById('btn-marina-helm'),
      modeDesc: document.getElementById('mode-desc'),
      recordPill: document.getElementById('record-pill'),
      radarWidget: document.getElementById('radar-widget'),
      radarTopSlot: document.getElementById('radar-top-slot'),
      radarBottomSlot: document.getElementById('radar-bottom-slot'),
      touchLeftZone: document.getElementById('touch-left-zone'),
      touchRightZone: document.getElementById('touch-right-zone'),
      btnTouchStyle: document.getElementById('btn-touch-style'),
      lblTouchStyle: document.getElementById('lbl-touch-style'),
      steerWheelPad: document.getElementById('steer-wheel-pad'),
      steerNub: document.getElementById('steer-nub'),
      steerBtnPad: document.getElementById('steer-btn-pad'),
      btnGas: document.getElementById('t-gas'),
    };
  }

  get lang() {
    return this.settings.values.lang || 'en';
  }

  set lang(v) {
    this.settings.set('lang', v);
  }

  t() {
    return I18N[this.lang] || I18N.en;
  }

  _setText(el, key, val) {
    if (!el) return;
    const s = String(val);
    if (this._domCache[key] !== s) {
      this._domCache[key] = s;
      el.textContent = s;
    }
  }

  _bakeRiverMinimapCache() {
    const scale = 0.24;
    const { minX, maxX, minZ, maxZ } = this.river.bounds;
    const pad = 120;
    this.mapOriginX = minX - pad;
    this.mapOriginZ = minZ - pad;
    this.mapScale = scale;
    const cw = Math.ceil((maxX - minX + pad * 2) * scale);
    const ch = Math.ceil((maxZ - minZ + pad * 2) * scale);

    this.mapCanvas = document.createElement('canvas');
    this.mapCanvas.width = cw;
    this.mapCanvas.height = ch;
    const ctx = this.mapCanvas.getContext('2d');

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i <= this.river.sampleCount; i += 2) {
      const s = this.river.samples[i];
      const px = (s.x - this.mapOriginX) * scale;
      const py = (s.z - this.mapOriginZ) * scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.25)';
    ctx.lineWidth = 22;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(14, 116, 144, 0.78)';
    ctx.lineWidth = 15;
    ctx.stroke();

    for (const w of this.river.whirlpools) {
      const px = (w.x - this.mapOriginX) * scale;
      const py = (w.z - this.mapOriginZ) * scale;
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, w.radius * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pre-bake Padma Sandbar Chars, Sand Dredgers & Channel Beacon Towers onto minimap!
    for (const hz of this.river.boulders) {
      const px = (hz.x - this.mapOriginX) * scale;
      const py = (hz.z - this.mapOriginZ) * scale;
      if (hz.kind === 'sandbar') {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.78)';
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2.2, hz.radius * scale * 0.9), 0, Math.PI * 2);
        ctx.fill();
      } else if (hz.kind === 'dredger' || hz.kind === 'tower') {
        ctx.fillStyle = hz.kind === 'dredger' ? 'rgba(249, 115, 22, 0.85)' : 'rgba(56, 189, 248, 0.85)';
        ctx.beginPath();
        ctx.arc(px, py, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  setLoading(pct, label = '') {
    const p = Math.round(pct * 100);
    this.el.loadBar.style.width = `${p}%`;
    this.el.loadPct.textContent = `${p}%`;
    if (label) this.el.loadSub.textContent = `${this.t().loadingModels} · ${label}`;
  }

  hideLoading() {
    this.el.loading.style.opacity = '0';
    setTimeout(() => this.el.loading.classList.add('hidden'), 380);
  }

  syncLayoutFromSettings() {
    const v = this.settings.values;
    const touchActive = this.settings.shouldShowTouchControls();

    this.el.hud.classList.toggle('touch-active', touchActive);
    this.el.touchLeftZone.classList.toggle('hidden', !touchActive);
    this.el.touchRightZone.classList.toggle('hidden', !touchActive);

    // Move radar widget seamlessly to top-left under metrics when touch controls use bottom corners!
    if (this.el.radarWidget) {
      this.el.radarWidget.classList.toggle('hidden', !v.showMinimap);
      const targetParent = touchActive ? this.el.radarTopSlot : this.el.radarBottomSlot;
      if (targetParent && this.el.radarWidget.parentElement !== targetParent) {
        targetParent.appendChild(this.el.radarWidget);
      }
    }

    const isButtons = v.touchMode === 'buttons';
    this.el.steerWheelPad.classList.toggle('hidden', isButtons);
    this.el.steerBtnPad.classList.toggle('hidden', !isButtons);
    if (this.el.lblTouchStyle) {
      this.el.lblTouchStyle.textContent = isButtons ? this.t().hud.switchToWheel : this.t().hud.switchToPads;
    }

    if (this.el.btnGas) {
      const autoGas = v.touchMode === 'autogas';
      this.el.btnGas.classList.toggle('autogas-on', autoGas);
      this.el.btnGas.textContent = autoGas ? 'AUTO' : '▲';
      this.el.btnGas.style.fontSize = autoGas ? '0.68rem' : '1.08rem';
    }

    const unitText = v.speedUnit === 'kts' ? this.t().hud.knots : this.t().hud.kmh;
    this._setText(this.el.speedUnit, 'unit', unitText);
    this.el.fpsBadge.classList.toggle('hidden', !v.showFps);
  }

  syncSettingsModalUI() {
    const v = this.settings.values;
    const markSeg = (id, val) => {
      document.querySelectorAll(`#${id} button`).forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-val') === String(val));
      });
    };

    markSeg('opt-quality', v.quality);
    markSeg('opt-units', v.speedUnit);
    markSeg('opt-fps', v.showFps ? 'on' : 'off');
    markSeg('opt-map', v.showMinimap ? 'on' : 'off');
    markSeg('opt-touch-mode', v.touchMode);
    markSeg('opt-touch-vis', v.touchVisibility);
    markSeg('opt-assist', v.handlingAssist ? 'on' : 'off');
    markSeg('opt-seat-height', v.driverSeatHigh ? 'high' : 'std');
    markSeg('opt-shake', String(v.cameraShake));
    markSeg('opt-lookahead', v.driverLookAhead ? 'on' : 'off');

    const sensPct = Math.round(v.steerSensitivity * 100);
    const sensEl = document.getElementById('opt-sens');
    if (sensEl) sensEl.value = String(sensPct);
    const lblSens = document.getElementById('lbl-sens');
    if (lblSens) lblSens.textContent = `${sensPct}%`;

    const fovEl = document.getElementById('opt-fov');
    if (fovEl) fovEl.value = String(v.fovOffset);
    const lblFov = document.getElementById('lbl-fov');
    if (lblFov) lblFov.textContent = `${v.fovOffset >= 0 ? '+' : ''}${v.fovOffset}°`;

    const setVol = (sliderId, lblId, frac) => {
      const pct = Math.round(frac * 100);
      const s = document.getElementById(sliderId);
      const l = document.getElementById(lblId);
      if (s) s.value = String(pct);
      if (l) l.textContent = `${pct}%`;
    };
    setVol('opt-vol-master', 'lbl-vol-master', v.masterVolume);
    setVol('opt-vol-engine', 'lbl-vol-engine', v.engineVolume);
    setVol('opt-vol-amb', 'lbl-vol-amb', v.ambienceVolume);
  }

  setSteerNubVisual(normX) {
    if (!this.el.steerNub) return;
    const px = Math.max(-1, Math.min(1, normX)) * 27;
    const deg = normX * 42;
    this.el.steerNub.style.transform = `translateX(${px.toFixed(1)}px) rotate(${deg.toFixed(1)}deg)`;
    this.el.steerWheelPad?.setAttribute('aria-valuenow', String(Math.round(normX * 100)));
  }

  buildSelectors({ selectedBoat, selectedMode, selectedWeather, selectedCam, marinaHelmPreview, onBoat, onMode, onWeather, onCam }) {
    const d = this.t();

    this.el.boatSelector.innerHTML = '';
    BOAT_CATALOG.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill ${b.id === selectedBoat ? 'active' : ''}`;
      btn.id = `pick-boat-${b.id}`;
      btn.textContent = d.boats[b.id].name;
      btn.addEventListener('click', () => onBoat(b.id));
      this.el.boatSelector.appendChild(btn);
    });

    this.el.modeSelector.innerHTML = '';
    GAME_MODES.forEach((m) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill ${m === selectedMode ? 'active' : ''}`;
      btn.id = `pick-mode-${m}`;
      btn.textContent = d.modes[m].name;
      btn.addEventListener('click', () => onMode(m));
      this.el.modeSelector.appendChild(btn);
    });

    this.el.weatherSelector.innerHTML = '';
    WEATHER_KEYS.forEach((w) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill ${w === selectedWeather ? 'active' : ''}`;
      btn.id = `pick-weather-${w}`;
      btn.textContent = d.weather[w];
      btn.addEventListener('click', () => onWeather(w));
      this.el.weatherSelector.appendChild(btn);
    });

    this.el.camStrip.innerHTML = '';
    CAMERA_MODES.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cam-btn ${c === selectedCam ? 'active' : ''}`;
      btn.id = `pick-cam-${c}`;
      btn.textContent = d.cameras[c];
      btn.addEventListener('click', () => onCam(c));
      this.el.camStrip.appendChild(btn);
    });

    this.setCameraActive(selectedCam);
    this.updateTranslations(selectedBoat, selectedMode, selectedWeather, marinaHelmPreview);
    this.syncLayoutFromSettings();
  }

  updateTranslations(boatId, modeId, weatherId, marinaHelmPreview = false) {
    const d = this.t();
    document.getElementById('ui-title').textContent = d.title;
    document.getElementById('ui-subtitle').textContent = d.subtitle;
    document.getElementById('ui-tagline').textContent = d.tagline;
    document.getElementById('ui-launch').textContent = d.launch;
    document.getElementById('hud-hint').textContent = d.hud.controlsHint;
    const dragHint = document.getElementById('ui-drag-hint');
    if (dragHint) dragHint.textContent = d.dragHint;
    if (this.el.btnMarinaHelm) {
      this.el.btnMarinaHelm.textContent = marinaHelmPreview ? d.extPreview : d.helmPreview;
      this.el.btnMarinaHelm.classList.toggle('active', marinaHelmPreview);
    }

    this.el.modeDesc.textContent = d.modes[modeId].desc;
    if (this.el.btnHudDriver) this.el.btnHudDriver.title = `${d.hud.driver} (F)`;

    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const path = node.getAttribute('data-i18n').split('.');
      let cur = d;
      for (const k of path) cur = cur?.[k];
      if (typeof cur === 'string') node.textContent = cur;
    });

    this.updateBoatCard(boatId);
    this.updateRecordBadge(modeId);
    this.setWeatherActive(weatherId);
  }

  updateRecordBadge(modeId) {
    if (!this.el.recordPill) return;
    const d = this.t();
    const rec = this.settings.records.bestByMode?.[modeId];
    const bank = this.settings.records.totalCoins || 0;
    if (!rec || !rec.bestScore) {
      this.el.recordPill.textContent = `${d.bestRecord}: ${d.noRecord}${bank > 0 ? ` · ${d.totalCoinsLbl}: ${bank}` : ''}`;
    } else {
      const stars = rec.bestStars ? `${'★'.repeat(rec.bestStars)} ` : '';
      const timeStr = rec.bestTime ? ` · ${formatClock(rec.bestTime)}` : '';
      this.el.recordPill.textContent = `${d.bestRecord}: ${stars}${rec.bestScore.toLocaleString()}${timeStr}`;
    }
  }

  updateBoatCard(boatId) {
    const b = BOAT_CATALOG.find((x) => x.id === boatId) || BOAT_CATALOG[0];
    const info = this.t().boats[b.id];
    document.getElementById('boat-name').textContent = info.name;
    document.getElementById('boat-class').textContent = info.cls;
    document.getElementById('boat-note').textContent = info.note;
    document.getElementById('boat-accent-dot').style.background = b.accent;

    for (const k of ['speed', 'handling', 'stability', 'hull', 'fuel']) {
      document.getElementById(`stat-${k}`).style.width = `${b.stats[k]}%`;
      document.getElementById(`val-${k}`).textContent = b.stats[k];
    }

    document.querySelectorAll('#boat-selector .pill').forEach((p) => {
      p.classList.toggle('active', p.id === `pick-boat-${b.id}`);
    });
  }

  setModeActive(modeId) {
    this.el.modeDesc.textContent = this.t().modes[modeId].desc;
    document.querySelectorAll('#mode-selector .pill').forEach((p) => {
      p.classList.toggle('active', p.id === `pick-mode-${modeId}`);
    });
    const isRace = modeId === 'race';
    this.el.posWrap.classList.toggle('hidden', !isRace);
    this.el.posDiv.classList.toggle('hidden', !isRace);
    this.updateRecordBadge(modeId);
  }

  setWeatherActive(weatherId) {
    document.querySelectorAll('#weather-selector .pill').forEach((p) => {
      p.classList.toggle('active', p.id === `pick-weather-${weatherId}`);
    });
  }

  setCameraActive(camId) {
    document.querySelectorAll('#camera-strip .cam-btn').forEach((p) => {
      p.classList.toggle('active', p.id === `pick-cam-${camId}`);
    });
    this.el.btnHudDriver?.classList.toggle('active', camId === 'cockpit');
  }

  setLightsActive(on) {
    this.el.btnHudLights?.classList.toggle('active', on);
  }

  showBanner(text, duration = 1.6) {
    this.el.bannerText.textContent = text;
    this.el.banner.classList.remove('hidden');
    this.bannerTimer = duration;
  }

  updateScreens(state) {
    this.el.title.classList.toggle('hidden', state !== 'menu');
    this.el.hud.classList.toggle('hidden', state !== 'playing' && state !== 'paused');
    this.el.pauseModal.classList.toggle('hidden', state !== 'paused');
    this.el.resultsModal.classList.toggle('hidden', state !== 'results');
    if (state !== 'playing') {
      if (this.el.damageVig) this.el.damageVig.style.opacity = '0';
      if (this.el.boostVig) this.el.boostVig.style.opacity = '0';
    }
  }

  openSettings(open) {
    this.el.settingsModal.classList.toggle('hidden', !open);
    if (open) this.syncSettingsModalUI();
  }

  openGuide(open) {
    this.el.guideModal.classList.toggle('hidden', !open);
  }

  showResults({ titleKey, score, elapsed, topSpeedMs, coins, hullPct, airTime, rank, maxCombo, stars, isRace, isNewBest }) {
    const useKmh = this.settings.values.speedUnit !== 'kts';
    const spdVal = Math.round(topSpeedMs * (useKmh ? 3.6 : 1.9438));
    const unitLbl = useKmh ? this.t().hud.kmh : this.t().hud.knots;

    document.getElementById('results-heading').textContent = this.t().hud[titleKey] || titleKey;
    document.getElementById('results-stars').textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    const bestBadge = document.getElementById('results-best-badge');
    if (bestBadge) {
      bestBadge.textContent = this.t().hud.newBest;
      bestBadge.classList.toggle('hidden', !isNewBest);
    }
    document.getElementById('res-score').textContent = Math.round(score).toLocaleString();
    document.getElementById('res-time').textContent = formatClock(elapsed);
    document.getElementById('res-speed').textContent = `${spdVal} ${unitLbl}`;
    document.getElementById('res-coins').textContent = coins;
    document.getElementById('res-hull').textContent = `${Math.round(hullPct)}%`;
    document.getElementById('res-air').textContent = `${airTime.toFixed(1)}s`;
    document.getElementById('res-combo').textContent = `x${maxCombo}`;
    document.getElementById('res-rank-wrap').classList.toggle('hidden', !isRace);
    document.getElementById('res-rank').textContent = `${rank}${['st', 'nd', 'rd', 'th'][Math.min(3, Math.max(0, rank - 1))]}`;
  }

  updateLive(dt, physics, gameState, traffic, rivals, pickups, lightningFlash, currentFps, activeTier) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.el.banner.classList.add('hidden');
    }

    if (lightningFlash > 0.005 || this._domCache.lFlash !== '0') {
      const op = lightningFlash > 0.005 ? Math.min(0.65, lightningFlash * 0.6).toFixed(2) : '0';
      if (this._domCache.lFlash !== op) {
        this._domCache.lFlash = op;
        this.el.lightning.style.opacity = op;
      }
    }

    const dmgOp = (physics.damageFlash || 0) > 0.01 ? Math.min(0.82, physics.damageFlash * 0.72).toFixed(2) : '0';
    if (this._domCache.dmgOp !== dmgOp) {
      this._domCache.dmgOp = dmgOp;
      this.el.damageVig.style.opacity = dmgOp;
    }

    const bstOp = physics.boosting ? '0.45' : '0';
    if (this._domCache.bstOp !== bstOp) {
      this._domCache.bstOp = bstOp;
      this.el.boostVig.style.opacity = bstOp;
    }

    const useKmh = this.settings.values.speedUnit !== 'kts';
    const speedMs = Math.hypot(physics.vx, physics.vz);
    const dispSpeed = Math.round(speedMs * (useKmh ? 3.6 : 1.9438));
    const maxScale = useKmh ? 220 : 120;
    this._setText(this.el.speed, 'spd', dispSpeed);

    const arcOffset = Math.round(220 - Math.min(1, dispSpeed / maxScale) * 220);
    if (this._domCache.arcOff !== arcOffset) {
      this._domCache.arcOff = arcOffset;
      this.el.speedoProg.style.strokeDashoffset = `${arcOffset}`;
    }
    const strokeCol = physics.boosting ? '#f59e0b' : '#22d3ee';
    if (this._domCache.arcCol !== strokeCol) {
      this._domCache.arcCol = strokeCol;
      this.el.speedoProg.style.stroke = strokeCol;
    }

    const fuelPct = Math.round(physics.fuel);
    const hullPct = Math.round((physics.hull / Math.max(1, physics.maxHull)) * 100);
    const boostPct = Math.round(physics.boost);

    if (this._domCache.fuel !== fuelPct) {
      this._domCache.fuel = fuelPct;
      this.el.barFuel.style.width = `${fuelPct}%`;
      this.el.valFuel.textContent = `${fuelPct}%`;
    }
    if (this._domCache.hull !== hullPct) {
      this._domCache.hull = hullPct;
      this.el.barHull.style.width = `${hullPct}%`;
      this.el.valHull.textContent = `${hullPct}%`;
      this.el.barHull.style.background = hullPct < 30 ? 'linear-gradient(90deg, #dc2626, #f87171)' : '';
    }
    if (this._domCache.boost !== boostPct) {
      this._domCache.boost = boostPct;
      this.el.barBoost.style.width = `${boostPct}%`;
      this.el.valBoost.textContent = `${boostPct}%`;
    }

    this._setText(this.el.gate, 'gate', `${String(Math.min(16, gameState.nextGate + 1)).padStart(2, '0')} / 16`);
    this._setText(this.el.score, 'score', Math.round(gameState.score));
    this._setText(this.el.coins, 'coins', gameState.coins);
    this._setText(this.el.pos, 'pos', `${gameState.rank} / 4`);
    const dispTime = gameState.mode === 'timetrial' ? Math.max(0, gameState.timeLeft) : gameState.elapsed;
    this._setText(this.el.time, 'time', formatClock(dispTime));

    const deg = (((Math.round((-physics.yaw * 180) / Math.PI) + 180) % 360) + 360) % 360;
    const card = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
    this._setText(this.el.heading, 'hdg', `${card} ${String(deg).padStart(3, '0')}°`);

    const g = this.river.gates[Math.min(15, gameState.nextGate)];
    const dx = g.x - physics.x;
    const dz = g.z - physics.z;
    const dist = Math.round(Math.hypot(dx, dz));
    this._setText(this.el.distNext, 'dist', `${dist}m`);

    // Rotate live directional waypoint arrow toward Next Gate!
    const targetYaw = Math.atan2(dx, dz);
    const relDeg = Math.round((-Math.atan2(Math.sin(targetYaw - physics.yaw), Math.cos(targetYaw - physics.yaw)) * 180) / Math.PI);
    if (this._domCache.wayDeg !== relDeg && this.el.wayArrow) {
      this._domCache.wayDeg = relDeg;
      this.el.wayArrow.style.transform = `rotate(${relDeg}deg)`;
    }

    // Pulse Recover button when beached/stuck or Wrong Way!
    const warnRecover = Boolean(physics.suggestRecover || physics.wrongWay);
    if (this._domCache.recWarn !== warnRecover) {
      this._domCache.recWarn = warnRecover;
      this.el.btnHudRecover?.classList.toggle('pulse-warn', warnRecover);
    }

    if (this.settings.values.showFps) {
      this._setText(this.el.fpsBadge, 'fps', `${Math.round(currentFps)} FPS · ${activeTier.toUpperCase()}`);
    }

    if (gameState.combo > 1 && gameState.comboTimer > 0) {
      this.el.combo.classList.remove('hidden');
      this._setText(this.el.comboVal, 'combo', `x${gameState.combo}`);
    } else {
      this.el.combo.classList.add('hidden');
    }

    const d = this.t().hud;
    let alertTxt = '';
    if (physics.wrongWay) alertTxt = d.wrongWay;
    else if (physics.inWhirlpool) alertTxt = d.whirlpool;
    else if (physics.nearFerry) alertTxt = d.crossing;
    else if (gameState.mode !== 'cruise' && hullPct < 28) alertTxt = d.hullCrit;
    else if (gameState.mode !== 'cruise' && fuelPct < 22) alertTxt = d.lowFuel;
    else if (physics.inRapids) alertTxt = d.rapids;

    if (alertTxt) {
      this._setText(this.el.alertText, 'alert', alertTxt);
      this.el.alert.classList.remove('hidden');
    } else {
      this.el.alert.classList.add('hidden');
    }

    const q = physics.cachedQuery || this.river.query(physics.x, physics.z);
    const biomeNames = this.lang === 'bn'
      ? ['সবুজ গিরিখাত', 'সেতু ও ফেরি ঘাট', 'পদ্মা ডেল্টা']
      : ['EMERALD GORGE', 'BRIDGE & GHAT', 'PADMA DELTA'];
    this._setText(this.el.biome, 'biome', biomeNames[q.biome] || biomeNames[0]);

    // Throttled 20 Hz Minimap redraw using pre-baked river offscreen cache!
    if (this.settings.values.showMinimap) {
      this.radarTick += dt;
      if (this.radarTick >= 0.05) {
        this.radarTick = 0;
        this._renderRadar(physics, gameState.nextGate, traffic, rivals, pickups, gameState.mode === 'race');
      }
    }
  }

  _renderRadar(physics, nextGateIdx, traffic, rivals, pickups, showRivals) {
    const ctx = this.rCtx;
    const W = this.radarCanvas.width;
    const H = this.radarCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const scale = this.mapScale;
    const cx = W * 0.5;
    const cy = H * 0.58;

    // Blit pre-baked river polyline + whirlpools in a single fast GPU/2D drawImage!
    const srcX = (physics.x - this.mapOriginX) * scale - cx;
    const srcY = (physics.z - this.mapOriginZ) * scale - cy;
    ctx.drawImage(this.mapCanvas, srcX, srcY, W, H, 0, 0, W, H);

    const toScreen = (wx, wz) => [cx + (wx - physics.x) * scale, cy + (wz - physics.z) * scale];

    for (const p of pickups) {
      if (p.collected || p.type === 'coin') continue;
      const [px, py] = toScreen(p.x, p.z);
      if (px < 0 || px > W || py < 0 || py > H) continue;
      ctx.fillStyle = p.type === 'fuel' ? '#ef4444' : p.type === 'repair' ? '#22c55e' : '#38bdf8';
      ctx.fillRect(px - 2.2, py - 2.2, 4.4, 4.4);
    }

    for (const g of this.river.gates) {
      const [px, py] = toScreen(g.x, g.z);
      if (px < -8 || px > W + 8 || py < -8 || py > H + 8) continue;
      ctx.fillStyle = g.index === nextGateIdx ? '#fbbf24' : g.index < nextGateIdx ? '#22c55e' : 'rgba(255,255,255,0.4)';
      ctx.beginPath();
      ctx.arc(px, py, g.index === nextGateIdx ? 4.2 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const tr of traffic) {
      const [px, py] = toScreen(tr.x, tr.z);
      if (px < -8 || px > W + 8 || py < -8 || py > H + 8) continue;
      const major = tr.kind === 'ferry' || tr.kind === 'tugboat' || tr.kind === 'launch' || tr.kind === 'bulkhead';
      ctx.fillStyle = major ? '#fb923c' : '#cbd5e1';
      ctx.beginPath();
      ctx.arc(px, py, tr.kind === 'ferry' || tr.kind === 'launch' || tr.kind === 'bulkhead' ? 3.8 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    if (showRivals) {
      for (const rv of rivals) {
        const [px, py] = toScreen(rv.x, rv.z);
        if (px < -8 || px > W + 8 || py < -8 || py > H + 8) continue;
        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-physics.yaw + Math.PI);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3.2);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function formatClock(sec) {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}
