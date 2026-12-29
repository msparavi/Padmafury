import * as THREE from 'three';

/**
 * Maritime Visual Effects Manager:
 * - Dynamic glowing wake foam trail ribbon behind player boat
 * - Pooled spray droplets (bow spray, stern prop-wash, splashdown bursts)
 * - Monsoon rain streaks & lightning sky flashes
 * - Boat headlights/searchlight cone, red/green nav lights & patrol siren strobe
 */
export class EffectsSystem {
  constructor(scene) {
    this.scene = scene;

    // 1. Dynamic Wake Trail Pool (flat foam ellipses expanding & fading behind stern!)
    this.wakeCount = 56;
    this.wakePool = [];
    this.wakeCursor = 0;
    this.wakeTimer = 0;
    const wakeGeo = new THREE.PlaneGeometry(1, 1);
    wakeGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < this.wakeCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xeefbff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const m = new THREE.Mesh(wakeGeo, mat);
      m.position.y = -20;
      scene.add(m);
      this.wakePool.push({ mesh: m, mat, life: 0, maxLife: 1, baseScale: 1, growRate: 1 });
    }

    // 2. Spray & Splash Particle System (Points)
    this.sprayMax = 380;
    this.sprayPos = new Float32Array(this.sprayMax * 3);
    this.sprayVel = new Float32Array(this.sprayMax * 3);
    this.sprayLife = new Float32Array(this.sprayMax);
    for (let i = 0; i < this.sprayMax; i++) {
      this.sprayPos[i * 3 + 1] = -50;
    }
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPos, 3));
    const sprayMat = new THREE.PointsMaterial({
      color: 0xf4fcff,
      size: 1.05,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    scene.add(this.sprayPoints);
    this.sprayCursor = 0;

    // 3. Monsoon Rain Streaks
    this.rainCount = 900;
    this.rainPos = new Float32Array(this.rainCount * 6); // line segments
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcbe4f5,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);
    this.rainSeeds = [];
    for (let i = 0; i < this.rainCount; i++) {
      this.rainSeeds.push({
        ox: (Math.random() - 0.5) * 120,
        oy: Math.random() * 58,
        oz: (Math.random() - 0.5) * 120,
        spd: 52 + Math.random() * 22,
      });
    }

    // 4. Lightning Flash overlay light
    this.lightningTimer = 4.5;
    this.lightningFlash = 0;
  }

  emitSpray(x, y, z, vx, vy, vz, count = 4) {
    for (let k = 0; k < count; k++) {
      const i = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayMax;
      this.sprayPos[i * 3] = x + (Math.random() - 0.5) * 1.1;
      this.sprayPos[i * 3 + 1] = y + Math.random() * 0.4;
      this.sprayPos[i * 3 + 2] = z + (Math.random() - 0.5) * 1.1;
      this.sprayVel[i * 3] = vx + (Math.random() - 0.5) * 5.2;
      this.sprayVel[i * 3 + 1] = vy + Math.random() * 4.2;
      this.sprayVel[i * 3 + 2] = vz + (Math.random() - 0.5) * 5.2;
      this.sprayLife[i] = 0.55 + Math.random() * 0.55;
    }
  }

  burstSplash(x, y, z, strength = 1.0) {
    const cnt = Math.min(48, Math.floor(18 + strength * 22));
    for (let k = 0; k < cnt; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (3.5 + Math.random() * 8.5) * Math.min(1.8, strength);
      this.emitSpray(
        x + Math.cos(a) * 1.4,
        y + 0.3,
        z + Math.sin(a) * 1.4,
        Math.cos(a) * spd,
        (4.5 + Math.random() * 6.5) * Math.min(1.7, strength),
        Math.sin(a) * spd,
        1
      );
    }
  }

  spawnWakeNode(x, y, z, yaw, width, speedRatio, boost) {
    const w = this.wakePool[this.wakeCursor];
    this.wakeCursor = (this.wakeCursor + 1) % this.wakeCount;
    w.life = 1.0;
    w.maxLife = 1.25 + speedRatio * 0.9;
    w.baseScale = width * (0.9 + (boost ? 0.35 : 0));
    w.growRate = 3.2 + speedRatio * 3.8;
    w.mesh.position.set(x, y + 0.16, z);
    w.mesh.rotation.y = yaw;
    w.mesh.scale.set(w.baseScale, 1, w.baseScale * 1.35);
    w.mat.color.setHex(boost ? 0xbae6fd : 0xf4fcff);
    w.mat.opacity = 0.48 * Math.min(1, speedRatio + 0.25);
  }

  update(dt, physics, weather, cameraPos, onThunder) {
    const speedAbs = Math.hypot(physics.vx, physics.vz);
    const speedRatio = Math.min(1.2, speedAbs / 38);

    // Emit wake ribbon & bow/stern spray while moving in water
    if (!physics.airborne && speedAbs > 2.2) {
      this.wakeTimer += dt;
      const interval = physics.boosting ? 0.032 : 0.048;
      if (this.wakeTimer >= interval) {
        this.wakeTimer = 0;
        const fx = Math.sin(physics.yaw);
        const fz = Math.cos(physics.yaw);
        const rx = Math.cos(physics.yaw);
        const rz = -Math.sin(physics.yaw);
        const sternOffset = physics.boat.length * 0.42;
        const sx = physics.x - fx * sternOffset;
        const sz = physics.z - fz * sternOffset;
        this.spawnWakeNode(sx, physics.y, sz, physics.yaw, physics.boat.wakeWidth * 1.55, speedRatio, physics.boosting);

        // Twin Kelvin side-spray jets off the bow chines!
        if (speedAbs > 8.5) {
          const bowOff = physics.boat.length * 0.28;
          const bx = physics.x + fx * bowOff;
          const bz = physics.z + fz * bowOff;
          const sideSpd = 3.2 + speedRatio * 5.0;
          this.emitSpray(bx + rx * 1.1, physics.y + 0.25, bz + rz * 1.1, rx * sideSpd, 2.2 + speedRatio * 2.5, rz * sideSpd, 2);
          this.emitSpray(bx - rx * 1.1, physics.y + 0.25, bz - rz * 1.1, -rx * sideSpd, 2.2 + speedRatio * 2.5, -rz * sideSpd, 2);
        }
        // Stern roostertail during boost
        if (physics.boosting) {
          this.emitSpray(sx, physics.y + 0.5, sz, -fx * 8, 5.5, -fz * 8, 4);
        }
      }
    }

    // Update wake pool expansion & fade
    for (const w of this.wakePool) {
      if (w.life <= 0) continue;
      w.life -= dt / w.maxLife;
      if (w.life <= 0) {
        w.mat.opacity = 0;
        w.mesh.position.y = -20;
      } else {
        const s = w.baseScale + (1 - w.life) * w.growRate * 2.1;
        w.mesh.scale.set(s, 1, s * 1.18);
        w.mat.opacity = w.life * w.life * 0.44;
      }
    }

    // Update spray particles
    for (let i = 0; i < this.sprayMax; i++) {
      if (this.sprayLife[i] <= 0) continue;
      this.sprayLife[i] -= dt;
      if (this.sprayLife[i] <= 0) {
        this.sprayPos[i * 3 + 1] = -50;
      } else {
        this.sprayVel[i * 3 + 1] -= 15.0 * dt;
        this.sprayPos[i * 3] += this.sprayVel[i * 3] * dt;
        this.sprayPos[i * 3 + 1] += this.sprayVel[i * 3 + 1] * dt;
        this.sprayPos[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
      }
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;

    // Update monsoon rain
    this.rainMat.opacity = weather.rainIntensity * 0.42;
    if (weather.rainIntensity > 0.05) {
      this.rainLines.visible = true;
      for (let i = 0; i < this.rainCount; i++) {
        const sd = this.rainSeeds[i];
        sd.oy -= sd.spd * dt;
        if (sd.oy < -4) sd.oy = 54 + Math.random() * 10;
        const x = cameraPos.x + sd.ox;
        const y = sd.oy;
        const z = cameraPos.z + sd.oz;
        this.rainPos[i * 6] = x;
        this.rainPos[i * 6 + 1] = y;
        this.rainPos[i * 6 + 2] = z;
        this.rainPos[i * 6 + 3] = x + 0.35;
        this.rainPos[i * 6 + 4] = y - 2.6;
        this.rainPos[i * 6 + 5] = z + 0.5;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;

      // Occasional dramatic lightning flash + thunder
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 6.5 + Math.random() * 9.0;
        this.lightningFlash = 1.0;
        if (onThunder) onThunder();
      }
    } else {
      this.rainLines.visible = false;
    }

    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.8);
  }
}

