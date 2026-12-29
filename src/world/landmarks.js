import * as THREE from 'three';
import { evaluateRiverWave } from './water.js';

function makeSeededRand(seedInit = 20261229) {
  let s = seedInit;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Multi-primitive InstancedMesh builder so Quaternius multi-material GLBs
 * (trunks + leaves + coconuts, mossy boulders) render completely with minimal draw calls.
 */
function buildInstancedGroupFromModel(assets, key, transforms, targetHeight, castShadow = false) {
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
  const baseScale = targetHeight / Math.max(0.001, sz.y);

  const grp = new THREE.Group();
  const dummy = new THREE.Object3D();

  for (const m of meshes) {
    const geo = m.geometry.clone();
    geo.applyMatrix4(m.matrixWorld);
    geo.translate(-center.x, -box.min.y, -center.z);
    geo.scale(baseScale, baseScale, baseScale);

    const mat = Array.isArray(m.material) ? m.material[0].clone() : m.material.clone();
    if (mat.isMeshStandardMaterial) {
      mat.envMapIntensity = 0.6;
      mat.roughness = Math.max(0.65, mat.roughness ?? 0.8);
    }

    const inst = new THREE.InstancedMesh(geo, mat, transforms.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;

    transforms.forEach((tr, i) => {
      dummy.position.set(tr.x, tr.y, tr.z);
      dummy.rotation.set(tr.tiltX || 0, tr.rotY || 0, tr.tiltZ || 0);
      dummy.scale.setScalar(tr.scale || 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    grp.add(inst);
  }

  return grp;
}

/**
 * Crisp lightweight marine navigation spar buoy (~260 tris vs 19,350 tris!).
 */
function buildMarineBuoy(isFinish = false) {
  const g = new THREE.Group();
  const col = isFinish ? 0xf59e0b : 0xdc2626;
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.95, 1.15, 1.1, 10),
    new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, metalness: 0.25 })
  );
  base.position.y = 0.55;
  g.add(base);

  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.98, 0.98, 0.28, 10),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
  );
  stripe.position.y = 0.92;
  g.add(stripe);

  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.55, 3.2, 8),
    new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, metalness: 0.35 })
  );
  mast.position.y = 2.65;
  g.add(mast);

  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 8, 8),
    new THREE.MeshBasicMaterial({ color: isFinish ? 0xfef08a : 0x38bdf8 })
  );
  lamp.position.y = 4.45;
  g.add(lamp);

  return g;
}

function buildPickupMesh(type, assets) {
  if (type === 'fuel') {
    const m = assets.cloneNormalized('prop_fuel', { height: 2.35, bottomAtZero: false });
    if (m) return m;
  }
  if (type === 'coin') {
    const g = new THREE.Group();
    const coin = new THREE.Mesh(
      new THREE.CylinderGeometry(1.05, 1.05, 0.26, 16).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.85, roughness: 0.22, emissive: 0x78350f, emissiveIntensity: 0.28 })
    );
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.08, 6, 14),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, metalness: 0.9, roughness: 0.15 })
    );
    rim.position.z = 0.14;
    g.add(coin, rim);
    return g;
  }
  if (type === 'repair') {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.3, 10, 18),
      new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.45 })
    );
    for (let i = 0; i < 4; i++) {
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.7, 0.65),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
      );
      const a = (i * Math.PI) / 2;
      band.position.set(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0);
      band.rotation.z = a;
      g.add(band);
    }
    g.add(ring);
    return g;
  }
  // Supply bonus crate
  const crate = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 1.6, 1.8),
    new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.78 })
  );
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.22, 1.9),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0369a1, emissiveIntensity: 0.45 })
  );
  crate.add(box, frame);
  return crate;
}

