import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BOAT_CATALOG } from './config.js';

const ASSET_VERSION = 'v6';
const ASSET_CACHE_NAME = `padma-fury-assets-${ASSET_VERSION}`;

function withAssetVersion(url) {
  return url.includes('?') ? `${url}&v=${ASSET_VERSION}` : `${url}?v=${ASSET_VERSION}`;
}

async function purgeLegacyAssetCaches() {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('padma-fury-assets-') && k !== ASSET_CACHE_NAME)
        .map((k) => window.caches.delete(k))
    );
  } catch {
    // Ignore storage restriction errors
  }
}

async function fetchCachedObjectUrl(rawUrl) {
  const url = withAssetVersion(rawUrl);
  if (typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    const cache = await window.caches.open(ASSET_CACHE_NAME);
    let resp = await cache.match(url);
    if (!resp) {
      resp = await fetch(url, { cache: 'default' });
      if (resp && resp.ok) {
        cache.put(url, resp.clone()).catch(() => {});
      }
    }
    if (resp && resp.ok) {
      const blob = await resp.blob();
      return URL.createObjectURL(blob);
    }
  } catch {
    // Fallback cleanly to versioned network URL
  }
  return null;
}

async function runPool(items, concurrency, worker) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      await worker(cur);
    }
  });
  await Promise.all(runners);
}

