import * as THREE from 'three';
import { evaluateRiverWave } from './water.js';

const SECTOR_COUNT = 6;

function makeSeededRand(seedInit = 20261229) {
  let s = seedInit;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function buildChunkedInstancedModel(
  assets,
  key,
  transforms,
  targetSize,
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

  const buckets = Array.from({ length: SECTOR_COUNT }, () => []);
  for (const tr of transforms) {
    const zNorm = THREE.MathUtils.clamp((200 - tr.z) / 2480, 0, 0.999);
    buckets[Math.floor(zNorm * SECTOR_COUNT)].push(tr);
  }

  const grp = new THREE.Group();
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  for (const m of meshes) {
    const geo = m.geometry.clone();
    geo.applyMatrix4(m.matrixWorld);
    geo.translate(-center.x, -box.min.y, -center.z);
    geo.scale(baseScale, baseScale * yRatio, baseScale);
    geo.computeBoundingSphere();

    const mat = Array.isArray(m.material) ? m.material[0].clone() : m.material.clone();
    if (mat.isMeshStandardMaterial) {
      mat.envMapIntensity = 0.68;
      mat.roughness = Math.max(0.58, mat.roughness ?? 0.78);
    }

    for (const chunk of buckets) {
      if (chunk.length === 0) continue;
      const inst = new THREE.InstancedMesh(geo, mat, chunk.length);
      inst.castShadow = castShadow;
      inst.receiveShadow = true;

      chunk.forEach((tr, i) => {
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
  }

  return grp;
}

function buildGateBuoy(assets, isFinish = false, glowTex = null) {
  const g = new THREE.Group();
  const buoyModel = assets.cloneNormalized('prop_nav_buoy', { height: 5.2, bottomAtZero: true });
  if (buoyModel) {
    if (isFinish) {
      buoyModel.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = o.material.clone();
          o.material.color.setHex(0xfbbf24);
        }
      });
    }
    buoyModel.position.y = -0.9;
    g.add(buoyModel);
  }

  const lampColor = isFinish ? 0xfef08a : 0x38bdf8;
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 8, 8),
    new THREE.MeshBasicMaterial({ color: lampColor })
  );
  lamp.position.y = 4.35;
  g.add(lamp);

  if (glowTex) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: lampColor,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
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
  // Hydro-Nitro twin metallic cylinder pod (zero wooden crates or boxes floating in the river!)
  return assets.cloneNormalized('prop_nitro', { height: 2.15, bottomAtZero: false });
}

