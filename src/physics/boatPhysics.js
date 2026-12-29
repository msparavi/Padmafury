import { evaluateRiverWave } from '../world/water.js';

/**
 * 4-Corner Archimedes Multi-Point Buoyancy & Hydrodynamic Boat Controller.
 * Samples exact GPU-matched wave heights at Bow, Stern, Port, and Starboard
 * corners while simulating river current, whirlpools, ramps, drift, fuel & hull.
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
    this.yaw = Math.atan2(startF.tx, startF.tz); // heading downriver
    this.angVel = 0;
    this.pitch = 0;
    this.roll = 0;
    this.speed = 0;        // signed forward speed (m/s)
    this.lateralSpeed = 0; // drift slip velocity
    this.topSpeed = 0;
    this.airborne = false;
    this.airTimeCurrent = 0;
    this.airTimeTotal = 0;
    this.onRamp = false;
    this.inWhirlpool = false;
    this.inRapids = false;
    this.nearFerry = false;
    this.wrongWay = false;
    this.riverT = this.river.landmarks.startT + 0.008;

    this.fuel = 100;
    this.hull = this.boat ? this.boat.maxHull : 100;
    this.maxHull = this.hull;
    this.boost = 100;
    this.boosting = false;
    this.throttleState = 0;
    this.steerState = 0;
    this.hitCooldown = 0;
    this.screenShake = 0;
  }

  step(dt, input, time, weather, trafficList, mode, callbacks = {}) {
    if (!this.boat) return;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const b = this.boat;
    const ws = weather.waveScale;
    const infiniteMode = mode === 'cruise';

    if (this.hitCooldown > 0) this.hitCooldown -= safeDt;
    this.screenShake = Math.max(0, this.screenShake - safeDt * 2.8);

    // Local forward (+Z in local boat frame) and right (+X)
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    // Query river frame & current
    const q = this.river.query(this.x, this.z);
    this.riverT = q.t;
    this.inRapids = q.rapids > 0.48;

    const alignment = fwdX * q.tx + fwdZ * q.tz;
    this.wrongWay = mode !== 'cruise' && alignment < -0.58 && Math.abs(this.speed) > 4;

    // Input filtering
    const throttle = Math.max(-1, Math.min(1, input.throttle));
    const steer = Math.max(-1, Math.min(1, input.steer)); // +1 left (CCW yaw), -1 right
    this.throttleState = throttle;
    this.steerState = steer;

    const wantsBoost = input.boost && this.boost > 2 && throttle > -0.1;
    this.boosting = wantsBoost && (infiniteMode || this.fuel > 0);
    if (this.boosting) {
      this.boost = Math.max(0, this.boost - safeDt * (infiniteMode ? 12 : 28));
    } else {
      this.boost = Math.min(100, this.boost + safeDt * 12.5);
    }

    // Fuel consumption
    const hasFuel = infiniteMode || this.fuel > 0;
    if (!infiniteMode) {
      const burn = (0.38 + Math.abs(throttle) * 1.45 + (this.boosting ? 1.5 : 0)) * b.fuelBurn;
      this.fuel = Math.max(0, this.fuel - burn * safeDt);
    }

    // Decompose velocity into local forward & lateral
    let vFwd = this.vx * fwdX + this.vz * fwdZ;
    let vLat = this.vx * rightX + this.vz * rightZ;

    // Propulsion thrust (only while in water / grazing surface!)
    if (!this.airborne && hasFuel) {
      const boostMul = this.boosting ? b.boostPower : 1.0;
      const effMax = b.maxSpeed * boostMul;
      const thrust = throttle >= 0 ? b.accel * throttle * boostMul : b.accel * 0.72 * throttle;
      vFwd += thrust * safeDt;
      if (vFwd > effMax) vFwd += (effMax - vFwd) * Math.min(1, safeDt * 3.5);
      if (vFwd < -b.reverseSpeed) vFwd = -b.reverseSpeed;
    }

    // Water drag & lateral keel resistance (smooth drifting carve!)
    const waterFactor = this.airborne ? 0.14 : 1.0;
    const fwdDrag = Math.abs(throttle) > 0.05 ? 0.55 : 1.45;
    vFwd *= Math.exp(-fwdDrag * waterFactor * safeDt);
    vLat *= Math.exp(-b.lateralGrip * waterFactor * safeDt);

    // Steering torque scales with speed (plus slight thruster pivot at rest)
    const speedFactor = Math.min(1.0, Math.abs(vFwd) / 14.0) * 0.78 + 0.22;
    const dirSign = vFwd < -2.0 ? -1 : 1;
    const targetAngVel = steer * b.turnRate * speedFactor * dirSign * (this.airborne ? 0.35 : 1.0);
    this.angVel += (targetAngVel - this.angVel) * Math.min(1, safeDt * 7.2);
    this.yaw += this.angVel * safeDt;

    // Recompose world velocity
    const nfX = Math.sin(this.yaw);
    const nfZ = Math.cos(this.yaw);
    const nrX = Math.cos(this.yaw);
    const nrZ = -Math.sin(this.yaw);

    this.vx = nfX * vFwd + nrX * vLat;
    this.vz = nfZ * vFwd + nrZ * vLat;

    // River current drift (stronger in Storm & Rapids!)
    if (!this.airborne) {
      const cMul = weather.currentBoost * 0.62;
      this.vx += q.currentX * cMul * safeDt * 0.9;
      this.vz += q.currentZ * cMul * safeDt * 0.9;
    }

    // Whirlpool vortex pull & spin!
    this.inWhirlpool = false;
    for (const w of this.river.whirlpools) {
      const dx = w.x - this.x;
      const dz = w.z - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist < w.radius && !this.airborne) {
        this.inWhirlpool = true;
        const norm = 1.0 - dist / w.radius;
        const invD = 1.0 / Math.max(0.5, dist);
        const rx = dx * invD;
        const rz = dz * invD;
        // Tangential swirl
        const tx = -rz * w.spinDir;
        const tz = rx * w.spinDir;
        const pullForce = (this.boosting ? 4.5 : 15.5) * norm * w.strength;
        this.vx += (rx * pullForce * 0.55 + tx * pullForce * 1.15) * safeDt;
        this.vz += (rz * pullForce * 0.55 + tz * pullForce * 1.15) * safeDt;
        this.angVel += w.spinDir * norm * 1.4 * safeDt;
      }
    }

    // Integrate horizontal motion
    this.x += this.vx * safeDt;
    this.z += this.vz * safeDt;

    // --- 4-Point Archimedes Buoyancy & Jump Ramp Solver ---
    const halfL = b.length * 0.42;
    const halfW = Math.max(1.2, b.wakeWidth * 0.55);
    const wCenter = evaluateRiverWave(this.x, this.z, time, q.rapids, ws);
    const wBow = evaluateRiverWave(this.x + nfX * halfL, this.z + nfZ * halfL, time, q.rapids, ws);
    const wStern = evaluateRiverWave(this.x - nfX * halfL, this.z - nfZ * halfL, time, q.rapids, ws);
    const wPort = evaluateRiverWave(this.x - nrX * halfW, this.z - nrZ * halfW, time, q.rapids, ws);
    const wStbd = evaluateRiverWave(this.x + nrX * halfW, this.z + nrZ * halfW, time, q.rapids, ws);

    const avgWaveY = (wCenter * 2 + wBow + wStern + wPort + wStbd) / 6;
    const rampHit = this.river.sampleRamp(this.x, this.z);
    const wasAirborne = this.airborne;
    this.onRamp = false;

    if (rampHit && this.y <= rampHit.height + 0.9 && vFwd > 5) {
      this.onRamp = true;
      this.y = rampHit.height + 0.1;
      // Launch velocity along ramp incline!
      const launchVy = Math.max(this.vy, vFwd * rampHit.slope * 1.38 + 2.8);
      this.vy = rampHit.u > 0.85 ? launchVy * 1.12 : launchVy * 0.85;
      this.airborne = rampHit.u > 0.88;
      if (this.airborne && !wasAirborne) {
        this.airTimeCurrent = 0;
      }
    } else {
      // Gravity & buoyancy spring-damper
      if (this.y > avgWaveY + 0.35 || this.vy > 1.2) {
        this.vy -= 21.5 * safeDt; // crisp arcade-realistic gravity
        this.y += this.vy * safeDt;
        this.airborne = this.y > avgWaveY + 0.55;
        if (this.airborne) this.airTimeCurrent += safeDt;
      } else {
        // Spring-damper Archimedes restoring force
        const submerge = avgWaveY - this.y;
        const buoyAcc = submerge * 28.0 - this.vy * 6.2;
        this.vy += buoyAcc * safeDt;
        this.y += this.vy * safeDt;
        this.airborne = false;
      }
    }

    // Splashdown event!
    if (wasAirborne && !this.airborne) {
      const impact = Math.abs(this.vy);
      if (this.airTimeCurrent > 0.35 && callbacks.onSplash) {
        callbacks.onSplash(this.x, this.z, this.airTimeCurrent, impact);
        this.airTimeTotal += this.airTimeCurrent;
      }
      this.screenShake = Math.min(1.0, this.screenShake + impact * 0.045);
      this.airTimeCurrent = 0;
    }

    // Compute natural wave pitch & roll + planing trim + carving bank!
    const wavePitch = Math.atan2(wStern - wBow, halfL * 2) * (1.2 - b.stability * 0.45);
    const waveRoll = Math.atan2(wPort - wStbd, halfW * 2) * (1.2 - b.stability * 0.45);

    const planingLift = this.onRamp ? -0.26 : -Math.min(0.16, Math.max(-0.04, (vFwd / b.maxSpeed) * 0.11 + (this.boosting ? 0.055 : 0)));
    const carveRoll = -this.angVel * Math.min(1.0, Math.abs(vFwd) / 22.0) * 0.16 * (1.25 - b.stability * 0.4);
    const airPitch = this.airborne ? -this.vy * 0.025 : 0;

    const targetPitch = this.airborne ? airPitch : wavePitch + planingLift;
    const targetRoll = this.airborne ? carveRoll * 0.4 : waveRoll + carveRoll;

    this.pitch += (targetPitch - this.pitch) * Math.min(1, safeDt * 7.5);
    this.roll += (targetRoll - this.roll) * Math.min(1, safeDt * 7.5);

    // --- Riverbank, Boulder & Traffic Collisions ---
    const qAfter = this.river.query(this.x, this.z);
    const maxLat = qAfter.halfWidth - b.collisionRadius * 0.85;
    if (Math.abs(qAfter.signedDist) > maxLat) {
      const sign = Math.sign(qAfter.signedDist);
      const pen = Math.abs(qAfter.signedDist) - maxLat;
      this.x -= qAfter.rx * sign * pen;
      this.z -= qAfter.rz * sign * pen;
      const intoBank = (this.vx * qAfter.rx + this.vz * qAfter.rz) * sign;
      if (intoBank > 0) {
        this.vx -= qAfter.rx * sign * intoBank * 1.45;
        this.vz -= qAfter.rz * sign * intoBank * 1.45;
        this.vx *= 0.82;
        this.vz *= 0.82;
        if (intoBank > 5.5) this._applyImpact(intoBank * 0.72, infiniteMode, callbacks);
      }
    }

    // Clamp river start & end outflow bounds gently
    if (qAfter.t < 0.015) {
      this.z = Math.min(this.z, 92);
      if (this.vz > 0) this.vz *= -0.35;
    } else if (qAfter.t > 0.975) {
      this.z = Math.max(this.z, -2140);
      if (this.vz < 0) this.vz *= -0.35;
    }

    // Boulder collisions
    for (const rock of this.river.boulders) {
      const dx = this.x - rock.x;
      const dz = this.z - rock.z;
      const minD = rock.radius + b.collisionRadius;
      const dist = Math.hypot(dx, dz);
      if (dist < minD && dist > 0.001 && this.y < 3.2) {
        const nx = dx / dist;
        const nz = dz / dist;
        const pen = minD - dist;
        this.x += nx * pen;
        this.z += nz * pen;
        const relVn = this.vx * nx + this.vz * nz;
        if (relVn < 0) {
          this.vx -= nx * relVn * 1.55;
          this.vz -= nz * relVn * 1.55;
          this._applyImpact(Math.abs(relVn) * 1.15, infiniteMode, callbacks);
        }
      }
    }

    // AI traffic & crossing ferry warning + collision
    this.nearFerry = false;
    for (const tr of trafficList) {
      const dx = this.x - tr.x;
      const dz = this.z - tr.z;
      const dist = Math.hypot(dx, dz);
      if ((tr.kind === 'ferry' || tr.kind === 'tugboat') && dist < 44) {
        this.nearFerry = true;
      }
      const minD = tr.radius + b.collisionRadius;
      if (dist < minD && dist > 0.001 && this.y < 3.8) {
        const nx = dx / dist;
        const nz = dz / dist;
        const pen = minD - dist;
        this.x += nx * pen;
        this.z += nz * pen;
        const relVn = this.vx * nx + this.vz * nz;
        if (relVn < 0) {
          this.vx -= nx * relVn * 1.5;
          this.vz -= nz * relVn * 1.5;
          this._applyImpact(Math.abs(relVn) * 0.95 + 4, infiniteMode, callbacks);
        }
      }
    }

    this.speed = vFwd;
    this.lateralSpeed = vLat;
    const speedMag = Math.hypot(this.vx, this.vz);
    if (speedMag > this.topSpeed) this.topSpeed = speedMag;
  }

  _applyImpact(severity, infiniteMode, callbacks) {
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.28;
    const dmg = Math.min(28, Math.max(3, severity * 0.95));
    if (!infiniteMode) {
      this.hull = Math.max(0, this.hull - dmg);
    }
    this.screenShake = Math.min(1.0, this.screenShake + Math.min(0.65, dmg * 0.035));
    if (callbacks.onImpact) callbacks.onImpact(this.x, this.z, dmg);
  }
}
