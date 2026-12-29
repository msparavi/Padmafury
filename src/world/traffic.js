import * as THREE from 'three';
import { evaluateRiverWave } from './water.js';

/**
 * Live AI River Traffic (Cross-river Catamaran Ferry & Steam Tugboat)
 * plus 3 AI Rival Speedboats racing along the river gates in Race mode!
 */
export function buildTrafficAndRivals(scene, river, assets) {
  const group = new THREE.Group();
  group.name = 'RiverTraffic';
  scene.add(group);

  const traffic = [];
  const rivals = [];

  // 1. Iconic Cross-River Ferry at Stilt Village Crossing (t = 0.48)
  const crossF = river.getSampleAt(river.landmarks.ferryCrossingT);
  const ferryModel = assets.cloneNormalized('boat_ferry', { length: 16.5 });
  if (ferryModel) {
    ferryModel.position.set(crossF.x, -0.5, crossF.z);
    group.add(ferryModel);
    traffic.push({
      kind: 'ferry',
      mesh: ferryModel,
      baseSample: crossF,
      radius: 5.5,
      phase: 0,
      speed: 0.24,
      draft: -0.9,
      x: crossF.x,
      z: crossF.z,
      yaw: 0,
    });
  }

  // 2. Second Tugboat Crossing downstream near t = 0.79
  const tugF = river.getSampleAt(0.79);
  const tugModel = assets.cloneNormalized('boat_tugboat', { length: 11.8 });
  if (tugModel) {
    tugModel.position.set(tugF.x, -0.6, tugF.z);
    group.add(tugModel);
    traffic.push({
      kind: 'tugboat',
      mesh: tugModel,
      baseSample: tugF,
      radius: 4.1,
      phase: 1.9,
      speed: 0.29,
      draft: -0.95,
      x: tugF.x,
      z: tugF.z,
      yaw: 0,
    });
  }

  // 3. Downstream Patrol/Cruiser Boats (gentle ambient traffic!)
  const patrolTList = [0.22, 0.56];
  patrolTList.forEach((baseT, i) => {
    const f = river.getSampleAt(baseT);
    const key = i === 0 ? 'boat_tugboat' : 'boat_bassboat';
    const m = assets.cloneNormalized(key, { length: i === 0 ? 10.5 : 7.0 });
    if (!m) return;
    group.add(m);
    traffic.push({
      kind: 'patrol',
      mesh: m,
      baseT,
      t: baseT,
      latFrac: i === 0 ? -0.34 : 0.36,
      speedT: 0.0085,
      radius: i === 0 ? 3.5 : 2.3,
      draft: -0.65,
      x: f.x,
      z: f.z,
      yaw: Math.atan2(f.tx, f.tz),
    });
  });

  // 4. 3 AI Rival Speedboats for Rival Race Mode!
  const rivalDefs = [
    { key: 'boat_runabout', name: 'Valkyrie', length: 7.2, latOffset: -7.5, baseSpeed: 31.5, draft: -0.58 },
    { key: 'boat_hydroplane', name: 'Tempest-9', length: 7.4, latOffset: 7.5, baseSpeed: 33.8, draft: -0.45 },
    { key: 'boat_patrol', name: 'Guardian', length: 8.2, latOffset: 14.0, baseSpeed: 29.8, draft: -0.68 },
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
      radius: 2.35,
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
    // Update ambient & crossing traffic
    for (const tr of traffic) {
      if (tr.kind === 'ferry' || tr.kind === 'tugboat') {
        const f = tr.baseSample;
        const swing = Math.sin(time * tr.speed + tr.phase);
        const dir = Math.cos(time * tr.speed + tr.phase) >= 0 ? 1 : -1;
        const maxLat = f.halfWidth * 0.68;
        tr.x = f.x + f.rx * swing * maxLat;
        tr.z = f.z + f.rz * swing * maxLat;
        const targetYaw = Math.atan2(f.rx * dir, f.rz * dir);
        tr.yaw = targetYaw;
        const wh = evaluateRiverWave(tr.x, tr.z, time, f.rapids, waveScale);
        tr.mesh.position.set(tr.x, tr.draft + wh, tr.z);
        tr.mesh.rotation.order = 'YXZ';
        tr.mesh.rotation.set(
          Math.sin(time * 1.4 + tr.phase) * 0.035,
          tr.yaw,
          Math.cos(time * 1.8 + tr.phase) * 0.045
        );
      } else {
        tr.t = (tr.t + tr.speedT * dt);
        if (tr.t > 0.90) tr.t = 0.12;
        const f = river.getSampleAt(tr.t);
        tr.x = f.x + f.rx * tr.latFrac * f.halfWidth;
        tr.z = f.z + f.rz * tr.latFrac * f.halfWidth;
        tr.yaw = Math.atan2(f.tx, f.tz);
        const wh = evaluateRiverWave(tr.x, tr.z, time, f.rapids, waveScale);
        tr.mesh.position.set(tr.x, tr.draft + wh, tr.z);
        tr.mesh.rotation.order = 'YXZ';
        tr.mesh.rotation.set(
          Math.sin(time * 2.2 + tr.baseT * 10) * 0.05,
          tr.yaw,
          Math.cos(time * 1.9) * 0.05
        );
      }
    }

    // Update AI Rivals
    if (raceActive) {
      for (const rv of rivals) {
        if (!rv.mesh.visible) continue;
        if (rv.t >= 0.94 && !rv.finished) {
          rv.finished = true;
          rv.finishTime = raceElapsed;
        }
        // Subtle rubber-banding so races feel thrilling right to the lighthouse!
        const gap = playerT - rv.t;
        const rubber = THREE.MathUtils.clamp(gap * 42, -5.5, 7.5);
        const targetSpeed = rv.finished ? 10 : rv.baseSpeed + rubber + Math.sin(time * 1.1 + rv.index * 2) * 2.5;
        rv.speed = THREE.MathUtils.lerp(rv.speed, targetSpeed, dt * 1.8);
        rv.t = Math.min(0.975, rv.t + (rv.speed * dt) / river.totalLength);

        const f = river.getSampleAt(rv.t);
        // Steer gently around next gate center line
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
        rv.mesh.rotation.set(-0.045, rv.yaw, (rv.targetLat - rv.lat) * -0.025);
      }
    }
  };

  return { group, traffic, rivals, resetRivals, update };
}
