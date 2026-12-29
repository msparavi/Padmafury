import { I18N } from '../core/i18n.js';
import { BOAT_CATALOG, CAMERA_MODES, GAME_MODES, WEATHER_KEYS } from '../core/config.js';

export class HudManager {
  constructor(river) {
    this.river = river;
    this.lang = 'en';
    this.radarCanvas = document.getElementById('radar-canvas');
    this.rCtx = this.radarCanvas.getContext('2d');
    this.bannerTimer = 0;
    this.touchPadsForced = false;

    this.el = {
      loading: document.getElementById('loading-screen'),
      loadBar: document.getElementById('loading-bar'),
      loadPct: document.getElementById('loading-pct'),
      loadSub: document.getElementById('loading-subtitle'),
      title: document.getElementById('title-screen'),
      hud: document.getElementById('hud'),
      pauseModal: document.getElementById('pause-modal'),
      resultsModal: document.getElementById('results-modal'),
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
      speed: document.getElementById('hud-speed'),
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
      btnHudWeather: document.getElementById('btn-hud-weather'),
      btnHudLights: document.getElementById('btn-hud-lights'),
      btnHudDriver: document.getElementById('btn-hud-driver'),
      btnHudControls: document.getElementById('btn-hud-controls'),
      modeDesc: document.getElementById('mode-desc'),
    };
  }

  t() {
    return I18N[this.lang];
  }

  setLoading(pct, label = '') {
    const p = Math.round(pct * 100);
    this.el.loadBar.style.width = `${p}%`;
    this.el.loadPct.textContent = `${p}%`;
    if (label) this.el.loadSub.textContent = `${this.t().loadingModels} · ${label}`;
  }

  hideLoading() {
    this.el.loading.style.opacity = '0';
    setTimeout(() => this.el.loading.classList.add('hidden'), 420);
  }

  toggleTouchPads() {
    this.touchPadsForced = !this.touchPadsForced;
    this.el.hud.classList.toggle('show-touch', this.touchPadsForced);
    this.el.btnHudControls?.classList.toggle('active', this.touchPadsForced);
  }

  buildSelectors({ selectedBoat, selectedMode, selectedWeather, selectedCam, onBoat, onMode, onWeather, onCam }) {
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
    this.updateTranslations(selectedBoat, selectedMode, selectedWeather);
  }

