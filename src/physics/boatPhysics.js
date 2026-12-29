import { evaluateRiverWave } from '../world/water.js';

/**
 * 5-Point Archimedes Buoyancy & Smooth Hydrodynamic Boat Controller.
 * Explicit basis (+Z = Bow, +X = Port/Left, -X = Starboard/Right) matches Three.js
 * right-handed rotation so pitch, wave roll, and carving bank feel natural and accurate.
 */
export class BoatPhysics {
  constructor(river) {
    this.river = river;
    this.reset(null);
  }

  reset(boatDef) {
    if (boatDef) this.boat = boatDef;
    const startF = this.river.getSampleAt(this.river.landmarks.startT + 0.008);
    this.x = startF.x;
    this.z = startF.z;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = Math.atan2(startF.tx, startF.tz); // heading downriver (-Z)
    this.angVel = 0;
    this.pitch = 0;
    this.roll = 0;
    this.speed = 0;
    this.lateralSpeed = 0;
    this.topSpeed = 0;
    this.airborne = false;
    this.airTimeCurrent = 0;
    this.airTimeTotal = 0;
    this.onRamp = false;
    this.rampCooldown = 0;
    this.inWhirlpool = false;
    this.inRapids = false;
    this.nearFerry = false;
    this.wrongWay = false;
    this.riverT = this.river.landmarks.startT + 0.008;

    this.fuel = 100;
    this.hull = this.boat ? this.boat.maxHull : 120;
    this.maxHull = this.hull;
    this.boost = 100;
    this.boosting = false;
    this.throttleState = 0;
    this.steerState = 0;
    this.hitCooldown = 0;
    this.screenShake = 0;
    this.damageFlash = 0;

    const minF = this.river.getSampleAt(0.012);
    const maxF = this.river.getSampleAt(0.978);
    this.startMaxZ = minF.z;
    this.endMinZ = maxF.z;
  }

  /**
   * Gently restores boat to the center of the river channel facing downstream
   * if the player ever gets pinned or turned around.
   */
  recoverToChannel() {
    const q = this.river.query(this.x, this.z);
    this.x = q.centerX;
    this.z = q.centerZ;
    this.y = 0.6;
    this.vx = q.tx * 6;
    this.vy = 0;
    this.vz = q.tz * 6;
    this.yaw = Math.atan2(q.tx, q.tz);
    this.angVel = 0;
    this.pitch = 0;
    this.roll = 0;
    this.airborne = false;
    this.onRamp = false;
    this.rampCooldown = 0.6;
    this.hitCooldown = 0.8;
  }

