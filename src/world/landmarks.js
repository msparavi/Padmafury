import * as THREE from 'three';
import { START_Z } from './riverSpline.js';
import { evaluateRiverWave } from './water.js';

function makeSeededRand(seedInit = 20261229) {
  let a = (seedInit >>> 0) || 998877;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildChunkInstancedModel(
  assets,
  key,
  transforms,
  targetSize,
  disposables,
  { castShadow = false, normalizeBy = 'height', yRatio = 1.0, tintRange = false } = {}
) {
  const src = assets.models.get(key);
  if (!src || transforms.length === 0) return null;

  const meshes = [];
  src.updateMatrixWorld(true);
  src.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  if (meshes.length === 0) return null;

  const box = new THREE.Box3().setFromObject(src);
  const sz = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const refDim = normalizeBy === 'diameter' ? Math.max(sz.x, sz.z, 0.001) : Math.max(sz.y, 0.001);
  const baseScale = targetSize / refDim;

  const grp = new THREE.Group();
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  for (const m of meshes) {
    const geo = m.geometry.clone();
    geo.applyMatrix4(m.matrixWorld);
    geo.translate(-center.x, -box.min.y, -center.z);
    geo.scale(baseScale, baseScale * yRatio, baseScale);
    geo.computeBoundingSphere();
    disposables.geos.push(geo);

    const baseMat = Array.isArray(m.material) ? m.material[0] : m.material;
    const mat = baseMat.clone();
    if (mat.isMeshStandardMaterial) {
      mat.envMapIntensity = 0.68;
      mat.roughness = Math.max(0.58, mat.roughness ?? 0.78);
    }
    disposables.mats.push(mat);

    const inst = new THREE.InstancedMesh(geo, mat, transforms.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;

    transforms.forEach((tr, i) => {
      dummy.position.set(tr.x, tr.y, tr.z);
      dummy.rotation.set(tr.tiltX || 0, tr.rotY || 0, tr.tiltZ || 0);
      const sx = tr.sx ?? tr.scale ?? 1;
      const sy = tr.sy ?? tr.scale ?? 1;
      const szS = tr.sz ?? tr.scale ?? 1;
      dummy.scale.set(sx, sy, szS);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      if (tintRange && tr.tint !== undefined) {
        col.setRGB(tr.tint, tr.tint * 1.02, tr.tint * 0.96);
        inst.setColorAt(i, col);
      }
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    grp.add(inst);
  }

  return grp;
}

function buildGateBuoy(assets, isFinish, glowTex, disposables) {
  const g = new THREE.Group();
  const buoyModel = assets.cloneNormalized('prop_nav_buoy', { height: 5.2, bottomAtZero: true });
  if (buoyModel) {
    if (isFinish) {
      buoyModel.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = o.material.clone();
          o.material.color.setHex(0xfbbf24);
          disposables.mats.push(o.material);
        }
      });
    }
    buoyModel.position.y = -0.9;
    g.add(buoyModel);
  }

  const lampColor = isFinish ? 0xfef08a : 0x38bdf8;
  const lampGeo = new THREE.SphereGeometry(0.28, 8, 8);
  const lampMat = new THREE.MeshBasicMaterial({ color: lampColor });
  disposables.geos.push(lampGeo);
  disposables.mats.push(lampMat);
  const lamp = new THREE.Mesh(lampGeo, lampMat);
  lamp.position.y = 4.35;
  g.add(lamp);

  if (glowTex) {
    const spMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: lampColor,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.mats.push(spMat);
    const sp = new THREE.Sprite(spMat);
    sp.position.y = 4.35;
    sp.scale.setScalar(2.6);
    g.add(sp);
  }
  return g;
}

function buildPickupMesh(type, assets) {
  if (type === 'coin') {
    const m = assets.cloneNormalized('prop_coin', { height: 2.1, bottomAtZero: false });
    if (m) return m;
  }
  if (type === 'fuel') {
    const m = assets.cloneNormalized('prop_fuel', { height: 2.35, bottomAtZero: false });
    if (m) return m;
  }
  if (type === 'repair') {
    const m = assets.cloneNormalized('prop_lifebuoy', { width: 2.35, bottomAtZero: false });
    if (m) {
      m.children[0].rotation.x = Math.PI * 0.38;
      return m;
    }
  }
  return assets.cloneNormalized('prop_nitro', { height: 2.15, bottomAtZero: false });
}

function _createLanternPost(lanternMats, lanternSprites, glowTex, disposables) {
  const g = new THREE.Group();
  const postGeo = new THREE.CylinderGeometry(0.08, 0.12, 3.6, 6);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x3b2f24, roughness: 0.85 });
  const bulbGeo = new THREE.SphereGeometry(0.26, 8, 8);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffdf99,
    emissive: 0xffa63a,
    emissiveIntensity: 0.5,
    roughness: 0.2,
  });
  disposables.geos.push(postGeo, bulbGeo);
  disposables.mats.push(postMat, bulbMat);

  const post = new THREE.Mesh(postGeo, postMat);
  post.position.y = 1.8;
  g.add(post);

  const bulb = new THREE.Mesh(bulbGeo, bulbMat);
  bulb.position.y = 3.7;
  g.add(bulb);
  lanternMats.push(bulbMat);

  if (glowTex) {
    const spMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffcc77,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.mats.push(spMat);
    const sp = new THREE.Sprite(spMat);
    sp.position.y = 3.7;
    sp.scale.setScalar(3.4);
    g.add(sp);
    lanternSprites.push(sp);
  }
  return g;
}

