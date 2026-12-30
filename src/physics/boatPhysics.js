import { START_Z } from '../world/riverSpline.js';
import { evaluateRiverWave } from '../world/water.js';

/**
 * 5-Point Archimedes Buoyancy, Eye-Comfort Progressive Hydrodynamic Steering,
 * and Sub-Stepped Exact OBB/Circle Solid Collision Solver.
 * Explicit basis (+Z = Bow, +X = Port/Left, -X = Starboard/Right).
 * Prevents clipping/ghosting through launches, bulkheads, ferries, sandbar chars,
 * dredgers, channel towers, gate buoys, river ghats, dock piers, and bridge pillars!
 */
export class BoatPhysics {
  constructor(river) {
    this.river = river;
    this.reset(null);
  }

  reset(boatDef) {
    if (boatDef) this.boat = boatDef;
    const startZ = this.river.landmarks?.startZ ?? (START_Z - 95);
    const startF = this.river.getSampleAtZ(startZ);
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
    this.progressM = startF.progressM || 0;
    this.distanceTraveledM = 0;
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
    this.riverT = startF.t;
    this.cachedQuery = this.river.query(this.x, this.z);

    this.fuel = 100;
    this.hull = this.boat ? this.boat.maxHull : 120;
    this.maxHull = this.hull;
    this.boost = 100;
    this.boosting = false;
    this.throttleState = 0;
    this.steerState = 0;
    this.steerHoldTime = 0;
    this.lastSteerSign = 0;
    this.hitCooldown = 0;
    this.bumpCooldown = 0;
    this.screenShake = 0;
    this.damageFlash = 0;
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
    this.steerHoldTime = 0;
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

    const totalDt = Math.min(0.05, Math.max(0.001, dt));
    // Sub-step when dt > 20ms so fast boats NEVER tunnel through buoys, piers, or vessels!
    const subSteps = totalDt > 0.022 ? 2 : 1;
    const subDt = totalDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      this._stepSub(subDt, input, time, weather, trafficList, mode, callbacks, settingsVals);
    }
  }

  _stepSub(safeDt, input, time, weather, trafficList, mode, callbacks, settingsVals) {
    const b = this.boat;
    const ws = weather.waveScale;
    const infiniteMode = mode === 'cruise';
    const steerSens = settingsVals?.steerSensitivity ?? 1.0;
    const assistOn = settingsVals?.handlingAssist !== false;

    if (this.hitCooldown > 0) this.hitCooldown -= safeDt;
    if (this.bumpCooldown > 0) this.bumpCooldown -= safeDt;
    if (this.rampCooldown > 0) this.rampCooldown -= safeDt;
    if (this.nearMissCooldown > 0) this.nearMissCooldown -= safeDt;
    this.screenShake = Math.max(0, this.screenShake - safeDt * 3.0);
    this.damageFlash = Math.max(0, this.damageFlash - safeDt * 2.5);

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const portX = Math.cos(this.yaw);
    const portZ = -Math.sin(this.yaw);

    const q = this.river.query(this.x, this.z);
    this.cachedQuery = q;
    this.riverT = q.t;
    this.progressM = q.progressM;
    this.inRapids = q.rapids > 0.48;

    const alignment = fwdX * q.tx + fwdZ * q.tz;
    this.wrongWay = mode !== 'cruise' && alignment < -0.55 && Math.abs(this.speed) > 3.5;

    // --- Eye-Comfort Progressive Smooth Steering & Throttle Filtering ---
    const rawThrottle = THREE_CLAMP(input.throttle, -1, 1);
    const rawSteerIn = THREE_CLAMP(input.steer, -1, 1);

    let shapedSteer = 0;
    if (input.analogSteer) {
      // Silky non-linear precision curve for analog wheel
      shapedSteer = Math.sign(rawSteerIn) * (0.36 * Math.abs(rawSteerIn) + 0.64 * rawSteerIn * rawSteerIn);
      this.steerHoldTime = 0;
      this.lastSteerSign = Math.sign(rawSteerIn);
    } else if (Math.abs(rawSteerIn) > 0.05) {
      // Smooth S-ramp for Left/Right buttons & keyboard so micro-taps glide effortlessly
      // without jarring horizon jerks or eye dizziness!
      const sign = Math.sign(rawSteerIn);
      if (sign !== this.lastSteerSign) {
        this.steerHoldTime = 0;
        this.lastSteerSign = sign;
      }
      this.steerHoldTime = Math.min(0.45, this.steerHoldTime + safeDt);
      const u = THREE_CLAMP(this.steerHoldTime / 0.30, 0, 1);
      const smoothRamp = 0.44 + 0.56 * (u * u * (3 - 2 * u));
      shapedSteer = rawSteerIn * smoothRamp;
    } else {
      this.steerHoldTime = Math.max(0, this.steerHoldTime - safeDt * 3.5);
      if (this.steerHoldTime <= 0.01) this.lastSteerSign = 0;
    }

    const targetSteer = THREE_CLAMP(shapedSteer * steerSens, -1.15, 1.15);
    this.throttleState += (rawThrottle - this.throttleState) * Math.min(1, safeDt * 7.8);

    const baseResp = b.steerResponse || 6.4;
    // Silky progressive turn-in, calm self-centering on release
    const steerRate = Math.abs(targetSteer) < Math.abs(this.steerState) ? baseResp * 1.38 : baseResp;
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
      const burn = (0.20 + Math.abs(throttle) * 0.96 + (this.boosting ? 1.0 : 0)) * b.fuelBurn;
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
    const cornerScrub = (1.0 - (b.highSpeedTurnKeep ?? 0.88)) * Math.abs(steer) * 0.48;
    const fwdDrag = (Math.abs(rawThrottle) > 0.05 ? 0.45 : 1.32) + cornerScrub;
    vFwd *= Math.exp(-fwdDrag * waterFactor * safeDt);

    const dynGrip = b.lateralGrip * (this.boosting ? 0.90 : 1.0) * (assistOn ? 1.10 : 0.94);
    vPort *= Math.exp(-dynGrip * waterFactor * safeDt);

    // Calm, sweeping speed-sensitive turn curve (zero twitchy spin at high speed!)
    const lowPivot = b.lowSpeedPivot ?? 0.30;
    const speedNorm = Math.min(1.0, Math.abs(vFwd) / 14.0);
    const highSpeedTaper = 1.0 - Math.max(0, (Math.abs(vFwd) - 28) / 56) * 0.24;
    const speedFactor = (lowPivot + (1.0 - lowPivot) * speedNorm) * Math.max(0.68, highSpeedTaper);
    const dirSign = vFwd < -2.0 ? -1 : 1;

    let targetAngVel = steer * b.turnRate * speedFactor * dirSign * (this.airborne ? 0.26 : 1.0);

    // Gentle river channel flow stability assist when cruising straight
    if (assistOn && Math.abs(rawSteerIn) < 0.04 && vFwd > 8 && alignment > 0.35 && !this.airborne) {
      const flowCross = fwdX * q.tz - fwdZ * q.tx;
      targetAngVel += flowCross * 0.45;
    }

    // Smooth angular velocity damping -> velvety turning with zero dizzying snap!
    const yawDamp = assistOn ? 6.4 : 5.4;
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
      const cMul = weather.currentBoost * 0.52;
      this.vx += q.currentX * cMul * safeDt * 0.85;
      this.vz += q.currentZ * cMul * safeDt * 0.85;
    }

    // Whirlpool vortex pull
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
        const pullForce = (this.boosting ? 2.8 : 10.2) * norm * w.strength * whirlScale;
        this.vx += (rx * pullForce * 0.38 + tx * pullForce * 1.02) * safeDt;
        this.vz += (rz * pullForce * 0.38 + tz * pullForce * 1.02) * safeDt;
        this.angVel += w.spinDir * norm * 0.72 * whirlScale * safeDt;
      }
    }

    const prevX = this.x;
    const prevZ = this.z;
    this.x += this.vx * safeDt;
    this.z += this.vz * safeDt;
    this.distanceTraveledM += Math.hypot(this.x - prevX, this.z - prevZ);

    // --- 5-Point Archimedes Buoyancy & Jump Ramp Launch / Solid Side Deflection ---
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

    if (rampHit) {
      const rampAlign = nfX * rampHit.ramp.tx + nfZ * rampHit.ramp.tz;
      const canClimb = rampAlign > 0.30 && vFwd > 4.0 && (this.y >= rampHit.height - 0.95 || rampHit.u < 0.38);
      if (canClimb && this.y <= rampHit.height + 1.15) {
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
      } else if (this.y < rampHit.height - 0.35) {
        // Solid pontoon collision when hitting a jump ramp from behind or sideways!
        this._resolveOBB(
          rampHit.ramp.x,
          rampHit.ramp.z,
          rampHit.ramp.yaw,
          rampHit.ramp.width * 0.5,
          rampHit.ramp.length * 0.5,
          0,
          0,
          b.collisionRadius,
          'ramp',
          nfX,
          nfZ,
          infiniteMode,
          callbacks
        );
      }
    }

    if (!this.onRamp) {
      if (this.y > avgWaveY + 0.36 || this.vy > 1.3) {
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
      this.screenShake = Math.min(0.65, this.screenShake + impact * 0.026);
      this.airTimeCurrent = 0;
    }

    // Per-vessel gentle pitch & banking personality (smooth & comfortable on eyes!)
    const stabScale = 1.12 - b.stability * 0.48;
    const wavePitch = Math.atan2(wStern - wBow, halfL * 2) * stabScale * (b.pitchFactor ?? 1.0);
    const waveRoll = Math.atan2(wPort - wStbd, halfW * 2) * stabScale;

    const planingLift = this.onRamp
      ? -0.22
      : -Math.min(0.14, Math.max(-0.03, (vFwd / b.maxSpeed) * 0.095 * (b.pitchFactor ?? 1.0) + (this.boosting ? 0.035 : 0)));
    const bankFac = b.bankFactor ?? 0.14;
    const carveRoll = THREE_CLAMP(-this.angVel * Math.min(1.0, Math.abs(vFwd) / 18.0) * bankFac, -0.26, 0.26);
    const airPitch = this.airborne ? THREE_CLAMP(-this.vy * 0.022, -0.32, 0.32) : 0;

    const targetPitch = this.airborne ? airPitch : wavePitch + planingLift;
    const targetRoll = this.airborne ? carveRoll * 0.35 : waveRoll + carveRoll;

    this.pitch += (targetPitch - this.pitch) * Math.min(1, safeDt * 7.2);
    this.roll += (targetRoll - this.roll) * Math.min(1, safeDt * 6.8);

    // --- Riverbank Solid Containment ---
    const qAfter = this.river.query(this.x, this.z);
    const maxLat = qAfter.halfWidth - b.collisionRadius * 1.1;
    if (Math.abs(qAfter.signedDist) > maxLat) {
      const sign = Math.sign(qAfter.signedDist);
      const pen = Math.abs(qAfter.signedDist) - maxLat;
      this.x -= qAfter.rx * sign * pen;
      this.z -= qAfter.rz * sign * pen;
      const intoBank = (this.vx * qAfter.rx + this.vz * qAfter.rz) * sign;
      if (intoBank > 0) {
        this.vx -= qAfter.rx * sign * intoBank * 1.25;
        this.vz -= qAfter.rz * sign * intoBank * 1.25;
        this.vx *= 0.88;
        this.vz *= 0.88;
        if (assistOn) {
          this.angVel -= sign * 0.45 * safeDt * Math.min(1, intoBank * 0.18);
        }
        if (intoBank > 5.8) {
          this._applyImpact(intoBank * 0.85, 'bank', infiniteMode, callbacks);
        } else if (intoBank > 2.2) {
          this._notifyBump('bank', callbacks);
        }
      }
    }

    // South marina boundary (always active) & North course boundary (ONLY in finite Race mode!)
    const startMaxZ = START_Z - 26;
    if (this.z > startMaxZ) {
      this.z = startMaxZ;
      if (this.vz > 0) this.vz *= -0.25;
    }
    if (!this.river.infinite) {
      const endMinZ = START_Z - this.river.courseLength + 36;
      if (this.z < endMinZ) {
        this.z = endMinZ;
        if (this.vz < 0) this.vz *= -0.25;
      }
    }

    const speedMag = Math.hypot(this.vx, this.vz);
    let hitSomething = false;

    // --- 1. ALL Static River Element Solid Collisions (Sandbars, Dredgers, Towers, Buoys, Ghats, Piers, Bridge Pillars, Anchored Boats) ---
    for (const col of this.river.colliders) {
      if (Math.abs(this.z - col.z) > 48) continue; // fast broad-phase reject
      if (this.y > (col.height ?? 4.0)) continue;

      if (col.shape === 'obb') {
        const res = this._resolveOBB(
          col.x,
          col.z,
          col.yaw,
          col.halfW,
          col.halfL,
          0,
          0,
          b.collisionRadius,
          col.kind,
          nfX,
          nfZ,
          infiniteMode,
          callbacks
        );
        if (res.hit) {
          hitSomething = true;
        } else if (
          !hitSomething &&
          this.nearMissCooldown <= 0 &&
          speedMag > 19 &&
          res.clearance < 3.4 &&
          col.kind !== 'gate_buoy'
        ) {
          this.nearMissCooldown = 2.4;
          callbacks.onNearMiss?.(col.kind);
        }
      } else {
        const res = this._resolveCircle(
          col.x,
          col.z,
          col.radius,
          0,
          0,
          b.collisionRadius,
          col.kind,
          nfX,
          nfZ,
          infiniteMode,
          callbacks
        );
        if (res.hit) {
          hitSomething = true;
        } else if (
          !hitSomething &&
          this.nearMissCooldown <= 0 &&
          speedMag > 19 &&
          res.clearance < 3.2 &&
          col.kind !== 'gate_buoy'
        ) {
          this.nearMissCooldown = 2.4;
          callbacks.onNearMiss?.(col.kind);
        }
      }
    }

    // --- 2. ALL Moving River Vessel Solid OBB Collisions (Launches, Bulkheads, Ferries, Tugboats, Noukas, Race Rivals!) ---
    this.nearFerry = false;
    for (const tr of trafficList) {
      const dx = this.x - tr.x;
      const dz = this.z - tr.z;
      if (Math.abs(dz) > 62) continue;
      const dist = Math.hypot(dx, dz);
      if ((tr.kind === 'ferry' || tr.kind === 'tugboat' || tr.kind === 'launch' || tr.kind === 'bulkhead') && dist < 52) {
        this.nearFerry = true;
      }
      if (this.y > (tr.deckHeight ?? 4.2)) continue;

      const halfL = tr.halfLength ?? (tr.radius || 3.0);
      const halfW = tr.halfWidth ?? (tr.radius || 2.0);
      const res = this._resolveOBB(
        tr.x,
        tr.z,
        tr.yaw || 0,
        halfW,
        halfL,
        tr.vx || 0,
        tr.vz || 0,
        b.collisionRadius,
        tr.kind || 'vessel',
        nfX,
        nfZ,
        infiniteMode,
        callbacks
      );
      if (res.hit) {
        hitSomething = true;
      } else if (!hitSomething && this.nearMissCooldown <= 0 && speedMag > 19 && res.clearance < 4.0) {
        this.nearMissCooldown = 2.4;
        callbacks.onNearMiss?.('vessel');
      }
    }

    this.speed = vFwd;
    this.lateralSpeed = vPort;
    const finalSpeedMag = Math.hypot(this.vx, this.vz);
    if (finalSpeedMag > this.topSpeed) this.topSpeed = finalSpeedMag;

    if ((Math.abs(rawThrottle) > 0.2 && finalSpeedMag < 2.0) || this.wrongWay) {
      this.stuckTimer += safeDt;
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - safeDt * 2.0);
    }
    this.suggestRecover = this.stuckTimer > 2.2;
  }

  _resolveCircle(ox, oz, obsR, ovx, ovz, boatR, kind, fwdX, fwdZ, infiniteMode, callbacks) {
    const dx = this.x - ox;
    const dz = this.z - oz;
    const minD = obsR + boatR;
    const dist = Math.hypot(dx, dz);
    if (dist >= minD) {
      return { hit: false, clearance: dist - minD };
    }
    const nx = dist > 0.001 ? dx / dist : 1;
    const nz = dist > 0.001 ? dz / dist : 0;
    const pen = minD - dist;
    this._applyCollisionResponse(nx, nz, pen, ovx, ovz, kind, fwdX, fwdZ, infiniteMode, callbacks);
    return { hit: true, clearance: 0 };
  }

  _resolveOBB(ox, oz, yaw, halfW, halfL, ovx, ovz, boatR, kind, fwdX, fwdZ, infiniteMode, callbacks) {
    const dx = this.x - ox;
    const dz = this.z - oz;
    const sYaw = Math.sin(yaw);
    const cYaw = Math.cos(yaw);

    // Local coordinates aligned with Three.js rotation.y = yaw (+Z forward, +X side)
    const localZ = dx * sYaw + dz * cYaw;
    const localX = dx * cYaw - dz * sYaw;
    const clampedZ = THREE_CLAMP(localZ, -halfL, halfL);
    const clampedX = THREE_CLAMP(localX, -halfW, halfW);
    const diffX = localX - clampedX;
    const diffZ = localZ - clampedZ;
    const distSq = diffX * diffX + diffZ * diffZ;

    if (distSq >= boatR * boatR) {
      return { hit: false, clearance: Math.sqrt(distSq) - boatR };
    }

    let lnx = 0;
    let lnz = 0;
    let pen = 0;
    if (distSq > 1e-6) {
      const dist = Math.sqrt(distSq);
      lnx = diffX / dist;
      lnz = diffZ / dist;
      pen = boatR - dist;
    } else {
      // Boat center inside hull: push out along nearest edge immediately!
      const penX = halfW - Math.abs(localX);
      const penZ = halfL - Math.abs(localZ);
      if (penX < penZ) {
        lnx = localX >= 0 ? 1 : -1;
        lnz = 0;
        pen = penX + boatR;
      } else {
        lnx = 0;
        lnz = localZ >= 0 ? 1 : -1;
        pen = penZ + boatR;
      }
    }

    const nx = lnx * cYaw + lnz * sYaw;
    const nz = -lnx * sYaw + lnz * cYaw;
    this._applyCollisionResponse(nx, nz, pen, ovx, ovz, kind, fwdX, fwdZ, infiniteMode, callbacks);
    return { hit: true, clearance: 0 };
  }

  _applyCollisionResponse(nx, nz, pen, ovx, ovz, kind, fwdX, fwdZ, infiniteMode, callbacks) {
    // Strictly separate boat outside solid surface (zero clipping!)
    this.x += nx * (pen + 0.06);
    this.z += nz * (pen + 0.06);

    const rvx = this.vx - ovx;
    const rvz = this.vz - ovz;
    const relVn = rvx * nx + rvz * nz;

    if (relVn < 0) {
      const restitution = kind === 'sandbar' ? 0.22 : kind === 'gate_buoy' ? 0.45 : 0.36;
      const imp = -(1 + restitution) * relVn;
      this.vx += nx * imp;
      this.vz += nz * imp;

      // Realistic friction scrub on impact (sandbars grab harder; vessels deflect crisply!)
      const scrub = kind === 'sandbar' ? 0.78 : kind === 'bridge_pier' ? 0.80 : 0.87;
      this.vx *= scrub;
      this.vz *= scrub;

      // Gentle physical deflection yaw kick on glancing hits (capped so eyes never spin!)
      const hitSpeed = Math.abs(relVn);
      const glanceCross = fwdX * nz - fwdZ * nx;
      this.angVel = THREE_CLAMP(this.angVel + glanceCross * Math.min(0.55, hitSpeed * 0.025), -1.65, 1.65);

      if (hitSpeed > 4.2) {
        this._applyImpact(hitSpeed, kind, infiniteMode, callbacks);
      } else if (hitSpeed > 1.5) {
        this._notifyBump(kind, callbacks);
      }
    }
  }

  _notifyBump(kind, callbacks) {
    if (this.bumpCooldown > 0) return;
    this.bumpCooldown = 0.28;
    this.screenShake = Math.min(0.32, this.screenShake + 0.10);
    if (callbacks.onBump) callbacks.onBump(this.x, this.z, kind);
  }

  _applyImpact(hitSpeed, kind, infiniteMode, callbacks) {
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.52;
    const armorScale = this.boat?.id === 'patrol' ? 0.70 : 1.0;
    const kindMul =
      kind === 'bridge_pier' || kind === 'launch' || kind === 'bulkhead' || kind === 'ferry'
        ? 1.15
        : kind === 'gate_buoy' || kind === 'nouka'
        ? 0.65
        : 0.90;
    const dmg = Math.min(18, Math.max(2.5, (hitSpeed - 2.2) * 0.62 * armorScale * kindMul));
    if (!infiniteMode) {
      this.hull = Math.max(0, this.hull - dmg);
    }
    this.screenShake = Math.min(0.72, this.screenShake + Math.min(0.45, dmg * 0.032));
    this.damageFlash = Math.min(0.88, 0.34 + dmg * 0.035);
    if (callbacks.onImpact) callbacks.onImpact(this.x, this.z, dmg, kind);
  }
}

function THREE_CLAMP(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
