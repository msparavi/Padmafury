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
 * Multi-primitive InstancedMesh builder supporting normalizeBy = 'height' | 'diameter',
 * non-uniform Y squash (for grounded river boulders), and subtle per-instance tinting!
 */
function buildInstancedGroupFromModel(
  assets,
  key,
  transforms,
  targetSize,
  { castShadow = false, normalizeBy = 'height', yRatio = 1.0, tintRange = null } = {}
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

    const mat = Array.isArray(m.material) ? m.material[0].clone() : m.material.clone();
    if (mat.isMeshStandardMaterial) {
      mat.envMapIntensity = 0.65;
      mat.roughness = Math.max(0.62, mat.roughness ?? 0.8);
    }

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
    grp.add(inst);
  }

  return grp;
}

function buildMarineBuoy(isFinish = false, glowTex = null) {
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

  const lampColor = isFinish ? 0xfef08a : 0x38bdf8;
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 8, 8),
    new THREE.MeshBasicMaterial({ color: lampColor })
  );
  lamp.position.y = 4.45;
  g.add(lamp);

  if (glowTex) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: lampColor,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    sp.position.y = 4.45;
    sp.scale.setScalar(2.4);
    g.add(sp);
  }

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
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.85, roughness: 0.22, emissive: 0x78350f, emissiveIntensity: 0.32 })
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
  const crate = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 1.6, 1.8),
    new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.78 })
  );
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.22, 1.9),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0369a1, emissiveIntensity: 0.48 })
  );
  crate.add(box, frame);
  return crate;
}