/**
 * Builds all 3D landmarks, bridges, river ghats, sandbar chars, dredgers, channel towers,
 * bank flora, jump ramps, whirlpools, gates, pickups, and boost rings for a SINGLE 900m chunk.
 * Everything created inside this chunk is tracked cleanly for O(1) disposal when streamed out!
 */
export function buildChunkLandmarks(river, chunk, assets) {
  const rand = makeSeededRand(chunk.seed ^ 0x51a7b3);
  const group = new THREE.Group();
  group.name = `LandmarksChunk_${chunk.index}`;

  const detailFloraGroup = new THREE.Group();
  detailFloraGroup.name = `DetailFloraChunk_${chunk.index}`;
  group.add(detailFloraGroup);

  const disposables = { geos: [], mats: [], texs: [] };

  const glowTex = assets.textures.get('glow_soft');
  const whirlTex = assets.textures.get('whirlpool_tex');
  const foamTex = assets.textures.get('wake_foam');

  const lanternMats = [];
  const lanternSprites = [];
  const animatedBuoys = [];
  const foamRings = [];
  const whirlpoolMeshes = [];
  const gateVisuals = [];
  const pickups = [];
  const boostRings = [];
  const turboPads = [];
  if (chunk.turboPads && chunk.turboPads.length) {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const cx = cv.getContext('2d');
    cx.clearRect(0, 0, 128, 256);
    cx.strokeStyle = '#ffd24a'; cx.lineWidth = 16; cx.lineCap = 'round'; cx.lineJoin = 'round';
    for (let i = 0; i < 3; i++) {
      const y = 200 - i * 64;
      cx.beginPath(); cx.moveTo(20, y); cx.lineTo(64, y - 40); cx.lineTo(108, y); cx.stroke();
    }
    const padTex = new THREE.CanvasTexture(cv);
    const padGeo = new THREE.PlaneGeometry(7.5, 15);
    disposables.texs.push(padTex);
    disposables.geos.push(padGeo);
    for (const pd of chunk.turboPads) {
      const mat = new THREE.MeshBasicMaterial({ map: padTex, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, color: 0x22d3ee });
      disposables.mats.push(mat);
      const mesh = new THREE.Mesh(padGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = pd.yaw || 0;
      mesh.position.set(pd.x, 0.3, pd.z);
      group.add(mesh);
      turboPads.push({ ...pd, mesh, mat, cooldown: 0 });
    }
  }
  let lighthouseBeam = null;

  // --- 1. Start Marina Boathouse & Twin Wooden Piers (Chunk 0 only) ---
  if (chunk.index === 0) {
    const marinaF = river.getSampleAtZ(START_Z - 95);
    const boathouse = assets.cloneNormalized('world_boathouse', { height: 15.5 });
    if (boathouse) {
      const bhX = marinaF.x - marinaF.rx * (marinaF.halfWidth + 5.2);
      const bhZ = marinaF.z - marinaF.rz * (marinaF.halfWidth + 5.2);
      boathouse.position.set(bhX, -0.8, bhZ);
      boathouse.rotation.y = Math.atan2(marinaF.rx, marinaF.rz);
      group.add(boathouse);
    }

    [
      { dz: 85, side: -1 },
      { dz: 120, side: 1 },
    ].forEach(({ dz, side }) => {
      const pf = river.getSampleAtZ(START_Z - dz);
      const pier = assets.cloneNormalized('world_dock_pier', { width: 11.5 });
      if (!pier) return;
      const px = pf.x + pf.rx * side * (pf.halfWidth - 3.2);
      const pz = pf.z + pf.rz * side * (pf.halfWidth - 3.2);
      pier.position.set(px, -2.5, pz);
      pier.rotation.y = Math.atan2(-pf.rx * side, -pf.rz * side);
      group.add(pier);

      const lamp = _createLanternPost(lanternMats, lanternSprites, glowTex, disposables);
      lamp.position.set(px - pf.rx * side * 3.6, 3.1, pz - pf.rz * side * 3.6);
      group.add(lamp);
    });
  }

  // --- 2. Bengal Stepped River Ghats & Moored Fishing Noukas ---
  chunk.ghats.forEach((gh, idx) => {
    const ghat = assets.cloneNormalized('world_padma_ghat', { width: 14.8 });
    if (ghat) {
      ghat.position.set(gh.x, -0.45, gh.z);
      ghat.rotation.y = gh.yaw;
      group.add(ghat);
    }

    const moored = assets.cloneNormalized('world_fishing_nouka', { length: 7.4 });
    if (moored) {
      moored.position.set(gh.mooredX, -0.35, gh.mooredZ);
      moored.rotation.y = gh.mooredYaw;
      group.add(moored);
      animatedBuoys.push({
        obj: moored,
        x: gh.mooredX,
        z: gh.mooredZ,
        rapids: gh.rapids,
        baseY: -0.35,
        phase: idx * 1.7 + chunk.index,
      });
    }

    const lamp = _createLanternPost(lanternMats, lanternSprites, glowTex, disposables);
    lamp.position.set(gh.x - gh.rx * gh.side * 3.8, 1.2, gh.z - gh.rz * gh.side * 3.8);
    group.add(lamp);
  });

  // --- 3. Bridges (Padma Multipurpose Steel Truss Bridge, Stone Arch, or Red Suspension Bridge) ---
  for (const br of chunk.bridges) {
    if (br.kind === 'padma_truss') {
      const padmaBridge = assets.cloneNormalized('world_padma_bridge', { width: br.span, bottomAtZero: true });
      if (padmaBridge) {
        const bScale = br.span / 120.0;
        padmaBridge.position.set(br.x, -6.5 * bScale, br.z);
        padmaBridge.rotation.y = br.yaw;
        group.add(padmaBridge);

        // Twin Y-pier marine navigation beacons + center span green channel clearance lights!
        [-0.28, 0.28].forEach((frac) => {
          const px = br.x + br.rx * frac * br.span;
          const pz = br.z + br.rz * frac * br.span;
          const pGeo = new THREE.SphereGeometry(0.62, 8, 8);
          const pMat = new THREE.MeshBasicMaterial({ color: 0xff5722 });
          disposables.geos.push(pGeo);
          disposables.mats.push(pMat);
          const pm = new THREE.Mesh(pGeo, pMat);
          pm.position.set(px, 3.2 * bScale, pz);
          group.add(pm);
          if (glowTex) {
            const spMat = new THREE.SpriteMaterial({
              map: glowTex,
              color: 0xff7043,
              transparent: true,
              opacity: 0.72,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            });
            disposables.mats.push(spMat);
            const sp = new THREE.Sprite(spMat);
            sp.position.set(px, 3.2 * bScale, pz);
            sp.scale.setScalar(5.0);
            group.add(sp);
            lanternSprites.push(sp);
          }
        });
      }
    } else if (br.kind === 'stone') {
      const stoneBridge = assets.cloneNormalized('world_stone_bridge', { width: br.span, bottomAtZero: false });
      if (stoneBridge) {
        stoneBridge.position.set(br.x, 3.2, br.z);
        stoneBridge.rotation.y = br.yaw;
        group.add(stoneBridge);
      }
      // Subtle channel guide lights marking the open center arch!
      const openHalf = br.span * 0.135;
      for (const side of [-1, 1]) {
        const lGeo = new THREE.SphereGeometry(0.55, 8, 8);
        const lMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
        disposables.geos.push(lGeo);
        disposables.mats.push(lMat);
        const m = new THREE.Mesh(lGeo, lMat);
        m.position.set(br.x + br.rx * side * openHalf, 5.2, br.z + br.rz * side * openHalf);
        group.add(m);
      }
    } else if (br.kind === 'suspension') {
      const suspBridge = assets.cloneNormalized('world_suspension_bridge', { width: br.span, bottomAtZero: false });
      if (suspBridge) {
        suspBridge.position.set(br.x, 12.6, br.z);
        suspBridge.rotation.y = br.yaw;
        group.add(suspBridge);

        [-0.29, 0.29].forEach((frac) => {
          const bx = br.x + br.rx * frac * br.span;
          const bz = br.z + br.rz * frac * br.span;
          const bulbGeo = new THREE.SphereGeometry(0.95, 8, 8);
          const bulbMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
          disposables.geos.push(bulbGeo);
          disposables.mats.push(bulbMat);
          const bulb = new THREE.Mesh(bulbGeo, bulbMat);
          bulb.position.set(bx, 38.0, bz);
          group.add(bulb);
          lanternMats.push(bulbMat);
          if (glowTex) {
            const spMat = new THREE.SpriteMaterial({
              map: glowTex,
              color: 0xff453a,
              transparent: true,
              opacity: 0.7,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            });
            disposables.mats.push(spMat);
            const sp = new THREE.Sprite(spMat);
            sp.position.set(bx, 38.0, bz);
            sp.scale.setScalar(8.5);
            group.add(sp);
            lanternSprites.push(sp);
          }
        });
      }
    }
  }

  // --- 4. Riverside Bengal Stilt Homesteads (`নদীর পাড়ের বাড়িঘর` across all biomes!) ---
  {
    const count = chunk.theme === 'ferry_village' ? 7 : chunk.biome === 1 ? 4 : 3;
    for (let i = 0; i < count; i++) {
      const vz = chunk.zStart - (0.15 + (i / count) * 0.72) * (chunk.zStart - chunk.zEnd);
      if (chunk.index === 0 && START_Z - vz < 190) continue;
      if (chunk.bridges.some((br) => Math.abs(br.z - vz) < 62)) continue;
      if (chunk.ghats.some((gh) => Math.abs(gh.z - vz) < 34)) continue;
      const vf = river.getSampleAtZ(vz);
      const side = (i + chunk.index) % 2 === 0 ? 1 : -1;
      const house = assets.cloneNormalized('world_stilt_house', { height: 11.2 + rand() * 2.4 });
      if (!house) continue;
      const dist = vf.halfWidth + 5.2 + rand() * 6.5;
      const hx = vf.x + vf.rx * side * dist;
      const hz = vf.z + vf.rz * side * dist;
      house.position.set(hx, Math.max(-0.4, river.getTerrainHeight(hx, hz) - 2.2), hz);
      house.rotation.y = Math.atan2(-vf.rx * side, -vf.rz * side) + (rand() - 0.5) * 0.22;
      group.add(house);

      const winGeo = new THREE.SphereGeometry(0.42, 8, 8);
      const winMat = new THREE.MeshStandardMaterial({
        color: 0xffd28a,
        emissive: 0xffa63a,
        emissiveIntensity: 0.45,
        roughness: 0.2,
      });
      disposables.geos.push(winGeo);
      disposables.mats.push(winMat);
      const porchLight = new THREE.Mesh(winGeo, winMat);
      porchLight.position.set(hx - vf.rx * side * 3.2, house.position.y + 6.2, hz - vf.rz * side * 3.2);
      group.add(porchLight);
      lanternMats.push(winMat);
    }
  }

  // --- 5. Delta Lighthouse + Rotating Volumetric Beam ---
  if (chunk.lighthouse) {
    const { x: lhX, z: lhZ } = chunk.lighthouse;
    const lhY = Math.max(2.0, river.getTerrainHeight(lhX, lhZ) - 1.2);
    const lighthouse = assets.cloneNormalized('world_lighthouse', { height: 42 });
    if (lighthouse) {
      lighthouse.position.set(lhX, lhY, lhZ);
      group.add(lighthouse);
    }
    lighthouseBeam = new THREE.Group();
    lighthouseBeam.position.set(lhX, lhY + 34.5, lhZ);
    const beamGeo = new THREE.ConeGeometry(16, 130, 16, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, 65);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfff0b8,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const coreGeo = new THREE.SphereGeometry(2.1, 10, 10);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff4cf });
    disposables.geos.push(beamGeo, coreGeo);
    disposables.mats.push(beamMat, coreMat);

    const cone1 = new THREE.Mesh(beamGeo, beamMat);
    const cone2 = new THREE.Mesh(beamGeo, beamMat);
    cone2.rotation.y = Math.PI;
    lighthouseBeam.add(cone1, cone2, new THREE.Mesh(coreGeo, coreMat));
    if (glowTex) {
      const lhSpMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xfff3c4,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      disposables.mats.push(lhSpMat);
      const lhGlow = new THREE.Sprite(lhSpMat);
      lhGlow.scale.setScalar(18);
      lighthouseBeam.add(lhGlow);
    }
    group.add(lighthouseBeam);
    lighthouseBeam.userData.beamMat = beamMat;
  }

  // --- 6. Realistic Padma River Features (Sandbar Chars, Sand Dredgers, Beacon Towers, Fishing Noukas) ---
  const kashfulTr = [];
  const gorgeOutcrops = [];

  chunk.obstacles.forEach((ob, idx) => {
    const surfDiameter = ob.radius * 3.1;
    const collarGeo = new THREE.PlaneGeometry(surfDiameter, surfDiameter);
    collarGeo.rotateX(-Math.PI / 2);
    const collarMat = new THREE.MeshBasicMaterial({
      map: foamTex || null,
      color: 0xf0fbff,
      transparent: true,
      opacity: ob.kind === 'sandbar' ? 0.50 : 0.36,
      depthWrite: false,
    });
    disposables.geos.push(collarGeo);
    disposables.mats.push(collarMat);
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(ob.x, 0.20, ob.z);
    group.add(collar);
    foamRings.push({ mesh: collar, phase: rand() * Math.PI * 2 });

    if (ob.kind === 'sandbar') {
      const charMesh = assets.cloneNormalized('world_sandbar', { width: 12.2, bottomAtZero: false });
      if (charMesh) {
        charMesh.position.set(ob.x, 0.55, ob.z);
        charMesh.rotation.y = ob.yaw;
        group.add(charMesh);
      }
    } else if (ob.kind === 'dredger') {
      const dredger = assets.cloneNormalized('world_dredger', { length: 16.4, bottomAtZero: false });
      if (dredger) {
        dredger.position.set(ob.x, 2.0, ob.z);
        dredger.rotation.y = ob.yaw;
        group.add(dredger);
        animatedBuoys.push({ obj: dredger, x: ob.x, z: ob.z, rapids: ob.rapids, baseY: 2.0, phase: idx * 1.3 + chunk.index });
      }
    } else if (ob.kind === 'tower') {
      const tower = assets.cloneNormalized('world_channel_tower', { height: 9.2, bottomAtZero: true });
      if (tower) {
        tower.position.set(ob.x, -1.0, ob.z);
        tower.rotation.y = ob.rotY;
        group.add(tower);
        if (glowTex) {
          const spMat = new THREE.SpriteMaterial({
            map: glowTex,
            color: 0xff5722,
            transparent: true,
            opacity: 0.82,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          disposables.mats.push(spMat);
          const sp = new THREE.Sprite(spMat);
          sp.position.set(ob.x, 7.6, ob.z);
          sp.scale.setScalar(3.6);
          group.add(sp);
          lanternSprites.push(sp);
        }
      }
    } else if (ob.kind === 'dinghy') {
      const nouka = assets.cloneNormalized('world_fishing_nouka', { length: 7.5 });
      if (nouka) {
        nouka.position.set(ob.x, -0.32, ob.z);
        nouka.rotation.y = ob.yaw;
        group.add(nouka);
        animatedBuoys.push({ obj: nouka, x: ob.x, z: ob.z, rapids: ob.rapids, baseY: -0.32, phase: idx * 1.9 + chunk.index });
      }
    } else {
      const s = (ob.radius * 2.0) / 4.2;
      gorgeOutcrops.push({
        x: ob.x,
        y: -0.8,
        z: ob.z,
        rotY: ob.rotY,
        sx: s,
        sy: s * 0.65,
        sz: s,
        tint: 0.9,
      });
    }
  });

  if (gorgeOutcrops.length > 0) {
    const inst = buildChunkInstancedModel(assets, 'nature_mossy_boulder', gorgeOutcrops, 4.2, disposables, {
      normalizeBy: 'diameter',
      yRatio: 0.72,
      tintRange: true,
    });
    if (inst) group.add(inst);
  }

  // --- 7. Lush Bengal Riverbank Groves (Instanced per chunk -> zero draw-call bloat!) ---
  const heroPalmTr = [];
  const heroWillowTr = [];
  const palmTr = [];
  const palm1Tr = [];
  const tropicalTr = [];
  const willowTr = [];
  const bambooTr = [];
  const fern1Tr = [];
  const fern2Tr = [];
  const bushTr = [];
  const lilyTr = [];

  const chunkSpan = chunk.zStart - chunk.zEnd;
  for (let i = 0; i < 142; i++) {
    const u = 0.015 + rand() * 0.97;
    const wz = chunk.zStart - u * chunkSpan;
    const f = river.getSampleAtZ(wz);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 5.5 + Math.pow(rand(), 1.15) * 78;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;

    if (chunk.index === 0 && u < 0.19 && dist < f.halfWidth + 22) continue;
    if (chunk.bridges.some((br) => Math.abs(br.z - wz) < 34 && dist < f.halfWidth + 28)) continue;
    if (chunk.ghats.some((gh) => Math.hypot(x - gh.x, z - gh.z) < 20)) continue;

    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 0.95 || h > 32 || slope > 0.62) continue;

    const scale = 0.82 + rand() * 0.65;
    const tr = {
      x,
      y: h - 1.45 - slope * 1.6,
      z,
      rotY: rand() * Math.PI * 2,
      scale,
      tiltX: (rand() - 0.5) * 0.05,
      tiltZ: (rand() - 0.5) * 0.05,
      tint: 0.88 + rand() * 0.22,
    };

    const nearShore = dist < f.halfWidth + 24;
    if (nearShore && heroPalmTr.length < 14 && rand() < 0.20) {
      heroPalmTr.push(tr);
    } else if (nearShore && slope < 0.45 && heroWillowTr.length < 9 && rand() < 0.16) {
      heroWillowTr.push(tr);
    } else if (chunk.biome === 0) {
      const r = rand();
      if (r < 0.36) tropicalTr.push(tr);
      else if (r < 0.66) bambooTr.push({ ...tr, scale: scale * 1.18 });
      else if (r < 0.86) palm1Tr.push(tr);
      else willowTr.push(tr);
    } else if (chunk.biome === 1) {
      const r = rand();
      if (r < 0.35) palmTr.push(tr);
      else if (r < 0.64) bambooTr.push({ ...tr, scale: scale * 1.22 });
      else if (r < 0.86) tropicalTr.push(tr);
      else willowTr.push(tr);
    } else {
      const r = rand();
      if (r < 0.44) palmTr.push(tr);
      else if (r < 0.74) palm1Tr.push(tr);
      else if (r < 0.90) bambooTr.push(tr);
      else willowTr.push(tr);
    }
  }

  for (let i = 0; i < 76; i++) {
    const u = 0.02 + rand() * 0.96;
    const wz = chunk.zStart - u * chunkSpan;
    const f = river.getSampleAtZ(wz);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 2.2 + rand() * 12.5;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    if (chunk.ghats.some((gh) => Math.hypot(x - gh.x, z - gh.z) < 15)) continue;
    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 0.25 || h > 6.0 || slope > 0.58) continue;
    kashfulTr.push({
      x,
      y: h - 0.28,
      z,
      rotY: rand() * Math.PI * 2,
      scale: 0.88 + rand() * 0.58,
      tint: 0.93 + rand() * 0.12,
    });
  }

  for (let i = 0; i < 48; i++) {
    const u = 0.03 + rand() * 0.94;
    const wz = chunk.zStart - u * chunkSpan;
    const f = river.getSampleAtZ(wz);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 4.5 + rand() * 18;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 1.0 || slope > 0.52) continue;
    const s = 0.80 + rand() * 0.55;
    const item = { x, y: h - 0.65, z, rotY: rand() * Math.PI * 2, scale: s, tint: 0.86 + rand() * 0.22 };
    const r = rand();
    if (r < 0.40) fern1Tr.push(item);
    else if (r < 0.74) fern2Tr.push(item);
    else bushTr.push({ ...item, y: h - 0.9, sy: s * 0.76 });
  }

  [
    ['nature_palm_pbr', heroPalmTr, 16.5],
    ['nature_willow_pbr', heroWillowTr, 13.5],
    ['nature_palm', palmTr, 16.0],
    ['nature_palm1', palm1Tr, 17.5],
    ['nature_tropical', tropicalTr, 15.5],
    ['nature_bamboo', bambooTr, 11.5],
    ['nature_kashful', kashfulTr, 3.2],
  ].forEach(([key, arr, ht]) => {
    const inst = buildChunkInstancedModel(assets, key, arr, ht, disposables, { tintRange: true });
    if (inst) group.add(inst);
  });

  [
    ['nature_willow', willowTr, 13.0],
    ['nature_fern1', fern1Tr, 2.2],
    ['nature_fern2', fern2Tr, 2.4],
    ['nature_bush', bushTr, 2.3],
  ].forEach(([key, arr, ht]) => {
    const inst = buildChunkInstancedModel(assets, key, arr, ht, disposables, { tintRange: true });
    if (inst) detailFloraGroup.add(inst);
  });

  for (let i = 0; i < 20; i++) {
    const u = 0.06 + rand() * 0.88;
    const f = river.getSampleAtZ(chunk.zStart - u * chunkSpan);
    if (f.rapids > 0.48) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (0.76 + rand() * 0.16) * f.halfWidth;
    lilyTr.push({
      x: f.x + f.rx * lat,
      y: 0.16,
      z: f.z + f.rz * lat,
      rotY: rand() * Math.PI * 2,
      scale: 0.82 + rand() * 0.65,
    });
  }
  const lilyInst = buildChunkInstancedModel(assets, 'nature_lilypad', lilyTr, 0.36, disposables);
  if (lilyInst) detailFloraGroup.add(lilyInst);

  // --- 8. Swirling Foam Whirlpools ---
  chunk.whirlpools.forEach((w) => {
    const wg = new THREE.Group();
    wg.position.set(w.x, 0.26, w.z);
    if (whirlTex) {
      const wGeo = new THREE.PlaneGeometry(w.radius * 2.15, w.radius * 2.15).rotateX(-Math.PI / 2);
      const wMat = new THREE.MeshBasicMaterial({
        map: whirlTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      disposables.geos.push(wGeo);
      disposables.mats.push(wMat);
      wg.add(new THREE.Mesh(wGeo, wMat));
    }
    group.add(wg);
    whirlpoolMeshes.push({ group: wg, data: w });
  });

  // --- 9. Catamaran Stunt Jump Ramps ---
  chunk.ramps.forEach((r) => {
    const rampMesh = assets.cloneNormalized('world_jump_ramp', { length: r.length, bottomAtZero: false });
    if (rampMesh) {
      rampMesh.position.set(r.x, r.peakHeight * 0.38, r.z);
      rampMesh.rotation.y = r.yaw;
      group.add(rampMesh);
    }
  });

  // --- 10. Buoy-Framed Checkpoint Gates (with solid buoys!) ---
  chunk.gates.forEach((g) => {
    const gg = new THREE.Group();
    gg.position.set(g.x, 0, g.z);
    gg.rotation.y = g.yaw;

    const beaconMeshes = [];
    const beaconMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xfbbf24 : 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    disposables.mats.push(beaconMat);

    const bCylGeo = new THREE.CylinderGeometry(g.isFinish ? 0.52 : 0.36, g.isFinish ? 0.72 : 0.52, 32, 10, 1, true);
    disposables.geos.push(bCylGeo);

    [-1, 1].forEach((side) => {
      const buoy = buildGateBuoy(assets, g.isFinish, glowTex, disposables);
      buoy.position.set(side * g.halfSpan, 0.0, 0);
      gg.add(buoy);
      animatedBuoys.push({
        obj: buoy,
        x: g.x + g.rx * side * g.halfSpan,
        z: g.z + g.rz * side * g.halfSpan,
        rapids: g.rapids,
        baseY: 0.0,
        phase: g.index + side,
      });

      const bCyl = new THREE.Mesh(bCylGeo, beaconMat);
      bCyl.position.set(side * g.halfSpan, 16, 0);
      gg.add(bCyl);
      beaconMeshes.push(bCyl);
    });

    const archGeo = new THREE.TorusGeometry(g.halfSpan, g.isFinish ? 0.58 : 0.38, 10, 28, Math.PI);
    const archMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xf59e0b : 0x22d3ee,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    disposables.geos.push(archGeo);
    disposables.mats.push(archMat);
    const arch = new THREE.Mesh(archGeo, archMat);
    arch.position.y = 0.85;
    gg.add(arch);

    const chevGeo = new THREE.ConeGeometry(1.45, 2.9, 4);
    const chevronMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xfbbf24 : 0x22d3ee,
      transparent: true,
      opacity: 0.90,
    });
    disposables.geos.push(chevGeo);
    disposables.mats.push(chevronMat);
    const chevron = new THREE.Mesh(chevGeo, chevronMat);
    chevron.rotation.x = Math.PI;
    chevron.position.y = g.halfSpan + 3.4;
    gg.add(chevron);

    if (g.isFinish) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      for (let cx = 0; cx < 16; cx++) {
        for (let cy = 0; cy < 4; cy++) {
          ctx.fillStyle = (cx + cy) % 2 === 0 ? '#ffffff' : '#0f172a';
          ctx.fillRect(cx * 16, cy * 16, 16, 16);
        }
      }
      const bTex = new THREE.CanvasTexture(canvas);
      const banGeo = new THREE.PlaneGeometry(g.halfSpan * 2, 3.0);
      const banMat = new THREE.MeshBasicMaterial({ map: bTex, side: THREE.DoubleSide });
      disposables.texs.push(bTex);
      disposables.geos.push(banGeo);
      disposables.mats.push(banMat);
      const banner = new THREE.Mesh(banGeo, banMat);
      banner.position.y = 8.4;
      gg.add(banner);
    }

    group.add(gg);
    gateVisuals.push({ group: gg, arch, archMat, beaconMeshes, beaconMat, chevron, chevronMat, data: g });
  });

  // --- 11. 3D Marine Pickups & Boost Rings ---
  const haloGeo = new THREE.RingGeometry(1.45, 2.0, 16).rotateX(-Math.PI / 2);
  disposables.geos.push(haloGeo);

  for (const p of chunk.pickups) {
    const mesh = buildPickupMesh(p.type, assets);
    if (!mesh) continue;
    const pg = new THREE.Group();
    pg.position.set(p.x, 1.5, p.z);
    pg.add(mesh);

    const col = p.type === 'coin' ? 0xfbbf24 : p.type === 'fuel' ? 0xef4444 : p.type === 'repair' ? 0x22c55e : 0x22d3ee;
    const hMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.65, depthWrite: false, side: THREE.DoubleSide });
    disposables.mats.push(hMat);
    const halo = new THREE.Mesh(haloGeo, hMat);
    halo.position.y = -1.18;
    pg.add(halo);

    group.add(pg);
    pickups.push({ ...p, group: pg, mesh, collected: false, phase: rand() * Math.PI * 2 });
  }

  const ringGeo = new THREE.TorusGeometry(4.4, 0.36, 10, 24);
  disposables.geos.push(ringGeo);
  for (const br of chunk.boostRings) {
    const rMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.82 });
    disposables.mats.push(rMat);
    const ringMesh = new THREE.Mesh(ringGeo, rMat);
    ringMesh.position.set(br.x, 3.2, br.z);
    ringMesh.rotation.y = br.yaw;
    group.add(ringMesh);
    boostRings.push({ ...br, mesh: ringMesh, cooldown: 0 });
  }

  const update = (time, dt, nextGateIdx, weather, waveScale, playerZ = 0) => {
    if (lighthouseBeam) {
      lighthouseBeam.rotation.y += dt * 0.65;
      lighthouseBeam.userData.beamMat.opacity = Math.min(0.45, 0.06 + weather.lanternGlow * 0.12);
    }

    for (const m of lanternMats) {
      if (m.emissiveIntensity !== undefined) m.emissiveIntensity = weather.lanternGlow;
    }
    for (const sp of lanternSprites) {
      sp.material.opacity = Math.min(0.95, 0.22 + weather.lanternGlow * 0.26);
    }

    for (const b of animatedBuoys) {
      if (Math.abs(b.z - playerZ) > 360) continue;
      const wh = evaluateRiverWave(b.x, b.z, time, b.rapids, waveScale);
      b.obj.position.y = b.baseY + wh;
      b.obj.rotation.z = Math.sin(time * 2.0 + b.phase) * 0.06;
      b.obj.rotation.x = Math.cos(time * 1.6 + b.phase) * 0.045;
    }

    for (const r of foamRings) {
      if (Math.abs(r.mesh.position.z - playerZ) > 300) continue;
      r.mesh.scale.setScalar(1.0 + Math.sin(time * 2.5 + r.phase) * 0.09);
    }

    for (const w of whirlpoolMeshes) {
      w.group.rotation.y += dt * 1.85 * w.data.spinDir;
    }

    for (const gv of gateVisuals) {
      const idx = gv.data.index;
      if (idx === nextGateIdx) {
        gv.archMat.color.setHex(gv.data.isFinish ? 0xfbbf24 : 0x22d3ee);
        gv.archMat.opacity = 0.74 + Math.sin(time * 5.5) * 0.18;
        gv.beaconMat.opacity = 0.26 + Math.sin(time * 5.5) * 0.08;
        gv.chevron.visible = true;
        gv.chevron.position.y = gv.data.halfSpan + 3.4 + Math.sin(time * 5.0) * 1.05;
        gv.chevron.rotation.y = time * 2.8;
      } else if (idx < nextGateIdx) {
        gv.archMat.color.setHex(0x22c55e);
        gv.archMat.opacity = 0.16;
        gv.beaconMat.opacity = 0.05;
        gv.chevron.visible = false;
      } else {
        gv.archMat.color.setHex(gv.data.isFinish ? 0xf59e0b : 0x38bdf8);
        gv.archMat.opacity = idx === nextGateIdx + 1 ? 0.42 : 0.22;
        gv.beaconMat.opacity = idx === nextGateIdx + 1 ? 0.16 : 0.08;
        gv.chevron.visible = false;
      }
    }

    for (const p of pickups) {
      if (p.collected || Math.abs(p.z - playerZ) > 300) continue;
      p.mesh.rotation.y += dt * (p.type === 'coin' ? 2.5 : 1.5);
      p.group.position.y = 1.45 + Math.sin(time * 3.0 + p.phase) * 0.34;
    }

    for (const tp of turboPads) {
      if (tp.cooldown > 0) tp.cooldown -= dt;
      tp.mat.opacity = 0.55 + Math.sin(time * 6 + tp.x) * 0.3;
    }

    for (const br of boostRings) {
      if (br.cooldown > 0) br.cooldown -= dt;
      if (Math.abs(br.z - playerZ) > 320) continue;
      br.mesh.rotation.z += dt * 1.6;
      const sc = 1.0 + Math.sin(time * 4.5) * 0.05;
      br.mesh.scale.setScalar(sc);
    }
  };

  const dispose = () => {
    for (const g of disposables.geos) g.dispose();
    for (const m of disposables.mats) m.dispose();
    for (const t of disposables.texs) t.dispose();
  };

  return {
    group,
    detailFloraGroup,
    pickups,
    boostRings,
    turboPads,
    update,
    dispose,
  };
}
