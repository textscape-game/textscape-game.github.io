'use strict';
// The player: a small state machine (normal, climb, dash, dead) with pixel-step collision.
// update(dt, input, world) where input = { held: {...}, hit: {...} } and world provides
// room, fx (particles), settings, shake(amount, time), onDeath(player).
// (Objects also use world.secure(id) and world.checkpoint(object).)
(function () {
  const C = G.CFG.CELL;
  const P = G.CFG.P;
  const approach = G.approach;
  const overlap = G.Physics.overlap;   // (level.js, loaded before this file)

  class Player {
    constructor(x, y) {
      this.x = x; this.y = y; this.remX = 0; this.remY = 0;
      this.w = P.W; this.h = P.H;
      this.vx = 0; this.vy = 0; this.facing = 1;
      this.state = 'normal';
      this.onGround = false;
      this.jumpGrace = 0; this.jumpBuffer = 0; this.dashBuffer = 0;
      this.varJumpTimer = 0; this.varJumpSpeed = 0; this.autoJump = false;
      this.forceMoveX = 0; this.forceMoveTimer = 0;
      this.maxFall = P.MAX_FALL;
      this.wallSlideTimer = P.WALL_SLIDE_TIME;
      this.wallBoostTimer = 0; this.wallBoostDir = 0;
      this.wallTurnTimer = 0; this.wallTurnDir = 0;
      this.dashes = 1;
      this.dashCooldown = 0; this.dashRefillCooldown = 0;
      this.dashTimer = 0; this.dashDirX = 0; this.dashDirY = 0; this.trailTimer = 0; this.slide = false;
      this.stamina = P.STAMINA_MAX;
      this.sx = 1; this.sy = 1;
      this.lean = 0; this.plean = 0; // forward slant while moving (look only)
      this.countT = 0;               // look only: the counter shows above you while this runs (a dash, a grab jump)
      this.pushed = null;            // where your box reached into what you jumped off in this step (crumble blocks)
      this.sideDir = 0; this.sideAt = -1;               // the last side spring: its direction and when (this.t)
      this.liftX = 0; this.liftY = 0; this.liftT = 0;   // the speed of the moving platform you rode just now
      this.t = 0;
      this.px = x; this.py = y;     // position at the previous step, for smooth drawing
    }

    get cx() { return this.x + this.w / 2; }
    get cy() { return this.y + this.h / 2; }

    // Exact position including the sub-unit remainder (x/y are whole units for collision).
    get exactX() { return this.x + this.remX; }
    get exactY() { return this.y + this.remY; }
    // Remember where we were before this step; drawing blends between the two.
    savePrev() { this.px = this.exactX; this.py = this.exactY; this.plean = this.lean; }
    drawX(a) { return this.px + (this.exactX - this.px) * a; }
    drawY(a) { return this.py + (this.exactY - this.py) * a; }
    drawLean(a) { return this.plean + (this.lean - this.plean) * a; }

    // A press is kept for a short time (jump/dash buffer), and a dash pressed while the last
    // dash is still cooling down waits for it.
    bufferInput(inp) {
      if (inp.hit.jump) this.jumpBuffer = P.JUMP_BUFFER;
      if (inp.hit.dash) this.dashBuffer = P.DASH_BUFFER + Math.max(0, this.dashCooldown);
    }

    maxDashes(world) {
      const a = world.settings.airDashes;
      return a === 0 ? Infinity : a;
    }
    collideAt(room, x, y) { return G.Physics.solidRect(room, x, y, this.w, this.h); }
    groundAt(room, x, y) {
      return this.collideAt(room, x, y + 1) || G.Physics.oneWayAt(room, x, this.w, y + this.h);
    }
    wallJumpCheck(room, dir) { return this.collideAt(room, this.x + dir * P.WALL_JUMP_CHECK, this.y); }
    canDash() { return this.dashCooldown <= 0 && this.dashes > 0; }

    refillDash(world) {
      const m = this.maxDashes(world);
      if (m !== Infinity && this.dashes < m) { this.dashes = m; return true; }
      return false;
    }
    // Used by dash crystals: refills dash (and stamina). Returns false if nothing was needed.
    useRefill(world) {
      const m = this.maxDashes(world);
      const needDash = m !== Infinity && this.dashes < m;
      if (needDash || this.stamina < P.STAMINA_LOW) {
        this.dashes = m === Infinity ? 1 : m;
        this.stamina = P.STAMINA_MAX;
        return true;
      }
      return false;
    }

    // Dashes and grab jumps left (Infinity with an assist), for the counter. A grab jump needs some
    // stamina left (it may use up more than there is), so: every CLIMB_JUMP_COST started counts.
    dashesLeft(world) { return this.maxDashes(world) === Infinity ? Infinity : Math.max(0, this.dashes); }
    grabJumpsLeft(world) {
      if (world.settings.infStamina) return Infinity;
      return this.stamina > 0 ? Math.ceil(this.stamina / P.CLIMB_JUMP_COST - 1e-9) : 0;
    }

    // The @'s color: the primary color (Options), the secondary once the dash is used up, pink with
    // two dashes, and a red flash when stamina runs low (tired). Online, the others get baseColor
    // and tired, and flash it themselves.
    get tired() { return this.stamina < P.STAMINA_LOW; }
    baseColor(world) {
      const K = G.CFG.COLORS, S = G.Settings || G.DEFAULT_SETTINGS;   // colors picked in Options
      if (this.dashes <= 0) return S.dashColor || K.playerNoDash;
      if (this.dashes >= 2 && this.maxDashes(world) !== Infinity) return K.playerTwoDash;
      return S.color || K.player;
    }
    color(world) {
      if (this.tired && G.tiredFlash(this.t)) return G.CFG.COLORS.playerTired;
      return this.baseColor(world);
    }

    update(dt, inp, world) {
      if (this.state === 'dead') return;
      const room = world.room;
      this.t += dt;
      this.pushed = null;
      // moving platforms go first: they carry you, push you or squash you
      if (this.liftT > 0) this.liftT -= dt;
      if (room.movers && room.movers.length) {
        G.Physics.advance(room, dt, this, world);
        if (this.state === 'dead') return;
      }
      if (this.countT > 0) this.countT -= dt;
      if (this.maxDashes(world) === Infinity && this.dashes < 1) this.dashes = 1;

      this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
      this.dashBuffer = Math.max(0, this.dashBuffer - dt);
      this.bufferInput(inp);
      if (this.dashCooldown > 0) this.dashCooldown -= dt;
      if (this.dashRefillCooldown > 0) this.dashRefillCooldown -= dt;
      if (this.wallBoostTimer > 0) this.wallBoostTimer -= dt;
      if (this.wallTurnTimer > 0) this.wallTurnTimer -= dt;

      this.onGround = this.vy >= 0 && this.groundAt(room, this.x, this.y);
      if (this.onGround) {
        this.jumpGrace = P.COYOTE_TIME;
        this.wallSlideTimer = P.WALL_SLIDE_TIME;
        if (this.state !== 'climb') this.stamina = P.STAMINA_MAX;
        if (this.dashRefillCooldown <= 0) this.refillDash(world);
      } else if (this.jumpGrace > 0) {
        this.jumpGrace -= dt;
      }
      if (world.settings.infStamina) this.stamina = P.STAMINA_MAX;

      // Options > Hold jump to grab: in the air, holding jump holds grab too. Not while the press is
      // still waiting to be used (jumpBuffer), so a wall jump stays a wall jump, not a climb jump.
      // (a copy: the shared input stays as it is)
      if (world.settings.jumpGrab && inp.held.jump && !inp.held.grab && !this.onGround && this.jumpBuffer <= 0) {
        inp = { held: Object.assign({}, inp.held, { grab: true }), hit: inp.hit };
      }

      const aimX = (inp.held.right ? 1 : 0) - (inp.held.left ? 1 : 0);
      const aimY = (inp.held.down ? 1 : 0) - (inp.held.up ? 1 : 0);
      let mx = aimX;
      if (this.forceMoveTimer > 0) { this.forceMoveTimer -= dt; mx = this.forceMoveX; }

      if (this.state === 'normal') this.state = this.updateNormal(dt, mx, aimX, aimY, inp, world);
      else if (this.state === 'climb') this.state = this.updateClimb(dt, mx, aimX, aimY, inp, world);
      else if (this.state === 'dash') this.state = this.updateDash(dt, inp, world);

      this.moveX(this.vx * dt, room);
      this.moveY(this.vy * dt, room, world);
      if (room.waits && room.waits.length) G.Physics.settle(room, this);
      this.checkSpikes(room, world);

      this.sx = approach(this.sx, 1, 2.4 * dt);
      this.sy = approach(this.sy, 1, 2.4 * dt);

      // slant toward the direction of travel (running or in the air); upright while dashing
      // or hanging on a wall. Follows the real speed, so mashing left/right rocks it back and forth.
      const leanTo = this.state === 'normal' ? G.clamp(this.vx / P.MAX_RUN, -1, 1) * P.LEAN_MAX : 0;
      this.lean += (leanTo - this.lean) * Math.min(1, P.LEAN_RATE * dt);
      if (Math.abs(this.lean - leanTo) < 0.002) this.lean = leanTo;
    }

    // ---------------- normal ----------------
    updateNormal(dt, mx, aimX, aimY, inp, world) {
      const room = world.room;
      if (mx !== 0) this.facing = mx;

      // neutral climb-jump, then pushing away: turn it into a wall jump and refund stamina
      if (this.wallBoostTimer > 0 && mx === this.wallBoostDir) {
        this.vx = P.WALL_JUMP_H * mx;
        this.stamina = Math.min(P.STAMINA_MAX, this.stamina + P.CLIMB_JUMP_COST);
        this.wallBoostTimer = 0;
        this.wallTurnTimer = P.WALL_TURN_TIME; this.wallTurnDir = mx;
      }

      // grab a wall
      if (inp.held.grab && this.stamina > 0 && this.vy >= 0 && Math.sign(this.vx) !== -this.facing) {
        if (this.collideAt(room, this.x + this.facing * P.CLIMB_CHECK, this.y)) return this.enterClimb(room);
      }

      if (this.dashBuffer > 0 && this.canDash()) return this.startDash(aimX, aimY, world);

      // running: near-instant, turning around even faster; extra speed from a dash or
      // super jump bleeds off slowly while you keep holding that direction
      const mult = this.onGround ? 1 : P.AIR_MULT;
      if (Math.abs(this.vx) > P.MAX_RUN && Math.sign(this.vx) === mx) {
        this.vx = approach(this.vx, P.MAX_RUN * mx, P.RUN_REDUCE * mult * dt);
      } else {
        const turning = mx !== 0 && this.vx !== 0 && Math.sign(this.vx) !== mx;
        let accel = P.RUN_ACCEL * mult * (turning ? P.TURN_MULT : 1);
        // right after kicking off a wall you can't brake or steer straight back to it
        // (otherwise mashing jump next to one wall would climb it)
        if (this.wallTurnTimer > 0 && mx !== this.wallTurnDir) accel = Math.min(accel, P.WALL_TURN_ACCEL);
        this.vx = approach(this.vx, P.MAX_RUN * mx, accel * dt);
      }

      // falling
      if (aimY === 1 && this.vy >= P.MAX_FALL) this.maxFall = approach(this.maxFall, P.FAST_MAX_FALL, P.FAST_FALL_ACCEL * dt);
      else this.maxFall = approach(this.maxFall, P.MAX_FALL, P.FAST_FALL_ACCEL * dt);

      if (!this.onGround) {
        let maxFall = this.maxFall;
        if (mx !== 0 && mx === this.facing && this.vy >= 0 && this.wallSlideTimer > 0 &&
            this.collideAt(room, this.x + mx, this.y)) {
          this.wallSlideTimer = Math.max(0, this.wallSlideTimer - dt);
          maxFall = G.lerp(P.MAX_FALL, P.WALL_SLIDE_START, this.wallSlideTimer / P.WALL_SLIDE_TIME);
          if (Math.random() < 0.2) world.fx.dust(mx > 0 ? this.x + this.w : this.x, this.cy, 1, -mx * 0.3);
        }
        const half = Math.abs(this.vy) < P.HALF_GRAV_THRESHOLD && (inp.held.jump || this.autoJump);
        this.vy = approach(this.vy, maxFall, P.GRAVITY * (world.settings.gravity || 1) * (half ? 0.5 : 1) * dt);   // (gravity: only an admin's effect sets it)
      }

      // variable jump height: holding jump keeps the upward speed for a short time
      if (this.varJumpTimer > 0) {
        this.varJumpTimer -= dt;
        if (inp.held.jump || this.autoJump) this.vy = Math.min(this.vy, this.varJumpSpeed);
        else this.varJumpTimer = 0;
      }
      if (this.varJumpTimer <= 0) this.autoJump = false;

      if (this.jumpBuffer > 0) {
        if (this.jumpGrace > 0) {
          this.jump(mx, world);
        } else if (this.wallJumpCheck(room, 1)) {
          if (this.facing === 1 && inp.held.grab && this.stamina > 0) this.climbJump(world);
          else this.wallJump(-1, mx, world);
        } else if (this.wallJumpCheck(room, -1)) {
          if (this.facing === -1 && inp.held.grab && this.stamina > 0) this.climbJump(world);
          else this.wallJump(1, mx, world);
        }
      }
      return 'normal';
    }

    // Jumping off something: objects look at the player after the move, when you may be gone from it
    // already, so remember it here.
    pushOff(dx, dy) { this.pushed = { x: this.x + dx, y: this.y + dy }; }

    // A jump soon after riding a moving platform takes its speed along (up and down: only upward).
    addLift() {
      if (!(this.liftT > 0)) return;
      this.vx += this.liftX;
      if (this.liftY < 0) this.vy += this.liftY;
      this.liftT = 0;
    }

    jump(mx, world) {
      this.pushOff(0, 1);
      this.jumpBuffer = 0; this.jumpGrace = 0;
      this.varJumpTimer = P.VAR_JUMP_TIME; this.autoJump = false;
      this.wallSlideTimer = P.WALL_SLIDE_TIME;
      this.vx += P.JUMP_H_BOOST * mx;
      this.vy = -P.JUMP_SPEED;
      this.addLift();
      this.varJumpSpeed = this.vy;
      this.sx = 0.65; this.sy = 1.4;
      world.fx.dust(this.cx, this.y + this.h, 4, 0);
      if (world.count) world.count('jump');
    }

    wallJump(dir, mx, world) {
      this.pushOff(-dir * P.WALL_JUMP_CHECK, 0);
      this.jumpBuffer = 0; this.jumpGrace = 0;
      this.varJumpTimer = P.VAR_JUMP_TIME; this.autoJump = false;
      this.wallSlideTimer = P.WALL_SLIDE_TIME; this.wallBoostTimer = 0;
      if (mx !== 0) { this.forceMoveX = dir; this.forceMoveTimer = P.WALL_JUMP_FORCE_TIME; }
      this.wallTurnTimer = P.WALL_TURN_TIME; this.wallTurnDir = dir;
      this.vx = P.WALL_JUMP_H * dir;
      this.vy = -P.JUMP_SPEED;
      this.addLift();
      this.varJumpSpeed = this.vy;
      this.facing = dir;
      this.sx = 0.65; this.sy = 1.4;
      world.fx.dust(dir > 0 ? this.x : this.x + this.w, this.cy, 4, dir);
      if (world.count) world.count('jump');
    }

    climbJump(world) {
      if (!this.onGround && !world.settings.infStamina) this.stamina -= P.CLIMB_JUMP_COST;
      this.countT = G.CFG.COUNTER_SHOW;
      this.jump(0, world);
      this.pushOff(this.facing * P.WALL_JUMP_CHECK, 0);
      this.wallBoostTimer = P.CLIMB_JUMP_BOOST_TIME;
      this.wallBoostDir = -this.facing;
    }

    // ---------------- climb ----------------
    enterClimb(room) {
      this.vx = 0; this.vy *= P.CLIMB_GRAB_Y_MULT; this.remX = 0;
      this.wallSlideTimer = P.WALL_SLIDE_TIME;
      this.autoJump = false; this.varJumpTimer = 0;
      for (let i = 0; i < P.CLIMB_CHECK; i++) {
        if (!this.collideAt(room, this.x + this.facing, this.y)) this.x += this.facing;
        else break;
      }
      return 'climb';
    }

    updateClimb(dt, mx, aimX, aimY, inp, world) {
      const room = world.room;
      if (this.jumpBuffer > 0) {
        if (mx === -this.facing) this.wallJump(-this.facing, mx, world);
        else this.climbJump(world);
        return 'normal';
      }
      if (this.dashBuffer > 0 && this.canDash()) return this.startDash(aimX, aimY, world);
      if (!inp.held.grab) return 'normal';
      if (!this.collideAt(room, this.x + this.facing, this.y)) {
        if (this.vy < 0) this.climbHop();
        return 'normal';
      }
      // holding on: no climbing up; down slides down the wall for free
      let target = 0, cost = 0;
      if (aimY === 1) target = P.CLIMB_DOWN_SPEED;
      else cost = P.CLIMB_STILL_COST;
      this.vy = approach(this.vy, target, P.CLIMB_ACCEL * dt);
      this.vx = 0;
      if (!world.settings.infStamina) this.stamina -= cost * dt;
      if (this.stamina <= 0) { this.stamina = 0; return 'normal'; }
      if (this.vy !== 0 && Math.random() < 0.12) {
        world.fx.dust(this.facing > 0 ? this.x + this.w : this.x, this.cy, 1, -this.facing * 0.3);
      }
      return 'climb';
    }

    climbHop() {
      this.vy = Math.min(this.vy, -P.CLIMB_HOP_Y);
      this.vx = this.facing * P.CLIMB_HOP_X;
      this.forceMoveX = 0;
      this.forceMoveTimer = P.CLIMB_HOP_FORCE_TIME;
    }

    // ---------------- dash ----------------
    startDash(aimX, aimY, world) {
      this.dashBuffer = 0;
      if (this.maxDashes(world) !== Infinity) this.dashes--;
      this.countT = G.CFG.COUNTER_SHOW;
      this.dashCooldown = P.DASH_COOLDOWN;
      this.dashRefillCooldown = P.DASH_REFILL_COOLDOWN;
      let dx = aimX, dy = aimY;
      if (dx === 0 && dy === 0) dx = this.facing;
      const len = Math.hypot(dx, dy);
      this.dashDirX = dx / len; this.dashDirY = dy / len;
      if (dx !== 0) this.facing = Math.sign(dx);
      let nvx = this.dashDirX * P.DASH_SPEED, nvy = this.dashDirY * P.DASH_SPEED;
      if (nvx !== 0 && Math.sign(this.vx) === Math.sign(nvx) && Math.abs(this.vx) > Math.abs(nvx)) nvx = this.vx;
      this.slide = false;
      if (this.onGround && this.dashDirX !== 0 && this.dashDirY > 0) {
        // dashing diagonally into the floor turns into a fast slide
        this.dashDirX = Math.sign(this.dashDirX); this.dashDirY = 0;
        nvx = this.dashDirX * P.DASH_SPEED * P.SLIDE_MULT; nvy = 0;
        this.slide = true;
      }
      this.vx = nvx; this.vy = nvy;
      this.dashTimer = P.DASH_TIME; this.trailTimer = 0;
      this.varJumpTimer = 0; this.autoJump = false; this.wallBoostTimer = 0; this.forceMoveTimer = 0;
      if (Math.abs(this.dashDirX) > 0.9) { this.sx = 1.45; this.sy = 0.7; }
      else if (Math.abs(this.dashDirY) > 0.9) { this.sx = 0.7; this.sy = 1.45; }
      else { this.sx = 1.2; this.sy = 1.2; }
      world.shake(1.2, 0.1);   // (no freeze frames: the game never pauses for a dash)
      world.fx.dashBurst(this.cx, this.cy, this.dashDirX, this.dashDirY, this.color(world));
      if (world.room.switches) G.Physics.swap(world.room, this);
      if (world.count) world.count('dash');
      return 'dash';
    }

    updateDash(dt, inp, world) {
      const room = world.room;
      this.trailTimer -= dt;
      if (this.trailTimer <= 0) { this.trailTimer = 0.035; world.fx.trail(this, this.color(world)); }
      if (this.jumpBuffer > 0) {
        if (this.dashDirY === 0 && this.jumpGrace > 0) { this.superJump(world); return 'normal'; }
        if (this.dashDirX === 0 && this.dashDirY < 0) {
          if (this.wallJumpCheck(room, 1)) { this.superWallJump(-1, world); return 'normal'; }
          if (this.wallJumpCheck(room, -1)) { this.superWallJump(1, world); return 'normal'; }
        }
      }
      this.dashTimer -= dt;
      if (this.dashTimer <= 0) {
        if (this.dashDirY <= 0) {
          this.vx = this.dashDirX * P.END_DASH_SPEED;
          this.vy = this.dashDirY * P.END_DASH_SPEED;
          if (this.vy < 0) this.vy *= P.END_DASH_UP_MULT;
        }
        this.slide = false;
        return 'normal';
      }
      return 'dash';
    }

    superJump(world) {
      this.pushOff(0, 1);
      this.jumpBuffer = 0; this.jumpGrace = 0; this.dashTimer = 0;
      this.varJumpTimer = P.VAR_JUMP_TIME; this.autoJump = false;
      this.vx = P.SUPER_JUMP_H * this.facing;
      this.vy = -P.JUMP_SPEED;
      if (this.slide) { this.vx *= P.HYPER_X_MULT; this.vy *= P.HYPER_Y_MULT; }
      this.slide = false;
      this.addLift();
      this.varJumpSpeed = this.vy;
      this.sx = 1.3; this.sy = 0.8;
      world.fx.dust(this.cx, this.y + this.h, 6, -this.facing);
      if (world.count) world.count('jump');
    }

    superWallJump(dir, world) {
      this.pushOff(-dir * P.WALL_JUMP_CHECK, 0);
      this.jumpBuffer = 0; this.jumpGrace = 0; this.dashTimer = 0;
      this.varJumpTimer = P.SUPER_WALL_JUMP_VAR_TIME; this.autoJump = false;
      this.wallTurnTimer = P.WALL_TURN_TIME; this.wallTurnDir = dir;
      this.vx = P.SUPER_WALL_JUMP_H * dir;
      this.vy = -P.SUPER_WALL_JUMP_SPEED;
      this.addLift();
      this.varJumpSpeed = this.vy;
      this.facing = dir;
      this.sx = 0.6; this.sy = 1.5;
      world.fx.dust(dir > 0 ? this.x : this.x + this.w, this.cy, 6, dir);
      if (world.count) world.count('jump');
    }

    // Floor springs call this.
    springBounce(world) {
      this.state = 'normal';
      this.dashTimer = 0; this.slide = false;
      this.vy = -P.SPRING_SPEED;
      this.varJumpSpeed = this.vy;
      this.varJumpTimer = P.SPRING_VAR_TIME;
      this.autoJump = true;
      this.jumpGrace = 0; this.forceMoveTimer = 0; this.wallBoostTimer = 0;
      this.dashRefillCooldown = 0;
      this.refillDash(world);
      this.stamina = P.STAMINA_MAX;
      this.remY = 0;
      this.sx = 0.6; this.sy = 1.5;
    }

    // An admin's launch (js/passes.js): a spring from wherever you are, that way (deg: 0 right, 90 up,
    // 180 left, 270 down) and that strong (1: like a real one). Without them: a big one, up and somewhere.
    launched(world, deg, force) {
      this.springBounce(world);
      if (deg == null) {
        this.vy = this.varJumpSpeed = -P.SPRING_SPEED * 1.5;
        this.vx = (Math.random() < 0.5 ? -1 : 1) * P.MAX_RUN * (1 + Math.random());
        return;
      }
      const a = deg * Math.PI / 180, v = P.SPRING_SPEED * force;
      this.vx = Math.cos(a) * v;
      this.vy = this.varJumpSpeed = -Math.sin(a) * v;
      if (this.vy >= 0) { this.varJumpTimer = 0; this.autoJump = false; }
      // (it carries: as if you ran that way until it is spent, or the friction would stop you at once)
      this.forceMoveX = Math.sign(Math.round(this.vx));
      this.forceMoveTimer = Math.min(0.7, Math.max(0, Math.abs(this.vx) - P.MAX_RUN) / P.RUN_REDUCE);
    }

    // An admin's freeze: you hang where you are, for as long as this is called instead of update().
    hang() {
      this.vx = this.vy = 0; this.dashTimer = 0; this.slide = false; this.varJumpTimer = 0;
      this.jumpBuffer = this.dashBuffer = 0;
      if (this.state === 'dash') this.state = 'normal';
    }

    // Can a side spring throw you that way? Not twice at once: two of them on one wall count as one.
    sideReady(dir) { return this.sideDir !== dir || this.t - this.sideAt >= 0.25; }

    // Side springs call this; dir: 1 throws you right, -1 left. The throw is added to the speed you
    // already have that way and upward (a platform's too). Speed against it (running into the spring,
    // falling) takes nothing away.
    sideBounce(dir, world) {
      this.state = 'normal';
      this.dashTimer = 0; this.slide = false;
      const lift = this.liftT > 0;
      const along = this.vx * dir + (lift ? this.liftX * dir : 0), up = -this.vy - (lift ? this.liftY : 0);
      this.vx = (P.SIDE_SPRING_H + Math.max(0, along)) * dir;
      this.vy = -(P.SIDE_SPRING_V + Math.max(0, up));
      this.sideDir = dir; this.sideAt = this.t;
      this.varJumpSpeed = this.vy;
      this.varJumpTimer = P.SIDE_SPRING_VAR_TIME;
      this.autoJump = true;
      this.facing = dir;
      this.forceMoveX = dir; this.forceMoveTimer = P.SIDE_SPRING_LOCK;
      this.jumpGrace = 0; this.jumpBuffer = 0; this.wallBoostTimer = 0; this.wallTurnTimer = 0;
      this.liftT = 0;
      this.wallSlideTimer = P.WALL_SLIDE_TIME;
      this.dashRefillCooldown = 0;
      this.refillDash(world);
      this.stamina = P.STAMINA_MAX;
      this.remX = 0; this.remY = 0;
      this.sx = 1.4; this.sy = 0.7;
    }

    // ---------------- movement ----------------
    moveX(amount, room) {
      this.remX += amount;
      let move = Math.round(this.remX);
      if (move === 0) return;
      this.remX -= move;
      const s = Math.sign(move);
      while (move !== 0) {
        if (!this.collideAt(room, this.x + s, this.y)) { this.x += s; move -= s; continue; }
        // a horizontal dash that clips a corner slides past it
        if (this.state === 'dash' && this.dashDirY === 0) {
          let fixed = false;
          for (let i = 1; i <= P.DASH_CORNER_CORRECT && !fixed; i++) {
            for (const j of [-1, 1]) {
              if (!this.collideAt(room, this.x + s, this.y + i * j)) {
                this.y += i * j; this.x += s; move -= s; fixed = true; break;
              }
            }
          }
          if (fixed) continue;
        }
        this.vx = 0; this.remX = 0;
        break;
      }
    }

    moveY(amount, room, world) {
      this.remY += amount;
      let move = Math.round(this.remY);
      if (move === 0) return;
      this.remY -= move;
      const s = Math.sign(move);
      while (move !== 0) {
        const blocked = this.collideAt(room, this.x, this.y + s) ||
          (s > 0 && G.Physics.oneWayAt(room, this.x, this.w, this.y + this.h));
        if (!blocked) { this.y += s; move -= s; continue; }
        if (s < 0) {
          if (this.cornerCorrectUp(room)) { move -= s; continue; }
          this.vy = 0; this.varJumpTimer = 0; this.remY = 0;
        } else {
          if (this.state === 'dash' && this.dashDirX !== 0 && this.dashDirY > 0) {
            // diagonal dash into the floor becomes a slide (wavedash)
            this.dashDirX = Math.sign(this.dashDirX); this.dashDirY = 0;
            this.vx *= P.SLIDE_MULT; this.slide = true;
          }
          if (this.vy > 40) this.land(world);
          this.vy = 0; this.remY = 0;
        }
        break;
      }
    }

    cornerCorrectUp(room) {
      const tryDir = (d) => {
        for (let i = 1; i <= P.CORNER_CORRECT; i++) {
          if (!this.collideAt(room, this.x + d * i, this.y - 1)) { this.x += d * i; this.y -= 1; return true; }
        }
        return false;
      };
      if (this.state === 'dash' && this.dashDirX === 0) return tryDir(this.facing) || tryDir(-this.facing);
      if (this.vx <= 0 && tryDir(-1)) return true;
      if (this.vx >= 0 && tryDir(1)) return true;
      return false;
    }

    land(world) {
      const k = G.clamp((this.vy - 40) / 200, 0, 1);
      this.sx = 1 + 0.45 * k + 0.1; this.sy = 1 - 0.4 * k - 0.05;
      world.fx.dust(this.cx, this.y + this.h, 2 + Math.round(3 * k), 0);
    }

    // ---------------- hazards ----------------
    checkSpikes(room, world) {
      if (world.settings.invincible || this.state === 'dead') return;
      const x0 = Math.floor(this.x / C), x1 = Math.floor((this.x + this.w - 1) / C);
      const y0 = Math.floor(this.y / C), y1 = Math.floor((this.y + this.h - 1) / C);
      const half = C / 2;
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const t = G.Level.tile(room, cx, cy);
          let hx = cx * C, hy = cy * C, hw = C, hh = C, kill;
          // spikes only hurt when you move into their points; a death square (X) from any side,
          // once you're DEATH_SQUARE_INSET into its cell
          if (t === 'X') { const k = P.DEATH_SQUARE_INSET; hx += k; hy += k; hw -= 2 * k; hh -= 2 * k; kill = true; }
          else if (t === '^') { hy += half; hh = half; kill = this.vy >= 0; }
          else if (t === 'v') { hh = half; kill = this.vy <= 0; }
          else if (t === '<') { hx += half; hw = half; kill = this.vx >= 0; }
          else if (t === '>') { hw = half; kill = this.vx <= 0; }
          else continue;
          if (kill && overlap(this.x, this.y, this.w, this.h, hx, hy, hw, hh)) { this.die(world); return; }
        }
      }
    }

    die(world) {
      if (this.state === 'dead') return;
      if (world.guard && world.guard(this)) return;   // (something stops this death: js/game.js, guard)
      this.state = 'dead';
      this.vx = 0; this.vy = 0;
      world.onDeath(this);
    }
  }

  G.Player = Player;
})();
