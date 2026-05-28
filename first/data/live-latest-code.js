var AG_MEM = AG_MEM || {
  lastEnemyPos: null,
  lastEnemyDir: null,
  lastEnemyFrame: -999,
  lastBullet: null,
  recent: [],
  stuck: 0,
  lastPosKey: null,
  lastAction: null,
  lastFreezeFrame: -999,
  lastFireFrame: -999,
  lastStarPos: null,
  lastStarFrame: -999,
  justAteStarFrame: -999,
  lastLaneFireStarKey: null,
  lastLaneFireFrame: -999,
  lastLaneFireCount: 0,
  lineFireEscapeFrame: -999,
  lineFireEscapePos: null,
  lineFireEscapeDir: null,
  postStarOriginKey: null,
  postStarThreatPos: null,
  postStarThreatDir: null,
  postStarThreatFrame: -999,
  postStarLastMoveDir: null,
  postStarSnakeSeed: 0
};

var DIRS = ["up", "right", "down", "left"];
var PATH_LIMIT = 260;

function onIdle(me, enemy, game) {
  var ctx = null;
  try {
    ctx = buildCtx(me, enemy, game);
    if (ctx.disabled) return;

    var act = choose(ctx);
    executeAct(ctx, act);
    remember(ctx, act);
  } catch (err) {
    fallback(me, enemy, game);
  }
}

function buildCtx(me, enemy, game) {
  var ctx = {};
  ctx.me = me;
  ctx.enemy = enemy || {};
  ctx.game = game || {};
  ctx.frame = Number(ctx.game.frames || 0);
  ctx.map = ctx.game.map || [];
  ctx.pos = clonePos(me.tank && me.tank.position);
  ctx.dir = normDir(me.tank && me.tank.direction);
  ctx.star = clonePos(ctx.game.star);
  ctx.status = me.status || {};
  ctx.disabled = !!(ctx.status.frozen || ctx.status.stunned);
  ctx.readyShot = !me.bullet && !ctx.status.fireLocked && typeof me.fire === "function";
  ctx.freezeReady = canFreeze(me);
  ctx.myStars = Number(me.stars || me.score || 0);
  ctx.enemyStars = Number(ctx.enemy.stars || ctx.enemy.score || 0);

  var enemyTank = ctx.enemy.tank || {};
  ctx.enemyVisible = !!(enemyTank && enemyTank.position);
  if (ctx.enemyVisible) {
    AG_MEM.lastEnemyPos = clonePos(enemyTank.position);
    AG_MEM.lastEnemyDir = normDir(enemyTank.direction || AG_MEM.lastEnemyDir);
    AG_MEM.lastEnemyFrame = ctx.frame;
  }

  ctx.enemyPos = ctx.enemyVisible ? clonePos(enemyTank.position) : clonePos(AG_MEM.lastEnemyPos);
  ctx.enemyDir = ctx.enemyVisible ? normDir(enemyTank.direction || AG_MEM.lastEnemyDir) : normDir(AG_MEM.lastEnemyDir);
  ctx.enemyAge = ctx.enemyVisible ? 0 : ctx.frame - AG_MEM.lastEnemyFrame;
  ctx.enemyKnown = !!ctx.enemyPos && ctx.enemyAge <= 12;
  ctx.enemyFrozen = isEnemyFrozen(ctx.enemy);
  ctx.enemyShielded = !!(ctx.enemy.status && ctx.enemy.status.shielded);
  ctx.enemyBullet = inferBullet(ctx.enemy.bullet, ctx.frame);
  ctx.justAteStar = !!(
    AG_MEM.lastStarPos &&
    samePos(ctx.pos, AG_MEM.lastStarPos) &&
    (!ctx.star || !samePos(ctx.star, AG_MEM.lastStarPos)) &&
    ctx.frame - AG_MEM.lastStarFrame <= 4
  );
  ctx.postStarAge = ctx.justAteStar ? 0 : ctx.frame - AG_MEM.justAteStarFrame;
  ctx.postStarActive = ctx.justAteStar || (ctx.postStarAge >= 0 && ctx.postStarAge <= 7);
  return ctx;
}

function choose(ctx) {
  var bullet = bulletThreatAt(ctx, ctx.pos, 4);
  if (bullet && bullet.eta <= 3) {
    return dodgeBulletAct(ctx, bullet);
  }

  var urgentLine = enemyShotThreatAt(ctx, ctx.pos);
  var postFireEscape = postFireLineEscapeAct(ctx, urgentLine);
  if (postFireEscape) return postFireEscape;

  var hardLine = hardLineDangerAct(ctx, urgentLine);
  if (hardLine) return hardLine;

  var postFreezeEscape = postFreezeDisengageAct(ctx);
  if (postFreezeEscape) return postFreezeEscape;

  var immediateKill = killAct(ctx, true);
  if (immediateKill) return immediateKill;

  var postStar = postStarBreakAct(ctx);
  if (postStar) return postStar;

  if (urgentLine && !canFireCurrent(ctx)) {
    return lineEscapeAct(ctx, urgentLine);
  }

  var safeShot = killAct(ctx, false);
  if (safeShot) return safeShot;

  var contest = nearStarContestAct(ctx);
  if (contest) return contest;

  var hidden = hiddenAmbushAct(ctx);
  if (hidden) return hidden;

  var freezePressure = freezePressureAct(ctx);
  if (freezePressure) return freezePressure;

  var laneFire = preStarLaneFireAct(ctx);
  if (laneFire) return laneFire;

  var star = starPathAct(ctx);
  if (star) return star;

  var dig = dirtBreakAct(ctx);
  if (dig) return dig;

  return patrolAct(ctx);
}

function executeAct(ctx, act) {
  if (!act || !act.type) return;
  var me = ctx.me;

  if (act.type === "go") {
    me.go();
    return;
  }
  if (act.type === "turn") {
    me.turn(act.turn || "right");
    return;
  }
  if (act.type === "wait") {
    return;
  }
  if (act.type === "fire") {
    me.fire();
    return;
  }
  if (act.type === "freeze") {
    me.freeze();
    return;
  }
  if (act.type === "freeze_fire") {
    me.freeze();
    me.fire();
    return;
  }
  if (act.type === "clear_dirt") {
    if (ctx.readyShot) me.fire();
    else me.turn(act.turn || "right");
  }
}