  step(dt, input, time, weather, trafficList, mode, callbacks = {}) {
    if (!this.boat) return;
    // Guard against NaN/Infinity physics states (runtime crash protection)
    if (!Number.isFinite(this.x) || !Number.isFinite(this.y) || !Number.isFinite(this.z)) {
      this.recoverToChannel();
      return;
    }

    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const b = this.boat;
    const ws = weather.waveScale;
    const infiniteMode = mode === 'cruise';

    if (this.hitCooldown > 0) this.hitCooldown -= safeDt;
    if (this.rampCooldown > 0) this.rampCooldown -= safeDt;
    this.screenShake = Math.max(0, this.screenShake - safeDt * 2.6);
    this.damageFlash = Math.max(0, this.damageFlash - safeDt * 2.4);

    // Explicit right-handed local basis (+Z = bow, +X = port/left, -X = stbd/right)
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const portX = Math.cos(this.yaw);
    const portZ = -Math.sin(this.yaw);

    const q = this.river.query(this.x, this.z);
    this.riverT = q.t;
    this.inRapids = q.rapids > 0.48;

    const alignment = fwdX * q.tx + fwdZ * q.tz;
    this.wrongWay = mode !== 'cruise' && alignment < -0.58 && Math.abs(this.speed) > 4;

    // Smooth input filtering for weighty marine throttle & helm response
    const rawThrottle = Math.max(-1, Math.min(1, input.throttle));
    const rawSteer = Math.max(-1, Math.min(1, input.steer)); // +1 left (CCW), -1 right (CW)
    this.throttleState += (rawThrottle - this.throttleState) * Math.min(1, safeDt * 9.5);
    this.steerState += (rawSteer - this.steerState) * Math.min(1, safeDt * 11.0);

    const throttle = this.throttleState;
    const steer = this.steerState;

    const wantsBoost = input.boost && this.boost > 2 && rawThrottle > -0.1;
    this.boosting = wantsBoost && (infiniteMode || this.fuel > 0);
    if (this.boosting) {
      this.boost = Math.max(0, this.boost - safeDt * (infiniteMode ? 10 : 25));
    } else {
      this.boost = Math.min(100, this.boost + safeDt * 14.5);
    }

    // Balanced fuel burn
    const hasFuel = infiniteMode || this.fuel > 0;
    if (!infiniteMode) {
      const burn = (0.28 + Math.abs(throttle) * 1.15 + (this.boosting ? 1.15 : 0)) * b.fuelBurn;
      this.fuel = Math.max(0, this.fuel - burn * safeDt);
    }

    // Decompose horizontal velocity into forward (+Z) and port (+X) components
    let vFwd = this.vx * fwdX + this.vz * fwdZ;
    let vPort = this.vx * portX + this.vz * portZ;

    // Propulsion thrust (smooth planing acceleration curve)
    if (!this.airborne && hasFuel) {
      const boostMul = this.boosting ? b.boostPower : 1.0;
      const effMax = b.maxSpeed * boostMul;
      const thrust = throttle >= 0 ? b.accel * throttle * boostMul : b.accel * 0.78 * throttle;
      vFwd += thrust * safeDt;
      if (vFwd > effMax) vFwd += (effMax - vFwd) * Math.min(1, safeDt * 3.8);
      if (vFwd < -b.reverseSpeed) vFwd = -b.reverseSpeed;
    }

    // Hydrodynamic water drag & keel lateral grip (carveable drift!)
    const waterFactor = this.airborne ? 0.12 : 1.0;
    const fwdDrag = Math.abs(rawThrottle) > 0.05 ? 0.48 : 1.38;
    vFwd *= Math.exp(-fwdDrag * waterFactor * safeDt);
    // Slight slip at high speed for exhilarating chine carving
    const dynGrip = b.lateralGrip * (this.boosting ? 0.86 : 1.0);
    vPort *= Math.exp(-dynGrip * waterFactor * safeDt);

    // Steering authority scales naturally with hull speed + subtle bow-thruster pivot at low speed
    const speedFactor = Math.min(1.0, Math.abs(vFwd) / 12.5) * 0.74 + 0.26;
    const dirSign = vFwd < -2.0 ? -1 : 1;
    const targetAngVel = steer * b.turnRate * speedFactor * dirSign * (this.airborne ? 0.30 : 1.0);
    this.angVel += (targetAngVel - this.angVel) * Math.min(1, safeDt * 7.8);
    this.yaw += this.angVel * safeDt;

    const nfX = Math.sin(this.yaw);
    const nfZ = Math.cos(this.yaw);
    const npX = Math.cos(this.yaw);
    const npZ = -Math.sin(this.yaw);

    this.vx = nfX * vFwd + npX * vPort;
    this.vz = nfZ * vFwd + npZ * vPort;

    // River current drift (faster in mid-channel rapids & storms)
    if (!this.airborne) {
      const cMul = weather.currentBoost * 0.56;
      this.vx += q.currentX * cMul * safeDt * 0.85;
      this.vz += q.currentZ * cMul * safeDt * 0.85;
    }

    // Whirlpool vortex pull & swirl (exciting but cleanly escapable!)
    this.inWhirlpool = false;
    for (const w of this.river.whirlpools) {
      const dx = w.x - this.x;
      const dz = w.z - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist < w.radius && !this.airborne) {
        this.inWhirlpool = true;
        const norm = 1.0 - dist / w.radius;
        const invD = 1.0 / Math.max(0.8, dist);
        const rx = dx * invD;
        const rz = dz * invD;
        const tx = -rz * w.spinDir;
        const tz = rx * w.spinDir;
        const pullForce = (this.boosting ? 3.2 : 11.5) * norm * w.strength;
        this.vx += (rx * pullForce * 0.40 + tx * pullForce * 1.1) * safeDt;
        this.vz += (rz * pullForce * 0.40 + tz * pullForce * 1.1) * safeDt;
        this.angVel += w.spinDir * norm * 1.05 * safeDt;
      }
    }

    this.x += this.vx * safeDt;
    this.z += this.vz * safeDt;

