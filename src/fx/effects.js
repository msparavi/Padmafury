import * as THREE from 'three';

/**
 * Maritime Visual Effects Manager:
 * - Smooth continuous curved Kelvin V-wake ribbon behind the player boat
 * - Feathered aerated foam puffs & soft spray droplets (bow chines, roostertail, splashdowns)
 * - Monsoon rain streaks & lightning sky flashes
 * - Properly mounted port/starboard maritime navigation lights, headlamp cone, and patrol siren
 */
export class EffectsSystem {
  constructor(scene, assets) {
    this.scene = scene;
    const foamTex = assets?.textures?.get('wake_foam') || null;
    const ribbonTex = assets?.textures?.get('wake_ribbon') || null;
    const sprayTex = assets?.textures?.get('spray_drop') || null;

    // 1. Continuous Curved Kelvin V-Wake Ribbon (follows boat's exact stern path!)
    this.ribbonLen = 36;
    this.ribbonNodes = [];
    const rVerts = new Float32Array((this.ribbonLen + 1) * 2 * 3);
    const rUvs = new Float32Array((this.ribbonLen + 1) * 2 * 2);
    const rIdx = [];
    for (let i = 0; i < this.ribbonLen; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      rIdx.push(a, b, c, b, d, c);
    }
    for (let i = 0; i <= this.ribbonLen; i++) {
      const v = i / this.ribbonLen;
      rUvs[i * 4 + 0] = 0;
      rUvs[i * 4 + 1] = v;
      rUvs[i * 4 + 2] = 1;
      rUvs[i * 4 + 3] = v;
    }
    this.ribbonGeo = new THREE.BufferGeometry();
    this.ribbonGeo.setAttribute('position', new THREE.BufferAttribute(rVerts, 3));
    this.ribbonGeo.setAttribute('uv', new THREE.BufferAttribute(rUvs, 2));
    this.ribbonGeo.setIndex(rIdx);
    this.ribbonMat = new THREE.MeshBasicMaterial({
      map: ribbonTex,
      color: 0xf4fcff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.renderOrder = 2;
    scene.add(this.ribbonMesh);
    this.ribbonTimer = 0;

    // 2. Soft Feathered Wake Foam Puff Pool (for turns, impacts & splashdown ripples)
    this.wakeCount = 42;
    this.wakePool = [];
    this.wakeCursor = 0;
    this.wakeTimer = 0;
    const wakeGeo = new THREE.PlaneGeometry(1, 1);
    wakeGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < this.wakeCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: foamTex,
        color: 0xeefbff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const m = new THREE.Mesh(wakeGeo, mat);
      m.position.y = -20;
      m.renderOrder = 1;
      scene.add(m);
      this.wakePool.push({ mesh: m, mat, life: 0, maxLife: 1, baseScale: 1, growRate: 1 });
    }

    // 3. Soft Circular Spray & Splash Particle System
    this.sprayMax = 420;
    this.sprayPos = new Float32Array(this.sprayMax * 3);
    this.sprayVel = new Float32Array(this.sprayMax * 3);
    this.sprayLife = new Float32Array(this.sprayMax);
    for (let i = 0; i < this.sprayMax; i++) {
      this.sprayPos[i * 3 + 1] = -50;
    }
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPos, 3));
    const sprayMat = new THREE.PointsMaterial({
      map: sprayTex,
      color: 0xf4fcff,
      size: 1.55,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: 0.02,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    scene.add(this.sprayPoints);
    this.sprayCursor = 0;

    // 4. Monsoon Rain Streaks
    this.rainCount = 950;
    this.rainPos = new Float32Array(this.rainCount * 6);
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
        spd: 54 + Math.random() * 24,
      });
    }

    this.lightningTimer = 4.5;
    this.lightningFlash = 0;
  }

  resetWake() {
    this.ribbonNodes.length = 0;
    const pos = this.ribbonGeo.attributes.position.array;
    for (let i = 0; i < pos.length; i += 3) pos[i + 1] = -30;
    this.ribbonGeo.attributes.position.needsUpdate = true;
    for (const w of this.wakePool) {
      w.life = 0;
      w.mat.opacity = 0;
      w.mesh.position.y = -20;
    }
  }

  emitSpray(x, y, z, vx, vy, vz, count = 4) {
    for (let k = 0; k < count; k++) {
      const i = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayMax;
      this.sprayPos[i * 3] = x + (Math.random() - 0.5) * 1.1;
      this.sprayPos[i * 3 + 1] = y + Math.random() * 0.4;
      this.sprayPos[i * 3 + 2] = z + (Math.random() - 0.5) * 1.1;
      this.sprayVel[i * 3] = vx + (Math.random() - 0.5) * 4.8;
      this.sprayVel[i * 3 + 1] = vy + Math.random() * 3.8;
      this.sprayVel[i * 3 + 2] = vz + (Math.random() - 0.5) * 4.8;
      this.sprayLife[i] = 0.52 + Math.random() * 0.52;
    }
  }

  burstSplash(x, y, z, strength = 1.0) {
    const cnt = Math.min(50, Math.floor(16 + strength * 22));
    for (let k = 0; k < cnt; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (3.0 + Math.random() * 7.8) * Math.min(1.75, strength);
      this.emitSpray(
        x + Math.cos(a) * 1.2,
        y + 0.3,
        z + Math.sin(a) * 1.2,
        Math.cos(a) * spd,
        (4.2 + Math.random() * 6.0) * Math.min(1.65, strength),
        Math.sin(a) * spd,
        1
      );
    }
    this.spawnWakeNode(x, y + 0.1, z, Math.random() * Math.PI, 2.8 + strength * 1.6, 0.9, false);
  }

  spawnWakeNode(x, y, z, yaw, width, speedRatio, boost) {
    const w = this.wakePool[this.wakeCursor];
    this.wakeCursor = (this.wakeCursor + 1) % this.wakeCount;
    w.life = 1.0;
    w.maxLife = 1.05 + speedRatio * 0.85;
    w.baseScale = width * (0.85 + (boost ? 0.3 : 0));
    w.growRate = 2.6 + speedRatio * 3.2;
    w.mesh.position.set(x, Math.max(0.18, y + 0.16), z);
    w.mesh.rotation.y = yaw;
    w.mesh.scale.set(w.baseScale, 1, w.baseScale * 1.15);
    w.mat.color.setHex(boost ? 0xbae6fd : 0xf4fcff);
    w.mat.opacity = 0.42 * Math.min(1, speedRatio + 0.25);
  }

  _updateWakeRibbon(dt, physics, speedAbs, speedRatio) {
    if (!physics.boat) return;
    const fx = Math.sin(physics.yaw);
    const fz = Math.cos(physics.yaw);
    const px = Math.cos(physics.yaw);  // local +X (port)
    const pz = -Math.sin(physics.yaw);
    const sternOff = physics.boat.length * 0.43;
    const sx = physics.x - fx * sternOff;
    const sz = physics.z - fz * sternOff;
    const sy = Math.max(0.18, physics.y + 0.22);

    this.ribbonTimer += dt;
    if (!physics.airborne && speedAbs > 1.8 && this.ribbonTimer >= 0.032) {
      this.ribbonTimer = 0;
      this.ribbonNodes.unshift({
        x: sx,
        y: sy,
        z: sz,
        px,
        pz,
        baseHalfW: physics.boat.wakeWidth * 0.95,
        age: 0,
        active: true,
      });
      if (this.ribbonNodes.length > this.ribbonLen + 1) {
        this.ribbonNodes.pop();
      }
    }

    // Age & widen existing nodes behind the boat
    for (let i = 0; i < this.ribbonNodes.length; i++) {
      this.ribbonNodes[i].age += dt;
    }

    const pos = this.ribbonGeo.attributes.position.array;
    const nCount = this.ribbonNodes.length;
    if (nCount < 2 || speedAbs < 0.8 && (nCount === 0 || this.ribbonNodes[0].age > 2.2)) {
      this.ribbonMat.opacity = Math.max(0, this.ribbonMat.opacity - dt * 1.5);
      return;
    }

    this.ribbonMat.color.setHex(physics.boosting ? 0xd8f3ff : 0xffffff);
    this.ribbonMat.opacity = THREE.MathUtils.lerp(
      this.ribbonMat.opacity,
      Math.min(0.86, 0.22 + speedRatio * 0.62 + (physics.boosting ? 0.18 : 0)),
      Math.min(1, dt * 6)
    );

    for (let i = 0; i <= this.ribbonLen; i++) {
      const idx = Math.min(i, nCount - 1);
      const node = this.ribbonNodes[idx];
      const frac = i / this.ribbonLen;
      // Widen smoothly into a classic diverging Kelvin V-wake!
      const halfW = node.baseHalfW + frac * (5.8 + speedRatio * 4.8) + node.age * 1.5;
      const vi = i * 6;
      const wy = Math.max(0.28, node.y + 0.24 - frac * 0.08);
      pos[vi + 0] = node.x + node.px * halfW;
      pos[vi + 1] = wy;
      pos[vi + 2] = node.z + node.pz * halfW;
      pos[vi + 3] = node.x - node.px * halfW;
      pos[vi + 4] = wy;
      pos[vi + 5] = node.z - node.pz * halfW;
    }
    this.ribbonGeo.attributes.position.needsUpdate = true;
  }

  update(dt, physics, weather, cameraPos, onThunder) {
    const speedAbs = Math.hypot(physics.vx, physics.vz);
    const speedRatio = Math.min(1.25, speedAbs / 38);

    this._updateWakeRibbon(dt, physics, speedAbs, speedRatio);

    // Bow side spray & boost roostertail
    if (!physics.airborne && speedAbs > 3.5 && physics.boat) {
      this.wakeTimer += dt;
      const interval = physics.boosting ? 0.036 : 0.065;
      if (this.wakeTimer >= interval) {
        this.wakeTimer = 0;
        const fx = Math.sin(physics.yaw);
        const fz = Math.cos(physics.yaw);
        const px = Math.cos(physics.yaw);
        const pz = -Math.sin(physics.yaw);
        const sternOffset = physics.boat.length * 0.44;
        const sx = physics.x - fx * sternOffset;
        const sz = physics.z - fz * sternOffset;

        if (Math.abs(physics.angVel) > 0.35 || physics.inRapids) {
          this.spawnWakeNode(sx, physics.y, sz, physics.yaw, physics.boat.wakeWidth * 1.35, speedRatio, physics.boosting);
        }

        // Twin Kelvin bow-chine spray plumes
        if (speedAbs > 8.0) {
          const bowOff = physics.boat.length * 0.25;
          const bx = physics.x + fx * bowOff;
          const bz = physics.z + fz * bowOff;
          const beam = physics.boat.beam * 0.72;
          const sideSpd = 2.8 + speedRatio * 4.8;
          this.emitSpray(bx + px * beam, physics.y + 0.25, bz + pz * beam, px * sideSpd, 2.0 + speedRatio * 2.2, pz * sideSpd, 2);
          this.emitSpray(bx - px * beam, physics.y + 0.25, bz - pz * beam, -px * sideSpd, 2.0 + speedRatio * 2.2, -pz * sideSpd, 2);
        }

        if (physics.boosting) {
          this.emitSpray(sx, physics.y + 0.48, sz, -fx * 8.5, 5.2, -fz * 8.5, 4);
        }
      }
    }

    // Update feathered wake puff pool
    for (const w of this.wakePool) {
      if (w.life <= 0) continue;
      w.life -= dt / w.maxLife;
      if (w.life <= 0) {
        w.mat.opacity = 0;
        w.mesh.position.y = -20;
      } else {
        const s = w.baseScale + (1 - w.life) * w.growRate * 2.0;
        w.mesh.scale.set(s, 1, s * 1.15);
        w.mat.opacity = w.life * w.life * 0.36;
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
        this.rainPos[i * 6 + 3] = x + 0.38;
        this.rainPos[i * 6 + 4] = y - 2.75;
        this.rainPos[i * 6 + 5] = z + 0.55;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;

      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 7.0 + Math.random() * 9.5;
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
 * Attaches accurately positioned maritime navigation lights:
 *   Port (LEFT, +X in +Z-forward local frame) = RED
 *   Starboard (RIGHT, -X in +Z-forward local frame) = GREEN
 *   Stern = WHITE anchor lamp
 * Plus hull-mounted searchlight beam & patrol siren lightbar, with clean dispose().
 */
export function attachBoatLights(boatWrapper, boatDef, assets) {
  const rig = new THREE.Group();
  const glowTex = assets?.textures?.get('glow_soft') || null;
  const disposables = [];

  const trackGeo = (g) => { disposables.push(g); return g; };
  const trackMat = (m) => { disposables.push(m); return m; };

  const nav = boatDef.navPos || {
    port: [boatDef.beam * 0.85, 1.0, boatDef.length * 0.28],
    stbd: [-boatDef.beam * 0.85, 1.0, boatDef.length * 0.28],
    stern: [0, 1.5, -boatDef.length * 0.42],
  };

  const housingGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.12, 0.22));
  const housingMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.6 }));
  const bulbGeo = trackGeo(new THREE.SphereGeometry(0.075, 8, 8));

  const glowSprites = [];
  const makeNavLamp = (pos, hexColor) => {
    const g = new THREE.Group();
    g.position.set(pos[0], pos[1], pos[2]);
    const h = new THREE.Mesh(housingGeo, housingMat);
    const bulbMat = trackMat(new THREE.MeshBasicMaterial({ color: hexColor }));
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.z = 0.08;
    g.add(h, bulb);

    if (glowTex) {
      const spMat = trackMat(new THREE.SpriteMaterial({
        map: glowTex,
        color: hexColor,
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const sp = new THREE.Sprite(spMat);
      sp.position.set(0, 0.02, 0.08);
      sp.scale.setScalar(0.82);
      g.add(sp);
      glowSprites.push(sp);
    }
    rig.add(g);
    return g;
  };

  // Correct international maritime COLREGs: Red = Port (+X), Green = Starboard (-X)!
  makeNavLamp(nav.port, 0xff3b30);
  makeNavLamp(nav.stbd, 0x22c55e);
  makeNavLamp(nav.stern, 0xf8fafc);

  // Hull-mounted Searchlight / Headlight beam
  const lp = boatDef.lightPos || { y: 1.5, z: boatDef.length * 0.35 };
  const spot = new THREE.SpotLight(0xfff4d6, 0, 140, Math.PI * 0.22, 0.55, 1.1);
  spot.position.set(0, lp.y, lp.z);
  spot.target.position.set(0, -1.2, lp.z + 44);
  rig.add(spot, spot.target);

  const coneGeo = trackGeo(new THREE.ConeGeometry(7.2, 42, 16, 1, true));
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, 21);
  const beamTex = assets?.textures?.get('beam_cone') || null;
  const coneMat = trackMat(new THREE.MeshBasicMaterial({
    map: beamTex,
    color: 0xfff3cc,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.position.set(0, lp.y, lp.z);
  cone.rotation.x = 0.07;
  rig.add(cone);

  // Police Patrol Boat Siren Lightbar seated directly on cabin roof
  let sirenRed = null;
  let sirenBlue = null;
  let sirenRedGlow = null;
  let sirenBlueGlow = null;
  if (boatDef.hasSiren) {
    const sp = boatDef.sirenPos || { y: 3.7, z: -0.75, spread: 0.6 };
    const bar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sp.spread * 2.2, 0.16, 0.28)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.7 }))
    );
    bar.position.set(0, sp.y - 0.06, sp.z);
    rig.add(bar);

    const sGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.16, 0.24));
    sirenRed = new THREE.Mesh(sGeo, trackMat(new THREE.MeshBasicMaterial({ color: 0xff2b2b })));
    sirenRed.position.set(sp.spread, sp.y + 0.04, sp.z); // Port (+X)
    sirenBlue = new THREE.Mesh(sGeo, trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 })));
    sirenBlue.position.set(-sp.spread, sp.y + 0.04, sp.z); // Stbd (-X)
    rig.add(sirenRed, sirenBlue);

    if (glowTex) {
      sirenRedGlow = new THREE.Sprite(trackMat(new THREE.SpriteMaterial({ map: glowTex, color: 0xff3b30, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })));
      sirenRedGlow.position.copy(sirenRed.position);
      sirenRedGlow.scale.setScalar(2.4);
      sirenBlueGlow = new THREE.Sprite(trackMat(new THREE.SpriteMaterial({ map: glowTex, color: 0x38bdf8, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })));
      sirenBlueGlow.position.copy(sirenBlue.position);
      sirenBlueGlow.scale.setScalar(2.4);
      rig.add(sirenRedGlow, sirenBlueGlow);
    }
  }

  boatWrapper.add(rig);

  return {
    update(lightsOn, time) {
      spot.intensity = lightsOn ? 155 : 0;
      coneMat.opacity = lightsOn ? 0.24 : 0.0;
      const navOp = lightsOn ? 0.82 : 0.12;
      for (const sp of glowSprites) sp.material.opacity = navOp;
      if (sirenRed && sirenBlue) {
        const flash = Math.sin(time * 16) > 0;
        sirenRed.visible = lightsOn && flash;
        sirenBlue.visible = lightsOn && !flash;
        if (sirenRedGlow) sirenRedGlow.visible = lightsOn && flash;
        if (sirenBlueGlow) sirenBlueGlow.visible = lightsOn && !flash;
      }
    },
    dispose() {
      boatWrapper.remove(rig);
      for (const d of disposables) d.dispose?.();
    },
  };
}