function remember(ctx, act) {
  if (!ctx || !ctx.pos) return;

  var k = key(ctx.pos);
  if (AG_MEM.lastPosKey === k) AG_MEM.stuck++;
  else AG_MEM.stuck = 0;
  AG_MEM.lastPosKey = k;
  AG_MEM.recent.push(k);
  while (AG_MEM.recent.length > 14) AG_MEM.recent.shift();

  if (ctx.enemyBullet && ctx.enemyBullet.pos) {
    AG_MEM.lastBullet = {
      pos: clonePos(ctx.enemyBullet.pos),
      dir: ctx.enemyBullet.dir,
      frame: ctx.frame
    };
  } else {
    AG_MEM.lastBullet = null;
  }

  AG_MEM.lastAction = act ? act.type : null;
  if (act && (act.type === "freeze" || act.type === "freeze_fire")) AG_MEM.lastFreezeFrame = ctx.frame;
  if (act && (act.type === "fire" || act.type === "freeze_fire" || act.type === "clear_dirt")) AG_MEM.lastFireFrame = ctx.frame;
  rememberLineFireEscape(ctx, act);
  if (act && act.reason === "pre-star-lane-fire" && ctx.star) {
    var laneKey = key(ctx.star);
    AG_MEM.lastLaneFireCount = AG_MEM.lastLaneFireStarKey === laneKey ? Number(AG_MEM.lastLaneFireCount || 0) + 1 : 1;
    AG_MEM.lastLaneFireStarKey = laneKey;
    AG_MEM.lastLaneFireFrame = ctx.frame;
  }
  if (ctx.justAteStar) {
    var postStarKey = key(ctx.pos) + ":" + AG_MEM.lastStarFrame;
    if (AG_MEM.postStarOriginKey !== postStarKey) {
      var threat = postStarThreatSnapshot(ctx);
      AG_MEM.justAteStarFrame = ctx.frame;
      AG_MEM.postStarOriginKey = postStarKey;
      AG_MEM.postStarThreatPos = threat && threat.pos ? clonePos(threat.pos) : clonePos(ctx.enemyPos);
      AG_MEM.postStarThreatDir = threat && threat.dir ? threat.dir : (ctx.enemyPos ? directionTo(ctx.enemyPos, ctx.pos) : ctx.dir);
      AG_MEM.postStarThreatFrame = ctx.frame;
      AG_MEM.postStarLastMoveDir = null;
      AG_MEM.postStarSnakeSeed = ((AG_MEM.postStarSnakeSeed || 0) + 1) % 2;
    }
  }
  if (act && act.reason && act.reason.indexOf("post-star") === 0 && act.step) {
    AG_MEM.postStarLastMoveDir = directionTo(ctx.pos, act.step);
  }
  if (ctx.frame - AG_MEM.justAteStarFrame > 12) {
    AG_MEM.postStarThreatPos = null;
    AG_MEM.postStarThreatDir = null;
    AG_MEM.postStarThreatFrame = -999;
    AG_MEM.postStarLastMoveDir = null;
  }
  if (ctx.star) {
    if (AG_MEM.lastLaneFireStarKey && AG_MEM.lastLaneFireStarKey !== key(ctx.star)) AG_MEM.lastLaneFireCount = 0;
    AG_MEM.lastStarPos = clonePos(ctx.star);
    AG_MEM.lastStarFrame = ctx.frame;
  }
}

function dodgeBulletAct(ctx, threat) {
  var forward = add(ctx.pos, delta(ctx.dir));
  if (isSafeTile(ctx, forward, 230) && !sameLaneAfterMove(forward, threat)) {
    return { type: "go", reason: "dodge-forward" };
  }

  var best = bestEscapeStep(ctx, threat, threat.eta <= 1);
  if (best) return stepAct(ctx, best, "dodge");

  if (ctx.readyShot && canShootBullet(ctx, threat)) {
    return { type: "fire", reason: "shoot-bullet-lane" };
  }

  return { type: "turn", turn: "right", reason: "last-resort-dodge" };
}

function lineEscapeAct(ctx, threat) {
  if (ctx.freezeReady && ctx.enemyVisible && !ctx.enemyFrozen && dist(ctx.pos, ctx.enemyPos) <= 8) {
    return { type: "freeze", reason: "freeze-danger-line" };
  }

  var step = bestEscapeStep(ctx, threat, false);
  if (step) return stepAct(ctx, step, "escape-line");

  var forward = add(ctx.pos, delta(ctx.dir));
  if (
    threat &&
    threat.source === "enemy-line" &&
    ctx.dir === threat.dir &&
    passable(forward, ctx.map) &&
    !bulletThreatAt(ctx, forward, 1) &&
    riskAt(ctx, forward) < 360
  ) {
    return { type: "go", reason: "run-down-lane" };
  }

  if (ctx.readyShot && canFireCurrent(ctx) && (!threat || threat.source !== "enemy-line" || ctx.enemyFrozen)) {
    return { type: "fire", reason: "trade-shot" };
  }

  return { type: "turn", turn: "right", reason: "break-line" };
}

function hardLineDangerAct(ctx, urgentLine) {
  if (!urgentLine || ctx.enemyFrozen) return null;
  if (!ctx.enemyVisible || !ctx.enemyPos) return null;

  var enemyDist = dist(ctx.pos, ctx.enemyPos);
  var mustBreak =
    !!ctx.enemyBullet ||
    enemyDist <= 9 ||
    riskAt(ctx, ctx.pos) >= 520 ||
    ctx.frame - AG_MEM.lastFreezeFrame <= 3;

  if (!mustBreak) return null;
  return lineEscapeAct(ctx, urgentLine);
}

function postFreezeDisengageAct(ctx) {
  var age = ctx.frame - AG_MEM.lastFreezeFrame;
  if (age < 1 || age > 3) return null;
  if (!ctx.enemyKnown || !ctx.enemyPos) return null;

  var lane = isAligned(ctx.enemyPos, ctx.pos) && clearLine(ctx.enemyPos, ctx.pos, ctx.map);
  var close = dist(ctx.pos, ctx.enemyPos) <= 5;
  var turnShot = enemyCanTurnShoot(ctx, ctx.pos);
  if (!lane && !close && !turnShot) return null;

  var threat = {
    pos: ctx.enemyPos,
    dir: directionTo(ctx.enemyPos, ctx.pos),
    eta: Math.max(1, 4 - age),
    source: "post-freeze-disengage"
  };

  var step = bestEscapeStep(ctx, threat, false);
  if (step) return stepAct(ctx, step, "post-freeze-break-line");
  return null;
}

