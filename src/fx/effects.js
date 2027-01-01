import * as THREE from 'three';

/**
 * Maritime Visual Effects Manager:
 * - Continuous curved Kelvin V-wake ribbon
 * - Quality-scaled spray particle pool & monsoon rain streaks
 * - Sleek rounded navigation lamp pods (zero protruding boxes!) & zero-shader-recompile volumetric searchlight!
 */
export class EffectsSystem {
  constructor(scene, assets) {
    this.scene = scene;
    const foamTex = assets?.textures?.get('wake_foam') || null;
    const ribbonTex = assets?.textures?.get('wake_ribbon') || null;
    const sprayTex = assets?.textures?.get('spray_drop') || null;

    this.ribbonLen = 34;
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
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.renderOrder = 2;
    this.ribbonMesh.visible = false;
    scene.add(this.ribbonMesh);
    this.ribbonTimer = 0;

    this.wakeCount = 40;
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

    this.sprayMax = 450;
    this.activeSprayLimit = 380;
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
      size: 1.45,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: 0.02,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    scene.add(this.sprayPoints);
    this.sprayCursor = 0;

    this.rainMax = 750;
    this.activeRainCount = 650;
    this.rainPos = new Float32Array(this.rainMax * 6);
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
    for (let i = 0; i < this.rainMax; i++) {
      this.rainSeeds.push({
        ox: (Math.random() - 0.5) * 110,
        oy: Math.random() * 56,
        oz: (Math.random() - 0.5) * 110,
        spd: 54 + Math.random() * 22,
      });
    }

    this.lightningTimer = 4.5;
    this.lightningFlash = 0;
  }

  setQuality(preset) {
    this.activeSprayLimit = Math.min(this.sprayMax, preset.sprayCount || 320);
    this.activeRainCount = preset.waterLayers === 1 ? 260 : 650;
  }

  resetWake() {
    this.ribbonNodes.length = 0;
    this.ribbonMat.opacity = 0;
    this.ribbonMesh.visible = false;
    const pos = this.ribbonGeo.attributes.position.array;
    for (let i = 0; i < pos.length; i += 3) pos[i + 1] = -30;
    this.ribbonGeo.attributes.position.needsUpdate = true;
    for (const w of this.wakePool) {
      w.life = 0;
      w.mat.opacity = 0;
      w.mesh.position.y = -20;
    }
  }

  emitSpray(x, y, z, vx, vy, vz, count = 3) {
    const lim = this.activeSprayLimit;
    for (let k = 0; k < count; k++) {
      const i = this.sprayCursor % lim;
      this.sprayCursor = (this.sprayCursor + 1) % lim;
      this.sprayPos[i * 3] = x + (Math.random() - 0.5) * 0.9;
      this.sprayPos[i * 3 + 1] = y + Math.random() * 0.35;
      this.sprayPos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.9;
      this.sprayVel[i * 3] = vx + (Math.random() - 0.5) * 4.2;
      this.sprayVel[i * 3 + 1] = vy + Math.random() * 3.2;
      this.sprayVel[i * 3 + 2] = vz + (Math.random() - 0.5) * 4.2;
      this.sprayLife[i] = 0.46 + Math.random() * 0.45;
    }
  }

  burstSplash(x, y, z, strength = 1.0) {
    const cnt = Math.min(44, Math.floor(15 + strength * 18));
    for (let k = 0; k < cnt; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (3.0 + Math.random() * 7.5) * Math.min(1.7, strength);
      this.emitSpray(
        x + Math.cos(a) * 1.1,
        y + 0.28,
        z + Math.sin(a) * 1.1,
        Math.cos(a) * spd,
        (4.0 + Math.random() * 5.6) * Math.min(1.6, strength),
        Math.sin(a) * spd,
        1
      );
    }
    this.spawnWakeNode(x, y + 0.1, z, Math.random() * Math.PI, 2.6 + strength * 1.5, 0.9, false);
  }

  spawnWakeNode(x, y, z, yaw, width, speedRatio, boost) {
    const w = this.wakePool[this.wakeCursor];
    this.wakeCursor = (this.wakeCursor + 1) % this.wakeCount;
    w.life = 1.0;
    w.maxLife = 1.0 + speedRatio * 0.85;
    w.baseScale = width * (0.88 + (boost ? 0.30 : 0));
    w.growRate = 2.6 + speedRatio * 3.1;
    w.mesh.position.set(x, Math.max(0.18, y + 0.16), z);
    w.mesh.rotation.y = yaw;
    w.mesh.scale.set(w.baseScale, 1, w.baseScale * 1.18);
    w.mat.color.setHex(boost ? 0xbae6fd : 0xf4fcff);
    w.mat.opacity = 0.45 * Math.min(1, speedRatio + 0.25);
  }

