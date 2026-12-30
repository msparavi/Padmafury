import * as THREE from 'three';
import { evaluateRiverWave } from './water.js';

/**
 * Rich, Living Padma River Maritime Traffic (15 Active Moving Vessels + 3 Race Rivals!):
 * - 2 Double-Decker Passenger Launches (এম.ভি. পদ্মা & এম.ভি. সুন্দরবন)
 * - 3 Sand-Cargo Steel Bulkhead Barges (বালুবাহী বাল্কহেড)
 * - 2 Cross-River Ro-Ro Ferries at Ferry Ghat Crossings (t = 0.48 & t = 0.83)
 * - 2 River Tugboats
 * - 6 Colorful Saffron-Sail Bengal Fishing Noukas
 */
export function buildTrafficAndRivals(scene, river, assets) {
  const group = new THREE.Group();
  group.name = 'RiverTraffic';
  scene.add(group);

  const traffic = [];
  const rivals = [];

  // 1. Two Cross-River Ro-Ro Ferries at Mawa Ghat (t=0.48) & Lower Delta Ghat (t=0.83)
  [
    { t: river.landmarks.ferryCrossingT, phase: 0.0, spd: 0.24 },
    { t: 0.83, phase: 1.4, spd: 0.22 },
  ].forEach((cfg) => {
    const f = river.getSampleAt(cfg.t);
    const m = assets.cloneNormalized('boat_ferry', { length: 16.5 });
    if (!m) return;
    m.position.set(f.x, -0.5, f.z);
    group.add(m);
    traffic.push({
      kind: 'ferry',
      mesh: m,
      baseSample: f,
      radius: 5.3,
      phase: cfg.phase,
      speed: cfg.spd,
      draft: -0.9,
      x: f.x,
      z: f.z,
      yaw: 0,
    });
  });

  // 2. Cross-Channel Tugboat near Whirlpool Narrows (t = 0.71)
  {
    const tugF = river.getSampleAt(0.68);
    const tugModel = assets.cloneNormalized('boat_tugboat', { length: 11.6 });
    if (tugModel) {
      tugModel.position.set(tugF.x, -0.6, tugF.z);
      group.add(tugModel);
      traffic.push({
        kind: 'tugboat',
        mesh: tugModel,
        baseSample: tugF,
        radius: 3.9,
        phase: 2.1,
        speed: 0.27,
        draft: -0.92,
        x: tugF.x,
        z: tugF.z,
        yaw: 0,
      });
    }
  }

  // 3. Longitudinal Padma River Fleet: Launches, Sand Bulkhead Barges, Tugboat & Saffron-Sail Fishing Noukas!
  const laneVessels = [
    // Two iconic Bangladeshi Double-Decker Passenger Launches
    { kind: 'launch', key: 'world_padma_launch', baseT: 0.24, minT: 0.14, maxT: 0.56, latFrac: 0.34, len: 22.0, rad: 5.0, spd: 0.0054, draft: -0.85 },
    { kind: 'launch', key: 'world_padma_launch', baseT: 0.64, minT: 0.54, maxT: 0.94, latFrac: -0.32, len: 22.5, rad: 5.1, spd: 0.0050, draft: -0.85 },
    // Three Sand-Cargo Steel Bulkhead Barges (বালুবাহী বাল্কহেড)
    { kind: 'bulkhead', key: 'world_bulkhead', baseT: 0.13, minT: 0.09, maxT: 0.45, latFrac: -0.30, len: 17.5, rad: 3.8, spd: 0.0044, draft: -0.55 },
    { kind: 'bulkhead', key: 'world_bulkhead', baseT: 0.42, minT: 0.34, maxT: 0.74, latFrac: 0.28, len: 18.0, rad: 3.9, spd: 0.0042, draft: -0.55 },
    { kind: 'bulkhead', key: 'world_bulkhead', baseT: 0.76, minT: 0.64, maxT: 0.95, latFrac: 0.30, len: 17.5, rad: 3.8, spd: 0.0045, draft: -0.55 },
    // Downstream Tugboat escort
    { kind: 'patrol', key: 'boat_tugboat', baseT: 0.35, minT: 0.15, maxT: 0.88, latFrac: -0.36, len: 10.4, rad: 3.2, spd: 0.0072, draft: -0.65 },
    // Six Traditional Saffron-Sail Bengal Fishing Noukas along scenic outer banks
    { kind: 'nouka', key: 'world_fishing_nouka', baseT: 0.09, minT: 0.07, maxT: 0.42, latFrac: 0.52, len: 7.4, rad: 2.1, spd: 0.0038, draft: -0.32 },
    { kind: 'nouka', key: 'world_fishing_nouka', baseT: 0.21, minT: 0.10, maxT: 0.55, latFrac: -0.52, len: 7.8, rad: 2.1, spd: 0.0041, draft: -0.32 },
    { kind: 'nouka', key: 'world_fishing_nouka', baseT: 0.39, minT: 0.25, maxT: 0.72, latFrac: 0.54, len: 7.5, rad: 2.1, spd: 0.0036, draft: -0.32 },
    { kind: 'nouka', key: 'world_fishing_nouka', baseT: 0.55, minT: 0.40, maxT: 0.86, latFrac: -0.50, len: 7.6, rad: 2.1, spd: 0.0040, draft: -0.32 },
    { kind: 'nouka', key: 'world_fishing_nouka', baseT: 0.71, minT: 0.55, maxT: 0.94, latFrac: 0.50, len: 7.4, rad: 2.1, spd: 0.0037, draft: -0.32 },
    { kind: 'nouka', key: 'boat_sail_nouka', baseT: 0.87, minT: 0.65, maxT: 0.96, latFrac: -0.48, len: 7.0, rad: 2.0, spd: 0.0042, draft: -0.35 },
  ];

  laneVessels.forEach((cfg) => {
    const f = river.getSampleAt(cfg.baseT);
    const m = assets.cloneNormalized(cfg.key, { length: cfg.len });
    if (!m) return;
    group.add(m);
    traffic.push({
      kind: cfg.kind,
      mesh: m,
      baseT: cfg.baseT,
      t: cfg.baseT,
      minT: cfg.minT,
      maxT: cfg.maxT,
      latFrac: cfg.latFrac,
      speedT: cfg.spd,
      radius: cfg.rad,
      draft: cfg.draft,
      x: f.x,
      z: f.z,
      yaw: Math.atan2(f.tx, f.tz),
    });
  });

  // 4. 3 AI Rival Speedboats for Rival Race Mode!
  const rivalDefs = [
    { key: 'boat_aquajet', name: 'Tornado-RS', length: 4.3, latOffset: -7.5, baseSpeed: 32.5, draft: -0.26 },
    { key: 'boat_hydroplane', name: 'Tempest-9', length: 7.4, latOffset: 7.5, baseSpeed: 34.2, draft: -0.42 },
    { key: 'boat_runabout', name: 'Valkyrie', length: 7.2, latOffset: 14.0, baseSpeed: 30.8, draft: -0.54 },
  ];

  rivalDefs.forEach((def, idx) => {
    const m = assets.cloneNormalized(def.key, { length: def.length });
    if (!m) return;
    m.visible = false;
    group.add(m);
    rivals.push({
      ...def,
      mesh: m,
      index: idx,
      t: 0.045,
      lat: def.latOffset,
      targetLat: def.latOffset,
      speed: 0,
      radius: 2.1,
      x: 0,
      z: 0,
      yaw: Math.PI,
      finished: false,
      finishTime: 0,
    });
  });

  const resetRivals = (visible) => {
    const startF = river.getSampleAt(0.052);
    rivals.forEach((rv) => {
      rv.mesh.visible = visible;
      rv.t = 0.050 + rv.index * 0.002;
      rv.lat = rv.latOffset;
      rv.targetLat = rv.latOffset;
      rv.speed = 6.0;
      rv.finished = false;
      rv.finishTime = 0;
      rv.x = startF.x + startF.rx * rv.lat;
      rv.z = startF.z + startF.rz * rv.lat;
      rv.yaw = Math.atan2(startF.tx, startF.tz);
      rv.mesh.position.set(rv.x, rv.draft, rv.z);
      rv.mesh.rotation.y = rv.yaw;
    });
  };

  const update = (time, dt, waveScale, raceActive, raceElapsed, playerT) => {
    for (const tr of traffic) {
      if (tr.kind === 'ferry' || tr.kind === 'tugboat') {
        const f = tr.baseSample;
        const swing = Math.sin(time * tr.speed + tr.phase);
        const dir = Math.cos(time * tr.speed + tr.phase) >= 0 ? 1 : -1;
        const maxLat = f.halfWidth * 0.66;
        tr.x = f.x + f.rx * swing * maxLat;
        tr.z = f.z + f.rz * swing * maxLat;
        tr.yaw = Math.atan2(f.rx * dir, f.rz * dir);
        const wh = evaluateRiverWave(tr.x, tr.z, time, f.rapids, waveScale);
        tr.mesh.position.set(tr.x, tr.draft + wh, tr.z);
        tr.mesh.rotation.order = 'YXZ';
        tr.mesh.rotation.set(
          Math.sin(time * 1.4 + tr.phase) * 0.032,
          tr.yaw,
          Math.cos(time * 1.8 + tr.phase) * 0.04
        );
      } else {
        tr.t += tr.speedT * dt;
        if (tr.t > (tr.maxT || 0.90)) tr.t = tr.minT || 0.12;
        const f = river.getSampleAt(tr.t);
        tr.x = f.x + f.rx * tr.latFrac * f.halfWidth;
        tr.z = f.z + f.rz * tr.latFrac * f.halfWidth;
        tr.yaw = Math.atan2(f.tx, f.tz);
        const wh = evaluateRiverWave(tr.x, tr.z, time, f.rapids, waveScale);
        tr.mesh.position.set(tr.x, tr.draft + wh, tr.z);
        tr.mesh.rotation.order = 'YXZ';
        const sway = tr.kind === 'launch' || tr.kind === 'bulkhead' ? 0.016 : 0.05;
        tr.mesh.rotation.set(
          Math.sin(time * 1.9 + tr.baseT * 10) * sway,
          tr.yaw,
          Math.cos(time * 1.6 + tr.baseT * 7) * sway
        );
      }
    }

    if (raceActive) {
      for (const rv of rivals) {
        if (!rv.mesh.visible) continue;
        if (rv.t >= 0.94 && !rv.finished) {
          rv.finished = true;
          rv.finishTime = raceElapsed;
        }
        const gap = playerT - rv.t;
        const rubber = THREE.MathUtils.clamp(gap * 40, -5.0, 7.2);
        const targetSpeed = rv.finished ? 10 : rv.baseSpeed + rubber + Math.sin(time * 1.1 + rv.index * 2) * 2.4;
        rv.speed = THREE.MathUtils.lerp(rv.speed, targetSpeed, dt * 1.8);
        rv.t = Math.min(0.975, rv.t + (rv.speed * dt) / river.totalLength);

        const f = river.getSampleAt(rv.t);
        const upcomingGate = river.gates.find((g) => g.t >= rv.t - 0.01) || river.gates[river.gates.length - 1];
        const gateRel = (upcomingGate.x - f.x) * f.rx + (upcomingGate.z - f.z) * f.rz;
        rv.targetLat = THREE.MathUtils.clamp(gateRel + (rv.index - 1) * 4.2, -f.halfWidth * 0.55, f.halfWidth * 0.55);
        rv.lat = THREE.MathUtils.lerp(rv.lat, rv.targetLat, dt * 1.9);

        rv.x = f.x + f.rx * rv.lat;
        rv.z = f.z + f.rz * rv.lat;
        rv.yaw = Math.atan2(f.tx, f.tz);
        const wh = evaluateRiverWave(rv.x, rv.z, time, f.rapids, waveScale);
        rv.mesh.position.set(rv.x, rv.draft + wh, rv.z);
        trSafeRot(rv, time);
      }
    }
  };

  return { group, traffic, rivals, resetRivals, update };
}

function trSafeRot(rv) {
  rv.mesh.rotation.order = 'YXZ';
  rv.mesh.rotation.set(-0.045, rv.yaw, (rv.targetLat - rv.lat) * -0.028);
}