export function buildLandmarksAndProps(scene, river, assets) {
  const rand = makeSeededRand(998877);
  const group = new THREE.Group();
  group.name = 'RiverLandmarks';
  scene.add(group);

  const lanternMats = [];
  const lanternLights = [];
  const animatedBuoys = [];
  const foamRings = [];
  const whirlpoolMeshes = [];
  const gateVisuals = [];
  const pickups = [];
  const boostRings = [];
  let lighthouseBeam = null;

  // --- 1. Start Marina: Boathouse + 2 Wooden Piers + Dock Lanterns ---
  const marinaF = river.getSampleAt(river.landmarks.startT);
  const boathouse = assets.cloneNormalized('world_boathouse', { height: 15.5 });
  if (boathouse) {
    const bhX = marinaF.x - marinaF.rx * (marinaF.halfWidth + 4.5);
    const bhZ = marinaF.z - marinaF.rz * (marinaF.halfWidth + 4.5);
    boathouse.position.set(bhX, -0.8, bhZ);
    boathouse.rotation.y = Math.atan2(marinaF.rx, marinaF.rz);
    group.add(boathouse);
  }

  const pierOffsets = [
    { dt: 0.004, side: -1 },
    { dt: 0.012, side: 1 },
  ];
  pierOffsets.forEach(({ dt, side }) => {
    const pf = river.getSampleAt(river.landmarks.startT + dt);
    const pier = assets.cloneNormalized('world_dock_pier', { width: 11.5 });
    if (!pier) return;
    const px = pf.x + pf.rx * side * (pf.halfWidth - 3.5);
    const pz = pf.z + pf.rz * side * (pf.halfWidth - 3.5);
    pier.position.set(px, -2.5, pz);
    pier.rotation.y = Math.atan2(-pf.rx * side, -pf.rz * side);
    group.add(pier);

    const lamp = _createLanternPost(lanternMats, lanternLights, side === -1);
    lamp.position.set(px - pf.rx * side * 3.8, 3.1, pz - pf.rz * side * 3.8);
    group.add(lamp);
  });

  // --- 2. Stone Arch Bridge (t = 0.30) ---
  const sbF = river.getSampleAt(river.landmarks.stoneBridgeT);
  const stoneSpan = sbF.halfWidth * 2.55;
  const stoneBridge = assets.cloneNormalized('world_stone_bridge', { width: stoneSpan, bottomAtZero: false });
  if (stoneBridge) {
    stoneBridge.position.set(sbF.x, 2.6, sbF.z);
    stoneBridge.rotation.y = Math.atan2(sbF.tx, sbF.tz);
    group.add(stoneBridge);
  }

  // --- 3. Red Suspension Bridge (t = 0.62) ---
  const rbF = river.getSampleAt(river.landmarks.suspensionBridgeT);
  const suspSpan = rbF.halfWidth * 2.95;
  const suspBridge = assets.cloneNormalized('world_suspension_bridge', { width: suspSpan, bottomAtZero: false });
  if (suspBridge) {
    suspBridge.position.set(rbF.x, 12.2, rbF.z);
    suspBridge.rotation.y = Math.atan2(rbF.tx, rbF.tz);
    group.add(suspBridge);

    [-0.24, 0.24].forEach((frac) => {
      const bx = rbF.x + rbF.rx * frac * suspSpan;
      const bz = rbF.z + rbF.rz * frac * suspSpan;
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), bulbMat);
      bulb.position.set(bx, 37.5, bz);
      group.add(bulb);
      lanternMats.push(bulbMat);
    });
  }

  // --- 4. Stilt River Village (6 hero GLB houses along banks!) ---
  for (let i = 0; i < 6; i++) {
    const vt = 0.40 + i * 0.021;
    const vf = river.getSampleAt(vt);
    const side = i % 2 === 0 ? 1 : -1;
    const house = assets.cloneNormalized('world_stilt_house', { height: 11.8 + rand() * 2.5 });
    if (!house) continue;
    const dist = vf.halfWidth + 2.8 + rand() * 4.0;
    const hx = vf.x + vf.rx * side * dist;
    const hz = vf.z + vf.rz * side * dist;
    house.position.set(hx, Math.max(-0.5, river.getTerrainHeight(hx, hz) - 2.6), hz);
    house.rotation.y = Math.atan2(-vf.rx * side, -vf.rz * side) + (rand() - 0.5) * 0.22;
    group.add(house);

    const winMat = new THREE.MeshStandardMaterial({
      color: 0xffd28a,
      emissive: 0xffa63a,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    });
    const porchLight = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.3, 0.35), winMat);
    porchLight.position.set(hx - vf.rx * side * 3.4, house.position.y + 6.4, hz - vf.rz * side * 3.4);
    porchLight.rotation.y = house.rotation.y;
    group.add(porchLight);
    lanternMats.push(winMat);
  }

  // --- 5. Red Lighthouse + Rotating Volumetric Beam (t = 0.945) ---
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
  group.add(lighthouseBeam);
  lighthouseBeam.userData.beamMat = beamMat;

  // --- 6. Lightweight River Boulders (Instanced/Cloned Quaternius 70-tri rocks!) ---
  const mossyTr = [];
  const limeTr = [];
  river.boulders.forEach((b) => {
    const tr = { x: b.x, y: -0.35, z: b.z, rotY: b.rotY, scale: b.scale * 0.42 };
    if (b.variant === 'mossy') mossyTr.push(tr);
    else limeTr.push(tr);

    const collarGeo = new THREE.RingGeometry(b.radius * 0.85, b.radius * 1.48, 16);
    collarGeo.rotateX(-Math.PI / 2);
    const collarMat = new THREE.MeshBasicMaterial({
      color: 0xeffbff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(b.x, 0.18, b.z);
    group.add(collar);
    foamRings.push({ mesh: collar, x: b.x, z: b.z, baseScale: 1.0, phase: rand() * Math.PI * 2 });
  });
  const mossyInst = buildInstancedGroupFromModel(assets, 'nature_mossy_boulder', mossyTr, 4.6, false);
  const limeInst = buildInstancedGroupFromModel(assets, 'nature_limestone_boulder', limeTr, 4.6, false);
  if (mossyInst) group.add(mossyInst);
  if (limeInst) group.add(limeInst);

  // --- 7. Lush Multi-Primitive Biome Flora (Quaternius CC0 low-poly InstancedMesh!) ---
  const pineTr = [];
  const palmTr = [];
  const willowTr = [];
  const bushTr = [];
  const lilyTr = [];

  for (let i = 0; i < 165; i++) {
    const t = 0.015 + rand() * 0.965;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 7 + Math.pow(rand(), 1.25) * 78;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    if (Math.abs(t - river.landmarks.stoneBridgeT) < 0.015 && dist < f.halfWidth + 24) continue;
    if (Math.abs(t - river.landmarks.suspensionBridgeT) < 0.018 && dist < f.halfWidth + 30) continue;
    if (Math.abs(t - river.landmarks.startT) < 0.025 && dist < f.halfWidth + 16 && side === -1) continue;

    const y = river.getTerrainHeight(x, z) - 0.6;
    const scale = 0.78 + rand() * 0.65;
    const tr = { x, y, z, rotY: rand() * Math.PI * 2, scale, tiltX: (rand() - 0.5) * 0.05, tiltZ: (rand() - 0.5) * 0.05 };

    if (f.biome === 0) {
      if (rand() < 0.76) pineTr.push(tr);
      else willowTr.push(tr);
    } else if (f.biome === 1) {
      if (rand() < 0.45) willowTr.push(tr);
      else if (rand() < 0.78) pineTr.push(tr);
      else palmTr.push(tr);
    } else {
      if (rand() < 0.76) palmTr.push(tr);
      else willowTr.push(tr);
    }
  }

  for (let i = 0; i < 75; i++) {
    const t = 0.02 + rand() * 0.95;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 3.5 + rand() * 16;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    bushTr.push({ x, y: river.getTerrainHeight(x, z) - 0.3, z, rotY: rand() * Math.PI * 2, scale: 0.75 + rand() * 0.7 });
  }

  const pineInst = buildInstancedGroupFromModel(assets, 'nature_pine', pineTr, 17.5, false);
  const palmInst = buildInstancedGroupFromModel(assets, 'nature_palm', palmTr, 16.5, false);
  const willowInst = buildInstancedGroupFromModel(assets, 'nature_willow', willowTr, 13.5, false);
  const bushInst = buildInstancedGroupFromModel(assets, 'nature_bush', bushTr, 2.8, false);
  if (pineInst) group.add(pineInst);
  if (palmInst) group.add(palmInst);
  if (willowInst) group.add(willowInst);
  if (bushInst) group.add(bushInst);

  for (let i = 0; i < 55; i++) {
    const t = 0.03 + rand() * 0.90;
    const f = river.getSampleAt(t);
    if (f.rapids > 0.52) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (0.76 + rand() * 0.16) * f.halfWidth;
    lilyTr.push({
      x: f.x + f.rx * lat,
      y: 0.14,
      z: f.z + f.rz * lat,
      rotY: rand() * Math.PI * 2,
      scale: 0.8 + rand() * 0.65,
    });
  }
  const lilyInst = buildInstancedGroupFromModel(assets, 'nature_lilypad', lilyTr, 0.35, false);
  if (lilyInst) group.add(lilyInst);

  // --- 8. Whirlpool Vortex Rings ---
  river.whirlpools.forEach((w) => {
    const wg = new THREE.Group();
    wg.position.set(w.x, 0.22, w.z);
    for (let ring = 0; ring < 3; ring++) {
      const rIn = w.radius * (0.22 + ring * 0.25);
      const rOut = rIn + w.radius * 0.16;
      const geo = new THREE.RingGeometry(rIn, rOut, 24, 1, 0, Math.PI * 1.45);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: ring === 0 ? 0x7dd3fc : 0xeffaff,
        transparent: true,
        opacity: 0.58 - ring * 0.13,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(geo, mat);
      m.rotation.y = ring * 2.1;
      m.position.y = (ring - 1) * 0.05;
      wg.add(m);
    }
    const core = new THREE.Mesh(
      new THREE.CircleGeometry(w.radius * 0.22, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x051f33, transparent: true, opacity: 0.78, depthWrite: false })
    );
    core.position.y = -0.02;
    wg.add(core);
    group.add(wg);
    whirlpoolMeshes.push({ group: wg, data: w });
  });

  // --- 9. Floating Timber Jump Ramps ---
  river.ramps.forEach((r) => {
    const rg = _buildJumpRampMesh(r);
    rg.position.set(r.x, 0.0, r.z);
    rg.rotation.y = r.yaw;
    group.add(rg);
  });

  // --- 10. 16 Buoy-Framed Checkpoint Gates ---
  river.gates.forEach((g) => {
    const gg = new THREE.Group();
    gg.position.set(g.x, 0, g.z);
    gg.rotation.y = g.yaw;

    [-1, 1].forEach((side) => {
      const buoy = buildMarineBuoy(g.isFinish);
      buoy.position.set(side * g.halfSpan, -0.35, 0);
      gg.add(buoy);
      animatedBuoys.push({
        obj: buoy,
        x: g.x + g.rx * side * g.halfSpan,
        z: g.z + g.rz * side * g.halfSpan,
        baseY: -0.35,
        phase: g.index + side,
      });
    });

    const archMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xf59e0b : 0x22d3ee,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(g.halfSpan, g.isFinish ? 0.55 : 0.36, 8, 26, Math.PI), archMat);
    arch.position.y = 0.8;
    gg.add(arch);

    const beaconMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xfbbf24 : 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(g.isFinish ? 1.1 : 0.65, g.isFinish ? 1.4 : 0.8, 34, 10, 1, true), beaconMat);
    beacon.position.y = 17;
    gg.add(beacon);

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
    gateVisuals.push({ group: gg, arch, archMat, beacon, beaconMat, data: g });
  });

  // --- 11. Floating Pickups & Boost Rings ---
  const spawnPickup = (type, x, z, value = 1) => {
    const mesh = buildPickupMesh(type, assets);
    if (!mesh) return;
    const pg = new THREE.Group();
    pg.position.set(x, 1.5, z);
    pg.add(mesh);

    const col = type === 'coin' ? 0xfbbf24 : type === 'fuel' ? 0xef4444 : type === 'repair' ? 0x22c55e : 0x38bdf8;
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(1.5, 2.05, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.65, depthWrite: false, side: THREE.DoubleSide })
    );
    halo.position.y = -1.2;
    pg.add(halo);

    group.add(pg);
    pickups.push({ type, x, z, value, group: pg, mesh, collected: false, phase: rand() * Math.PI * 2 });
  };

  for (let i = 0; i < 36; i++) {
    const t = 0.08 + (i / 36) * 0.85;
    const f = river.getSampleAt(t);
    const waveLat = Math.sin(t * Math.PI * 10) * 0.36 * f.halfWidth;
    spawnPickup('coin', f.x + f.rx * waveLat, f.z + f.rz * waveLat, 10);
  }
  for (let i = 0; i < 11; i++) {
    const t = 0.14 + (i / 11) * 0.76;
    const f = river.getSampleAt(t);
    const lat = (i % 2 === 0 ? -0.35 : 0.35) * f.halfWidth;
    spawnPickup(i % 3 === 1 ? 'repair' : 'fuel', f.x + f.rx * lat, f.z + f.rz * lat, 36);
  }
  for (let i = 0; i < 6; i++) {
    const t = 0.20 + i * 0.125;
    const f = river.getSampleAt(t);
    const lat = (i % 2 === 0 ? 0.18 : -0.22) * f.halfWidth;
    spawnPickup('crate', f.x + f.rx * lat, f.z + f.rz * lat, 50);
  }

  [0.125, 0.26, 0.43, 0.59, 0.74, 0.845].forEach((t, idx) => {
    const f = river.getSampleAt(t);
    const lat = (idx % 2 === 0 ? -0.15 : 0.18) * f.halfWidth;
    const x = f.x + f.rx * lat;
    const z = f.z + f.rz * lat;
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(4.2, 0.36, 8, 22),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.78 })
    );
    ringMesh.position.set(x, 3.0, z);
    ringMesh.rotation.y = Math.atan2(f.tx, f.tz);
    group.add(ringMesh);
    boostRings.push({ x, z, radius: 5.0, mesh: ringMesh, cooldown: 0 });
  });

  for (let i = 0; i < 16; i++) {
    const t = 0.06 + rand() * 0.86;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 0.5 + rand() * 2.5;
    const log = assets.cloneNormalized('nature_log', { length: 5.5 + rand() * 3.0 });
    if (!log) continue;
    log.position.set(f.x + f.rx * side * dist, 0.15, f.z + f.rz * side * dist);
    log.rotation.y = rand() * Math.PI * 2;
    group.add(log);
  }

  const update = (time, dt, nextGateIdx, weather, waveScale) => {
    if (lighthouseBeam) {
      lighthouseBeam.rotation.y += dt * 0.65;
      lighthouseBeam.userData.beamMat.opacity = Math.min(0.42, 0.06 + weather.lanternGlow * 0.11);
    }

    lanternMats.forEach((m) => {
      if (m.emissiveIntensity !== undefined) m.emissiveIntensity = weather.lanternGlow;
    });
    lanternLights.forEach((l) => {
      l.intensity = weather.lanternGlow * 26;
    });

    for (const b of animatedBuoys) {
      const q = river.query(b.x, b.z);
      const wh = evaluateRiverWave(b.x, b.z, time, q.rapids, waveScale);
      b.obj.position.y = b.baseY + wh;
      b.obj.rotation.z = Math.sin(time * 2.1 + b.phase) * 0.09;
      b.obj.rotation.x = Math.cos(time * 1.7 + b.phase) * 0.07;
    }

    for (const r of foamRings) {
      r.mesh.scale.setScalar(1.0 + Math.sin(time * 2.8 + r.phase) * 0.14);
    }

    for (const w of whirlpoolMeshes) {
      w.group.rotation.y += dt * 1.65 * w.data.spinDir;
    }

    for (const gv of gateVisuals) {
      const idx = gv.data.index;
      if (idx === nextGateIdx) {
        gv.archMat.color.setHex(gv.data.isFinish ? 0xfbbf24 : 0x22d3ee);
        gv.archMat.opacity = 0.72 + Math.sin(time * 6) * 0.18;
        gv.beaconMat.opacity = 0.28 + Math.sin(time * 6) * 0.08;
        gv.beacon.visible = true;
      } else if (idx < nextGateIdx) {
        gv.archMat.color.setHex(0x22c55e);
        gv.archMat.opacity = 0.18;
        gv.beacon.visible = false;
      } else {
        gv.archMat.color.setHex(gv.data.isFinish ? 0xfbbf24 : 0x64748b);
        gv.archMat.opacity = 0.22;
        gv.beacon.visible = idx === nextGateIdx + 1;
        gv.beaconMat.opacity = 0.08;
      }
    }

    for (const p of pickups) {
      if (p.collected) continue;
      p.mesh.rotation.y += dt * (p.type === 'coin' ? 2.6 : 1.2);
      const q = river.query(p.x, p.z);
      const wh = evaluateRiverWave(p.x, p.z, time, q.rapids, waveScale);
      p.group.position.y = 1.35 + wh + Math.sin(time * 3.0 + p.phase) * 0.35;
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

  return { group, pickups, boostRings, update, resetPickups };
}

function _createLanternPost(lanternMats, lanternLights, addRealLight) {
  const post = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.2, 5.2, 8),
    new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.7, metalness: 0.6 })
  );
  pole.position.y = 2.6;
  post.add(pole);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffdf9a,
    emissive: 0xffb347,
    emissiveIntensity: 0.6,
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), bulbMat);
  bulb.position.y = 5.3;
  post.add(bulb);
  lanternMats.push(bulbMat);

  if (addRealLight) {
    const pt = new THREE.PointLight(0xffb454, 10, 42, 1.5);
    pt.position.set(0, 5.3, 0);
    post.add(pt);
    lanternLights.push(pt);
  }
  return post;
}

