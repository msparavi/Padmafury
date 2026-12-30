import * as THREE from 'three';
import { START_Z } from './riverSpline.js';

/**
 * Endless-ready animated river wildlife: soaring Stork & Flamingo flocks
 * plus leaping River Dolphins & Fish that seamlessly recycle ahead of the player
 * across infinite procedural river stretches (zero extra memory allocations!).
 */
export function buildWildlife(scene, river, assets) {
  const group = new THREE.Group();
  group.name = 'RiverWildlife';
  scene.add(group);

  const mixers = [];
  const birds = [];
  const jumpers = [];

  const birdConfigs = [
    { key: 'wild_stork', scale: 0.048 },
    { key: 'wild_flamingo', scale: 0.042 },
  ];

  const placeBirdAtZ = (b, z) => {
    const f = river.getSampleAtZ(z);
    b.pivotX = f.x;
    b.pivotZ = f.z;
  };

  const placeJumperAtZ = (j, z, sideSign) => {
    const f = river.getSampleAtZ(z);
    const lat = sideSign * 0.30 * f.halfWidth;
    j.baseX = f.x + f.rx * lat;
    j.baseZ = f.z + f.rz * lat;
    j.yaw = Math.atan2(f.tx, f.tz);
  };

  for (let i = 0; i < 14; i++) {
    const cfg = birdConfigs[i % birdConfigs.length];
    const obj = assets.getRawClone(cfg.key);
    const clips = assets.getAnimations(cfg.key);
    if (!obj) continue;
    obj.scale.setScalar(cfg.scale);
    obj.traverse((m) => {
      if (m.isMesh) m.castShadow = false;
    });

    const z = START_Z - 140 - i * 115;
    const f = river.getSampleAtZ(z);
    if (clips.length > 0) {
      const mixer = new THREE.AnimationMixer(obj);
      const act = mixer.clipAction(clips[0]);
      act.timeScale = 0.85 + (i % 3) * 0.22;
      act.play();
      mixers.push(mixer);
    }

    group.add(obj);
    birds.push({
      obj,
      pivotX: f.x,
      pivotZ: f.z,
      radius: 26 + (i % 4) * 14,
      altitude: 22 + (i % 5) * 6,
      speed: 0.25 + (i % 3) * 0.1,
      phase: i * 1.15,
      scatterBoost: 0,
    });
  }

  for (let i = 0; i < 8; i++) {
    const key = i % 2 === 0 ? 'wild_dolphin' : 'wild_fish';
    const obj = assets.cloneNormalized(key, { length: key === 'wild_dolphin' ? 3.8 : 1.8, bottomAtZero: false });
    if (!obj) continue;
    const clips = assets.getAnimations(key);
    if (clips.length > 0 && obj.children[0]) {
      const mixer = new THREE.AnimationMixer(obj.children[0]);
      const act = mixer.clipAction(clips[0]);
      act.timeScale = key === 'wild_dolphin' ? 1.15 : 1.6;
      act.play();
      mixers.push(mixer);
    }
    const z = START_Z - 200 - i * 180;
    const sideSign = i % 2 === 0 ? -1 : 1;
    const j = {
      obj,
      baseX: 0,
      baseZ: z,
      yaw: Math.PI,
      sideSign,
      period: 5.5 + (i % 3) * 1.8,
      phase: i * 1.4,
      wasVisible: false,
    };
    placeJumperAtZ(j, z, sideSign);
    group.add(obj);
    jumpers.push(j);
  }

  const resetAroundStart = () => {
    birds.forEach((b, i) => {
      b.scatterBoost = 0;
      placeBirdAtZ(b, START_Z - 140 - i * 115);
    });
    jumpers.forEach((j, i) => {
      j.wasVisible = false;
      placeJumperAtZ(j, START_Z - 200 - i * 180, j.sideSign);
    });
  };

  const scatterNear = (x, z) => {
    for (const b of birds) {
      if (Math.hypot(b.obj.position.x - x, b.obj.position.z - z) < 120) {
        b.scatterBoost = 1.6;
      }
    }
  };

  const update = (time, dt, onJumpSplash = null, playerZ = 0) => {
    for (const m of mixers) m.update(dt);

    for (const b of birds) {
      // Recycle birds that fall behind the player ahead onto the newly generated river!
      if (b.pivotZ > playerZ + 280) {
        const nextZ = Math.max(river.frontierZ + 120, playerZ - 620 - (b.phase * 47) % 420);
        placeBirdAtZ(b, nextZ);
      }
      b.scatterBoost = Math.max(0, b.scatterBoost - dt * 0.7);
      const ang = time * b.speed * (1 + b.scatterBoost) + b.phase;
      const nx = b.pivotX + Math.cos(ang) * b.radius;
      const nz = b.pivotZ + Math.sin(ang) * b.radius;
      const ny = b.altitude + Math.sin(time * 0.8 + b.phase) * 3.0 + b.scatterBoost * 8.0;
      const dx = -Math.sin(ang);
      const dz = Math.cos(ang);
      b.obj.position.set(nx, ny, nz);
      b.obj.rotation.set(0, Math.atan2(dx, dz), Math.sin(ang) * 0.12);
    }

    for (const j of jumpers) {
      if (j.baseZ > playerZ + 240) {
        const nextZ = Math.max(river.frontierZ + 140, playerZ - 540 - (j.phase * 65) % 460);
        placeJumperAtZ(j, nextZ, j.sideSign);
      }
      const cyc = ((time + j.phase) % j.period) / j.period;
      const vis = cyc < 0.28;
      if (vis !== j.wasVisible && onJumpSplash && Math.abs(j.baseZ - playerZ) < 260) {
        const edgeFwd = vis ? -4.5 : 4.5;
        onJumpSplash(j.baseX + Math.sin(j.yaw) * edgeFwd, j.baseZ + Math.cos(j.yaw) * edgeFwd);
      }
      j.wasVisible = vis;
      if (vis) {
        const u = cyc / 0.28;
        j.obj.visible = true;
        const arcY = Math.sin(u * Math.PI) * 3.8 - 1.0;
        const arcFwd = (u - 0.5) * 9.5;
        j.obj.position.set(
          j.baseX + Math.sin(j.yaw) * arcFwd,
          arcY,
          j.baseZ + Math.cos(j.yaw) * arcFwd
        );
        j.obj.rotation.set((u - 0.5) * 1.4, j.yaw, 0);
      } else {
        j.obj.visible = false;
      }
    }
  };

  return { group, update, scatterNear, resetAroundStart };
}