/**
 * Attaches real headlights/searchlight cone, red/green navigation lights,
 * and flashing patrol siren strobes onto the active player boat wrapper.
 */
export function attachBoatLights(boatWrapper, boatDef) {
  const rig = new THREE.Group();
  const halfL = boatDef.length * 0.46;
  const halfW = boatDef.wakeWidth * 0.52;

  // Port (Red) & Starboard (Green) marine navigation lights
  const port = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 })
  );
  port.position.set(-halfW, 1.35, halfL * 0.35);
  rig.add(port);

  const stbd = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x22c55e })
  );
  stbd.position.set(halfW, 1.35, halfL * 0.35);
  rig.add(stbd);

  // Twin Searchlight / Headlight beam
  const spot = new THREE.SpotLight(0xfff4d6, 0, 125, Math.PI * 0.22, 0.55, 1.1);
  spot.position.set(0, 1.85, halfL * 0.4);
  spot.target.position.set(0, -1.2, halfL + 42);
  rig.add(spot);
  rig.add(spot.target);

  const coneGeo = new THREE.ConeGeometry(7.2, 42, 16, 1, true);
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, 21);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xfff3cc,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.position.set(0, 1.75, halfL * 0.45);
  cone.rotation.x = 0.08;
  rig.add(cone);

  // Police Patrol Boat Siren Lightbar!
  let sirenRed = null;
  let sirenBlue = null;
  if (boatDef.hasSiren) {
    sirenRed = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xff2b2b })
    );
    sirenRed.position.set(-0.62, 2.55, 0.3);
    sirenBlue = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    sirenBlue.position.set(0.62, 2.55, 0.3);
    rig.add(sirenRed, sirenBlue);
  }

  boatWrapper.add(rig);

  return {
    update(lightsOn, time) {
      spot.intensity = lightsOn ? 140 : 0;
      coneMat.opacity = lightsOn ? 0.14 : 0.0;
      if (sirenRed && sirenBlue) {
        const flash = Math.sin(time * 16) > 0;
        sirenRed.visible = lightsOn && flash;
        sirenBlue.visible = lightsOn && !flash;
      }
    },
  };
}