  _updateWakeRibbon(dt, physics, speedAbs, speedRatio) {
    if (!physics.boat) return;
    const fx = Math.sin(physics.yaw);
    const fz = Math.cos(physics.yaw);
    const px = Math.cos(physics.yaw);
    const pz = -Math.sin(physics.yaw);
    const sternOff = physics.boat.length * 0.43;
    const sx = physics.x - fx * sternOff;
    const sz = physics.z - fz * sternOff;
    const sy = Math.max(0.18, physics.y + 0.22);

    this.ribbonTimer += dt;
    if (!physics.airborne && speedAbs > 1.8 && this.ribbonTimer >= 0.030) {
      this.ribbonTimer = 0;
      this.ribbonNodes.unshift({
        x: sx,
        y: sy,
        z: sz,
        px,
        pz,
        baseHalfW: physics.boat.wakeWidth * 0.94,
        age: 0,
      });
      if (this.ribbonNodes.length > this.ribbonLen + 1) {
        this.ribbonNodes.pop();
      }
    }

    for (let i = 0; i < this.ribbonNodes.length; i++) {
      this.ribbonNodes[i].age += dt;
    }

    const pos = this.ribbonGeo.attributes.position.array;
    const nCount = this.ribbonNodes.length;
    if (nCount < 3 || (speedAbs < 0.8 && this.ribbonNodes[0].age > 2.0)) {
      this.ribbonMat.opacity = Math.max(0, this.ribbonMat.opacity - dt * 2.2);
      if (nCount < 3 || this.ribbonMat.opacity <= 0.01) {
        this.ribbonMesh.visible = false;
      }
      return;
    }

    this.ribbonMesh.visible = true;
    this.ribbonMat.color.setHex(physics.boosting ? 0xd8f3ff : 0xffffff);
    this.ribbonMat.opacity = THREE.MathUtils.lerp(
      this.ribbonMat.opacity,
      Math.min(0.88, 0.26 + speedRatio * 0.62 + (physics.boosting ? 0.18 : 0)),
      Math.min(1, dt * 7)
    );

    for (let i = 0; i <= this.ribbonLen; i++) {
      const idx = Math.min(i, nCount - 1);
      const node = this.ribbonNodes[idx];
      const frac = i / this.ribbonLen;
      const halfW = node.baseHalfW + frac * (5.8 + speedRatio * 4.8) + node.age * 1.5;
      const vi = i * 6;
      const wy = Math.max(0.26, node.y + 0.22 - frac * 0.08);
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
    const speedRatio = Math.min(1.3, speedAbs / 36);

    this._updateWakeRibbon(dt, physics, speedAbs, speedRatio);

    if (!physics.airborne && speedAbs > 3.2 && physics.boat) {
      this.wakeTimer += dt;
      const interval = physics.boosting ? 0.032 : 0.052;
      if (this.wakeTimer >= interval) {
        this.wakeTimer = 0;
        const fx = Math.sin(physics.yaw);
        const fz = Math.cos(physics.yaw);
        const px = Math.cos(physics.yaw);
        const pz = -Math.sin(physics.yaw);
        const sternOffset = physics.boat.length * 0.45;
        const sx = physics.x - fx * sternOffset;
        const sz = physics.z - fz * sternOffset;

        // Continuous foamy wake rings when carving, boosting, or planing fast
        if (speedAbs > 10.0 || Math.abs(physics.steerState) > 0.22 || physics.inRapids) {
          this.spawnWakeNode(sx, physics.y, sz, physics.yaw, physics.boat.wakeWidth * 1.32, speedRatio, physics.boosting);
        }

        // Twin Bow-Chine Whitewater Spray + Dramatic Outer-Chine Turn Carving Splash!
        if (speedAbs > 7.5) {
          const bowOff = physics.boat.length * 0.24;
          const bx = physics.x + fx * bowOff;
          const bz = physics.z + fz * bowOff;
          const beam = physics.boat.beam * 0.62;
          const sideSpd = 3.0 + speedRatio * 5.0;
          const carveBias = physics.steerState;
          const stbdCnt = carveBias > 0.22 ? 3 : 2;
          const portCnt = carveBias < -0.22 ? 3 : 2;
          this.emitSpray(bx + px * beam, physics.y + 0.24, bz + pz * beam, px * sideSpd, 2.2 + speedRatio * 2.2, pz * sideSpd, portCnt);
          this.emitSpray(bx - px * beam, physics.y + 0.24, bz - pz * beam, -px * sideSpd, 2.2 + speedRatio * 2.2, -pz * sideSpd, stbdCnt);
        }

        // Continuous Stern Water-Jet Rooster-Tail Plume!
        if (speedAbs > 7.0) {
          const jetSpd = (5.5 + speedRatio * 5.5) * (physics.boosting ? 1.45 : 1.0);
          const jetUp = (3.4 + speedRatio * 2.6) * (physics.boosting ? 1.4 : 1.0);
          const jetLat = -physics.steerState * 3.2;
          this.emitSpray(
            sx,
            physics.y + 0.34,
            sz,
            -fx * jetSpd + px * jetLat,
            jetUp,
            -fz * jetSpd + pz * jetLat,
            physics.boosting ? 4 : 2
          );
        }
      }
    }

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

    let anySprayMoved = false;
    for (let i = 0; i < this.activeSprayLimit; i++) {
      if (this.sprayLife[i] <= 0) continue;
      anySprayMoved = true;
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
    if (anySprayMoved) {
      this.sprayPoints.geometry.attributes.position.needsUpdate = true;
    }

    this.rainMat.opacity = weather.rainIntensity * 0.42;
    if (weather.rainIntensity > 0.05) {
      this.rainLines.visible = true;
      for (let i = 0; i < this.activeRainCount; i++) {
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
      this.rainLines.geometry.setDrawRange(0, this.activeRainCount * 2);
      this.rainLines.geometry.attributes.position.needsUpdate = true;

      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 7.5 + Math.random() * 9.5;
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
 * Attaches sleek, rounded maritime navigation lamp pods flush on the gunwales
 * + additive volumetric searchlight beam cone + patrol siren lightbar.
 * Uses ZERO dynamic scene SpotLights -> zero shader recompilation hitches!
 */
export function attachBoatLights(boatWrapper, boatDef, assets) {
  const rig = new THREE.Group();
  const glowTex = assets?.textures?.get('glow_soft') || null;
  const disposables = [];
  const trackGeo = (g) => { disposables.push(g); return g; };
  const trackMat = (m) => { disposables.push(m); return m; };

  const nav = boatDef.navPos || {
    port: [boatDef.beam * 0.45, 0.7, boatDef.length * 0.26],
    stbd: [-boatDef.beam * 0.45, 0.7, boatDef.length * 0.26],
    stern: [0, 1.1, -boatDef.length * 0.40],
  };

  // Streamlined teardrop pod (NOT a raw protruding BoxGeometry!)
  const podGeo = trackGeo(new THREE.SphereGeometry(0.055, 10, 8));
  podGeo.scale(0.85, 0.75, 1.45);

  const glowSprites = [];
  const makeNavLamp = (pos, hexColor) => {
    const g = new THREE.Group();
    g.position.set(pos[0], pos[1], pos[2]);
    const bulbMat = trackMat(new THREE.MeshBasicMaterial({ color: hexColor }));
    const bulb = new THREE.Mesh(podGeo, bulbMat);
    g.add(bulb);

    if (glowTex) {
      const spMat = trackMat(new THREE.SpriteMaterial({
        map: glowTex,
        color: hexColor,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const sp = new THREE.Sprite(spMat);
      sp.scale.setScalar(0.68);
      g.add(sp);
      glowSprites.push(sp);
    }
    rig.add(g);
  };

  makeNavLamp(nav.port, 0xff3b30);
  makeNavLamp(nav.stbd, 0x22c55e);
  makeNavLamp(nav.stern, 0xf8fafc);

  const lp = boatDef.lightPos || { y: 1.2, z: boatDef.length * 0.34 };
  const coneGeo = trackGeo(new THREE.ConeGeometry(6.8, 40, 16, 1, true));
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, 20);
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

  let sirenRed = null;
  let sirenBlue = null;
  let sirenRedGlow = null;
  let sirenBlueGlow = null;
  if (boatDef.hasSiren) {
    const sp = boatDef.sirenPos || { y: 2.68, z: -0.55, spread: 0.56 };
    const barGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.06, sp.spread * 2.1, 10).rotateZ(Math.PI / 2));
    const bar = new THREE.Mesh(
      barGeo,
      trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.7 }))
    );
    bar.position.set(0, sp.y - 0.04, sp.z);
    rig.add(bar);

    const sGeo = trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
    sGeo.scale(1.6, 0.75, 1.0);
    sirenRed = new THREE.Mesh(sGeo, trackMat(new THREE.MeshBasicMaterial({ color: 0xff2b2b })));
    sirenRed.position.set(sp.spread, sp.y + 0.03, sp.z);
    sirenBlue = new THREE.Mesh(sGeo, trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 })));
    sirenBlue.position.set(-sp.spread, sp.y + 0.03, sp.z);
    rig.add(sirenRed, sirenBlue);

    if (glowTex) {
      sirenRedGlow = new THREE.Sprite(trackMat(new THREE.SpriteMaterial({ map: glowTex, color: 0xff3b30, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })));
      sirenRedGlow.position.copy(sirenRed.position);
      sirenRedGlow.scale.setScalar(2.2);
      sirenBlueGlow = new THREE.Sprite(trackMat(new THREE.SpriteMaterial({ map: glowTex, color: 0x38bdf8, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })));
      sirenBlueGlow.position.copy(sirenBlue.position);
      sirenBlueGlow.scale.setScalar(2.2);
      rig.add(sirenRedGlow, sirenBlueGlow);
    }
  }

  boatWrapper.add(rig);

  return {
    update(lightsOn, time) {
      cone.visible = lightsOn;
      coneMat.opacity = lightsOn ? 0.26 : 0.0;
      const navOp = lightsOn ? 0.82 : 0.16;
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