function createFlatNormalTexture() {
  const data = new Uint8Array([128, 128, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createWakeFoamTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.04, size * 0.5, size * 0.5, size * 0.48);
  g.addColorStop(0.0, 'rgba(255,255,255,0.88)');
  g.addColorStop(0.35, 'rgba(232,248,255,0.56)');
  g.addColorStop(0.68, 'rgba(205,236,248,0.20)');
  g.addColorStop(1.0, 'rgba(205,236,248,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 140; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * size * 0.36;
    const x = size * 0.5 + Math.cos(a) * r;
    const y = size * 0.5 + Math.sin(a) * r;
    const rad = 2 + Math.random() * 10;
    const alpha = (1 - r / (size * 0.44)) * (0.08 + Math.random() * 0.16);
    ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWakeRibbonTexture() {
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const imgData = ctx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const armOffset = 0.08 + v * 0.34;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const dMid = Math.abs(u - 0.5);
      const propWash = Math.exp(-Math.pow(dMid / (0.10 + v * 0.16), 2)) * (0.74 * (1 - v * 0.72));
      const armL = Math.exp(-Math.pow((dMid - armOffset) / (0.045 + v * 0.032), 2)) * 0.88;
      const ripple = 0.78 + 0.22 * Math.sin(u * 52 + v * 19) * Math.cos(u * 29 - v * 33);
      const a = Math.min(1, (propWash + armL) * ripple);
      const idx = (y * w + x) * 4;
      imgData.data[idx] = 240;
      imgData.data[idx + 1] = 251;
      imgData.data[idx + 2] = 255;
      imgData.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createBeamConeTexture() {
  const w = 64;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.0, 'rgba(255, 245, 205, 0.0)');
  g.addColorStop(0.65, 'rgba(255, 245, 205, 0.22)');
  g.addColorStop(0.92, 'rgba(255, 248, 220, 0.55)');
  g.addColorStop(1.0, 'rgba(255, 250, 230, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftCircleTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.45)') {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 1, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, inner);
  g.addColorStop(0.32, mid);
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWhirlpoolTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, s, s);
  const cx = s / 2;
  const cy = s / 2;

  const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, s * 0.48);
  bg.addColorStop(0.0, 'rgba(2, 18, 32, 0.90)');
  bg.addColorStop(0.28, 'rgba(6, 48, 72, 0.65)');
  bg.addColorStop(0.75, 'rgba(18, 108, 134, 0.22)');
  bg.addColorStop(1.0, 'rgba(18, 108, 134, 0.0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  for (let arm = 0; arm < 5; arm++) {
    const startAng = (arm / 5) * Math.PI * 2;
    ctx.beginPath();
    for (let i = 0; i <= 70; i++) {
      const t = i / 70;
      const r = s * (0.08 + t * 0.39);
      const a = startAng + t * 4.2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(218, 246, 255, ${(0.52 - arm * 0.04).toFixed(2)})`;
    ctx.lineWidth = 5.5;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class AssetLibrary {
  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.texLoader = new THREE.TextureLoader();
    this.models = new Map();
    this.animations = new Map();
    this.textures = new Map();

    this.textures.set('flat_normal', createFlatNormalTexture());
    this.textures.set('wake_foam', createWakeFoamTexture());
    this.textures.set('wake_ribbon', createWakeRibbonTexture());
    this.textures.set('spray_drop', createSoftCircleTexture('rgba(248,253,255,0.95)', 'rgba(218,242,252,0.48)'));
    this.textures.set('glow_soft', createSoftCircleTexture('rgba(255,255,255,1.0)', 'rgba(255,255,255,0.42)'));
    this.textures.set('whirlpool_tex', createWhirlpoolTexture());
    this.textures.set('beam_cone', createBeamConeTexture());
  }

  async loadAll(onProgress = () => {}) {
    const glbList = [
      ...BOAT_CATALOG.map((b) => [`boat_${b.id}`, b.model]),
      ...BOAT_CATALOG.map((b) => [`cockpit_${b.id}`, b.cockpitModel]),
      ['boat_tugboat', './assets/models/boats/tugboat.glb'],
      ['boat_ferry', './assets/models/boats/ferry.glb'],
      ['boat_sail_nouka', './assets/models/boats/sail_nouka.glb'],
      ['world_padma_launch', './assets/models/world/padma_launch.glb'],
      ['world_bulkhead', './assets/models/world/bulkhead_barge.glb'],
      ['world_dredger', './assets/models/world/sand_dredger.glb'],
      ['world_fishing_nouka', './assets/models/world/fishing_nouka.glb'],
      ['world_sandbar', './assets/models/world/sandbar_char.glb'],
      ['world_channel_tower', './assets/models/world/channel_tower.glb'],
      ['world_padma_ghat', './assets/models/world/padma_ghat.glb'],
      ['world_jump_ramp', './assets/models/world/jump_ramp.glb'],
      ['world_padma_bridge', './assets/models/world/padma_truss_bridge.glb'],
      ['world_suspension_bridge', './assets/models/world/suspension_bridge.glb'],
      ['world_stone_bridge', './assets/models/world/stone_bridge.glb'],
      ['world_lighthouse', './assets/models/world/lighthouse.glb'],
      ['world_boathouse', './assets/models/world/boathouse.glb'],
      ['world_dock_pier', './assets/models/world/dock_pier.glb'],
      ['world_stilt_house', './assets/models/world/stilt_house.glb'],
      ['nature_palm_pbr', './assets/models/nature/palm_pbr.glb'],
      ['nature_willow_pbr', './assets/models/nature/willow_pbr.glb'],
      ['nature_palm', './assets/models/nature/q_palm2.glb'],
      ['nature_palm1', './assets/models/nature/q_palm1.glb'],
      ['nature_willow', './assets/models/nature/q_willow1.glb'],
      ['nature_tropical', './assets/models/nature/tropical_tree.glb'],
      ['nature_bamboo', './assets/models/nature/bamboo.glb'],
      ['nature_kashful', './assets/models/nature/kashful.glb'],
      ['nature_fern1', './assets/models/nature/fern1.glb'],
      ['nature_fern2', './assets/models/nature/fern2.glb'],
      ['nature_bush', './assets/models/nature/q_bush1.glb'],
      ['nature_mossy_boulder', './assets/models/nature/mossy_boulder.glb'],
      ['nature_limestone_boulder', './assets/models/nature/limestone_boulder.glb'],
      ['nature_lilypad', './assets/models/nature/lilypad.glb'],
      ['nature_log', './assets/models/nature/wood_log.glb'],
      ['prop_nav_buoy', './assets/models/props/nav_buoy.glb'],
      ['prop_lifebuoy', './assets/models/props/lifebuoy.glb'],
      ['prop_coin', './assets/models/props/gold_coin.glb'],
      ['prop_fuel', './assets/models/props/fuel_can.glb'],
      ['prop_nitro', './assets/models/props/nitro_pod.glb'],
      ['prop_barrel', './assets/models/props/barrel.glb'],
      ['wild_stork', './assets/models/wildlife/stork.glb'],
      ['wild_flamingo', './assets/models/wildlife/flamingo.glb'],
      ['wild_dolphin', './assets/models/wildlife/dolphin.glb'],
      ['wild_fish', './assets/models/wildlife/fish1.glb'],
    ];

    const texList = [
      ['waternormals', './assets/textures/waternormals.jpg', true, false],
      ['grass_diff', './assets/textures/grass_rock_diff.jpg', true, true],
      ['grass_nor', './assets/textures/grass_rock_nor.jpg', true, false],
      ['sand_diff', './assets/textures/sand_diff.jpg', true, true],
      ['sand_nor', './assets/textures/sand_nor.jpg', true, false],
    ];

    await purgeLegacyAssetCaches();

    const total = glbList.length + texList.length;
    let done = 0;
    const tick = (label) => {
      done += 1;
      onProgress(Math.min(1, done / total), label);
    };

    const loadTex = async ([key, url, repeat, srgb]) => {
      const cachedUrl = await fetchCachedObjectUrl(url);
      const srcUrl = cachedUrl || withAssetVersion(url);
      await new Promise((resolve) => {
        this.texLoader.load(
          srcUrl,
          (t) => {
            if (cachedUrl) URL.revokeObjectURL(cachedUrl);
            if (repeat) {
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.RepeatWrapping;
            }
            if (srgb) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = 4;
            this.textures.set(key, t);
            tick(key);
            resolve();
          },
          undefined,
          () => {
            if (cachedUrl) URL.revokeObjectURL(cachedUrl);
            if (key === 'waternormals') {
              this.textures.set('waternormals', this.textures.get('flat_normal'));
            }
            tick(key);
            resolve();
          }
        );
      });
    };

    const loadGlb = async ([key, url]) => {
      const cachedUrl = await fetchCachedObjectUrl(url);
      const srcUrl = cachedUrl || withAssetVersion(url);
      await new Promise((resolve) => {
        this.gltfLoader.load(
          srcUrl,
          (gltf) => {
            if (cachedUrl) URL.revokeObjectURL(cachedUrl);
            const root = gltf.scene;
            const heroShadow =
              key.startsWith('boat_') ||
              key === 'world_padma_launch' ||
              key === 'world_padma_bridge' ||
              key === 'world_padma_ghat' ||
              key === 'world_boathouse' ||
              key === 'world_stone_bridge' ||
              key === 'world_suspension_bridge' ||
              key === 'world_lighthouse';
            root.traverse((obj) => {
              if (obj.isMesh) {
                obj.castShadow = heroShadow;
                obj.receiveShadow = !key.startsWith('cockpit_');
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((m) => {
                  if (m && m.isMeshStandardMaterial) {
                    m.envMapIntensity = key.startsWith('boat_') || key.startsWith('cockpit_') ? 1.25 : 0.85;
                    if (m.normalMap && m.normalScale) {
                      m.normalScale.set(0.35, 0.35);
                    }
                    if (key.startsWith('boat_')) {
                      m.roughness = Math.min(m.roughness ?? 0.38, 0.40);
                      m.metalness = Math.min(Math.max(m.metalness ?? 0.14, 0.14), 0.38);
                    }
                  }
                });
              }
            });
            this.models.set(key, root);
            if (gltf.animations && gltf.animations.length > 0) {
              this.animations.set(key, gltf.animations);
            }
            tick(key);
            resolve();
          },
          undefined,
          (err) => {
            if (cachedUrl) URL.revokeObjectURL(cachedUrl);
            console.warn('GLB failed:', key, err);
            tick(key);
            resolve();
          }
        );
      });
    };

    // Bounded concurrency prevents mobile browser socket congestion & memory spikes!
    await runPool(texList, 4, loadTex);
    await runPool(glbList, 6, loadGlb);
  }

  cloneNormalized(key, { length = null, height = null, width = null, rotY = 0, bottomAtZero = true } = {}) {
    const src = this.models.get(key);
    if (!src) return null;
    const inner = src.clone(true);
    inner.rotation.set(0, rotY, 0);
    inner.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(inner);
    const sz = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    let scale = 1;
    if (length && sz.z > 0.0001) scale = length / sz.z;
    else if (width && sz.x > 0.0001) scale = width / sz.x;
    else if (height && sz.y > 0.0001) scale = height / sz.y;

    inner.scale.setScalar(scale);
    inner.position.set(
      -center.x * scale,
      bottomAtZero ? -box.min.y * scale : -center.y * scale,
      -center.z * scale
    );

    const wrapper = new THREE.Group();
    wrapper.add(inner);
    wrapper.userData.size = sz.multiplyScalar(scale);
    return wrapper;
  }

  getRawClone(key) {
    const src = this.models.get(key);
    return src ? src.clone(true) : null;
  }

  getAnimations(key) {
    return this.animations.get(key) || [];
  }
}