export function buildLandmarksAndProps(scene, river, assets) {
  const rand = makeSeededRand(998877);
  const group = new THREE.Group();
  group.name = 'RiverLandmarks';
  scene.add(group);

  const detailFloraGroup = new THREE.Group();
  detailFloraGroup.name = 'DetailFloraLayer';
  group.add(detailFloraGroup);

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
  let lighthouseBeam = null;

  // --- 1. Start Marina: Boathouse + Piers ---
  const marinaF = river.getSampleAt(river.landmarks.startT);
  const boathouse = assets.cloneNormalized('world_boathouse', { height: 15.5 });
  if (boathouse) {
    const bhX = marinaF.x - marinaF.rx * (marinaF.halfWidth + 5.2);
    const bhZ = marinaF.z - marinaF.rz * (marinaF.halfWidth + 5.2);
    boathouse.position.set(bhX, -0.8, bhZ);
    boathouse.rotation.y = Math.atan2(marinaF.rx, marinaF.rz);
    group.add(boathouse);
  }

  [
    { dt: 0.004, side: -1 },
    { dt: 0.014, side: 1 },
  ].forEach(({ dt, side }) => {
    const pf = river.getSampleAt(river.landmarks.startT + dt);
    const pier = assets.cloneNormalized('world_dock_pier', { width: 11.5 });
    if (!pier) return;
    const px = pf.x + pf.rx * side * (pf.halfWidth - 3.2);
    const pz = pf.z + pf.rz * side * (pf.halfWidth - 3.2);
    pier.position.set(px, -2.5, pz);
    pier.rotation.y = Math.atan2(-pf.rx * side, -pf.rz * side);
    group.add(pier);

    const lamp = _createLanternPost(lanternMats, lanternSprites, glowTex);
    lamp.position.set(px - pf.rx * side * 3.6, 3.1, pz - pf.rz * side * 3.6);
    group.add(lamp);
  });

  // --- 1B. 5 Bustling Bengal River Ferry & Launch Ghats with Moored Fishing Noukas ---
  [
    { t: 0.058, side: 1 },
    { t: 0.365, side: -1 },
    { t: river.landmarks.ferryCrossingT - 0.006, side: -1 },
    { t: river.landmarks.ferryCrossingT + 0.004, side: 1 },
    { t: 0.825, side: -1 },
  ].forEach(({ t, side }, idx) => {
    const gf = river.getSampleAt(t);
    const ghat = assets.cloneNormalized('world_padma_ghat', { width: 14.8 });
    if (!ghat) return;
    const gx = gf.x + gf.rx * side * (gf.halfWidth - 1.4);
    const gz = gf.z + gf.rz * side * (gf.halfWidth - 1.4);
    ghat.position.set(gx, -0.45, gz);
    ghat.rotation.y = Math.atan2(-gf.rx * side, -gf.rz * side);
    group.add(ghat);

    // Moored country fishing nouka tied up beside the ghat pontoon!
    const moored = assets.cloneNormalized('world_fishing_nouka', { length: 7.4 });
    if (moored) {
      const mx = gx - gf.rx * side * 2.5 + gf.tx * 7.8;
      const mz = gz - gf.rz * side * 2.5 + gf.tz * 7.8;
      moored.position.set(mx, -0.35, mz);
      moored.rotation.y = Math.atan2(gf.tx, gf.tz) + (idx % 2 === 0 ? 0.12 : -0.15);
      group.add(moored);
      animatedBuoys.push({ obj: moored, x: mx, z: mz, rapids: gf.rapids, baseY: -0.35, phase: idx * 1.7 });
    }

    const lamp = _createLanternPost(lanternMats, lanternSprites, glowTex);
    lamp.position.set(gx - gf.rx * side * 3.8, 1.2, gz - gf.rz * side * 3.8);
    group.add(lamp);
  });

  // --- 2. Stone Arch Bridge (t = 0.30) ---
  const sbF = river.getSampleAt(river.landmarks.stoneBridgeT);
  const stoneSpan = sbF.halfWidth * 2.55;
  const stoneBridge = assets.cloneNormalized('world_stone_bridge', { width: stoneSpan, bottomAtZero: false });
  if (stoneBridge) {
    stoneBridge.position.set(sbF.x, 3.0, sbF.z);
    stoneBridge.rotation.y = Math.atan2(sbF.tx, sbF.tz);
    group.add(stoneBridge);
  }

  // --- 3. Red Padma Suspension Bridge (t = 0.62) ---
  const rbF = river.getSampleAt(river.landmarks.suspensionBridgeT);
  const suspSpan = rbF.halfWidth * 2.95;
  const suspBridge = assets.cloneNormalized('world_suspension_bridge', { width: suspSpan, bottomAtZero: false });
  if (suspBridge) {
    suspBridge.position.set(rbF.x, 12.6, rbF.z);
    suspBridge.rotation.y = Math.atan2(rbF.tx, rbF.tz);
    group.add(suspBridge);

    [-0.24, 0.24].forEach((frac) => {
      const bx = rbF.x + rbF.rx * frac * suspSpan;
      const bz = rbF.z + rbF.rz * frac * suspSpan;
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), bulbMat);
      bulb.position.set(bx, 38.0, bz);
      group.add(bulb);
      lanternMats.push(bulbMat);
      if (glowTex) {
        const sp = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: glowTex, color: 0xff453a, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        sp.position.set(bx, 38.0, bz);
        sp.scale.setScalar(8.5);
        group.add(sp);
        lanternSprites.push(sp);
      }
    });
  }

  // --- 4. Stilt River Village + Shoreline Fishing Boats ---
  for (let i = 0; i < 8; i++) {
    const vt = 0.385 + i * 0.022;
    if (Math.abs(vt - river.landmarks.ferryCrossingT) < 0.015) continue;
    const vf = river.getSampleAt(vt);
    const side = i % 2 === 0 ? 1 : -1;
    const house = assets.cloneNormalized('world_stilt_house', { height: 11.8 + rand() * 2.5 });
    if (!house) continue;
    const dist = vf.halfWidth + 3.2 + rand() * 4.0;
    const hx = vf.x + vf.rx * side * dist;
    const hz = vf.z + vf.rz * side * dist;
    house.position.set(hx, Math.max(-0.5, river.getTerrainHeight(hx, hz) - 2.6), hz);
    house.rotation.y = Math.atan2(-vf.rx * side, -vf.rz * side) + (rand() - 0.5) * 0.22;
    group.add(house);

    const winMat = new THREE.MeshStandardMaterial({
      color: 0xffd28a,
      emissive: 0xffa63a,
      emissiveIntensity: 0.45,
      roughness: 0.2,
    });
    const porchLight = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), winMat);
    porchLight.position.set(hx - vf.rx * side * 3.2, house.position.y + 6.3, hz - vf.rz * side * 3.2);
    group.add(porchLight);
    lanternMats.push(winMat);
  }

  // --- 5. Delta Lighthouse + Rotating Volumetric Beam (t = 0.945) ---
  const lhF = river.getSampleAt(river.landmarks.lighthouseT);
  const lhX = lhF.x + lhF.rx * (lhF.halfWidth + 10);
  const lhZ = lhF.z + lhF.rz * (lhF.halfWidth + 10);
  const lhY = Math.max(2.0, river.getTerrainHeight(lhX, lhZ) - 1.2);
  const lighthouse = assets.cloneNormalized('world_lighthouse', { height: 42 });
  if (lighthouse) {
    lighthouse.position.set(lhX, lhY, lhZ);
    group.add(lighthouse);
  }
  lighthouseBeam = new THREE.Group();
  lighthouseBeam.position.set(lhX, lhY + 34.5, lhZ);
  const beamGeo = new THREE.ConeGeometry(16, 130, 18, 1, true);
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
  const cone1 = new THREE.Mesh(beamGeo, beamMat);
  const cone2 = new THREE.Mesh(beamGeo, beamMat);
  cone2.rotation.y = Math.PI;
  lighthouseBeam.add(cone1, cone2);
  lighthouseBeam.add(new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 10), new THREE.MeshBasicMaterial({ color: 0xfff4cf })));
  if (glowTex) {
    const lhGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: 0xfff3c4, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    lhGlow.scale.setScalar(18);
    lighthouseBeam.add(lhGlow);
  }
  group.add(lighthouseBeam);
  lighthouseBeam.userData.beamMat = beamMat;

  // --- 6. Realistic Padma River Channel Features (Sandbar Chars, Dredgers, Beacon Towers, Fishing Noukas!) ---
  const kashfulTr = [];
  const gorgeOutcrops = [];

  river.boulders.forEach((ob, idx) => {
    const surfDiameter = ob.radius * 3.4;
    const collarGeo = new THREE.PlaneGeometry(surfDiameter, surfDiameter);
    collarGeo.rotateX(-Math.PI / 2);
    const collarMat = new THREE.MeshBasicMaterial({
      map: foamTex || null,
      color: 0xf0fbff,
      transparent: true,
      opacity: ob.kind === 'sandbar' ? 0.52 : 0.38,
      depthWrite: false,
    });
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(ob.x, 0.20, ob.z);
    group.add(collar);
    foamRings.push({ mesh: collar, phase: rand() * Math.PI * 2 });

    if (ob.kind === 'sandbar') {
      const charMesh = assets.cloneNormalized('world_sandbar', { width: ob.radius * 2.35, bottomAtZero: false });
      if (charMesh) {
        charMesh.position.set(ob.x, 0.55, ob.z);
        charMesh.rotation.y = ob.yaw;
        group.add(charMesh);
      }
      // Plant swaying white Kashful tufts right on top of the mid-river Padma Char!
      for (let c = 0; c < 3; c++) {
        const a = (c / 3) * Math.PI * 2 + ob.rotY;
        kashfulTr.push({
          x: ob.x + Math.cos(a) * 1.6,
          y: 0.72,
          z: ob.z + Math.sin(a) * 1.6,
          rotY: a,
          scale: 0.85 + rand() * 0.35,
          tint: 0.96,
        });
      }
    } else if (ob.kind === 'dredger') {
      const dredger = assets.cloneNormalized('world_dredger', { length: 16.0, bottomAtZero: false });
      if (dredger) {
        dredger.position.set(ob.x, 2.0, ob.z);
        dredger.rotation.y = ob.yaw;
        group.add(dredger);
        animatedBuoys.push({ obj: dredger, x: ob.x, z: ob.z, rapids: ob.rapids, baseY: 2.0, phase: idx * 1.3 });
      }
    } else if (ob.kind === 'tower') {
      const tower = assets.cloneNormalized('world_channel_tower', { height: 9.2, bottomAtZero: true });
      if (tower) {
        tower.position.set(ob.x, -1.0, ob.z);
        tower.rotation.y = ob.rotY;
        group.add(tower);
        if (glowTex) {
          const sp = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: glowTex,
              color: 0xff5722,
              transparent: true,
              opacity: 0.82,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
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
        animatedBuoys.push({ obj: nouka, x: ob.x, z: ob.z, rapids: ob.rapids, baseY: -0.32, phase: idx * 1.9 });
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
    const inst = buildChunkedInstancedModel(assets, 'nature_mossy_boulder', gorgeOutcrops, 4.2, {
      normalizeBy: 'diameter',
      yRatio: 0.72,
      tintRange: true,
    });
    if (inst) group.add(inst);
  }

  // --- 7. Authentic Tropical Bengal River Flora ---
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

  for (let i = 0; i < 310; i++) {
    const t = 0.015 + rand() * 0.965;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 7.5 + Math.pow(rand(), 1.2) * 72;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;

    if (Math.abs(t - river.landmarks.startT) < 0.032 && dist < f.halfWidth + 24) continue;
    if (Math.abs(t - river.landmarks.ferryCrossingT) < 0.025 && dist < f.halfWidth + 24) continue;
    if (Math.abs(t - 0.825) < 0.02 && dist < f.halfWidth + 22) continue;
    if (Math.abs(t - river.landmarks.stoneBridgeT) < 0.018 && dist < f.halfWidth + 24) continue;
    if (Math.abs(t - river.landmarks.suspensionBridgeT) < 0.022 && dist < f.halfWidth + 32) continue;

    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 1.1 || h > 36 || slope > 0.72) continue;

    const scale = 0.78 + rand() * 0.62;
    const tr = {
      x,
      y: h - 1.45,
      z,
      rotY: rand() * Math.PI * 2,
      scale,
      tiltX: (rand() - 0.5) * 0.04,
      tiltZ: (rand() - 0.5) * 0.04,
      tint: 0.86 + rand() * 0.24,
    };

    const nearShore = dist < f.halfWidth + 22;
    if (nearShore && heroPalmTr.length < 26 && rand() < 0.16) {
      heroPalmTr.push(tr);
    } else if (nearShore && slope < 0.42 && heroWillowTr.length < 18 && rand() < 0.14) {
      heroWillowTr.push(tr);
    } else if (f.biome === 0) {
      const r = rand();
      if (r < 0.36) tropicalTr.push(tr);
      else if (r < 0.64) bambooTr.push({ ...tr, scale: scale * 1.15 });
      else if (r < 0.84) palm1Tr.push(tr);
      else willowTr.push(tr);
    } else if (f.biome === 1) {
      const r = rand();
      if (r < 0.34) palmTr.push(tr);
      else if (r < 0.62) bambooTr.push({ ...tr, scale: scale * 1.2 });
      else if (r < 0.84) tropicalTr.push(tr);
      else willowTr.push(tr);
    } else {
      const r = rand();
      if (r < 0.42) palmTr.push(tr);
      else if (r < 0.74) palm1Tr.push(tr);
      else if (r < 0.90) bambooTr.push(tr);
      else willowTr.push(tr);
    }
  }

  for (let i = 0; i < 175; i++) {
    const t = 0.065 + rand() * 0.89;
    if (Math.abs(t - river.landmarks.ferryCrossingT) < 0.022) continue;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 2.8 + rand() * 11.5;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 0.35 || h > 5.5 || slope > 0.55) continue;
    kashfulTr.push({
      x,
      y: h - 0.32,
      z,
      rotY: rand() * Math.PI * 2,
      scale: 0.85 + rand() * 0.55,
      tint: 0.92 + rand() * 0.12,
    });
  }

  for (let i = 0; i < 110; i++) {
    const t = 0.03 + rand() * 0.94;
    if (Math.abs(t - river.landmarks.startT) < 0.028) continue;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 5.5 + rand() * 15;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 1.3 || slope > 0.48) continue;
    const s = 0.75 + rand() * 0.5;
    const item = { x, y: h - 0.75, z, rotY: rand() * Math.PI * 2, scale: s, tint: 0.85 + rand() * 0.22 };
    const r = rand();
    if (r < 0.42) fern1Tr.push(item);
    else if (r < 0.78) fern2Tr.push(item);
    else bushTr.push({ ...item, y: h - 1.05, sy: s * 0.72 });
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
    const inst = buildChunkedInstancedModel(assets, key, arr, ht, { tintRange: true });
    if (inst) group.add(inst);
  });

  [
    ['nature_willow', willowTr, 13.0],
    ['nature_fern1', fern1Tr, 2.2],
    ['nature_fern2', fern2Tr, 2.4],
    ['nature_bush', bushTr, 2.3],
  ].forEach(([key, arr, ht]) => {
    const inst = buildChunkedInstancedModel(assets, key, arr, ht, { tintRange: true });
    if (inst) detailFloraGroup.add(inst);
  });

  for (let i = 0; i < 60; i++) {
    const t = 0.04 + rand() * 0.88;
    const f = river.getSampleAt(t);
    if (f.rapids > 0.46) continue;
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
  const lilyInst = buildChunkedInstancedModel(assets, 'nature_lilypad', lilyTr, 0.36);
  if (lilyInst) detailFloraGroup.add(lilyInst);

  // --- 8. Swirling Foam Whirlpools ---
  river.whirlpools.forEach((w) => {
    const wg = new THREE.Group();
    wg.position.set(w.x, 0.26, w.z);
    if (whirlTex) {
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(w.radius * 2.15, w.radius * 2.15).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          map: whirlTex,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      wg.add(plane);
    }
    group.add(wg);
    whirlpoolMeshes.push({ group: wg, data: w });
  });

  // --- 9. Catamaran Hydro-Slalom Jump Ramps ---
  river.ramps.forEach((r) => {
    const rampMesh = assets.cloneNormalized('world_jump_ramp', { length: r.length, bottomAtZero: false });
    if (rampMesh) {
      rampMesh.position.set(r.x, r.peakHeight * 0.38, r.z);
      rampMesh.rotation.y = r.yaw;
      group.add(rampMesh);
    }
  });

  // --- 10. 16 PBR Buoy-Framed Checkpoint Gates ---
  river.gates.forEach((g) => {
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

    [-1, 1].forEach((side) => {
      const buoy = buildGateBuoy(assets, g.isFinish, glowTex);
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

      const bCyl = new THREE.Mesh(
        new THREE.CylinderGeometry(g.isFinish ? 0.52 : 0.36, g.isFinish ? 0.72 : 0.52, 32, 10, 1, true),
        beaconMat
      );
      bCyl.position.set(side * g.halfSpan, 16, 0);
      gg.add(bCyl);
      beaconMeshes.push(bCyl);
    });

    const archMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xf59e0b : 0x22d3ee,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(g.halfSpan, g.isFinish ? 0.58 : 0.38, 10, 32, Math.PI), archMat);
    arch.position.y = 0.85;
    gg.add(arch);

    const chevronMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xfbbf24 : 0x22d3ee,
      transparent: true,
      opacity: 0.90,
    });
    const chevron = new THREE.Mesh(new THREE.ConeGeometry(1.45, 2.9, 4), chevronMat);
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
      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(g.halfSpan * 2, 3.0),
        new THREE.MeshBasicMaterial({ map: bTex, side: THREE.DoubleSide })
      );
      banner.position.y = 8.4;
      gg.add(banner);
    }

    group.add(gg);
    gateVisuals.push({ group: gg, arch, archMat, beaconMeshes, beaconMat, chevron, chevronMat, data: g });
  });

  // --- 11. Real 3D Marine Pickups (Gold Medallions, Fuel Cans, Lifebuoys & Hydro-Nitro Pods!) ---
  const spawnPickup = (type, x, z, rapids, value = 1) => {
    const mesh = buildPickupMesh(type, assets);
    if (!mesh) return;
    const pg = new THREE.Group();
    pg.position.set(x, 1.5, z);
    pg.add(mesh);

    const col = type === 'coin' ? 0xfbbf24 : type === 'fuel' ? 0xef4444 : type === 'repair' ? 0x22c55e : 0x22d3ee;
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(1.45, 2.0, 18).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.65, depthWrite: false, side: THREE.DoubleSide })
    );
    halo.position.y = -1.18;
    pg.add(halo);

    group.add(pg);
    pickups.push({ type, x, z, rapids, value, group: pg, mesh, collected: false, phase: rand() * Math.PI * 2 });
  };

  for (let i = 0; i < 40; i++) {
    const t = 0.08 + (i / 40) * 0.86;
    const f = river.getSampleAt(t);
    const waveLat = Math.sin(t * Math.PI * 10) * 0.34 * f.halfWidth;
    spawnPickup('coin', f.x + f.rx * waveLat, f.z + f.rz * waveLat, f.rapids, 10);
  }
  for (let i = 0; i < 12; i++) {
    const t = 0.14 + (i / 12) * 0.76;
    const f = river.getSampleAt(t);
    const lat = (i % 2 === 0 ? -0.32 : 0.32) * f.halfWidth;
    spawnPickup(i % 3 === 1 ? 'repair' : 'fuel', f.x + f.rx * lat, f.z + f.rz * lat, f.rapids, 42);
  }
  for (let i = 0; i < 7; i++) {
    const t = 0.18 + i * 0.115;
    const f = river.getSampleAt(t);
    const lat = (i % 2 === 0 ? 0.16 : -0.18) * f.halfWidth;
    spawnPickup('nitro', f.x + f.rx * lat, f.z + f.rz * lat, f.rapids, 50);
  }

  [0.125, 0.26, 0.43, 0.59, 0.74, 0.845].forEach((t, idx) => {
    const f = river.getSampleAt(t);
    const lat = (idx % 2 === 0 ? -0.14 : 0.16) * f.halfWidth;
    const x = f.x + f.rx * lat;
    const z = f.z + f.rz * lat;
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(4.4, 0.36, 10, 26),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.82 })
    );
    ringMesh.position.set(x, 3.2, z);
    ringMesh.rotation.y = Math.atan2(f.tx, f.tz);
    group.add(ringMesh);
    boostRings.push({ x, z, radius: 5.4, mesh: ringMesh, cooldown: 0 });
  });

  const setQualityTier = (tier) => {
    detailFloraGroup.visible = tier !== 'low';
  };

  const update = (time, dt, nextGateIdx, weather, waveScale, playerZ = 0) => {
    if (lighthouseBeam) {
      lighthouseBeam.rotation.y += dt * 0.65;
      lighthouseBeam.userData.beamMat.opacity = Math.min(0.45, 0.06 + weather.lanternGlow * 0.12);
    }

    lanternMats.forEach((m) => {
      if (m.emissiveIntensity !== undefined) m.emissiveIntensity = weather.lanternGlow;
    });
    lanternSprites.forEach((sp) => {
      sp.material.opacity = Math.min(0.95, 0.22 + weather.lanternGlow * 0.26);
    });

    for (const b of animatedBuoys) {
      if (Math.abs(b.z - playerZ) > 360) continue;
      const wh = evaluateRiverWave(b.x, b.z, time, b.rapids, waveScale);
      b.obj.position.y = b.baseY + wh;
      b.obj.rotation.z = Math.sin(time * 2.0 + b.phase) * 0.065;
      b.obj.rotation.x = Math.cos(time * 1.6 + b.phase) * 0.05;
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
        gv.beaconMeshes.forEach((bm) => (bm.visible = true));
        gv.chevron.visible = true;
        gv.chevron.position.y = gv.data.halfSpan + 3.4 + Math.sin(time * 4.5) * 0.9;
        gv.chevron.rotation.y = time * 1.8;
      } else if (idx < nextGateIdx) {
        gv.archMat.color.setHex(0x22c55e);
        gv.archMat.opacity = 0.16;
        gv.beaconMeshes.forEach((bm) => (bm.visible = false));
        gv.chevron.visible = false;
      } else {
        gv.archMat.color.setHex(gv.data.isFinish ? 0xfbbf24 : 0x94a3b8);
        gv.archMat.opacity = 0.24;
        const showNext = idx === nextGateIdx + 1;
        gv.beaconMeshes.forEach((bm) => (bm.visible = showNext));
        gv.beaconMat.opacity = 0.10;
        gv.chevron.visible = false;
      }
    }

    for (const p of pickups) {
      if (p.collected || Math.abs(p.z - playerZ) > 300) continue;
      p.mesh.rotation.y += dt * (p.type === 'coin' ? 2.6 : 1.4);
      const wh = evaluateRiverWave(p.x, p.z, time, p.rapids, waveScale);
      p.group.position.y = 1.4 + wh + Math.sin(time * 3.0 + p.phase) * 0.30;
    }

    for (const br of boostRings) {
      br.mesh.rotation.z += dt * 2.1;
      if (br.cooldown > 0) br.cooldown -= dt;
    }
  };

  const resetPickups = () => {
    for (const p of pickups) {
      p.collected = false;
      p.group.visible = true;
    }
    for (const br of boostRings) br.cooldown = 0;
  };

  return { group, pickups, boostRings, update, resetPickups, setQualityTier };
}

function _createLanternPost(lanternMats, lanternSprites, glowTex) {
  const post = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.18, 4.8, 8),
    new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.65, metalness: 0.6 })
  );
  pole.position.y = 2.4;
  post.add(pole);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffdf9a,
    emissive: 0xffb347,
    emissiveIntensity: 0.7,
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.38, 8, 8), bulbMat);
  bulb.position.y = 4.9;
  post.add(bulb);
  lanternMats.push(bulbMat);

  if (glowTex) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffc86b,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    sp.position.y = 4.9;
    sp.scale.setScalar(4.8);
    post.add(sp);
    lanternSprites.push(sp);
  }
  return post;
}
