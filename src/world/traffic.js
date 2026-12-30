import * as THREE from 'three';
import { evaluateRiverWave } from './water.js';

/**
 * Live Padma River Traffic:
 * - Double-Decker Passenger Launch (এম.ভি. পদ্মা) cruising the broad mid-delta channel
 * - Cross-river Ferry at Ferry Ghat Crossing (t = 0.48)
 * - River Tugboat crossing downstream (t = 0.79)
 * - Sailing Country Noukas gliding peacefully near shore
 * - 3 AI Rival Speedboats in Rival Race mode!
 */
export function buildTrafficAndRivals(scene, river, assets) {
  const group = new THREE.Group();
  group.name = 'RiverTraffic';
  scene.add(group);

  const traffic = [];
  const rivals = [];

  // 1. Cross-River Ferry at Padma Ferry Ghat Crossing (t = 0.48)
  const crossF = river.getSampleAt(river.landmarks.ferryCrossingT);
  const ferryModel = assets.cloneNormalized('boat_ferry', { length: 16.5 });
  if (ferryModel) {
    ferryModel.position.set(crossF.x, -0.5, crossF.z);
    group.add(ferryModel);
    traffic.push({
      kind: 'ferry',
      mesh: ferryModel,
      baseSample: crossF,
      radius: 5.4,
      phase: 0,
      speed: 0.24,
      draft: -0.9,
      x: crossF.x,
      z: crossF.z,
      yaw: 0,
    });
  }

  // 2. Downstream River Tugboat Crossing (t = 0.79)
  const tugF = river.getSampleAt(0.79);
  const tugModel = assets.cloneNormalized('boat_tugboat', { length: 11.8 });
  if (tugModel) {
    tugModel.position.set(tugF.x, -0.6, tugF.z);
    group.add(tugModel);
    traffic.push({
      kind: 'tugboat',
      mesh: tugModel,
      baseSample: tugF,
      radius: 4.0,
      phase: 1.9,
      speed: 0.28,
      draft: -0.95,
      x: tugF.x,
      z: tugF.z,
      yaw: 0,
    });
  }

  // 3. Iconic Bangladeshi Double-Decker Passenger Launch cruising the broad channel!
  const launchF = river.getSampleAt(0.60);
  const launchModel = assets.cloneNormalized('world_padma_launch', { length: 22.0 });
  if (launchModel) {
    group.add(launchModel);
    traffic.push({
      kind: 'launch',
      mesh: launchModel,
      baseT: 0.58,
      t: 0.58,
      minT: 0.50,
      maxT: 0.93,
      latFrac: 0.34,
      speedT: 0.0052,
      radius: 5.2,
      draft: -0.85,
      x: launchF.x,
      z: launchF.z,
      yaw: Math.atan2(launchF.tx, launchF.tz),
    });
  }

  // 4. Ambient Sailing Country Noukas & River Cruisers along safe outer lanes
  [
    { key: 'boat_sail_nouka', baseT: 0.19, latFrac: -0.48, len: 6.8, rad: 2.1, spd: 0.0045, draft: -0.35 },
    { key: 'boat_tugboat', baseT: 0.34, latFrac: 0.40, len: 10.2, rad: 3.3, spd: 0.0075, draft: -0.65 },
    { key: 'boat_sail_nouka', baseT: 0.68, latFrac: -0.46, len: 7.2, rad: 2.1, spd: 0.0042, draft: -0.35 },
  ].forEach((cfg) => {
    const f = river.getSampleAt(cfg.baseT);
    const m = assets.cloneNormalized(cfg.key, { length: cfg.len });
    if (!m) return;
    group.add(m);
    traffic.push({
      kind: 'patrol',
      mesh: m,
      baseT: cfg.baseT,
      t: cfg.baseT,
      minT: 0.10,
      maxT: 0.92,
      latFrac: cfg.latFrac,
      speedT: cfg.spd,
      radius: cfg.rad,
      draft: cfg.draft,
      x: f.x,
      z: f.z,
      yaw: Math.atan2(f.tx, f.tz),
    });
  });

  // 5. 3 AI Rival Speedboats for Rival Race Mode!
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
        const sway = tr.kind === 'launch' ? 0.018 : 0.045;
        tr.mesh.rotation.set(
          Math.sin(time * 1.9 + tr.baseT * 10) * sway,
          tr.yaw,
          Math.cos(time * 1.6) * sway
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
        rv.mesh.rotation.order = 'YXZ';
        rv.mesh.rotation.set(-0.045, rv.yaw, (rv.targetLat - rv.lat) * -0.028);
      }
    }
  };

  return { group, traffic, rivals, resetRivals, update };
}