function _buildJumpRampMesh(r) {
  const g = new THREE.Group();
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#5c3c24';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#472d1b';
  for (let y = 0; y < 256; y += 22) ctx.fillRect(0, y, 256, 4);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 14;
  for (let y = 200; y > 20; y -= 65) {
    ctx.beginPath();
    ctx.moveTo(42, y);
    ctx.lineTo(128, y - 38);
    ctx.lineTo(214, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const shape = new THREE.Shape();
  shape.moveTo(-r.length * 0.5, -0.4);
  shape.lineTo(r.length * 0.5, -0.4);
  shape.lineTo(r.length * 0.5, r.peakHeight);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, { depth: r.width, bevelEnabled: false });
  extrude.translate(0, 0, -r.width * 0.5);
  extrude.rotateY(-Math.PI / 2);

  const mesh = new THREE.Mesh(extrude, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.08 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);

  const lip = new THREE.Mesh(new THREE.BoxGeometry(r.width, 0.25, 0.32), new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));
  lip.position.set(0, r.peakHeight + 0.08, r.length * 0.5);
  g.add(lip);

  [-r.width * 0.42, r.width * 0.42].forEach((px) => {
    const float = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, r.length * 0.9, 8).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 })
    );
    float.position.set(px, 0.0, 0);
    g.add(float);
  });

  return g;
}