    // --- 5-Point Archimedes Buoyancy & Jump Ramp State Machine ---
    const halfL = b.length * 0.42;
    const halfW = Math.max(1.0, (b.beam || b.wakeWidth * 0.7) * 0.78);
    const wCenter = evaluateRiverWave(this.x, this.z, time, q.rapids, ws);
    const wBow = evaluateRiverWave(this.x + nfX * halfL, this.z + nfZ * halfL, time, q.rapids, ws);
    const wStern = evaluateRiverWave(this.x - nfX * halfL, this.z - nfZ * halfL, time, q.rapids, ws);
    const wPort = evaluateRiverWave(this.x + npX * halfW, this.z + npZ * halfW, time, q.rapids, ws);
    const wStbd = evaluateRiverWave(this.x - npX * halfW, this.z - npZ * halfW, time, q.rapids, ws);

    const avgWaveY = (wCenter * 2 + wBow + wStern + wPort + wStbd) / 6;
    const rampHit = this.rampCooldown <= 0 ? this.river.sampleRamp(this.x, this.z) : null;
    const wasAirborne = this.airborne;
    this.onRamp = false;

    if (rampHit && this.y <= rampHit.height + 1.1 && vFwd > 5) {
      this.onRamp = true;
      this.y = rampHit.height + 0.12;
      const launchVy = Math.max(this.vy, vFwd * rampHit.slope * 1.32 + 3.2);
      if (rampHit.u >= 0.86) {
        // Clean single lip launch!
        this.vy = launchVy * 1.12;
        this.airborne = true;
        this.rampCooldown = 0.75; // prevent double-bouncing on ramp edge
        if (!wasAirborne) this.airTimeCurrent = 0;
      } else {
        this.vy = launchVy * 0.72;
        this.airborne = false;
      }
    } else {
      if (this.y > avgWaveY + 0.36 || this.vy > 1.3) {
        this.vy -= 21.0 * safeDt;
        this.y += this.vy * safeDt;
        this.airborne = this.y > avgWaveY + 0.52;
        if (this.airborne) this.airTimeCurrent += safeDt;
      } else {
        // Smooth critically damped Archimedes buoyancy spring
        const submerge = avgWaveY - this.y;
        const buoyAcc = submerge * 30.0 - this.vy * 6.8;
        this.vy += buoyAcc * safeDt;
        this.y += this.vy * safeDt;
        this.airborne = false;
      }
    }

    // Clamp extreme submersion so boat hull never sinks underground on huge lag spikes
    if (this.y < avgWaveY - 1.2) {
      this.y = avgWaveY - 1.2;
      this.vy = Math.max(0, this.vy);
    }

    // Splashdown event
    if (wasAirborne && !this.airborne) {
      const impact = Math.abs(this.vy);
      if (this.airTimeCurrent > 0.32 && callbacks.onSplash) {
        callbacks.onSplash(this.x, this.z, this.airTimeCurrent, impact);
        this.airTimeTotal += this.airTimeCurrent;
      }
      this.screenShake = Math.min(0.85, this.screenShake + impact * 0.036);
      this.airTimeCurrent = 0;
    }

    // Natural wave pitch & CORRECTED roll + planing trim + carving bank
    const stabScale = 1.18 - b.stability * 0.48;
    const wavePitch = Math.atan2(wStern - wBow, halfL * 2) * stabScale;
    const waveRoll = Math.atan2(wPort - wStbd, halfW * 2) * stabScale; // FIXED: +X port higher -> +roll!

    const planingLift = this.onRamp
      ? -0.25
      : -Math.min(0.15, Math.max(-0.04, (vFwd / b.maxSpeed) * 0.105 + (this.boosting ? 0.05 : 0)));
    const carveRoll = -this.angVel * Math.min(1.0, Math.abs(vFwd) / 20.0) * 0.165 * (1.22 - b.stability * 0.38);
    const airPitch = this.airborne ? THREE_CLAMP(-this.vy * 0.024, -0.35, 0.35) : 0;

    const targetPitch = this.airborne ? airPitch : wavePitch + planingLift;
    const targetRoll = this.airborne ? carveRoll * 0.35 : waveRoll + carveRoll;

    this.pitch += (targetPitch - this.pitch) * Math.min(1, safeDt * 7.8);
    this.roll += (targetRoll - this.roll) * Math.min(1, safeDt * 7.8);