function postFireLineEscapeAct(ctx, urgentLine) {
  if (ctx.frame - AG_MEM.lineFireEscapeFrame > 5) return null;
  if (!AG_MEM.lineFireEscapePos) return null;

  var threat = urgentLine || {
    pos: clonePos(AG_MEM.lineFireEscapePos),
    dir: AG_MEM.lineFireEscapeDir || directionTo(AG_MEM.lineFireEscapePos, ctx.pos),
    eta: 1,
    source: "post-fire-line"
  };

  var stillInLane = threat.pos && isAligned(threat.pos, ctx.pos) && clearLine(threat.pos, ctx.pos, ctx.map);
  if (!stillInLane && !enemyCanTurnShoot(ctx, ctx.pos)) return null;

  if (ctx.freezeReady && ctx.enemyVisible && !ctx.enemyFrozen && dist(ctx.pos, ctx.enemyPos) <= 5 && enemyCanShootTile(ctx, ctx.pos)) {
    return { type: "freeze", reason: "post-fire-freeze-cover" };
  }

  var step = bestEscapeStep(ctx, threat, false);
  if (step) return stepAct(ctx, step, "post-fire-break-line");

  var awayDir = turnLeftOf(threat.dir || ctx.dir);
  return { type: "turn", turn: turnDirection(ctx.dir, awayDir), reason: "post-fire-turn-away" };
}

function rememberLineFireEscape(ctx, act) {
  if (!act || (act.type !== "fire" && act.type !== "freeze_fire")) return;
  if (!ctx.enemyKnown || !ctx.enemyPos || ctx.enemyShielded) return;
  if (!canShoot(ctx.pos, ctx.enemyPos, ctx.map)) return;

  var shotDir = directionTo(ctx.pos, ctx.enemyPos);
  if (ctx.dir !== shotDir) return;

  var mutualLine =
    enemyCanShootTile(ctx, ctx.pos) ||
    enemyCanTurnShoot(ctx, ctx.pos) ||
    (ctx.enemyVisible && isAligned(ctx.enemyPos, ctx.pos) && clearLine(ctx.enemyPos, ctx.pos, ctx.map) && dist(ctx.pos, ctx.enemyPos) <= 8);
  if (!mutualLine) return;

  AG_MEM.lineFireEscapeFrame = ctx.frame;
  AG_MEM.lineFireEscapePos = clonePos(ctx.enemyPos);
  AG_MEM.lineFireEscapeDir = directionTo(ctx.enemyPos, ctx.pos);
}

function killAct(ctx, urgentOnly) {
  if (!ctx.enemyKnown || !ctx.enemyPos || ctx.enemyShielded || !ctx.readyShot) return null;
  if (!canShoot(ctx.pos, ctx.enemyPos, ctx.map)) return null;

  var shotDir = directionTo(ctx.pos, ctx.enemyPos);
  var enemyDist = dist(ctx.pos, ctx.enemyPos);
  var currentLineThreat = enemyShotThreatAt(ctx, ctx.pos);
  var targetRisk = riskAt(ctx, ctx.pos);
  var visibleOrFresh = ctx.enemyVisible || ctx.enemyAge <= 4;

  if (!visibleOrFresh) return null;

  if (ctx.dir === shotDir) {
    if (currentLineThreat && !ctx.enemyFrozen) {
      if (ctx.freezeReady && ctx.enemyVisible) return { type: "freeze", reason: "freeze-before-trade" };
      if (enemyDist > 3) return null;
    }
    if (ctx.freezeReady && ctx.enemyVisible && !ctx.enemyFrozen && (enemyDist <= 5 || currentLineThreat)) {
      return { type: "freeze_fire", reason: "freeze-kill-window" };
    }
    return { type: "fire", reason: "direct-shot" };
  }

  if (urgentOnly && !currentLineThreat && targetRisk < 220) return null;
  if (ctx.freezeReady && ctx.enemyVisible && !ctx.enemyFrozen && enemyDist <= 7 && turnDistance(ctx.dir, shotDir) <= 1) {
    return { type: "freeze", reason: "freeze-to-turn-shot" };
  }

  if (urgentOnly && currentLineThreat && !ctx.enemyFrozen) return null;

  if (enemyCanTurnShoot(ctx, ctx.pos) && !ctx.enemyFrozen && enemyDist > 4) return null;

  if (!currentLineThreat || ctx.enemyFrozen || enemyDist <= 4) {
    return { type: "turn", turn: turnDirection(ctx.dir, shotDir), reason: "turn-for-shot" };
  }

  return null;
}

function nearStarContestAct(ctx) {
  if (!ctx.star || !passable(ctx.star, ctx.map)) return null;

  var myDist = pathDistance(ctx, ctx.pos, ctx.star, false, 180);
  if (myDist < 0) return null;

  var enemyDist = 99;
  if (ctx.enemyKnown) enemyDist = pathDistanceFrom(ctx, ctx.enemyPos, ctx.star, false);
  if (enemyDist < 0) enemyDist = dist(ctx.enemyPos || ctx.star, ctx.star);

  var urgent = myDist <= 5 || enemyDist <= 5 || ctx.myStars <= ctx.enemyStars;
  if (!urgent) return null;

  if (
    ctx.freezeReady &&
    ctx.enemyVisible &&
    !ctx.enemyFrozen &&
    dist(ctx.pos, ctx.enemyPos) <= 9 &&
    enemyDist <= myDist + 1 &&
    myDist <= 8
  ) {
    return { type: "freeze", reason: "freeze-star-race" };
  }

  var laneFire = preStarLaneFireAct(ctx);
  if (laneFire) return laneFire;

  var step = bestStarStep(ctx, myDist, enemyDist);
  if (step) return stepAct(ctx, step, "star-contest");
  return null;
}

function preStarLaneFireAct(ctx) {
  if (!ctx.star || !isAligned(ctx.pos, ctx.star) || samePos(ctx.pos, ctx.star)) return null;
  if (!clearLine(ctx.pos, ctx.star, ctx.map)) return null;

  var starDir = directionTo(ctx.pos, ctx.star);
  if (ctx.dir !== starDir) return null;

  var starKey = key(ctx.star);
  var laneFireCount = AG_MEM.lastLaneFireStarKey === starKey ? Number(AG_MEM.lastLaneFireCount || 0) : 0;
  if (laneFireCount >= 2) return null;
  if (bulletThreatAt(ctx, ctx.pos, 2)) return null;
  if (enemyShotThreatAt(ctx, ctx.pos) && !ctx.enemyFrozen) return null;
  if (!ctx.readyShot) {
    if (laneFireCount > 0 && ctx.frame - AG_MEM.lastLaneFireFrame <= 22) {
      return { type: "wait", reason: "wait-second-pre-star-lane-fire" };
    }
    return null;
  }

  return { type: "fire", reason: "pre-star-lane-fire" };
}

