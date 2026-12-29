import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { BOAT_CATALOG } from './config.js';

export class AssetLibrary {
  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.rgbeLoader = new RGBELoader();
    this.texLoader = new THREE.TextureLoader();
    this.models = new Map();
    this.animations = new Map();
    this.textures = new Map();
    this.hdris = new Map();
  }

  async loadAll(onProgress = () => {}) {
    // Load hero Mint realistic GLBs for boats/landmarks + lightweight Quaternius CC0 GLBs for instanced nature/rocks/pickups
    const glbList = [
      ...BOAT_CATALOG.map((b) => [`boat_${b.id}`, b.model]),
      ['boat_tugboat', './assets/models/boats/tugboat.glb'],
      ['boat_ferry', './assets/models/boats/ferry.glb'],
      ['world_suspension_bridge', './assets/models/world/suspension_bridge.glb'],
      ['world_stone_bridge', './assets/models/world/stone_bridge.glb'],
      ['world_lighthouse', './assets/models/world/lighthouse.glb'],
      ['world_boathouse', './assets/models/world/boathouse.glb'],
      ['world_dock_pier', './assets/models/world/dock_pier.glb'],
      ['world_stilt_house', './assets/models/world/stilt_house.glb'],
      ['nature_pine', './assets/models/nature/q_pine2.glb'],
      ['nature_palm', './assets/models/nature/q_palm2.glb'],
      ['nature_willow', './assets/models/nature/q_willow1.glb'],
      ['nature_bush', './assets/models/nature/q_bush1.glb'],
      ['nature_mossy_boulder', './assets/models/nature/q_rock_moss1.glb'],
      ['nature_limestone_boulder', './assets/models/nature/q_rock1.glb'],
      ['nature_lilypad', './assets/models/nature/lilypad.glb'],
      ['nature_log', './assets/models/nature/wood_log.glb'],
      ['prop_fuel', './assets/models/props/q_gascan.glb'],
      ['wild_stork', './assets/models/wildlife/stork.glb'],
      ['wild_flamingo', './assets/models/wildlife/flamingo.glb'],
      ['wild_dolphin', './assets/models/wildlife/dolphin.glb'],
      ['wild_fish', './assets/models/wildlife/fish1.glb'],
    ];

    const texList = [
      ['waternormals', './assets/textures/waternormals.jpg', true, false],
      ['grass_diff', './assets/textures/grass_rock_diff.jpg', true, true],
      ['grass_nor', './assets/textures/grass_rock_nor.jpg', true, false],
    ];

    const total = glbList.length + texList.length + 1; // +1 initial day HDRI
    let done = 0;
    const tick = (label) => {
      done += 1;
      onProgress(Math.min(1, done / total), label);
    };

    const loadTex = ([key, url, repeat, srgb]) =>
      new Promise((resolve) => {
        this.texLoader.load(
          url,
          (t) => {
            if (repeat) {
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.RepeatWrapping;
            }
            if (srgb) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = 2;
            this.textures.set(key, t);
            tick(key);
            resolve();
          },
          undefined,
          () => {
            console.warn('Texture failed:', url);
            tick(key);
            resolve();
          }
        );
      });

    const loadGlb = ([key, url]) =>
      new Promise((resolve) => {
        this.gltfLoader.load(
          url,
          (gltf) => {
            const root = gltf.scene;
            const heroShadow = key.startsWith('boat_') || key === 'world_boathouse' || key === 'world_stone_bridge' || key === 'world_suspension_bridge' || key === 'world_lighthouse';
            root.traverse((obj) => {
              if (obj.isMesh) {
                obj.castShadow = heroShadow;
                obj.receiveShadow = true;
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((m) => {
                  if (m && m.isMeshStandardMaterial) {
                    m.envMapIntensity = key.startsWith('boat_') ? 1.15 : 0.72;
                    if (key.startsWith('boat_')) {
                      m.roughness = Math.min(m.roughness ?? 0.5, 0.52);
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
            console.warn('GLB failed:', key, err);
            tick(key);
            resolve();
          }
        );
      });

    const loadDayHdri = this.loadHDRI('day', './assets/hdri/day.hdr').finally(() => tick('day.hdr'));

    await Promise.all([
      loadDayHdri,
      ...texList.map(loadTex),
      ...glbList.map(loadGlb),
    ]);
  }

  loadHDRI(key, url) {
    if (this.hdris.has(key)) return Promise.resolve(this.hdris.get(key));
    return new Promise((resolve) => {
      this.rgbeLoader.load(
        url,
        (tex) => {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          this.hdris.set(key, tex);
          resolve(tex);
        },
        undefined,
        () => resolve(null)
      );
    });
  }

  /**
   * Returns a cloned model normalized so its target dimension matches `size`,
   * bottom (or center) rests cleanly at y=0, and X/Z centered.
   */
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
