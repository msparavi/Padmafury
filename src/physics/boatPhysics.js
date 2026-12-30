import { evaluateRiverWave } from '../world/water.js';

/**
 * 5-Point Archimedes Buoyancy & Vessel-Specific Hydrodynamic Boat Controller.
 * Explicit basis (+Z = Bow, +X = Port/Left, -X = Starboard/Right).
 * Delivers distinct handling per vessel class, progressive non-twitchy steering,
 * optional stability/apex assist, stuck detection, and near-miss bonuses!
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
    this.yaw = Math.atan2(startF.tx, startF.tz);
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
    this.suggestRecover = false;
    this.stuckTimer = 0;
    this.nearMissCooldown = 0;
    this.riverT = this.river.landmarks.startT + 0.008;
    this.cachedQuery = this.river.query(this.x, this.z);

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

  recoverToChannel() {
    const q = this.river.query(this.x, this.z);
    this.x = q.centerX;
    this.z = q.centerZ;
    this.y = 0.45;
    this.vx = q.tx * 7;
    this.vy = 0;
    this.vz = q.tz * 7;
    this.yaw = Math.atan2(q.tx, q.tz);
    this.angVel = 0;
    this.pitch = 0;
    this.roll = 0;
    this.steerState = 0;
    this.airborne = false;
    this.onRamp = false;
    this.stuckTimer = 0;
    this.suggestRecover = false;
    this.rampCooldown = 0.6;
    this.hitCooldown = 0.9;
    this.cachedQuery = this.river.query(this.x, this.z);
  }

  step(dt, input, time, weather, trafficList, mode, callbacks = {}, settingsVals = null) {
    if (!this.boat) return;
    if (!Number.isFinite(this.x) || !Number.isFinite(this.y) || !Number.isFinite(this.z)) {
      this.recoverToChannel();
      return;
    }

    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const b = this.boat;
    const ws = weather.waveScale;
    const infiniteMode = mode === 'cruise';
    const steerSens = settingsVals?.steerSensitivity ?? 1.0;
    const assistOn = settingsVals?.handlingAssist !== false;

    if (this.hitCooldown > 0) this.hitCooldown -= safeDt;
    if (this.rampCooldown > 0) this.rampCooldown -= safeDt;
    if (this.nearMissCooldown > 0) this.nearMissCooldown -= safeDt;
    this.screenShake = Math.max(0, this.screenShake - safeDt * 2.8);
    this.damageFlash = Math.max(0, this.damageFlash - safeDt * 2.4);

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const portX = Math.cos(this.yaw);
    const portZ = -Math.sin(this.yaw);

    const q = this.river.query(this.x, this.z);
    this.cachedQuery = q;
    this.riverT = q.t;
    this.inRapids = q.rapids > 0.48;

    const alignment = fwdX * q.tx + fwdZ * q.tz;
    this.wrongWay = mode !== 'cruise' && alignment < -0.55 && Math.abs(this.speed) > 3.5;

    // --- Progressive Smooth Helm & Throttle Filtering ---
    const rawThrottle = THREE_CLAMP(input.throttle, -1, 1);
    const rawSteerIn = THREE_CLAMP(input.steer, -1, 1);
    // Non-linear precision curve so micro-corrections feel velvety smooth!
    const shapedSteer = input.analogSteer
      ? Math.sign(rawSteerIn) * (0.45 * Math.abs(rawSteerIn) + 0.55 * rawSteerIn * rawSteerIn)
      : rawSteerIn;
    const targetSteer = THREE_CLAMP(shapedSteer * steerSens, -1.25, 1.25);

    this.throttleState += (rawThrottle - this.throttleState) * Math.min(1, safeDt * 8.5);

    const baseResp = (b.steerResponse || 11.5) * (input.analogSteer ? 0.88 : 1.18);
    // Crisp immediate turn-in for classic Left/Right steering & fast auto-centering on release!
    const steerRate = Math.abs(targetSteer) < Math.abs(this.steerState) ? baseResp * 1.55 : baseResp;
    this.steerState += (targetSteer - this.steerState) * Math.min(1, safeDt * steerRate);

    const throttle = this.throttleState;
    const steer = this.steerState;

    const wantsBoost = input.boost && this.boost > 2 && rawThrottle > -0.1;
    this.boosting = wantsBoost && (infiniteMode || this.fuel > 0);
    if (this.boosting) {
      this.boost = Math.max(0, this.boost - safeDt * (infiniteMode ? 10 : 24));
    } else {
      this.boost = Math.min(100, this.boost + safeDt * 15.0);
    }

    const hasFuel = infiniteMode || this.fuel > 0;
    if (!infiniteMode) {
      const burn = (0.24 + Math.abs(throttle) * 1.08 + (this.boosting ? 1.1 : 0)) * b.fuelBurn;
      this.fuel = Math.max(0, this.fuel - burn * safeDt);
    }

    let vFwd = this.vx * fwdX + this.vz * fwdZ;
    let vPort = this.vx * portX + this.vz * portZ;

    // Propulsion thrust with per-vessel rough-water wave resistance
    if (!this.airborne && hasFuel) {
      const chopPenalty = 1.0 - (b.roughWaterDrag ?? 0.06) * q.rapids * (ws - 0.7);
      const boostMul = this.boosting ? b.boostPower : 1.0;
      const effMax = b.maxSpeed * boostMul * Math.max(0.84, chopPenalty);
      const thrust = throttle >= 0 ? b.accel * throttle * boostMul : b.accel * 0.80 * throttle;
      vFwd += thrust * safeDt;
      if (vFwd > effMax) vFwd += (effMax - vFwd) * Math.min(1, safeDt * 4.0);
      if (vFwd < -b.reverseSpeed) vFwd = -b.reverseSpeed;
    }

    // Hydrodynamic drag & distinct chine lateral grip
    const waterFactor = this.airborne ? 0.12 : 1.0;
    const cornerScrub = (1.0 - (b.highSpeedTurnKeep ?? 0.88)) * Math.abs(steer) * 0.55;
    const fwdDrag = (Math.abs(rawThrottle) > 0.05 ? 0.45 : 1.32) + cornerScrub;
    vFwd *= Math.exp(-fwdDrag * waterFactor * safeDt);

    const dynGrip = b.lateralGrip * (this.boosting ? 0.88 : 1.0) * (assistOn ? 1.08 : 0.92);
    vPort *= Math.exp(-dynGrip * waterFactor * safeDt);

    // Speed-sensitive steering curve: nimble low-speed pivot, composed high-speed stability!
    const lowPivot = b.lowSpeedPivot ?? 0.28;
    const speedNorm = Math.min(1.0, Math.abs(vFwd) / 13.0);
    const highSpeedTaper = 1.0 - Math.max(0, (Math.abs(vFwd) - 36) / 62) * 0.16;
    const speedFactor = (lowPivot + (1.0 - lowPivot) * speedNorm) * highSpeedTaper;
    const dirSign = vFwd < -2.0 ? -1 : 1;

    let targetAngVel = steer * b.turnRate * speedFactor * dirSign * (this.airborne ? 0.28 : 1.0);

    // Gentle channel flow stability assist when player is cruising straight in rough rapids
    if (assistOn && Math.abs(rawSteerIn) < 0.04 && vFwd > 8 && alignment > 0.35 && !this.airborne) {
      const flowCross = fwdX * q.tz - fwdZ * q.tx;
      targetAngVel += flowCross * 0.42;
    }

    const yawDamp = (assistOn ? 11.4 : 9.2) * (input.analogSteer ? 0.9 : 1.12);
    this.angVel += (targetAngVel - this.angVel) * Math.min(1, safeDt * yawDamp);
    this.yaw += this.angVel * safeDt;

    const nfX = Math.sin(this.yaw);
    const nfZ = Math.cos(this.yaw);
    const npX = Math.cos(this.yaw);
    const npZ = -Math.sin(this.yaw);

    this.vx = nfX * vFwd + npX * vPort;
    this.vz = nfZ * vFwd + npZ * vPort;

    // River current drift
    if (!this.airborne) {
      const cMul = weather.currentBoost * 0.55;
      this.vx += q.currentX * cMul * safeDt * 0.85;
      this.vz += q.currentZ * cMul * safeDt * 0.85;
    }

    // Whirlpool vortex pull (respects armored patrol / shallow sampan resistance!)
    this.inWhirlpool = false;
    const whirlScale = 1.0 - (b.whirlpoolResist ?? 0.0);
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
        const pullForce = (this.boosting ? 2.8 : 10.5) * norm * w.strength * whirlScale;
        this.vx += (rx * pullForce * 0.38 + tx * pullForce * 1.05) * safeDt;
        this.vz += (rz * pullForce * 0.38 + tz * pullForce * 1.05) * safeDt;
        this.angVel += w.spinDir * norm * 0.92 * whirlScale * safeDt;
      }
    }

    this.x += this.vx * safeDt;
    this.z += this.vz * safeDt;

    // --- 5-Point Archimedes Buoyancy & Jump Ramp Launch ---
    const halfL = b.length * 0.42;
    const halfW = Math.max(0.85, (b.beam || b.wakeWidth * 0.7) * 0.76);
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
        this.vy = launchVy * 1.12;
        this.airborne = true;
        this.rampCooldown = 0.75;
        if (!wasAirborne) this.airTimeCurrent = 0;
      } else {
        this.vy = launchVy * 0.72;
        this.airborne = false;
      }
    } else if (this.y > avgWaveY + 0.36 || this.vy > 1.3) {
      this.vy -= 21.0 * safeDt;
      this.y += this.vy * safeDt;
      this.airborne = this.y > avgWaveY + 0.52;
      if (this.airborne) this.airTimeCurrent += safeDt;
    } else {
      const submerge = avgWaveY - this.y;
      const buoyAcc = submerge * 31.0 - this.vy * 7.2;
      this.vy += buoyAcc * safeDt;
      this.y += this.vy * safeDt;
      this.airborne = false;
    }

    if (this.y < avgWaveY - 1.1) {
      this.y = avgWaveY - 1.1;
      this.vy = Math.max(0, this.vy);
    }

    if (wasAirborne && !this.airborne) {
      const impact = Math.abs(this.vy);
      if (this.airTimeCurrent > 0.32 && callbacks.onSplash) {
        callbacks.onSplash(this.x, this.z, this.airTimeCurrent, impact);
        this.airTimeTotal += this.airTimeCurrent;
      }
      this.screenShake = Math.min(0.8, this.screenShake + impact * 0.034);
      this.airTimeCurrent = 0;
    }

    // Per-vessel pitch & banking personality!
    const stabScale = 1.16 - b.stability * 0.48;
    const wavePitch = Math.atan2(wStern - wBow, halfL * 2) * stabScale * (b.pitchFactor ?? 1.0);
    const waveRoll = Math.atan2(wPort - wStbd, halfW * 2) * stabScale;

    const planingLift = this.onRamp
      ? -0.25
      : -Math.min(0.16, Math.max(-0.04, (vFwd / b.maxSpeed) * 0.11 * (b.pitchFactor ?? 1.0) + (this.boosting ? 0.045 : 0)));
    const bankFac = b.bankFactor ?? 0.20;
    const carveRoll = -this.angVel * Math.min(1.0, Math.abs(vFwd) / 18.0) * bankFac;
    const airPitch = this.airborne ? THREE_CLAMP(-this.vy * 0.024, -0.34, 0.34) : 0;

    const targetPitch = this.airborne ? airPitch : wavePitch + planingLift;
    const targetRoll = this.airborne ? carveRoll * 0.4 : waveRoll + carveRoll;

    this.pitch += (targetPitch - this.pitch) * Math.min(1, safeDt * 8.5);
    this.roll += (targetRoll - this.roll) * Math.min(1, safeDt * 8.8);

    // --- Forgiving Sliding Collisions & Near-Miss Detection ---
    const qAfter = this.river.query(this.x, this.z);
    this.cachedQuery = qAfter;
    const maxLat = qAfter.halfWidth - b.collisionRadius * 0.9;
    if (Math.abs(qAfter.signedDist) > maxLat) {
      const sign = Math.sign(qAfter.signedDist);
      const pen = Math.abs(qAfter.signedDist) - maxLat;
      this.x -= qAfter.rx * sign * pen;
      this.z -= qAfter.rz * sign * pen;
      const intoBank = (this.vx * qAfter.rx + this.vz * qAfter.rz) * sign;
      if (intoBank > 0) {
        this.vx -= qAfter.rx * sign * intoBank * 1.2;
        this.vz -= qAfter.rz * sign * intoBank * 1.2;
        this.vx *= 0.93;
        this.vz *= 0.93;
        // Gently guide nose parallel to bank on grazing contact so player never gets pinned!
        if (assistOn) {
          this.angVel -= sign * 0.65 * safeDt * Math.min(1, intoBank * 0.2);
        }
        if (intoBank > 10.0) {
          this._applyImpact((intoBank - 6.0) * 0.62, infiniteMode, callbacks);
        } else if (intoBank > 3.5 && callbacks.onBump) {
          callbacks.onBump(this.x, this.z);
        }
      }
    }

    if (qAfter.t < 0.014) {
      this.z = Math.min(this.z, this.startMaxZ);
      if (this.vz > 0) this.vz *= -0.25;
    } else if (qAfter.t > 0.976) {
      this.z = Math.max(this.z, this.endMinZ);
      if (this.vz < 0) this.vz *= -0.25;
    }

    const speedMag = Math.hypot(this.vx, this.vz);
    let hitSomething = false;

    for (const rock of this.river.boulders) {
      const dx = this.x - rock.x;
      const dz = this.z - rock.z;
      const minD = rock.radius * 0.85 + b.collisionRadius;
      const dist = Math.hypot(dx, dz);
      if (dist < minD && dist > 0.001 && this.y < 2.8) {
        hitSomething = true;
        const nx = dx / dist;
        const nz = dz / dist;
        const pen = minD - dist;
        this.x += nx * pen;
        this.z += nz * pen;
        const relVn = this.vx * nx + this.vz * nz;
        if (relVn < 0) {
          this.vx -= nx * relVn * 1.24;
          this.vz -= nz * relVn * 1.24;
          this.vx *= 0.91;
          this.vz *= 0.91;
          const hitSpeed = Math.abs(relVn);
          if (hitSpeed > 8.2) {
            this._applyImpact((hitSpeed - 4.5) * 0.70, infiniteMode, callbacks);
          } else if (hitSpeed > 2.5 && callbacks.onBump) {
            callbacks.onBump(this.x, this.z);
          }
        }
      } else if (
        !hitSomething &&
        this.nearMissCooldown <= 0 &&
        speedMag > 20 &&
        dist < minD + 3.4
      ) {
        this.nearMissCooldown = 2.4;
        callbacks.onNearMiss?.('rock');
      }
    }

    this.nearFerry = false;
    for (const tr of trafficList) {
      const dx = this.x - tr.x;
      const dz = this.z - tr.z;
      const dist = Math.hypot(dx, dz);
      if ((tr.kind === 'ferry' || tr.kind === 'tugboat' || tr.kind === 'launch' || tr.kind === 'bulkhead') && dist < 50) {
        this.nearFerry = true;
      }
      const minD = tr.radius * 0.88 + b.collisionRadius;
      if (dist < minD && dist > 0.001 && this.y < 3.6) {
        hitSomething = true;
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
          if (hitSpeed > 7.2) {
            this._applyImpact((hitSpeed - 3.0) * 0.65, infiniteMode, callbacks);
          } else if (hitSpeed > 2.0 && callbacks.onBump) {
            callbacks.onBump(this.x, this.z);
          }
        }
      } else if (
        !hitSomething &&
        this.nearMissCooldown <= 0 &&
        speedMag > 19 &&
        dist < minD + 4.2
      ) {
        this.nearMissCooldown = 2.4;
        callbacks.onNearMiss?.('vessel');
      }
    }

    this.speed = vFwd;
    this.lateralSpeed = vPort;
    const finalSpeedMag = Math.hypot(this.vx, this.vz);
    if (finalSpeedMag > this.topSpeed) this.topSpeed = finalSpeedMag;

    // Smart stuck / wrong-way recovery suggestion for player UX
    if ((Math.abs(rawThrottle) > 0.2 && finalSpeedMag < 2.0) || this.wrongWay) {
      this.stuckTimer += safeDt;
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - safeDt * 2.0);
    }
    this.suggestRecover = this.stuckTimer > 2.2;
  }

  _applyImpact(severity, infiniteMode, callbacks) {
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.85;
    // Armored patrol boat absorbs 30% extra impact energy
    const armorScale = this.boat?.id === 'patrol' ? 0.70 : 1.0;
    const dmg = Math.min(16, Math.max(2.2, severity * 0.74 * armorScale));
    if (!infiniteMode) {
      this.hull = Math.max(0, this.hull - dmg);
    }
    this.screenShake = Math.min(0.82, this.screenShake + Math.min(0.52, dmg * 0.03));
    this.damageFlash = Math.min(0.9, 0.34 + dmg * 0.035);
    if (callbacks.onImpact) callbacks.onImpact(this.x, this.z, dmg);
  }
}

function THREE_CLAMP(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
