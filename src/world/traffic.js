import * as THREE from 'three';
import { CHUNK_LENGTH, RACE_CHUNKS, START_Z } from './riverSpline.js';
import { evaluateRiverWave } from './water.js';

function makeRand(seedInit) {
  let a = (seedInit >>> 0) || 442211;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Spawns living, solid-collider Padma River vessels for a SINGLE 900m chunk:
 * - Double-Decker Passenger Launch (এম.ভি. পদ্মা)
 * - 1–2 Sand-Cargo Steel Bulkhead Barges (বালুবাহী বাল্কহেড)
 * - Cross-River Ro-Ro Ferry / Tugboat at chunk crossing points
 * - 2–3 Saffron-Sail Bengal Fishing Noukas
 * Every vessel carries exact oriented bounding box dimensions (`halfLength`, `halfWidth`, `deckHeight`, `vx`, `vz`)
 * so BoatPhysics prevents any bow/stern clipping!
 */
export function buildChunkTraffic(river, chunk, assets) {
  const rand = makeRand(chunk.seed ^ 0x3377ab);
  const group = new THREE.Group();
  group.name = `TrafficChunk_${chunk.index}`;
  const traffic = [];

  const zMin = chunk.zEnd + 45;
  const zMax = chunk.index === 0 ? chunk.zStart - 210 : chunk.zStart - 45;

  // 1. Cross-River Ro-Ro Ferries / Tugboats at designated crossings in this chunk
  chunk.ferryCrossings.forEach((fc, idx) => {
    const f = river.getSampleAtZ(fc.z);
    const isFerry = fc.kind === 'ferry';
    const key = isFerry ? 'boat_ferry' : 'boat_tugboat';
    const length = isFerry ? 16.8 : 11.8;
    const m = assets.cloneNormalized(key, { length });
    if (!m) return;
    m.position.set(f.x, isFerry ? -0.85 : -0.88, f.z);
    group.add(m);
    traffic.push({
      kind: isFerry ? 'ferry' : 'tugboat',
      mesh: m,
      baseSample: f,
      radius: isFerry ? 5.6 : 4.1,
      halfLength: length * 0.48,
      halfWidth: isFerry ? 3.8 : 2.5,
      deckHeight: isFerry ? 5.5 : 4.6,
      phase: rand() * Math.PI * 2 + idx,
      speed: isFerry ? 0.22 + rand() * 0.05 : 0.26 + rand() * 0.05,
      draft: isFerry ? -0.88 : -0.90,
      x: f.x,
      z: f.z,
      vx: 0,
      vz: 0,
      yaw: 0,
    });
  });

  // 2. Longitudinal Padma Fleet patrolling along this chunk's channel!
  const laneSpecs = [
    // Iconic Bangladeshi Double-Decker Passenger Launch
    {
      kind: 'launch',
      key: 'world_padma_launch',
      u0: 0.35 + rand() * 0.45,
      latFrac: (chunk.index % 2 === 0 ? 1 : -1) * (0.28 + rand() * 0.12),
      len: 22.0,
      halfW: 3.3,
      deckH: 6.2,
      spdMps: 9.5 + rand() * 3.0,
      draft: -0.85,
    },
    // Sand-Cargo Steel Bulkhead Barge #1
    {
      kind: 'bulkhead',
      key: 'world_bulkhead',
      u0: 0.15 + rand() * 0.35,
      latFrac: (chunk.index % 2 === 0 ? -1 : 1) * (0.26 + rand() * 0.14),
      len: 17.8,
      halfW: 2.7,
      deckH: 4.0,
      spdMps: 7.2 + rand() * 2.5,
      draft: -0.55,
    },
    // Sand-Cargo Steel Bulkhead Barge #2 (in deeper chunks or Archipelago)
    ...(chunk.index > 0 || rand() < 0.7
      ? [
          {
            kind: 'bulkhead',
            key: 'world_bulkhead',
            u0: 0.62 + rand() * 0.28,
            latFrac: (rand() > 0.5 ? 1 : -1) * (0.24 + rand() * 0.14),
            len: 17.2,
            halfW: 2.65,
            deckH: 4.0,
            spdMps: 6.8 + rand() * 2.4,
            draft: -0.55,
          },
        ]
      : []),
    // Two to Three Saffron-Sail Bengal Fishing Noukas
    {
      kind: 'nouka',
      key: 'world_fishing_nouka',
      u0: 0.22 + rand() * 0.25,
      latFrac: 0.46 + rand() * 0.10,
      len: 7.6,
      halfW: 1.25,
      deckH: 2.5,
      spdMps: 5.5 + rand() * 2.0,
      draft: -0.32,
    },
    {
      kind: 'nouka',
      key: rand() < 0.35 ? 'boat_sail_nouka' : 'world_fishing_nouka',
      u0: 0.58 + rand() * 0.30,
      latFrac: -(0.46 + rand() * 0.10),
      len: 7.4,
      halfW: 1.25,
      deckH: 2.5,
      spdMps: 5.8 + rand() * 2.2,
      draft: -0.32,
    },
  ];

  laneSpecs.forEach((cfg, idx) => {
    const startZ = zMax + cfg.u0 * (zMin - zMax);
    const f = river.getSampleAtZ(startZ);
    const m = assets.cloneNormalized(cfg.key, { length: cfg.len });
    if (!m) return;
    group.add(m);
    const x = f.x + f.rx * cfg.latFrac * f.halfWidth;
    const z = f.z + f.rz * cfg.latFrac * f.halfWidth;
    traffic.push({
      kind: cfg.kind,
      mesh: m,
      curZ: startZ,
      zMin,
      zMax,
      latFrac: cfg.latFrac,
      speedMps: cfg.spdMps,
      radius: Math.max(cfg.halfW, cfg.len * 0.32),
      halfLength: cfg.len * 0.47,
      halfWidth: cfg.halfW,
      deckHeight: cfg.deckH,
      draft: cfg.draft,
      phase: idx * 1.9 + chunk.index,
      x,
      z,
      vx: 0,
      vz: 0,
      yaw: Math.atan2(f.tx, f.tz),
    });
  });

  const ribbonTex = assets.textures.get('wake_ribbon') || assets.textures.get('wake_foam');
  const disposables = [];
  const attachVesselWake = (tr, wakeW, wakeL) => {
    if (!ribbonTex) return;
    const wGeo = new THREE.PlaneGeometry(wakeW, wakeL);
    wGeo.rotateX(-Math.PI / 2);
    const wMat = new THREE.MeshBasicMaterial({
      map: ribbonTex,
      color: 0xeefbff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    disposables.push(wGeo, wMat);
    const wakeMesh = new THREE.Mesh(wGeo, wMat);
    wakeMesh.renderOrder = 1;
    group.add(wakeMesh);
    tr.wakeMesh = wakeMesh;
    tr.wakeMat = wMat;
    tr.wakeLen = wakeL;
  };

  for (const tr of traffic) {
    if (tr.kind === 'launch') attachVesselWake(tr, 9.2, 24.0);
    else if (tr.kind === 'bulkhead') attachVesselWake(tr, 7.6, 20.0);
    else if (tr.kind === 'ferry' || tr.kind === 'tugboat') attachVesselWake(tr, 7.4, 16.0);
  }

  const update = (time, dt, waveScale) => {
    const invDt = dt > 0.0005 ? 1 / dt : 0;
    for (const tr of traffic) {
      const prevX = tr.x;
      const prevZ = tr.z;

      if (tr.kind === 'ferry' || tr.kind === 'tugboat') {
        const f = tr.baseSample;
        const swing = Math.sin(time * tr.speed + tr.phase);
        const dir = Math.cos(time * tr.speed + tr.phase) >= 0 ? 1 : -1;
        const maxLat = f.halfWidth * 0.64;
        tr.x = f.x + f.rx * swing * maxLat;
        tr.z = f.z + f.rz * swing * maxLat;
        tr.yaw = Math.atan2(f.rx * dir, f.rz * dir);
        const wh = evaluateRiverWave(tr.x, tr.z, time, f.rapids, waveScale);
        tr.mesh.position.set(tr.x, tr.draft + wh, tr.z);
        tr.mesh.rotation.order = 'YXZ';
        tr.mesh.rotation.set(
          Math.sin(time * 1.4 + tr.phase) * 0.028,
          tr.yaw,
          Math.cos(time * 1.8 + tr.phase) * 0.036
        );
      } else {
        tr.curZ -= tr.speedMps * dt;
        if (tr.curZ < tr.zMin) tr.curZ = tr.zMax;
        const f = river.getSampleAtZ(tr.curZ);
        tr.x = f.x + f.rx * tr.latFrac * f.halfWidth;
        tr.z = f.z + f.rz * tr.latFrac * f.halfWidth;
        tr.yaw = Math.atan2(f.tx, f.tz);
        const wh = evaluateRiverWave(tr.x, tr.z, time, f.rapids, waveScale);
        tr.mesh.position.set(tr.x, tr.draft + wh, tr.z);
        tr.mesh.rotation.order = 'YXZ';
        const sway = tr.kind === 'launch' || tr.kind === 'bulkhead' ? 0.015 : 0.045;
        tr.mesh.rotation.set(
          Math.sin(time * 1.9 + tr.phase) * sway,
          tr.yaw,
          Math.cos(time * 1.6 + tr.phase) * sway
        );
      }

      if (tr.wakeMesh) {
        const fx = Math.sin(tr.yaw);
        const fz = Math.cos(tr.yaw);
        const aftDist = tr.halfLength + tr.wakeLen * 0.44;
        tr.wakeMesh.position.set(tr.x - fx * aftDist, 0.23, tr.z - fz * aftDist);
        tr.wakeMesh.rotation.y = tr.yaw;
        tr.wakeMat.opacity = 0.42 + Math.sin(time * 4.5 + tr.phase) * 0.08;
      }

      if (invDt > 0 && Math.hypot(tr.x - prevX, tr.z - prevZ) < 35) {
        tr.vx = (tr.x - prevX) * invDt;
        tr.vz = (tr.z - prevZ) * invDt;
      } else {
        tr.vx = 0;
        tr.vz = 0;
      }
    }
  };

  const dispose = () => {
    for (const d of disposables) d.dispose?.();
  };

  return { group, traffic, update, dispose };
}

/**
 * 3 AI Rival Speedboats for Finite Rival Race Mode (16 Gates -> Finish Line!).
 */
export function buildRaceRivals(scene, river, assets) {
  const group = new THREE.Group();
  group.name = 'RaceRivals';
  scene.add(group);

  const rivalDefs = [
    { key: 'boat_aquajet', name: 'Tornado-RS', length: 4.3, halfW: 0.85, latOffset: -7.5, baseSpeed: 33.5, draft: -0.26 },
    { key: 'boat_hydroplane', name: 'Tempest-9', length: 7.4, halfW: 1.25, latOffset: 7.5, baseSpeed: 35.0, draft: -0.42 },
    { key: 'boat_runabout', name: 'Valkyrie', length: 7.2, halfW: 1.15, latOffset: 14.0, baseSpeed: 31.8, draft: -0.54 },
  ];

  const rivals = [];
  rivalDefs.forEach((def, idx) => {
    const m = assets.cloneNormalized(def.key, { length: def.length });
    if (!m) return;
    m.visible = false;
    group.add(m);
    rivals.push({
      ...def,
      kind: 'rival',
      mesh: m,
      index: idx,
      progressM: 95,
      t: 0.04,
      lat: def.latOffset,
      targetLat: def.latOffset,
      speed: 0,
      radius: 2.1,
      halfLength: def.length * 0.48,
      halfWidth: def.halfW,
      deckHeight: 2.4,
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
      yaw: Math.PI,
      finished: false,
      finishTime: 0,
    });
  });

  const resetRivals = (visible) => {
    const startZ = START_Z - 110;
    const startF = river.getSampleAtZ(startZ);
    rivals.forEach((rv) => {
      rv.mesh.visible = visible;
      rv.progressM = 110 + rv.index * 5;
      rv.t = rv.progressM / river.courseLength;
      rv.lat = rv.latOffset;
      rv.targetLat = rv.latOffset;
      rv.speed = 6.0;
      rv.finished = false;
      rv.finishTime = 0;
      rv.x = startF.x + startF.rx * rv.lat;
      rv.z = startF.z + startF.rz * rv.lat;
      rv.vx = 0;
      rv.vz = 0;
      rv.yaw = Math.atan2(startF.tx, startF.tz);
      rv.mesh.position.set(rv.x, rv.draft, rv.z);
      rv.mesh.rotation.y = rv.yaw;
    });
  };

  const update = (time, dt, waveScale, raceActive, raceElapsed, playerProgressM) => {
    if (!raceActive) return;
    const finishM = RACE_CHUNKS * CHUNK_LENGTH - 180;
    const invDt = dt > 0.0005 ? 1 / dt : 0;

    for (const rv of rivals) {
      if (!rv.mesh.visible) continue;
      const prevX = rv.x;
      const prevZ = rv.z;

      if (rv.progressM >= finishM && !rv.finished) {
        rv.finished = true;
        rv.finishTime = raceElapsed;
      }

      const gapM = playerProgressM - rv.progressM;
      const rubber = THREE.MathUtils.clamp(gapM * 0.025, -5.0, 7.5);
      const targetSpeed = rv.finished ? 10 : rv.baseSpeed + rubber + Math.sin(time * 1.1 + rv.index * 2) * 2.4;
      rv.speed = THREE.MathUtils.lerp(rv.speed, targetSpeed, dt * 1.8);
      rv.progressM = Math.min(RACE_CHUNKS * CHUNK_LENGTH - 40, rv.progressM + rv.speed * dt);
      rv.t = rv.progressM / river.courseLength;

      const curZ = START_Z - rv.progressM;
      const f = river.getSampleAtZ(curZ);
      const upcomingGate = river.gates.find((g) => g.z <= curZ + 20) || river.gates[river.gates.length - 1];
      const gateRel = upcomingGate ? (upcomingGate.x - f.x) * f.rx + (upcomingGate.z - f.z) * f.rz : 0;
      rv.targetLat = THREE.MathUtils.clamp(gateRel + (rv.index - 1) * 4.2, -f.halfWidth * 0.55, f.halfWidth * 0.55);
      rv.lat = THREE.MathUtils.lerp(rv.lat, rv.targetLat, dt * 1.9);

      rv.x = f.x + f.rx * rv.lat;
      rv.z = f.z + f.rz * rv.lat;
      rv.yaw = Math.atan2(f.tx, f.tz);
      rv.vx = (rv.x - prevX) * invDt;
      rv.vz = (rv.z - prevZ) * invDt;

      const wh = evaluateRiverWave(rv.x, rv.z, time, f.rapids, waveScale);
      rv.mesh.position.set(rv.x, rv.draft + wh, rv.z);
      rv.mesh.rotation.order = 'YXZ';
      rv.mesh.rotation.set(-0.045, rv.yaw, (rv.targetLat - rv.lat) * -0.024);
    }
  };

  return { group, rivals, resetRivals, update };
}
