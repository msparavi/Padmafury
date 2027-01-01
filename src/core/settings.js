const SETTINGS_KEY = 'padma_fury_settings_v4';
const LEGACY_SETTINGS_KEY = 'padma_fury_settings_v3';
const RECORDS_KEY = 'padma_fury_records_v3';

export const QUALITY_PRESETS = {
  low: {
    dprCap: 1.05,
    shadows: false,
    shadowSize: 512,
    waterLayers: 2,
    skyClouds: 1,
    floraDensity: 0.68,
    sprayCount: 240,
    farClip: 580,
    antialias: true,
  },
  medium: {
    dprCap: 1.35,
    shadows: false,
    shadowSize: 1024,
    waterLayers: 3,
    skyClouds: 1,
    floraDensity: 0.86,
    sprayCount: 320,
    farClip: 760,
    antialias: true,
  },
  high: {
    dprCap: 1.5,
    shadows: true,
    shadowSize: 1024,
    waterLayers: 3,
    skyClouds: 1,
    floraDensity: 1.0,
    sprayCount: 400,
    farClip: 950,
    antialias: true,
  },
  ultra: {
    dprCap: 1.85,
    shadows: true,
    shadowSize: 2048,
    waterLayers: 3,
    skyClouds: 2,
    floraDensity: 1.15,
    sprayCount: 450,
    farClip: 1350,
    antialias: true,
  },
};

export function detectHardwareTier(gl = null) {
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  const smallScreen = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 540;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;

  let rendererStr = '';
  if (gl) {
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    } catch {
      rendererStr = '';
    }
  }
  const isSoftware = /SwiftShader|llvmpipe|Software|Basic Render/i.test(rendererStr);
  if (isSoftware) return 'low';
  if (coarse || smallScreen) {
    return cores >= 6 && mem >= 4 ? 'medium' : 'low';
  }
  if (cores <= 2 || mem <= 2) return 'low';
  if (cores <= 4) return 'medium';
  return 'high';
}

export class SettingsManager {
  constructor() {
    const isTouch = typeof window !== 'undefined' && (
      window.matchMedia?.('(pointer: coarse)')?.matches ||
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0
    );

    this.defaults = {
      lang: 'en',
      quality: 'auto',          // auto | low | medium | high | ultra
      touchMode: 'buttons',     // buttons (default Left/Right!) | joystick (Analog Wheel) | autogas
      touchVisibility: 'auto',  // auto | on | off
      steerSensitivity: 1.0,    // 0.6 .. 1.5
      handlingAssist: true,     // smooth counter-steer & apex stability assist
      fovOffset: 0,             // -8 .. +12 degrees
      cameraShake: 0.7,         // 0.0 | 0.7 | 1.1
      driverLookAhead: true,    // look smoothly into river bends in Driver POV
      driverSeatHigh: false,    // optional extra high captain vantage
      speedUnit: 'kmh',         // kmh | kts
      masterVolume: 0.8,        // 0 .. 1
      engineVolume: 0.8,        // 0 .. 1
      ambienceVolume: 0.75,     // 0 .. 1
      muted: false,
      showFps: false,
      showMinimap: true,
      isTouchDevice: isTouch,
    };

    this.values = { ...this.defaults };
    this._load();
    this.records = this._loadRecords();
  }

  _load() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        for (const k of Object.keys(this.defaults)) {
          if (k === 'isTouchDevice') continue;
          if (parsed[k] !== undefined) this.values[k] = parsed[k];
        }
      } else {
        const legacy = localStorage.getItem(LEGACY_SETTINGS_KEY);
        if (legacy) {
          const parsed = JSON.parse(legacy);
          for (const k of Object.keys(this.defaults)) {
            if (k === 'isTouchDevice' || k === 'touchMode') continue;
            if (parsed[k] !== undefined) this.values[k] = parsed[k];
          }
          this.values.touchMode = 'buttons';
        }
      }
    } catch {
      // ignore storage restrictions
    }
  }

  save() {
    try {
      const copy = { ...this.values };
      delete copy.isTouchDevice;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(copy));
    } catch {
      // ignore storage restrictions
    }
  }

  set(key, val) {
    this.values[key] = val;
    this.save();
  }

  resetDefaults() {
    const touch = this.values.isTouchDevice;
    const lang = this.values.lang;
    this.values = { ...this.defaults, isTouchDevice: touch, lang };
    this.save();
  }

  resolveQualityTier(autoTier = 'medium') {
    const q = this.values.quality;
    const tier = q === 'auto' ? autoTier : q;
    return QUALITY_PRESETS[tier] ? tier : 'medium';
  }

  shouldShowTouchControls() {
    if (this.values.touchVisibility === 'on') return true;
    if (this.values.touchVisibility === 'off') return false;
    return Boolean(this.values.isTouchDevice) || Math.min(window.innerWidth, window.innerHeight) <= 520;
  }

  _loadRecords() {
    const empty = { totalCoins: 0, voyages: 0, bestByMode: {} };
    try {
      const raw = localStorage.getItem(RECORDS_KEY);
      if (raw) return { ...empty, ...JSON.parse(raw) };
    } catch {
      // ignore
    }
    return empty;
  }

  recordVoyageResult({ mode, score, elapsed, stars, coins, isWin }) {
    this.records.totalCoins = (this.records.totalCoins || 0) + (coins || 0);
    if (isWin) this.records.voyages = (this.records.voyages || 0) + 1;

    const cur = this.records.bestByMode[mode] || { bestScore: 0, bestTime: null, bestStars: 0 };
    let isNewBest = false;
    if (score > (cur.bestScore || 0)) {
      cur.bestScore = Math.round(score);
      isNewBest = true;
    }
    if (isWin && (cur.bestTime === null || elapsed < cur.bestTime)) {
      cur.bestTime = elapsed;
      isNewBest = true;
    }
    if (stars > (cur.bestStars || 0)) {
      cur.bestStars = stars;
    }
    this.records.bestByMode[mode] = cur;
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(this.records));
    } catch {
      // ignore
    }
    return { isNewBest, record: cur };
  }
}