function postStarBreakAct(ctx) {
  if (!ctx.postStarActive) return null;

  var threat = postStarThreatSnapshot(ctx);
  var safeHere = postStarSafeZone(ctx, ctx.pos, threat);

  if (ctx.postStarAge >= 2 && safeHere) return null;
  if (!threat && safeHere) return null;
  if (!threat && ctx.postStarAge > 3) return null;

  var step = bestPostStarStep(ctx, threat);
  if (step) {
    var reason = ctx.postStarAge <= 1 ? "post-star-break-line" : "post-star-snake-safe";
    return stepAct(ctx, step, reason);
  }

  if (ctx.freezeReady && ctx.enemyVisible && !ctx.enemyFrozen && dist(ctx.pos, ctx.enemyPos) <= 8) {
    return { type: "freeze", reason: "post-star-freeze" };
  }

  return null;
}

function bestPostStarStep(ctx, threat) {
  var source = threat && threat.pos ? threat.pos : null;
  var laneDir = threat && threat.dir ? threat.dir : (source ? directionTo(source, ctx.pos) : ctx.dir);
  var snakeLeft = ((ctx.postStarAge + (AG_MEM.postStarSnakeSeed || 0)) % 2) === 0;
  var firstSide = snakeLeft ? turnLeftOf(laneDir) : turnRightOf(laneDir);
  var secondSide = snakeLeft ? turnRightOf(laneDir) : turnLeftOf(laneDir);
  var choices = [firstSide, secondSide, ctx.dir, opposite(laneDir), opposite(ctx.dir)];
  for (var d = 0; d < DIRS.length; d++) choices.push(DIRS[d]);
  var best = null;
  var bestScore = -999999;
  var used = {};

  for (var i = 0; i < choices.length; i++) {
    var dir = choices[i];
    if (!dir || used[dir]) continue;
    used[dir] = true;

    var pos = add(ctx.pos, delta(dir));
    if (!isSafeTile(ctx, pos, 320)) continue;
    if (bulletThreatAt(ctx, pos, 2)) continue;

    var grassRisk = postStarGrassRisk(ctx, pos);
    var score = -riskAt(ctx, pos) - grassRisk + exitCount(pos, ctx.map) * 22 - repeatPenalty(pos) * 18;
    if (postStarSafeZone(ctx, pos, threat)) score += 260;
    if (source && (!isAligned(source, pos) || !clearLine(source, pos, ctx.map))) score += 180;
    if (source) score += Math.min(8, dist(source, pos)) * 12;
    if (threat && threat.source === "post-star-grass") score -= grassRisk;
    if (dir === firstSide) score += 95;
    else if (dir === secondSide) score += 45;
    if (AG_MEM.postStarLastMoveDir && dir === AG_MEM.postStarLastMoveDir) score -= 30;
    if (AG_MEM.postStarLastMoveDir && dir === opposite(AG_MEM.postStarLastMoveDir)) score += 12;
    if (dir === ctx.dir) score += ctx.postStarAge <= 1 ? 18 : 4;
    if (isEdge(pos, ctx.map)) score -= 70;
    if (ctx.star) score -= Math.max(0, dist(pos, ctx.star) - 5) * 2;

    if (score > bestScore) {
      bestScore = score;
      best = pos;
    }
  }

  return best;
}

function postStarThreatSnapshot(ctx) {
  var grassThreat = postStarGrassThreat(ctx);
  if (grassThreat) return grassThreat;

  var line = ctx.enemyKnown && isAligned(ctx.enemyPos, ctx.pos) && clearLine(ctx.enemyPos, ctx.pos, ctx.map);
  var closeBehind = line && directionTo(ctx.pos, ctx.enemyPos) === opposite(ctx.dir);
  var canShootNow = ctx.enemyVisible && enemyCanShootTile(ctx, ctx.pos);
  var canTurnSoon = ctx.enemyVisible && enemyCanTurnShoot(ctx, ctx.pos);
  if (line || canShootNow || canTurnSoon) {
    return {
      pos: ctx.enemyPos,
      dir: directionTo(ctx.enemyPos, ctx.pos),
      eta: canShootNow ? 1 : 2,
      source: closeBehind ? "post-star-tail" : "post-star-line"
    };
  }

  if (ctx.enemyKnown && ctx.enemyAge <= 8) {
    return {
      pos: ctx.enemyPos,
      dir: directionTo(ctx.enemyPos, ctx.pos),
      eta: 3,
      source: ctx.enemyVisible ? "post-star-enemy" : "post-star-enemy-memory"
    };
  }

  if (AG_MEM.postStarThreatPos && ctx.frame - AG_MEM.postStarThreatFrame <= 10) {
    return {
      pos: clonePos(AG_MEM.postStarThreatPos),
      dir: AG_MEM.postStarThreatDir || directionTo(AG_MEM.postStarThreatPos, ctx.pos),
      eta: 3,
      source: "post-star-memory"
    };
  }

  return null;
}

function postStarSafeZone(ctx, pos, threat) {
  if (!passable(pos, ctx.map)) return false;
  if (bulletThreatAt(ctx, pos, 3)) return false;
  if (riskAt(ctx, pos) > 170) return false;
  if (exitCount(pos, ctx.map) < 2) return false;
  if (isEdge(pos, ctx.map) && exitCount(pos, ctx.map) <= 2) return false;
  if (ctx.enemyVisible && (enemyCanShootTile(ctx, pos) || enemyCanTurnShoot(ctx, pos))) return false;

  if (ctx.enemyKnown && ctx.enemyAge <= 8 && isAligned(ctx.enemyPos, pos) && clearLine(ctx.enemyPos, pos, ctx.map)) {
    return false;
  }

  if (!ctx.enemyVisible && postStarGrassRisk(ctx, pos) > 90) return false;

  if (threat && threat.pos && isAligned(threat.pos, pos) && clearLine(threat.pos, pos, ctx.map)) {
    return false;
  }

  return true;
}