    // --- Forgiving Sliding Collisions: Riverbanks, Boulders & AI Vessels ---
    const qAfter = this.river.query(this.x, this.z);
    const maxLat = qAfter.halfWidth - b.collisionRadius * 0.9;
    if (Math.abs(qAfter.signedDist) > maxLat) {
      const sign = Math.sign(qAfter.signedDist);
      const pen = Math.abs(qAfter.signedDist) - maxLat;
      this.x -= qAfter.rx * sign * pen;
      this.z -= qAfter.rz * sign * pen;
      const intoBank = (this.vx * qAfter.rx + this.vz * qAfter.rz) * sign;
      if (intoBank > 0) {
        // Gentle slide deflection (restitution ~0.22) instead of violent bounce-trap!
        this.vx -= qAfter.rx * sign * intoBank * 1.22;
        this.vz -= qAfter.rz * sign * intoBank * 1.22;
        this.vx *= 0.92;
        this.vz *= 0.92;
        if (intoBank > 9.5) {
          this._applyImpact((intoBank - 6.0) * 0.65, infiniteMode, callbacks);
        } else if (intoBank > 3.5 && callbacks.onBump) {
          callbacks.onBump(this.x, this.z);
        }
      }
    }

    // Gentle river start & end outflow bounds derived from spline
    if (qAfter.t < 0.014) {
      this.z = Math.min(this.z, this.startMaxZ);
      if (this.vz > 0) this.vz *= -0.25;
    } else if (qAfter.t > 0.976) {
      this.z = Math.max(this.z, this.endMinZ);
      if (this.vz < 0) this.vz *= -0.25;
    }

    // Boulder collisions (tight forgiving hitbox + glancing slide)
    for (const rock of this.river.boulders) {
      const dx = this.x - rock.x;
      const dz = this.z - rock.z;
      const minD = rock.radius * 0.86 + b.collisionRadius;
      const dist = Math.hypot(dx, dz);
      if (dist < minD && dist > 0.001 && this.y < 2.8) {
        const nx = dx / dist;
        const nz = dz / dist;
        const pen = minD - dist;
        this.x += nx * pen;
        this.z += nz * pen;
        const relVn = this.vx * nx + this.vz * nz;
        if (relVn < 0) {
          this.vx -= nx * relVn * 1.25;
          this.vz -= nz * relVn * 1.25;
          this.vx *= 0.90;
          this.vz *= 0.90;
          const hitSpeed = Math.abs(relVn);
          if (hitSpeed > 8.0) {
            this._applyImpact((hitSpeed - 4.5) * 0.72, infiniteMode, callbacks);
          } else if (hitSpeed > 2.5 && callbacks.onBump) {
            callbacks.onBump(this.x, this.z);
          }
        }
      }
    }

    // AI traffic & crossing ferry warning + forgiving collision
    this.nearFerry = false;
    for (const tr of trafficList) {
      const dx = this.x - tr.x;
      const dz = this.z - tr.z;
      const dist = Math.hypot(dx, dz);
      if ((tr.kind === 'ferry' || tr.kind === 'tugboat') && dist < 44) {
        this.nearFerry = true;
      }
      const minD = tr.radius * 0.88 + b.collisionRadius;
      if (dist < minD && dist > 0.001 && this.y < 3.6) {
        const nx = dx / dist;
        const nz = dz / dist;
        const pen = minD - dist;
        this.x += nx * pen;
        this.z += nz * pen;
        const relVn = this.vx * nx + this.vz * nz;
        if (relVn < 0) {
          this.vx -= nx * relVn * 1.22;
          this.vz -= nz * relVn * 1.22;
          const hitSpeed = Math.abs(relVn);
          if (hitSpeed > 7.0) {
            this._applyImpact((hitSpeed - 3.0) * 0.68, infiniteMode, callbacks);
          } else if (hitSpeed > 2.0 && callbacks.onBump) {
            callbacks.onBump(this.x, this.z);
          }
        }
      }
    }

    this.speed = vFwd;
    this.lateralSpeed = vPort;
    const speedMag = Math.hypot(this.vx, this.vz);
    if (speedMag > this.topSpeed) this.topSpeed = speedMag;
  }

  _applyImpact(severity, infiniteMode, callbacks) {
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.85; // prevent rapid multi-hit chain crashes!
    const dmg = Math.min(16, Math.max(2.5, severity * 0.75));
    if (!infiniteMode) {
      this.hull = Math.max(0, this.hull - dmg);
    }
    this.screenShake = Math.min(0.85, this.screenShake + Math.min(0.55, dmg * 0.032));
    this.damageFlash = Math.min(0.9, 0.35 + dmg * 0.035);
    if (callbacks.onImpact) callbacks.onImpact(this.x, this.z, dmg);
  }
}

function THREE_CLAMP(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