  updateTranslations(boatId, modeId, weatherId) {
    const d = this.t();
    document.getElementById('ui-title').textContent = d.title;
    document.getElementById('ui-subtitle').textContent = d.subtitle;
    document.getElementById('ui-tagline').textContent = d.tagline;
    document.getElementById('ui-launch').textContent = d.launch;
    document.getElementById('hud-hint').textContent = d.hud.controlsHint;
    this.el.modeDesc.textContent = d.modes[modeId].desc;
    this.el.btnHudWeather.textContent = d.weather[weatherId];
    if (this.el.btnHudDriver) this.el.btnHudDriver.title = `${d.hud.driver} (F)`;
    if (this.el.btnHudControls) this.el.btnHudControls.title = d.hud.controls;

    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const path = node.getAttribute('data-i18n').split('.');
      let cur = d;
      for (const k of path) cur = cur?.[k];
      if (typeof cur === 'string') node.textContent = cur;
    });

    this.updateBoatCard(boatId);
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
  }

  setWeatherActive(weatherId) {
    this.el.btnHudWeather.textContent = this.t().weather[weatherId];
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
    this.el.btnHudLights.classList.toggle('active', on);
  }

  showBanner(text, duration = 1.65) {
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

  showResults({ titleKey, score, elapsed, topSpeedKts, coins, hullPct, airTime, rank, maxCombo, stars, isRace }) {
    document.getElementById('results-heading').textContent = this.t().hud[titleKey] || titleKey;
    document.getElementById('results-stars').textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    document.getElementById('res-score').textContent = Math.round(score).toLocaleString();
    document.getElementById('res-time').textContent = formatClock(elapsed);
    document.getElementById('res-speed').textContent = `${Math.round(topSpeedKts)} ${this.t().hud.knots}`;
    document.getElementById('res-coins').textContent = coins;
    document.getElementById('res-hull').textContent = `${Math.round(hullPct)}%`;
    document.getElementById('res-air').textContent = `${airTime.toFixed(1)}s`;
    document.getElementById('res-combo').textContent = `x${maxCombo}`;
    document.getElementById('res-rank-wrap').classList.toggle('hidden', !isRace);
    document.getElementById('res-rank').textContent = `${rank}${['st', 'nd', 'rd', 'th'][Math.min(3, Math.max(0, rank - 1))]}`;
  }

  updateLive(dt, physics, gameState, traffic, rivals, pickups, lightningFlash) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.el.banner.classList.add('hidden');
    }

    this.el.lightning.style.opacity = `${Math.min(0.65, lightningFlash * 0.6)}`;
    if (this.el.damageVig) {
      this.el.damageVig.style.opacity = `${Math.min(0.82, (physics.damageFlash || 0) * 0.72)}`;
    }
    if (this.el.boostVig) {
      this.el.boostVig.style.opacity = physics.boosting ? '0.45' : '0';
    }

    const speedMs = Math.hypot(physics.vx, physics.vz);
    const knots = Math.round(speedMs * 1.9438);
    this.el.speed.textContent = knots;
    const arcFrac = Math.min(1, knots / 120);
    this.el.speedoProg.style.strokeDashoffset = `${220 - arcFrac * 220}`;
    this.el.speedoProg.style.stroke = physics.boosting ? '#f59e0b' : '#22d3ee';

    const fuelPct = Math.round(physics.fuel);
    const hullPct = Math.round((physics.hull / Math.max(1, physics.maxHull)) * 100);
    const boostPct = Math.round(physics.boost);

    this.el.barFuel.style.width = `${fuelPct}%`;
    this.el.barHull.style.width = `${hullPct}%`;
    this.el.barBoost.style.width = `${boostPct}%`;
    this.el.barHull.style.background = hullPct < 30 ? 'linear-gradient(90deg, #dc2626, #f87171)' : '';
    this.el.valFuel.textContent = `${fuelPct}%`;
    this.el.valHull.textContent = `${hullPct}%`;
    this.el.valBoost.textContent = `${boostPct}%`;

    this.el.gate.textContent = `${String(Math.min(16, gameState.nextGate + 1)).padStart(2, '0')} / 16`;
    this.el.score.textContent = Math.round(gameState.score).toLocaleString();
    this.el.coins.textContent = gameState.coins;
    this.el.pos.textContent = `${gameState.rank} / 4`;
    const dispTime = gameState.mode === 'timetrial' ? Math.max(0, gameState.timeLeft) : gameState.elapsed;
    this.el.time.textContent = formatClock(dispTime);

    const deg = (((Math.round((-physics.yaw * 180) / Math.PI) + 180) % 360) + 360) % 360;
    const card = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
    this.el.heading.textContent = `${card} ${String(deg).padStart(3, '0')}°`;

    const g = this.river.gates[Math.min(15, gameState.nextGate)];
    const dist = Math.round(Math.hypot(g.x - physics.x, g.z - physics.z));
    this.el.distNext.textContent = `${dist}m`;

    if (gameState.combo > 1 && gameState.comboTimer > 0) {
      this.el.combo.classList.remove('hidden');
      this.el.comboVal.textContent = `x${gameState.combo}`;
    } else {
      this.el.combo.classList.add('hidden');
    }

    const d = this.t().hud;
    let alertTxt = null;
    if (physics.wrongWay) alertTxt = d.wrongWay;
    else if (physics.inWhirlpool) alertTxt = d.whirlpool;
    else if (physics.nearFerry) alertTxt = d.crossing;
    else if (gameState.mode !== 'cruise' && hullPct < 28) alertTxt = d.hullCrit;
    else if (gameState.mode !== 'cruise' && fuelPct < 22) alertTxt = d.lowFuel;
    else if (physics.inRapids) alertTxt = d.rapids;

    if (alertTxt) {
      this.el.alertText.textContent = alertTxt;
      this.el.alert.classList.remove('hidden');
    } else {
      this.el.alert.classList.add('hidden');
    }

    const q = this.river.query(physics.x, physics.z);
    const biomeNames = this.lang === 'bn'
      ? ['সবুজ গিরিখাত', 'সেতু ও গ্রাম', 'পদ্মা ডেল্টা']
      : ['EMERALD GORGE', 'BRIDGE VILLAGE', 'DELTA RAPIDS'];
    this.el.biome.textContent = biomeNames[q.biome] || biomeNames[0];

    this._renderRadar(physics, gameState.nextGate, traffic, rivals, pickups, gameState.mode === 'race');
  }

  _renderRadar(physics, nextGateIdx, traffic, rivals, pickups, showRivals) {
    const ctx = this.rCtx;
    const W = this.radarCanvas.width;
    const H = this.radarCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const scale = 0.24;
    const cx = W * 0.5;
    const cy = H * 0.56;
    const toScreen = (wx, wz) => [cx + (wx - physics.x) * scale, cy + (wz - physics.z) * scale];

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i <= this.river.sampleCount; i += 4) {
      const s = this.river.samples[i];
      const [px, py] = toScreen(s.x, s.z);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.24)';
    ctx.lineWidth = 22;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(14, 116, 144, 0.72)';
    ctx.lineWidth = 15;
    ctx.stroke();

    for (const w of this.river.whirlpools) {
      const [px, py] = toScreen(w.x, w.z);
      if (px < -10 || px > W + 10 || py < -10 || py > H + 10) continue;
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, w.radius * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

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
      ctx.fillStyle = tr.kind === 'ferry' || tr.kind === 'tugboat' ? '#fb923c' : '#cbd5e1';
      ctx.beginPath();
      ctx.arc(px, py, tr.kind === 'ferry' ? 3.8 : 2.6, 0, Math.PI * 2);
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