function postStarGrassThreat(ctx) {
  if (ctx.enemyVisible) return null;

  var best = null;
  var bestScore = 0;
  for (var x = 0; x < ctx.map.length; x++) {
    for (var y = 0; ctx.map[x] && y < ctx.map[x].length; y++) {
      var g = [x, y];
      if (!isGrass(g, ctx.map)) continue;

      var d = dist(ctx.pos, g);
      if (d > 7) continue;

      var score = 0;
      if (isAligned(g, ctx.pos) && clearLine(g, ctx.pos, ctx.map)) score += 120;
      if (d <= 2) score += 100;
      else if (d <= 4) score += 40;
      score += 45;
      if (ctx.enemyKnown && dist(ctx.enemyPos, g) <= 3) score += 70;
      if (ctx.dir === directionTo(g, ctx.pos)) score += 20;

      if (score > bestScore) {
        bestScore = score;
        best = g;
      }
    }
  }

  if (bestScore < 110) return null;
  return {
    pos: best,
    dir: directionTo(best, ctx.pos),
    eta: 2,
    source: "post-star-grass"
  };
}

function hiddenAmbushAct(ctx) {
  if (ctx.enemyVisible || !ctx.enemyKnown || ctx.enemyAge > 8) return null;

  if (ctx.readyShot && canShoot(ctx.pos, ctx.enemyPos, ctx.map)) {
    var shotDir = directionTo(ctx.pos, ctx.enemyPos);
    if (ctx.dir === shotDir) return { type: "fire", reason: "hidden-lane-fire" };
    if (riskAt(ctx, ctx.pos) < 190) return { type: "turn", turn: turnDirection(ctx.dir, shotDir), reason: "hidden-lane-turn" };
  }

  if (isAligned(ctx.pos, ctx.enemyPos) && clearLine(ctx.enemyPos, ctx.pos, ctx.map)) {
    var threat = {
      pos: ctx.enemyPos,
      dir: directionTo(ctx.enemyPos, ctx.pos),
      eta: 2,
      source: "hidden-lane"
    };
    var step = bestEscapeStep(ctx, threat, false);
    if (step) return stepAct(ctx, step, "hidden-break-line");
  }

  return null;
}

function freezePressureAct(ctx) {
  if (!ctx.freezeReady || !ctx.enemyVisible || ctx.enemyFrozen) return null;

  var enemyDist = dist(ctx.pos, ctx.enemyPos);
  if (enemyDist > 8) return null;

  if (ctx.star) {
    var myDist = pathDistance(ctx, ctx.pos, ctx.star, false, 180);
    var enemyDistToStar = pathDistanceFrom(ctx, ctx.enemyPos, ctx.star, false);
    if (myDist >= 0 && enemyDistToStar >= 0 && enemyDistToStar < myDist && myDist <= 8) {
      return { type: "freeze", reason: "freeze-intercept" };
    }
  }

  if (enemyCanTurnShoot(ctx, ctx.pos) && enemyDist <= 6) {
    return { type: "freeze", reason: "freeze-close-threat" };
  }

  return null;
}

function starPathAct(ctx) {
  if (!ctx.star || !passable(ctx.star, ctx.map)) return null;

  var step = pathStep(ctx, ctx.pos, ctx.star, false, 230);
  if (!step) return null;
  return stepAct(ctx, step, "star-path");
}

function dirtBreakAct(ctx) {
  if (!ctx.star) return null;
  var dig = digStep(ctx, ctx.pos, ctx.star);
  if (!dig) return null;

  if (isDirt(dig, ctx.map)) {
    var digDir = directionTo(ctx.pos, dig);
    if (ctx.dir !== digDir) {
      return { type: "turn", turn: turnDirection(ctx.dir, digDir), reason: "face-dirt" };
    }
    if (ctx.readyShot) return { type: "clear_dirt", reason: "clear-star-dirt" };
    return null;
  }

  return stepAct(ctx, dig, "dig-path");
}

function patrolAct(ctx) {
  if (ctx.enemyKnown && ctx.enemyAge <= 4 && !ctx.enemyShielded && ctx.readyShot) {
    var chase = pathStep(ctx, ctx.pos, ctx.enemyPos, false, 170);
    if (chase && dist(ctx.pos, ctx.enemyPos) <= 7) return stepAct(ctx, chase, "short-chase");
  }

  var forward = add(ctx.pos, delta(ctx.dir));
  if (isSafeTile(ctx, forward, 210) && repeatPenalty(forward) < 2) {
    return { type: "go", reason: "patrol-forward" };
  }

  var best = bestGeneralStep(ctx);
  if (best) return stepAct(ctx, best, "patrol-best");

  return { type: "turn", turn: AG_MEM.stuck > 2 ? "left" : "right", reason: "patrol-turn" };
}

function stepAct(ctx, step, reason) {
  var dir = directionTo(ctx.pos, step);
  if (ctx.dir === dir) return { type: "go", step: step, reason: reason };
  return { type: "turn", turn: turnDirection(ctx.dir, dir), step: step, reason: reason };
}

function bestEscapeStep(ctx, threat, requireImmediateMove) {
  var dirs = [ctx.dir, turnLeftOf(threat.dir || ctx.dir), turnRightOf(threat.dir || ctx.dir), opposite(threat.dir || ctx.dir), turnLeftOf(ctx.dir), turnRightOf(ctx.dir)];
  var used = {};
  var best = null;
  var bestScore = -999999;

  for (var i = 0; i < dirs.length; i++) {
    var dir = dirs[i];
    if (!dir || used[dir]) continue;
    used[dir] = true;

    if (requireImmediateMove && dir !== ctx.dir) continue;

    var pos = add(ctx.pos, delta(dir));
    if (!isSafeTile(ctx, pos, 260)) continue;

    var risk = riskAt(ctx, pos);
    var score = -risk + exitCount(pos, ctx.map) * 16 - repeatPenalty(pos) * 10;
    if (threat.pos) score += dist(pos, threat.pos) * 4;
    if (!sameLaneAfterMove(pos, threat)) score += 90;
    if (dir === ctx.dir) score += 10;

    if (score > bestScore) {
      bestScore = score;
      best = pos;
    }
  }

  return best;
}

function bestStarStep(ctx, myDist, enemyDist) {
  var best = null;
  var bestScore = -999999;
  var dirs = orderedDirs(ctx.pos, ctx.star);

  for (var i = 0; i < dirs.length; i++) {
    var pos = add(ctx.pos, delta(dirs[i]));
    if (!isSafeTile(ctx, pos, 260)) continue;

    var d = pathDistance(ctx, pos, ctx.star, false, 180);
    if (d < 0 || d >= myDist) continue;

    var risk = riskAt(ctx, pos);
    var score = (myDist - d) * 120 - risk + exitCount(pos, ctx.map) * 8 - repeatPenalty(pos) * 6;
    if (d <= enemyDist) score += 60;
    if (samePos(pos, ctx.star)) score += 300;
    if (ctx.dir === dirs[i]) score += 8;

    if (score > bestScore) {
      bestScore = score;
      best = pos;
    }
  }

  return best;
}