export function buildLandmarksAndProps(scene, river, assets) {
  const rand = makeSeededRand(998877);
  const group = new THREE.Group();
  group.name = 'RiverLandmarks';
  scene.add(group);

  const glowTex = assets.textures.get('glow_soft');
  const whirlTex = assets.textures.get('whirlpool_tex');
  const foamTex = assets.textures.get('wake_foam');

  const lanternMats = [];
  const lanternLights = [];
  const lanternSprites = [];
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

    const lamp = _createLanternPost(lanternMats, lanternLights, lanternSprites, glowTex, side === -1);
    lamp.position.set(px - pf.rx * side * 3.8, 3.1, pz - pf.rz * side * 3.8);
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

  // --- 3. Red Suspension Bridge (t = 0.62) ---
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

  // --- 4. Stilt River Village ---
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
  if (glowTex) {
    const lhGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: 0xfff3c4, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    lhGlow.scale.setScalar(18);
    lighthouseBeam.add(lhGlow);
  }
  group.add(lighthouseBeam);
  lighthouseBeam.userData.beamMat = beamMat;

  // --- 6. Grounded Wide River Boulders (normalized by diameter, NOT monolith pillars!) ---
  const rockBuckets = { mossy1: [], mossy2: [], lime1: [], lime2: [] };
  river.boulders.forEach((b) => {
    const s = (b.radius * 2.05) / 4.2; // base target diameter = 4.2m
    const tr = {
      x: b.x,
      y: -0.65,
      z: b.z,
      rotY: b.rotY,
      sx: s * (0.94 + rand() * 0.18),
      sy: s * (0.58 + rand() * 0.24), // low natural river boulder silhouette!
      sz: s * (0.94 + rand() * 0.18),
      tint: 0.88 + rand() * 0.2,
    };
    (rockBuckets[b.variant] || rockBuckets.mossy1).push(tr);

    // Soft feathered foam collar wrapping the rock base
    const collarGeo = new THREE.PlaneGeometry(b.radius * 3.8, b.radius * 3.8);
    collarGeo.rotateX(-Math.PI / 2);
    const collarMat = new THREE.MeshBasicMaterial({
      map: foamTex || null,
      color: 0xf0fbff,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(b.x, 0.22, b.z);
    group.add(collar);
    foamRings.push({ mesh: collar, phase: rand() * Math.PI * 2 });
  });

  const rockMap = [
    ['nature_mossy_boulder', rockBuckets.mossy1],
    ['nature_mossy_boulder2', rockBuckets.mossy2],
    ['nature_limestone_boulder', rockBuckets.lime1],
    ['nature_limestone_boulder2', rockBuckets.lime2],
  ];
  rockMap.forEach(([key, arr]) => {
    const inst = buildInstancedGroupFromModel(assets, key, arr, 4.2, {
      normalizeBy: 'diameter',
      yRatio: 0.72,
      tintRange: true,
    });
    if (inst) group.add(inst);
  });

  // --- 7. Lush Multi-Variant Slope-Aware Biome Flora ---
  const pineTr = [];
  const pine1Tr = [];
  const palmTr = [];
  const palm1Tr = [];
  const willowTr = [];
  const bushTr = [];
  const lilyTr = [];

  for (let i = 0; i < 290; i++) {
    const t = 0.015 + rand() * 0.965;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 5.5 + Math.pow(rand(), 1.2) * 74;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;

    if (Math.abs(t - river.landmarks.stoneBridgeT) < 0.016 && dist < f.halfWidth + 24) continue;
    if (Math.abs(t - river.landmarks.suspensionBridgeT) < 0.02 && dist < f.halfWidth + 32) continue;
    if (Math.abs(t - river.landmarks.startT) < 0.025 && dist < f.halfWidth + 16 && side === -1) continue;

    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    // Prevent trees from floating/tilting awkwardly on sheer cliff faces!
    if (h < 0.8 || h > 36 || slope > 0.78) continue;

    const scale = 0.76 + rand() * 0.68;
    const tr = {
      x,
      y: h - 1.35, // embed base firmly into sloped ground
      z,
      rotY: rand() * Math.PI * 2,
      scale,
      tiltX: (rand() - 0.5) * 0.04,
      tiltZ: (rand() - 0.5) * 0.04,
      tint: 0.84 + rand() * 0.28,
    };

    if (f.biome === 0) {
      if (slope < 0.45 && rand() < 0.16) willowTr.push(tr);
      else if (rand() < 0.52) pineTr.push(tr);
      else pine1Tr.push(tr);
    } else if (f.biome === 1) {
      if (slope < 0.42 && rand() < 0.34) willowTr.push(tr);
      else if (rand() < 0.42) palmTr.push(tr);
      else if (rand() < 0.72) pine1Tr.push(tr);
      else pineTr.push(tr);
    } else {
      if (rand() < 0.42) palmTr.push(tr);
      else if (rand() < 0.82) palm1Tr.push(tr);
      else willowTr.push(tr);
    }
  }

  // Keep bushes clustered low & grounded along gentle shorelines only
  for (let i = 0; i < 80; i++) {
    const t = 0.02 + rand() * 0.95;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 4.5 + rand() * 14;
    const x = f.x + f.rx * side * dist;
    const z = f.z + f.rz * side * dist;
    const h = river.getTerrainHeight(x, z);
    const slope = river.getTerrainSlope(x, z);
    if (h < 1.0 || slope > 0.65) continue;
    const s = 0.68 + rand() * 0.45;
    bushTr.push({
      x,
      y: h - 0.65,
      z,
      rotY: rand() * Math.PI * 2,
      sx: s * (1.05 + rand() * 0.35),
      sy: s * 0.68,
      sz: s * (1.05 + rand() * 0.35),
      tint: 0.80 + rand() * 0.28,
    });
  }

  const floraDefs = [
    ['nature_pine', pineTr, 17.5],
    ['nature_pine1', pine1Tr, 16.0],
    ['nature_palm', palmTr, 16.5],
    ['nature_palm1', palm1Tr, 18.0],
    ['nature_willow', willowTr, 13.0],
    ['nature_bush', bushTr, 2.5],
  ];
  floraDefs.forEach(([key, arr, ht]) => {
    const inst = buildInstancedGroupFromModel(assets, key, arr, ht, { tintRange: true });
    if (inst) group.add(inst);
  });

  // Lilypads along calm banks
  for (let i = 0; i < 65; i++) {
    const t = 0.03 + rand() * 0.90;
    const f = river.getSampleAt(t);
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
  const lilyInst = buildInstancedGroupFromModel(assets, 'nature_lilypad', lilyTr, 0.35);
  if (lilyInst) group.add(lilyInst);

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
    } else {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(w.radius * 0.25, w.radius * 0.95, 24).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide })
      );
      wg.add(ring);
    }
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

  // --- 10. 16 Buoy-Framed Checkpoint Gates (CLEAR Center Sightline — Twin Side Beacons!) ---
  river.gates.forEach((g) => {
    const gg = new THREE.Group();
    gg.position.set(g.x, 0, g.z);
    gg.rotation.y = g.yaw;

    const beaconMeshes = [];
    const beaconMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xfbbf24 : 0x38bdf8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    [-1, 1].forEach((side) => {
      const buoy = buildMarineBuoy(g.isFinish, glowTex);
      buoy.position.set(side * g.halfSpan, -0.35, 0);
      gg.add(buoy);
      animatedBuoys.push({
        obj: buoy,
        x: g.x + g.rx * side * g.halfSpan,
        z: g.z + g.rz * side * g.halfSpan,
        rapids: g.rapids,
        baseY: -0.35,
        phase: g.index + side,
      });

      // Twin slim vertical light beacons framing the gate from the buoys (never blocking center!)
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

    // Subtle floating arrow diamond high atop the active gate arch for crystal-clear navigation
    const chevronMat = new THREE.MeshBasicMaterial({
      color: g.isFinish ? 0xfbbf24 : 0x22d3ee,
      transparent: true,
      opacity: 0.88,
    });
    const chevron = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.8, 4), chevronMat);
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

  // --- 11. Floating Pickups & Boost Rings (precomputed `rapids` for zero per-frame spline queries!) ---
  const spawnPickup = (type, x, z, rapids, value = 1) => {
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
    pickups.push({ type, x, z, rapids, value, group: pg, mesh, collected: false, phase: rand() * Math.PI * 2 });
  };

  for (let i = 0; i < 38; i++) {
    const t = 0.08 + (i / 38) * 0.85;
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
  for (let i = 0; i < 6; i++) {
    const t = 0.20 + i * 0.125;
    const f = river.getSampleAt(t);
    const lat = (i % 2 === 0 ? 0.16 : -0.18) * f.halfWidth;
    spawnPickup('crate', f.x + f.rx * lat, f.z + f.rz * lat, f.rapids, 50);
  }

  [0.125, 0.26, 0.43, 0.59, 0.74, 0.845].forEach((t, idx) => {
    const f = river.getSampleAt(t);
    const lat = (idx % 2 === 0 ? -0.14 : 0.16) * f.halfWidth;
    const x = f.x + f.rx * lat;
    const z = f.z + f.rz * lat;
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(4.4, 0.38, 10, 26),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.82 })
    );
    ringMesh.position.set(x, 3.2, z);
    ringMesh.rotation.y = Math.atan2(f.tx, f.tz);
    group.add(ringMesh);
    boostRings.push({ x, z, radius: 5.4, mesh: ringMesh, cooldown: 0 });
  });

  // Grounded shoreline logs tilted accurately along the river bank terrain!
  for (let i = 0; i < 14; i++) {
    const t = 0.06 + rand() * 0.86;
    const f = river.getSampleAt(t);
    const side = rand() > 0.5 ? 1 : -1;
    const dist = f.halfWidth + 2.8 + rand() * 4.5;
    const lx = f.x + f.rx * side * dist;
    const lz = f.z + f.rz * side * dist;
    const log = assets.cloneNormalized('nature_log', { length: 5.2 + rand() * 2.5 });
    if (!log) continue;
    const yaw = Math.atan2(f.tx, f.tz) + (rand() - 0.5) * 0.65;
    const dx = Math.sin(yaw) * 2.2;
    const dz = Math.cos(yaw) * 2.2;
    const hA = river.getTerrainHeight(lx - dx, lz - dz);
    const hB = river.getTerrainHeight(lx + dx, lz + dz);
    const midH = (hA + hB) * 0.5;
    log.position.set(lx, Math.max(0.05, midH - 0.35), lz);
    log.rotation.order = 'YXZ';
    log.rotation.y = yaw;
    log.rotation.x = Math.atan2(hA - hB, 4.4);
    group.add(log);
  }

  const update = (time, dt, nextGateIdx, weather, waveScale) => {
    if (lighthouseBeam) {
      lighthouseBeam.rotation.y += dt * 0.65;
      lighthouseBeam.userData.beamMat.opacity = Math.min(0.45, 0.06 + weather.lanternGlow * 0.12);
    }

    lanternMats.forEach((m) => {
      if (m.emissiveIntensity !== undefined) m.emissiveIntensity = weather.lanternGlow;
    });
    lanternLights.forEach((l) => {
      l.intensity = weather.lanternGlow * 28;
    });
    lanternSprites.forEach((sp) => {
      sp.material.opacity = Math.min(0.95, 0.22 + weather.lanternGlow * 0.26);
    });

    for (const b of animatedBuoys) {
      const wh = evaluateRiverWave(b.x, b.z, time, b.rapids, waveScale);
      b.obj.position.y = b.baseY + wh;
      b.obj.rotation.z = Math.sin(time * 2.1 + b.phase) * 0.08;
      b.obj.rotation.x = Math.cos(time * 1.7 + b.phase) * 0.06;
    }

    for (const r of foamRings) {
      r.mesh.scale.setScalar(1.0 + Math.sin(time * 2.5 + r.phase) * 0.10);
    }

    for (const w of whirlpoolMeshes) {
      w.group.rotation.y += dt * 1.85 * w.data.spinDir;
    }

    for (const gv of gateVisuals) {
      const idx = gv.data.index;
      if (idx === nextGateIdx) {
        gv.archMat.color.setHex(gv.data.isFinish ? 0xfbbf24 : 0x22d3ee);
        gv.archMat.opacity = 0.72 + Math.sin(time * 5.5) * 0.18;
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
      if (p.collected) continue;
      p.mesh.rotation.y += dt * (p.type === 'coin' ? 2.6 : 1.2);
      const wh = evaluateRiverWave(p.x, p.z, time, p.rapids, waveScale);
      p.group.position.y = 1.35 + wh + Math.sin(time * 3.0 + p.phase) * 0.32;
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

function _createLanternPost(lanternMats, lanternLights, lanternSprites, glowTex, addRealLight) {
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

  if (glowTex) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffc86b,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    sp.position.y = 5.3;
    sp.scale.setScalar(5.2);
    post.add(sp);
    lanternSprites.push(sp);
  }

  if (addRealLight) {
    const pt = new THREE.PointLight(0xffb454, 10, 44, 1.5);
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