function bestGeneralStep(ctx) {
  var best = null;
  var bestScore = -999999;
  for (var i = 0; i < DIRS.length; i++) {
    var dir = DIRS[i];
    var pos = add(ctx.pos, delta(dir));
    if (!isSafeTile(ctx, pos, 240)) continue;

    var risk = riskAt(ctx, pos);
    var score = -risk + exitCount(pos, ctx.map) * 15 - repeatPenalty(pos) * 12;
    if (ctx.star) score -= dist(pos, ctx.star) * 4;
    if (ctx.enemyKnown) score += Math.min(8, dist(pos, ctx.enemyPos));
    if (dir === ctx.dir) score += 5;

    if (score > bestScore) {
      bestScore = score;
      best = pos;
    }
  }
  return best;
}

function isSafeTile(ctx, pos, maxRisk) {
  if (!passable(pos, ctx.map)) return false;
  if (ctx.enemyKnown && ctx.enemyAge <= 3 && samePos(pos, ctx.enemyPos)) return false;
  return riskAt(ctx, pos) <= maxRisk;
}

function riskAt(ctx, pos) {
  if (!passable(pos, ctx.map)) return 99999;

  var score = 0;
  var bullet = bulletThreatAt(ctx, pos, 4);
  if (bullet) {
    if (bullet.eta <= 0) score += 1200;
    else if (bullet.eta <= 1) score += 900;
    else if (bullet.eta <= 2) score += 520;
    else score += 160;
  }

  if (ctx.enemyKnown && ctx.enemyAge <= 3 && samePos(pos, ctx.enemyPos)) score += 900;

  if (enemyCanShootTile(ctx, pos)) {
    score += ctx.enemyFrozen ? 180 : (ctx.enemyBullet ? 360 : 760);
  } else if (enemyCanTurnShoot(ctx, pos)) {
    var turnShootRisk = dist(ctx.enemyPos, pos) <= 4 ? 540 : 420;
    if (exitCount(pos, ctx.map) <= 2) turnShootRisk += 80;
    score += ctx.enemyFrozen ? Math.floor(turnShootRisk / 3) : turnShootRisk;
  }

  if (enemyCanOpenDirtLine(ctx, pos)) score += 380;

  if (!ctx.enemyVisible && ctx.enemyKnown && ctx.enemyAge <= 8) {
    if (isAligned(ctx.enemyPos, pos) && clearLine(ctx.enemyPos, pos, ctx.map)) score += 180;
    if (dist(ctx.enemyPos, pos) <= 2) score += 140;
  }

  if (ctx.justAteStar) score += postStarGrassRisk(ctx, pos);

  score += tacticalTrapRisk(ctx, pos);

  var exits = exitCount(pos, ctx.map);
  if (exits <= 1) score += 150;
  else if (exits === 2) score += 35;
  if (isEdge(pos, ctx.map) && exits <= 2) score += 80;

  score += repeatPenalty(pos) * 12;
  return score;
}

function enemyCanOpenDirtLine(ctx, pos) {
  if (!ctx.enemyVisible || !ctx.enemyPos || !ctx.enemyDir) return false;
  if (!isAligned(ctx.enemyPos, pos) || samePos(ctx.enemyPos, pos)) return false;
  if (directionTo(ctx.enemyPos, pos) !== ctx.enemyDir) return false;

  var dir = ctx.enemyDir;
  var step = delta(dir);
  var p = add(ctx.enemyPos, step);
  var dirtCount = 0;
  var clearAfterDirt = true;

  while (!samePos(p, pos)) {
    var c = cell(p, ctx.map);
    if (c === "x" || c === null) {
      clearAfterDirt = false;
      break;
    }
    if (c === "m") dirtCount++;
    if (dirtCount > 1) {
      clearAfterDirt = false;
      break;
    }
    p = add(p, step);
  }

  if (!clearAfterDirt || dirtCount !== 1) return false;
  return dist(ctx.enemyPos, pos) <= 8;
}

function postStarGrassRisk(ctx, pos) {
  if (ctx.enemyVisible) return 0;

  var risk = 0;
  for (var x = 0; x < ctx.map.length; x++) {
    for (var y = 0; ctx.map[x] && y < ctx.map[x].length; y++) {
      var g = [x, y];
      if (!isGrass(g, ctx.map)) continue;

      var d = dist(pos, g);
      if (d <= 1) risk += 180;
      else if (d <= 2) risk += 90;

      if (d <= 7 && isAligned(g, pos) && clearLine(g, pos, ctx.map)) risk += 120;
      if (!ctx.enemyVisible && ctx.enemyKnown && dist(ctx.enemyPos, g) <= 3 && d <= 5) risk += 80;
    }
  }
  return risk;
}

function tacticalTrapRisk(ctx, pos) {
  if (!ctx.enemyKnown || !ctx.enemyPos || ctx.enemyAge > 4) return 0;

  var risk = 0;
  for (var i = 0; i < DIRS.length; i++) {
    var eNext = add(ctx.enemyPos, delta(DIRS[i]));
    if (!passable(eNext, ctx.map)) continue;
    if (!isAligned(eNext, pos) || !clearLine(eNext, pos, ctx.map)) continue;

    var laneDir = directionTo(eNext, pos);
    var turnCost = ctx.enemyDir ? turnDistance(ctx.enemyDir, laneDir) : 1;
    var fireEta = 1 + turnCost + Math.ceil(Math.max(1, dist(eNext, pos)) / 2);
    var exits = exitCount(pos, ctx.map);

    if (fireEta <= 3 && exits <= 2) risk += 170;
    else if (fireEta <= 4 && exits <= 1) risk += 120;
  }

  return risk;
}

function bulletThreatAt(ctx, pos, horizon) {
  var bullet = ctx.enemyBullet;
  if (!bullet || !bullet.pos) return null;

  if (samePos(bullet.pos, pos)) {
    return { pos: bullet.pos, dir: bullet.dir, eta: 0, source: "bullet" };
  }

  if (bullet.dir) {
    if (!isAheadOnLine(bullet.pos, bullet.dir, pos)) return null;
    if (!clearLine(bullet.pos, pos, ctx.map)) return null;
    var eta = Math.ceil(dist(bullet.pos, pos) / 2);
    if (eta <= horizon) return { pos: bullet.pos, dir: bullet.dir, eta: eta, source: "bullet" };
    return null;
  }

  if (isAligned(bullet.pos, pos) && clearLine(bullet.pos, pos, ctx.map) && dist(bullet.pos, pos) <= 5) {
    return { pos: bullet.pos, dir: directionTo(bullet.pos, pos), eta: 1, source: "unknown-bullet" };
  }

  return null;
}

function enemyShotThreatAt(ctx, pos) {
  if (!ctx.enemyVisible || !ctx.enemyPos || !ctx.enemyDir) return null;
  if (!enemyCanShootTile(ctx, pos)) return null;
  return {
    pos: ctx.enemyPos,
    dir: directionTo(ctx.enemyPos, pos),
    eta: ctx.enemyBullet ? 3 : 1,
    source: "enemy-line"
  };
}

function enemyCanShootTile(ctx, pos) {
  if (!ctx.enemyVisible || !ctx.enemyPos || samePos(ctx.enemyPos, pos)) return false;
  if (!canShoot(ctx.enemyPos, pos, ctx.map)) return false;
  return directionTo(ctx.enemyPos, pos) === ctx.enemyDir;
}

function enemyCanTurnShoot(ctx, pos) {
  if (!ctx.enemyVisible || !ctx.enemyPos || samePos(ctx.enemyPos, pos)) return false;
  if (!canShoot(ctx.enemyPos, pos, ctx.map)) return false;
  var needed = directionTo(ctx.enemyPos, pos);
  if (needed === ctx.enemyDir) return true;
  return dist(ctx.enemyPos, pos) <= 7 && turnDistance(ctx.enemyDir, needed) <= 1;
}

function canFireCurrent(ctx) {
  if (!ctx.readyShot || ctx.enemyShielded || !ctx.enemyKnown || !ctx.enemyPos) return false;
  if (!canShoot(ctx.pos, ctx.enemyPos, ctx.map)) return false;
  return ctx.dir === directionTo(ctx.pos, ctx.enemyPos);
}

function canShootBullet(ctx, threat) {
  if (!ctx.readyShot || !threat || !threat.pos) return false;
  if (!canShoot(ctx.pos, threat.pos, ctx.map)) return false;
  return ctx.dir === directionTo(ctx.pos, threat.pos);
}

function sameLaneAfterMove(pos, threat) {
  if (!threat || !threat.pos || !threat.dir) return false;
  return isAheadOnLine(threat.pos, threat.dir, pos);
}

function pathStep(ctx, start, goal, allowDirt, maxRisk) {
  if (!start || !goal) return null;
  if (samePos(start, goal)) return null;

  var queue = [{ pos: start, first: null }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length && head < PATH_LIMIT; head++) {
    var item = queue[head];
    var dirs = orderedDirs(item.pos, goal);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !inside(next, ctx.map)) continue;
      if (samePos(next, ctx.enemyPos) && ctx.enemyAge <= 3) continue;
      if (isDirt(next, ctx.map)) {
        if (allowDirt) return item.first || next;
        continue;
      }
      if (!passable(next, ctx.map)) continue;
      if (!samePos(next, goal) && riskAt(ctx, next) > maxRisk) continue;

      var first = item.first || next;
      if (samePos(next, goal)) return first;
      seen[k] = true;
      queue.push({ pos: next, first: first });
    }
  }

  return null;
}

function digStep(ctx, start, goal) {
  if (!start || !goal) return null;

  var queue = [{ pos: start, first: null }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length && head < PATH_LIMIT; head++) {
    var item = queue[head];
    var dirs = orderedDirs(item.pos, goal);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !inside(next, ctx.map)) continue;
      if (cell(next, ctx.map) === "x") continue;
      if (samePos(next, ctx.enemyPos) && ctx.enemyAge <= 3) continue;
      if (isDirt(next, ctx.map)) return item.first || next;
      if (!passable(next, ctx.map) || riskAt(ctx, next) > 250) continue;

      var first = item.first || next;
      if (samePos(next, goal)) return first;
      seen[k] = true;
      queue.push({ pos: next, first: first });
    }
  }

  return null;
}

function pathDistance(ctx, start, goal, allowDirt, maxRisk) {
  if (!start || !goal) return -1;
  if (samePos(start, goal)) return 0;

  var queue = [{ pos: start, d: 0 }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length && head < PATH_LIMIT; head++) {
    var item = queue[head];
    var dirs = orderedDirs(item.pos, goal);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !inside(next, ctx.map)) continue;
      if (!allowDirt && isDirt(next, ctx.map)) continue;
      if (!passable(next, ctx.map) && !(allowDirt && isDirt(next, ctx.map))) continue;
      if (samePos(next, ctx.enemyPos) && ctx.enemyAge <= 3) continue;
      if (!samePos(next, goal) && passable(next, ctx.map) && riskAt(ctx, next) > maxRisk) continue;
      if (samePos(next, goal)) return item.d + 1;
      seen[k] = true;
      queue.push({ pos: next, d: item.d + 1 });
    }
  }

  return -1;
}

function pathDistanceFrom(ctx, start, goal, allowDirt) {
  if (!start || !goal) return -1;
  if (samePos(start, goal)) return 0;

  var queue = [{ pos: start, d: 0 }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length && head < PATH_LIMIT; head++) {
    var item = queue[head];
    var dirs = orderedDirs(item.pos, goal);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !inside(next, ctx.map)) continue;
      if (!allowDirt && isDirt(next, ctx.map)) continue;
      if (!passable(next, ctx.map) && !(allowDirt && isDirt(next, ctx.map))) continue;
      if (samePos(next, goal)) return item.d + 1;
      seen[k] = true;
      queue.push({ pos: next, d: item.d + 1 });
    }
  }

  return -1;
}

function orderedDirs(from, goal) {
  if (!goal) return DIRS;
  var primary = Math.abs(goal[0] - from[0]) >= Math.abs(goal[1] - from[1])
    ? (goal[0] >= from[0] ? "right" : "left")
    : (goal[1] >= from[1] ? "down" : "up");
  var secondary = Math.abs(goal[0] - from[0]) < Math.abs(goal[1] - from[1])
    ? (goal[0] >= from[0] ? "right" : "left")
    : (goal[1] >= from[1] ? "down" : "up");

  var out = [primary, secondary, turnLeftOf(primary), turnRightOf(primary)];
  var used = {};
  var finalDirs = [];
  for (var i = 0; i < out.length; i++) {
    if (!used[out[i]]) {
      used[out[i]] = true;
      finalDirs.push(out[i]);
    }
  }
  return finalDirs;
}

function inferBullet(bullet, frame) {
  if (!bullet || !bullet.position) return null;
  var pos = clonePos(bullet.position);
  var dir = normDir(bullet.direction || bullet.dir);

  if (!dir && AG_MEM.lastBullet && AG_MEM.lastBullet.pos && frame - AG_MEM.lastBullet.frame <= 3) {
    var prev = AG_MEM.lastBullet.pos;
    var dx = pos[0] - prev[0];
    var dy = pos[1] - prev[1];
    if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) dir = dx > 0 ? "right" : "left";
    else if (dy !== 0) dir = dy > 0 ? "down" : "up";
  }

  return { pos: pos, dir: dir };
}

function canFreeze(me) {
  return me.skill && me.skill.type === "freeze" && Number(me.skill.remainingCooldownFrames || 0) <= 0 && typeof me.freeze === "function";
}

function isEnemyFrozen(enemy) {
  return !!(enemy && enemy.status && enemy.status.frozen);
}

function exitCount(pos, map) {
  var count = 0;
  for (var i = 0; i < DIRS.length; i++) {
    if (passable(add(pos, delta(DIRS[i])), map)) count++;
  }
  return count;
}

function repeatPenalty(pos) {
  var k = key(pos);
  var count = 0;
  for (var i = 0; i < AG_MEM.recent.length; i++) {
    if (AG_MEM.recent[i] === k) count++;
  }
  return count;
}

function fallback(me, enemy, game) {
  var map = game && game.map ? game.map : [];
  var myPos = me && me.tank ? me.tank.position : null;
  var myDir = me && me.tank ? normDir(me.tank.direction) : "up";
  var enemyTank = enemy && enemy.tank ? enemy.tank : null;

  if (myPos && enemyTank && enemyTank.position && !me.bullet && canShoot(myPos, enemyTank.position, map)) {
    var shotDir = directionTo(myPos, enemyTank.position);
    if (myDir === shotDir && typeof me.fire === "function") {
      me.fire();
      return;
    }
    if (typeof me.turn === "function") {
      me.turn(turnDirection(myDir, shotDir));
      return;
    }
  }

  if (myPos && typeof me.go === "function" && passable(add(myPos, delta(myDir)), map)) me.go();
  else if (typeof me.turn === "function") me.turn("right");
}

function canShoot(a, b, map) {
  if (!a || !b || samePos(a, b)) return false;
  if (!isAligned(a, b)) return false;
  return clearLine(a, b, map);
}

function clearLine(a, b, map) {
  if (!a || !b || samePos(a, b) || !isAligned(a, b)) return false;
  var dir = directionTo(a, b);
  var step = delta(dir);
  var p = add(a, step);
  while (!samePos(p, b)) {
    if (!passable(p, map)) return false;
    p = add(p, step);
  }
  return true;
}

function passable(pos, map) {
  var c = cell(pos, map);
  return c !== null && c !== "x" && c !== "m";
}

function cell(pos, map) {
  if (!inside(pos, map)) return null;
  return map[pos[0]][pos[1]];
}

function inside(pos, map) {
  return !!(pos && map && map[pos[0]] && typeof map[pos[0]][pos[1]] !== "undefined");
}

function isDirt(pos, map) {
  return cell(pos, map) === "m";
}

function isGrass(pos, map) {
  return cell(pos, map) === "o";
}

function isEdge(pos, map) {
  if (!inside(pos, map)) return true;
  var maxX = map.length - 1;
  var maxY = map[pos[0]].length - 1;
  return pos[0] <= 0 || pos[1] <= 0 || pos[0] >= maxX || pos[1] >= maxY;
}

function isAligned(a, b) {
  return !!(a && b && (a[0] === b[0] || a[1] === b[1]));
}

function isAheadOnLine(from, dir, pos) {
  if (!from || !pos) return false;
  if (dir === "up") return pos[0] === from[0] && pos[1] < from[1];
  if (dir === "right") return pos[1] === from[1] && pos[0] > from[0];
  if (dir === "down") return pos[0] === from[0] && pos[1] > from[1];
  if (dir === "left") return pos[1] === from[1] && pos[0] < from[0];
  return false;
}

function directionTo(a, b) {
  if (b[0] > a[0]) return "right";
  if (b[0] < a[0]) return "left";
  if (b[1] > a[1]) return "down";
  return "up";
}

function turnDirection(currentDir, targetDir) {
  var current = dirIndex(currentDir);
  var target = dirIndex(targetDir);
  if (current < 0 || target < 0) return "right";
  var diff = (target - current + 4) % 4;
  return diff === 3 ? "left" : "right";
}

function turnDistance(currentDir, targetDir) {
  var current = dirIndex(currentDir);
  var target = dirIndex(targetDir);
  if (current < 0 || target < 0) return 2;
  var diff = Math.abs(target - current);
  return Math.min(diff, 4 - diff);
}

function dirIndex(dir) {
  for (var i = 0; i < DIRS.length; i++) {
    if (DIRS[i] === dir) return i;
  }
  return -1;
}

function turnLeftOf(dir) {
  if (dir === "up") return "left";
  if (dir === "right") return "up";
  if (dir === "down") return "right";
  return "down";
}

function turnRightOf(dir) {
  if (dir === "up") return "right";
  if (dir === "right") return "down";
  if (dir === "down") return "left";
  return "up";
}

function opposite(dir) {
  if (dir === "up") return "down";
  if (dir === "right") return "left";
  if (dir === "down") return "up";
  return "right";
}

function delta(dir) {
  if (dir === "up") return [0, -1];
  if (dir === "right") return [1, 0];
  if (dir === "down") return [0, 1];
  return [-1, 0];
}

function add(pos, d) {
  return [pos[0] + d[0], pos[1] + d[1]];
}

function samePos(a, b) {
  return !!(a && b && a[0] === b[0] && a[1] === b[1]);
}

function dist(a, b) {
  if (!a || !b) return 999;
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function key(pos) {
  return pos[0] + "," + pos[1];
}

function clonePos(pos) {
  if (!pos) return null;
  return [pos[0], pos[1]];
}

function normDir(dir) {
  if (dir === "up" || dir === "right" || dir === "down" || dir === "left") return dir;
  return "up";
}
