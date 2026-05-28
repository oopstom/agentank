var Brain = {
  lastEnemyPosition: null,
  lastEnemyDirection: null,
  lastSeenFrame: -999,
  lastEnemySkillType: null,
  lastEnemyCloakFrame: -999,
  lastEnemyOverloadFrame: -999,
  lastCloakFrame: -999,
  lastFrame: -1,
  lastMyPosition: null,
  stuckFrames: 0
};

function onIdle(me, enemy, game) {
  enemy = enemy || {};
  game = game || {};

  var frame = game.frames || 0;
  if (frame < Brain.lastFrame || (frame <= 1 && Brain.lastFrame > 12)) {
    resetBrain();
  }
  Brain.lastFrame = frame;

  var map = game.map;
  var myPos = me.tank.position;
  var myDir = me.tank.direction;
  var stuckFrames = updateMyMovement(myPos);
  var target = game.star || null;
  var enemyTank = enemy.tank || null;
  var enemyStatus = enemy.status || {};
  var enemySkill = enemy.skill || {};
  var enemySelfEffect = enemy.effects && enemy.effects.self;

  rememberEnemy(enemyTank, enemyStatus, enemySkill, enemySelfEffect, frame);

  if (me.status && (me.status.frozen || me.status.stunned)) {
    return;
  }

  var readyShot = canShootNow(me);
  var targetInfo = target ? starInfo(myPos, target, enemyTank, map, frame) : null;

  var bulletRisk = bulletThreat(myPos, enemy.bullet, map);
  if (bulletRisk) {
    if (executeEscape(me, myDir, myPos, bulletRisk, map, enemyTank, enemy.bullet, frame, enemy)) return;
    me.turn("right");
    return;
  }

  if (enemyTank && enemyTank.position) {
    var enemyPos = enemyTank.position;
    var shielded = !!(enemy.status && enemy.status.shielded);
    var hasShotLine = canShoot(myPos, enemyPos, map);
    var shotDir = hasShotLine ? directionTo(myPos, enemyPos) : null;
    var canFireNow = readyShot && !shielded && hasShotLine && myDir === shotDir;
    var directAim = enemyDirectAimsAt(myPos, enemyTank, map);

    if (directAim && !canFireNow) {
      var directThreat = {
        source: "aim",
        position: enemyPos,
        direction: directionTo(enemyPos, myPos),
        distance: manhattan(myPos, enemyPos),
        inferred: false,
        urgent: true
      };
      if (executeEscape(me, myDir, myPos, directThreat, map, enemyTank, enemy.bullet, frame, enemy)) return;
      if (canCloak(me) && directThreat.distance > 3) {
        cloakNow(me, frame);
        return;
      }
      me.turn("right");
      return;
    }

    var turnThreat = enemyTurnShotThreat(myPos, enemyTank, map);
    if (turnThreat && !canFireNow && !(targetInfo && targetInfo.myDist !== null && targetInfo.myDist <= 2)) {
      if (executeEscape(me, myDir, myPos, turnThreat, map, enemyTank, enemy.bullet, frame, enemy)) return;
    }

    if (readyShot && !shielded && hasShotLine) {
      var deferForStar = shouldDeferShotForStar(targetInfo, directAim, myDir === shotDir);
      if (!deferForStar) {
        if (myDir === shotDir) {
          me.fire();
        } else {
          me.turn(turnDirection(myDir, shotDir));
        }
        return;
      }
    }

    if (canCloak(me) && shouldProactiveCloak(myPos, enemyTank, target, map, frame, targetInfo)) {
      cloakNow(me, frame);
      return;
    }
  }

  if (tryNearStarContest(me, myDir, myPos, target, targetInfo, map, enemyTank, enemy.bullet, frame, enemy, stuckFrames)) {
    return;
  }

  var laneRisk = inferredLineThreat(myPos, map, enemyTank, frame, enemy);
  if (laneRisk) {
    if (executeEscape(me, myDir, myPos, laneRisk, map, enemyTank, enemy.bullet, frame, enemy)) return;
    if (canCloak(me) && shouldCloakForThreat(laneRisk, enemy, frame) && laneRisk.distance > 3) {
      cloakNow(me, frame);
      return;
    }
    me.turn("right");
    return;
  }

  if (tryRememberedShot(me, myDir, myPos, map, frame, enemyStatus, targetInfo)) {
    return;
  }

  if (target) {
    var aggressiveStar = shouldRaceStar(targetInfo) || shouldBreakStallForStar(targetInfo, stuckFrames);
    if (aggressiveStar && stuckFrames >= 6 && canCloak(me) && targetInfo && targetInfo.myDist !== null && targetInfo.myDist <= 10) {
      cloakNow(me, frame);
      return;
    }

    var next = nextStep(myPos, target, map, enemyTank, enemy.bullet, frame, enemy, {
      aggressive: aggressiveStar,
      currentDir: myDir,
      goal: target
    });

    if (next) {
      var nextDanger = moveDanger(next, map, enemyTank, enemy.bullet, frame, enemy);
      if (nextDanger && isHardDanger(nextDanger)) {
        if (executeEscape(me, myDir, myPos, nextDanger, map, enemyTank, enemy.bullet, frame, enemy)) return;
        me.turn("right");
        return;
      }
      if (nextDanger && canCloak(me) && shouldCloakBeforeStep(myPos, next, target, nextDanger, targetInfo, frame)) {
        cloakNow(me, frame);
        return;
      }
      moveToward(me, myDir, myPos, next);
      return;
    }

    var dig = digStep(myPos, target, map, enemyTank, enemy.bullet, frame, enemy);
    if (dig) {
      if (isDirt(dig, map)) {
        clearDirt(me, myDir, myPos, dig);
      } else {
        var digDanger = moveDanger(dig, map, enemyTank, enemy.bullet, frame, enemy);
        if (digDanger && isHardDanger(digDanger)) {
          if (executeEscape(me, myDir, myPos, digDanger, map, enemyTank, enemy.bullet, frame, enemy)) return;
          me.turn("right");
          return;
        }
        moveToward(me, myDir, myPos, dig);
      }
      return;
    }
  }

  var pressure = pressureStep(myPos, map, enemyTank, enemy.bullet, frame, enemy);
  if (pressure) {
    var pressureDanger = moveDanger(pressure, map, enemyTank, enemy.bullet, frame, enemy);
    if (!pressureDanger || !isHardDanger(pressureDanger)) {
      if (pressureDanger && canCloak(me) && shouldCloakBeforeStep(myPos, pressure, target, pressureDanger, targetInfo, frame)) {
        cloakNow(me, frame);
        return;
      }
      moveToward(me, myDir, myPos, pressure);
      return;
    }
  }

  patrol(me, myDir, myPos, map, enemyTank, enemy.bullet, frame, enemy);
}

function resetBrain() {
  Brain.lastEnemyPosition = null;
  Brain.lastEnemyDirection = null;
  Brain.lastSeenFrame = -999;
  Brain.lastEnemySkillType = null;
  Brain.lastEnemyCloakFrame = -999;
  Brain.lastEnemyOverloadFrame = -999;
  Brain.lastCloakFrame = -999;
  Brain.lastFrame = -1;
  Brain.lastMyPosition = null;
  Brain.stuckFrames = 0;
}

function updateMyMovement(myPos) {
  if (samePos(myPos, Brain.lastMyPosition)) {
    Brain.stuckFrames++;
  } else {
    Brain.lastMyPosition = [myPos[0], myPos[1]];
    Brain.stuckFrames = 0;
  }
  return Brain.stuckFrames;
}

function rememberEnemy(enemyTank, enemyStatus, enemySkill, enemySelfEffect, frame) {
  if (enemySkill && enemySkill.type) {
    Brain.lastEnemySkillType = enemySkill.type;
  }

  if ((enemyStatus && enemyStatus.cloaked) || (enemySkill && enemySkill.activeType === "cloak") || (enemySelfEffect && enemySelfEffect.type === "cloak")) {
    Brain.lastEnemyCloakFrame = frame;
  }

  if ((enemyStatus && enemyStatus.overloaded) || (enemySkill && enemySkill.activeType === "overload") || (enemySelfEffect && enemySelfEffect.type === "overload")) {
    Brain.lastEnemyOverloadFrame = frame;
  }

  if (enemyTank && enemyTank.position) {
    Brain.lastEnemyPosition = [enemyTank.position[0], enemyTank.position[1]];
    Brain.lastEnemyDirection = enemyTank.direction || Brain.lastEnemyDirection;
    Brain.lastSeenFrame = frame;
  }
}

function canCloak(me) {
  return me.skill && me.skill.type === "cloak" && me.skill.remainingCooldownFrames === 0 && typeof me.cloak === "function" && !(me.status && me.status.cloaked);
}

function cloakNow(me, frame) {
  Brain.lastCloakFrame = frame;
  me.cloak();
}

function canShootNow(me) {
  return !me.bullet && !(me.status && me.status.fireLocked);
}

function knownEnemyPosition(enemyTank, frame, maxAge) {
  if (enemyTank && enemyTank.position) return enemyTank.position;
  if (Brain.lastEnemyPosition && frame - Brain.lastSeenFrame <= (maxAge || 12)) return Brain.lastEnemyPosition;
  return null;
}

function starInfo(myPos, star, enemyTank, map, frame) {
  var enemyPos = knownEnemyPosition(enemyTank, frame, 10);
  return {
    myDist: pathDistance(myPos, star, map, null),
    enemyDist: enemyPos ? pathDistance(enemyPos, star, map, myPos) : null,
    enemyPos: enemyPos
  };
}

function shouldRaceStar(info) {
  if (!info || info.myDist === null) return false;
  if (info.myDist <= 5) return true;
  if (info.enemyDist === null) return info.myDist <= 10;
  return info.myDist <= info.enemyDist + 2;
}

function shouldBreakStallForStar(info, stuckFrames) {
  if (!info || info.myDist === null || stuckFrames < 4) return false;
  if (info.myDist <= 7) return true;
  if (stuckFrames >= 8 && info.myDist <= 10) {
    return info.enemyDist === null || info.myDist <= info.enemyDist + 6;
  }
  return false;
}

function shouldDeferShotForStar(info, directAim, alreadyAimed) {
  if (!info || info.myDist === null || directAim) return false;
  var contested = info.enemyDist === null || info.myDist <= info.enemyDist + 2;
  if (!contested) return false;
  if (alreadyAimed) return info.myDist <= 1;
  return info.myDist <= 4;
}

function tryRememberedShot(me, myDir, myPos, map, frame, enemyStatus, targetInfo) {
  if (!canShootNow(me)) return false;
  if (!Brain.lastEnemyPosition || frame - Brain.lastSeenFrame > 10) return false;
  if (enemyStatus && enemyStatus.shielded) return false;
  if (targetInfo && targetInfo.myDist !== null && targetInfo.myDist <= 5) return false;

  var shotTarget = rememberedShotTarget(myPos, map, frame);
  if (!shotTarget) return false;

  var dir = directionTo(myPos, shotTarget);
  if (myDir === dir) {
    me.fire();
    return true;
  }
  if (!targetInfo || targetInfo.myDist === null || targetInfo.myDist > 4) {
    me.turn(turnDirection(myDir, dir));
    return true;
  }
  return false;
}

function tryNearStarContest(me, currentDir, myPos, star, info, map, enemyTank, bullet, frame, enemy, stuckFrames) {
  if (!star || !info || info.myDist === null || info.myDist > 5) return false;

  var contested = info.enemyDist === null || info.myDist <= info.enemyDist + 3 || stuckFrames >= 4;
  if (!contested) return false;

  var next = nextStep(myPos, star, map, enemyTank, bullet, frame, enemy, {
    aggressive: true,
    currentDir: currentDir,
    goal: star,
    nearStar: true
  });
  if (!next) return false;

  var nextDist = pathDistance(next, star, map, knownEnemyPosition(enemyTank, frame, 5));
  if (nextDist === null || nextDist >= info.myDist) return false;

  var danger = moveDanger(next, map, enemyTank, bullet, frame, enemy);
  if (danger && danger.source === "bullet") return false;

  if (danger && danger.source === "aim" && danger.urgent) {
    if (canCloak(me) && info.myDist > 1) {
      cloakNow(me, frame);
      return true;
    }
    return false;
  }

  if (danger && danger.source === "trap" && danger.urgent && info.myDist > 3) return false;

  if (danger && isHardDanger(danger)) {
    if (canCloak(me) && info.myDist > 1) {
      cloakNow(me, frame);
      return true;
    }
    if (info.myDist > 1) return false;
  }

  if (danger && canCloak(me) && info.myDist > 1 && shouldCloakBeforeStep(myPos, next, star, danger, info, frame)) {
    cloakNow(me, frame);
    return true;
  }

  moveToward(me, currentDir, myPos, next);
  return true;
}

function rememberedShotTarget(myPos, map, frame) {
  var age = frame - Brain.lastSeenFrame;
  if (age <= 4 && canShoot(myPos, Brain.lastEnemyPosition, map)) {
    return Brain.lastEnemyPosition;
  }

  var recentCloak = frame - Brain.lastEnemyCloakFrame <= 10;
  if (!recentCloak && age > 6) return null;

  var candidates = hiddenEnemyCandidates(map, frame);
  var best = null;
  var bestScore = 999999;
  for (var i = 0; i < candidates.length; i++) {
    var candidate = candidates[i];
    if (!canShoot(myPos, candidate, map)) continue;
    var dist = manhattan(myPos, candidate);
    if (dist > 12) continue;
    var score = dist + candidate[2] * 2;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function moveDanger(pos, map, enemyTank, bullet, frame, enemy) {
  var bulletRisk = bulletThreat(pos, bullet, map);
  if (bulletRisk) return bulletRisk;

  if (enemyDirectAimsAt(pos, enemyTank, map)) {
    return {
      source: "aim",
      position: enemyTank.position,
      direction: directionTo(enemyTank.position, pos),
      distance: manhattan(enemyTank.position, pos),
      inferred: false,
      urgent: manhattan(enemyTank.position, pos) <= 10
    };
  }

  var turnShot = enemyTurnShotThreat(pos, enemyTank, map);
  if (turnShot) return turnShot;

  if (!(enemyTank && enemyTank.position)) {
    var hiddenThreat = hiddenEnemyThreat(pos, map, frame);
    if (hiddenThreat) return hiddenThreat;
  }

  var trapThreat = edgeTrapThreat(pos, map, enemyTank, frame);
  if (trapThreat) return trapThreat;

  return inferredLineThreat(pos, map, enemyTank, frame, enemy);
}

function isHardDanger(danger) {
  if (!danger) return false;
  if (danger.source === "bullet") return true;
  if (danger.source === "aim" && danger.urgent) return true;
  if (danger.source === "lane" && danger.urgent && danger.distance <= 4) return true;
  if (danger.source === "hiddenLane" && danger.urgent && danger.distance <= 5) return true;
  return false;
}

function inferredLineThreat(pos, map, enemyTank, frame, enemy) {
  if (!(enemyTank && enemyTank.position)) {
    var hiddenThreat = hiddenEnemyThreat(pos, map, frame);
    if (hiddenThreat) return hiddenThreat;
  }

  var enemyPos = knownEnemyPosition(enemyTank, frame, 12);
  if (!enemyPos || samePos(pos, enemyPos) || !isAligned(pos, enemyPos)) return null;
  if (!clearLine(enemyPos, pos, map)) return null;

  var dist = manhattan(enemyPos, pos);
  var recentCloak = frame - Brain.lastEnemyCloakFrame <= 8;
  var recentOverload = frame - Brain.lastEnemyOverloadFrame <= 10;
  var hidden = !(enemyTank && enemyTank.position);
  var recentSeen = frame - Brain.lastSeenFrame <= (recentCloak ? 12 : 8);
  var enemyStatus = enemy && enemy.status ? enemy.status : {};
  var enemySkill = enemy && enemy.skill ? enemy.skill : {};
  var activeCloak = recentCloak || enemyStatus.cloaked || enemySkill.activeType === "cloak";
  var activeOverload = recentOverload || enemyStatus.overloaded || enemySkill.activeType === "overload";

  if (dist > (activeOverload ? 12 : 10)) return null;

  var laneDir = directionTo(enemyPos, pos);
  if (enemyTank && enemyTank.direction) {
    if (laneDir !== enemyTank.direction && !(activeOverload && dist <= 5)) return null;
  } else if (!recentSeen) {
    return null;
  }

  return {
    source: "lane",
    position: enemyPos,
    direction: laneDir,
    distance: dist,
    inferred: true,
    hidden: hidden,
    recentCloak: activeCloak,
    recentOverload: activeOverload,
    urgent: dist <= 5 || activeCloak || activeOverload
  };
}

function hiddenEnemyThreat(pos, map, frame) {
  if (!Brain.lastEnemyPosition) return null;
  var age = frame - Brain.lastSeenFrame;
  if (age < 0 || age > 10) return null;

  var recentCloak = frame - Brain.lastEnemyCloakFrame <= 10;
  if (!recentCloak && age > 4) return null;

  var candidates = hiddenEnemyCandidates(map, frame);
  var best = null;
  var bestScore = 999999;
  for (var i = 0; i < candidates.length; i++) {
    var candidate = candidates[i];
    if (samePos(candidate, pos) || !isAligned(candidate, pos)) continue;
    if (!clearLine(candidate, pos, map)) continue;

    var dist = manhattan(candidate, pos);
    if (dist > (recentCloak ? 10 : 7)) continue;

    var score = dist + candidate[2] * 3;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  if (!best) return null;
  var distance = manhattan(best, pos);
  return {
    source: "hiddenLane",
    position: best,
    direction: directionTo(best, pos),
    distance: distance,
    inferred: true,
    hidden: true,
    recentCloak: recentCloak,
    urgent: recentCloak || distance <= 5
  };
}

function hiddenEnemyCandidates(map, frame) {
  var out = [];
  var seen = {};
  if (!Brain.lastEnemyPosition) return out;

  var age = frame - Brain.lastSeenFrame;
  if (age < 0 || age > 10) return out;

  function addCandidate(pos, cost) {
    if (!isOpen(pos, map)) return;
    var k = key(pos);
    if (seen[k] !== undefined && seen[k] <= cost) return;
    seen[k] = cost;
    out.push([pos[0], pos[1], cost]);
  }

  addCandidate(Brain.lastEnemyPosition, 0);

  if (Brain.lastEnemyDirection) {
    var projected = [Brain.lastEnemyPosition[0], Brain.lastEnemyPosition[1]];
    var forward = delta(Brain.lastEnemyDirection);
    var maxForward = Math.min(age + 1, 9);
    for (var step = 1; step <= maxForward; step++) {
      var next = add(projected, forward);
      if (!isOpen(next, map)) break;
      projected = next;
      addCandidate(projected, step);

      var left = add(projected, delta(turnLeftOf(Brain.lastEnemyDirection)));
      var right = add(projected, delta(turnRightOf(Brain.lastEnemyDirection)));
      addCandidate(left, step + 1);
      addCandidate(right, step + 1);
    }
  }

  if (frame - Brain.lastEnemyCloakFrame <= 10) {
    var queue = [{ pos: Brain.lastEnemyPosition, depth: 0 }];
    var bfsSeen = {};
    bfsSeen[key(Brain.lastEnemyPosition)] = true;
    var maxDepth = Math.min(age + 1, 5);
    for (var head = 0; head < queue.length; head++) {
      var item = queue[head];
      addCandidate(item.pos, item.depth + 2);
      if (item.depth >= maxDepth) continue;

      var dirs = ["up", "right", "down", "left"];
      for (var i = 0; i < dirs.length; i++) {
        var nextPos = add(item.pos, delta(dirs[i]));
        var nextKey = key(nextPos);
        if (bfsSeen[nextKey] || !isOpen(nextPos, map)) continue;
        bfsSeen[nextKey] = true;
        queue.push({ pos: nextPos, depth: item.depth + 1 });
      }
    }
  }

  return out;
}

function edgeTrapThreat(pos, map, enemyTank, frame) {
  if (!pos || !isOpen(pos, map)) return null;
  if (safeExitCount(pos, map) > 2 && !nearBorder(pos, map)) return null;

  var enemyPos = knownEnemyPosition(enemyTank, frame, 4);
  if (!enemyPos) return null;

  var candidates = [enemyPos];
  var dirs = ["up", "right", "down", "left"];
  for (var i = 0; i < dirs.length; i++) {
    var nextEnemy = add(enemyPos, delta(dirs[i]));
    if (isOpen(nextEnemy, map)) candidates.push(nextEnemy);
  }

  var best = null;
  var bestDist = 999999;
  for (var j = 0; j < candidates.length; j++) {
    var candidate = candidates[j];
    if (samePos(candidate, pos) || !isAligned(candidate, pos)) continue;
    if (!clearLine(candidate, pos, map)) continue;
    var dist = manhattan(candidate, pos);
    if (dist > 8) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }

  if (!best) return null;

  return {
    source: "trap",
    position: best,
    direction: directionTo(best, pos),
    distance: bestDist,
    inferred: true,
    urgent: bestDist <= 5 || safeExitCount(pos, map) <= 1
  };
}

function enemyDirectAimsAt(pos, enemyTank, map) {
  if (!enemyTank || !enemyTank.position || !enemyTank.direction) return false;
  if (!canShoot(enemyTank.position, pos, map)) return false;
  return directionTo(enemyTank.position, pos) === enemyTank.direction;
}

function enemyTurnShotThreat(pos, enemyTank, map) {
  if (!enemyTank || !enemyTank.position || !enemyTank.direction) return null;
  if (!canShoot(enemyTank.position, pos, map)) return null;
  var dist = manhattan(enemyTank.position, pos);
  if (dist > 5) return null;
  var needed = directionTo(enemyTank.position, pos);
  if (needed === enemyTank.direction) return null;
  if (needed !== turnLeftOf(enemyTank.direction) && needed !== turnRightOf(enemyTank.direction)) return null;
  return {
    source: "turnshot",
    position: enemyTank.position,
    direction: needed,
    distance: dist,
    inferred: true,
    urgent: dist <= 3
  };
}

function shouldCloakForThreat(threat, enemy, frame) {
  if (!threat || threat.source === "bullet" || threat.source === "aim") return false;
  if (threat.recentCloak || threat.recentOverload || threat.hidden) return threat.distance <= 10;
  return threat.distance <= 7 || threat.urgent || frame - Brain.lastCloakFrame > 28;
}

function shouldProactiveCloak(myPos, enemyTank, star, map, frame, info) {
  if (!enemyTank || !enemyTank.position) return false;
  if (frame - Brain.lastCloakFrame < 28) return false;
  if (enemyDirectAimsAt(myPos, enemyTank, map)) return false;

  var enemyPos = enemyTank.position;
  var dist = manhattan(myPos, enemyPos);

  if (dist <= 4) return true;

  if (dist <= 7 && isAligned(myPos, enemyPos) && clearLine(enemyPos, myPos, map)) {
    return true;
  }

  if (star && info && info.myDist !== null && info.enemyDist !== null) {
    var contested = info.myDist <= info.enemyDist + 2 && info.myDist >= 3 && info.myDist <= 8;
    if (contested && canShoot(enemyPos, star, map) && manhattan(enemyPos, star) <= 10) {
      return true;
    }
  }

  if ((Brain.lastEnemySkillType === "freeze" || Brain.lastEnemySkillType === "stun" || Brain.lastEnemySkillType === "poison" || Brain.lastEnemySkillType === "overload") && dist <= 8) {
    return true;
  }

  return false;
}

function shouldCloakBeforeStep(myPos, next, star, danger, info, frame) {
  if (!danger || danger.source === "bullet" || danger.source === "aim") return false;
  if (info && info.myDist !== null && info.myDist <= 2) return false;
  if (frame - Brain.lastCloakFrame < 28) return false;
  if (danger.source === "lane") {
    return danger.distance <= 8 || danger.hidden || danger.recentOverload || danger.recentCloak;
  }
  if (danger.source === "hiddenLane") {
    return danger.distance <= 8 || danger.recentCloak;
  }
  if (danger.source === "trap") {
    return danger.distance <= 6;
  }
  if (danger.source === "turnshot") {
    return danger.distance <= 5 && (!info || info.myDist === null || info.myDist > 3);
  }
  return false;
}

function executeEscape(me, currentDir, myPos, threat, map, enemyTank, enemyBullet, frame, enemy) {
  var safe = safeEscape(myPos, currentDir, threat, map, enemyTank, enemyBullet, frame, enemy);
  if (!safe) return false;

  var dir = directionTo(myPos, safe);
  if (currentDir === dir) {
    me.go();
  } else {
    me.turn(turnDirection(currentDir, dir));
  }
  return true;
}

function safeEscape(myPos, myDir, threat, map, enemyTank, enemyBullet, frame, enemy) {
  var avoid = knownEnemyPosition(enemyTank, frame, 8);
  var choices = [
    myDir,
    turnLeftOf(threat.direction),
    turnRightOf(threat.direction),
    opposite(threat.direction),
    turnLeftOf(myDir),
    turnRightOf(myDir)
  ];
  var seen = {};
  var best = null;
  var bestScore = -999999;

  for (var i = 0; i < choices.length; i++) {
    var dir = choices[i];
    if (!dir || seen[dir]) continue;
    seen[dir] = true;

    var pos = add(myPos, delta(dir));
    if (!isOpen(pos, map)) continue;
    if (avoid && samePos(pos, avoid)) continue;
    if (enemyBullet && bulletThreat(pos, enemyBullet, map)) continue;
    if (bulletThreat(pos, { position: threat.position, direction: threat.direction }, map)) continue;

    var danger = moveDanger(pos, map, enemyTank, enemyBullet, frame, enemy);
    if (danger && isHardDanger(danger)) continue;

    var score = 0;
    score += manhattan(pos, threat.position) * 3;
    if (!isAligned(pos, threat.position)) score += 18;
    if (dir === myDir) score += threat.urgent ? 10 : 4;
    if (danger && danger.source === "turnshot") score -= 6;
    if (danger && danger.source === "lane") score -= danger.urgent ? 9 : 3;
    if (danger && danger.source === "hiddenLane") score -= danger.urgent ? 10 : 4;
    if (danger && danger.source === "trap") score -= danger.urgent ? 12 : 5;
    if (threat.recentOverload && !isAligned(pos, threat.position)) score += 8;
    if (frame - Brain.lastSeenFrame > 8 && avoid) score += manhattan(pos, avoid) > manhattan(myPos, avoid) ? 3 : -3;

    if (score > bestScore) {
      bestScore = score;
      best = pos;
    }
  }

  return best;
}

function bulletThreat(pos, bullet, map) {
  if (!bullet || !bullet.position) return null;

  var bulletPos = bullet.position;
  var bulletDir = bullet.direction || bullet.dir || null;
  if (bulletDir) {
    if (!isAheadOnLine(bulletPos, bulletDir, pos)) return null;
    if (!clearLine(bulletPos, pos, map)) return null;
    return {
      source: "bullet",
      position: bulletPos,
      direction: bulletDir,
      distance: manhattan(bulletPos, pos),
      urgent: manhattan(bulletPos, pos) <= 4
    };
  }

  if (isAligned(pos, bulletPos) && clearLine(bulletPos, pos, map) && manhattan(pos, bulletPos) <= 6) {
    return {
      source: "bullet",
      position: bulletPos,
      direction: directionTo(bulletPos, pos),
      distance: manhattan(pos, bulletPos),
      urgent: manhattan(pos, bulletPos) <= 4
    };
  }

  return null;
}

function moveToward(me, currentDir, from, to) {
  var dir = directionTo(from, to);
  if (currentDir === dir) {
    me.go();
  } else {
    me.turn(turnDirection(currentDir, dir));
  }
}

function patrol(me, currentDir, position, map, enemyTank, bullet, frame, enemy) {
  var forward = add(position, delta(currentDir));
  var avoid = knownEnemyPosition(enemyTank, frame, 8);
  var danger = moveDanger(forward, map, enemyTank, bullet, frame, enemy);
  if (isOpen(forward, map) && !(avoid && samePos(forward, avoid)) && (!danger || !isHardDanger(danger))) {
    me.go();
  } else {
    var step = leastBadNeighbor(position, currentDir, map, enemyTank, bullet, frame, enemy);
    if (step) moveToward(me, currentDir, position, step);
    else me.turn("right");
  }
}

function clearDirt(me, currentDir, from, dirtPos) {
  var dir = directionTo(from, dirtPos);
  if (currentDir !== dir) {
    me.turn(turnDirection(currentDir, dir));
    return;
  }

  if (canShootNow(me)) {
    me.fire();
  }
}

function nextStep(start, goal, map, enemyTank, bullet, frame, enemy, opts) {
  if (!goal || samePos(start, goal)) return null;
  opts = opts || {};

  var avoid = knownEnemyPosition(enemyTank, frame, 8);
  var queue = [{ pos: start, first: null, cost: 0, depth: 0 }];
  var bestCost = {};
  bestCost[key(start)] = 0;
  var iterations = 0;

  while (queue.length && iterations < 600) {
    iterations++;
    var bestIndex = 0;
    for (var q = 1; q < queue.length; q++) {
      if (queue[q].cost < queue[bestIndex].cost) bestIndex = q;
    }
    var item = queue.splice(bestIndex, 1)[0];
    if (samePos(item.pos, goal)) return item.first;
    if (item.depth > 36) continue;

    var dirs = orderedDirs(item.pos, goal);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (!isOpen(next, map)) continue;
      if (avoid && samePos(next, avoid)) continue;

      var danger = moveDanger(next, map, enemyTank, bullet, frame, enemy);
      var risk = 0;
      if (danger) {
        if (danger.source === "trap" && !danger.urgent) {
          risk += opts.nearStar ? 3 : 6;
        } else {
          if (danger.source === "bullet") continue;
          if (danger.source === "aim" && danger.urgent) continue;
          if (!opts.aggressive) continue;
          risk += danger.urgent ? 22 : 7;
          if (danger.hidden) risk += 8;
          if (danger.recentOverload) risk += 10;
          if (danger.source === "turnshot") risk += 5;
          if (danger.source === "trap") risk += 8;
        }
      }

      var first = item.first || next;
      var turnPenalty = 0;
      if (!item.first && opts.currentDir && directionTo(start, next) !== opts.currentDir) turnPenalty = 2;
      var goalBias = manhattan(next, goal);
      var cost = item.cost + 10 + risk + turnPenalty + goalBias;

      if (bestCost[k] !== undefined && bestCost[k] <= cost) continue;
      bestCost[k] = cost;
      queue.push({ pos: next, first: first, cost: cost, depth: item.depth + 1 });
    }
  }
  return null;
}

function digStep(start, goal, map, enemyTank, bullet, frame, enemy) {
  if (!goal || !inside(goal, map) || map[goal[0]][goal[1]] === "x") return null;

  var queue = [{ pos: start, first: null, depth: 0 }];
  var seen = {};
  seen[key(start)] = true;
  var avoid = knownEnemyPosition(enemyTank, frame, 8);

  for (var head = 0; head < queue.length; head++) {
    var item = queue[head];
    if (item.depth > 28) continue;
    if (samePos(item.pos, goal)) return item.first;

    var dirs = orderedDirs(item.pos, goal);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !inside(next, map) || map[next[0]][next[1]] === "x") continue;
      if (avoid && samePos(next, avoid)) continue;
      if (!isDirt(next, map)) {
        var danger = moveDanger(next, map, enemyTank, bullet, frame, enemy);
        if (danger && isHardDanger(danger)) continue;
      }
      seen[k] = true;
      queue.push({ pos: next, first: item.first || next, depth: item.depth + 1 });
    }
  }

  return null;
}

function pressureStep(start, map, enemyTank, bullet, frame, enemy) {
  var target = knownEnemyPosition(enemyTank, frame, 12);
  if (!target) return null;
  if (frame - Brain.lastSeenFrame > 14) return null;

  var queue = [{ pos: start, first: null, depth: 0 }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length; head++) {
    var item = queue[head];
    if (item.depth > 8) continue;
    if (!samePos(item.pos, start) && canShoot(item.pos, target, map) && manhattan(item.pos, target) <= 10) {
      return item.first;
    }

    var dirs = orderedDirs(item.pos, target);
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !isOpen(next, map)) continue;
      if (samePos(next, target)) continue;
      var danger = moveDanger(next, map, enemyTank, bullet, frame, enemy);
      if (danger && isHardDanger(danger)) continue;
      seen[k] = true;
      queue.push({ pos: next, first: item.first || next, depth: item.depth + 1 });
    }
  }

  return null;
}

function leastBadNeighbor(position, currentDir, map, enemyTank, bullet, frame, enemy) {
  var dirs = [currentDir, turnLeftOf(currentDir), turnRightOf(currentDir), opposite(currentDir)];
  var best = null;
  var bestScore = -999999;
  var avoid = knownEnemyPosition(enemyTank, frame, 8);

  for (var i = 0; i < dirs.length; i++) {
    var next = add(position, delta(dirs[i]));
    if (!isOpen(next, map)) continue;
    if (avoid && samePos(next, avoid)) continue;
    var danger = moveDanger(next, map, enemyTank, bullet, frame, enemy);
    if (danger && isHardDanger(danger)) continue;
    var score = 0;
    if (!danger) score += 10;
    if (dirs[i] === currentDir) score += 3;
    var enemyPos = knownEnemyPosition(enemyTank, frame, 12);
    if (enemyPos) {
      if (!isAligned(next, enemyPos)) score += 4;
      score += Math.min(8, manhattan(next, enemyPos));
    }
    if (score > bestScore) {
      bestScore = score;
      best = next;
    }
  }

  return best;
}

function safeExitCount(pos, map) {
  var count = 0;
  var dirs = ["up", "right", "down", "left"];
  for (var i = 0; i < dirs.length; i++) {
    if (isOpen(add(pos, delta(dirs[i])), map)) count++;
  }
  return count;
}

function nearBorder(pos, map) {
  if (!pos || !map) return false;
  var width = map.length || 0;
  var height = map[0] ? map[0].length : 0;
  return pos[0] <= 1 || pos[1] <= 1 || pos[0] >= width - 2 || pos[1] >= height - 2;
}

function pathDistance(start, goal, map, avoid) {
  if (!start || !goal || !isOpen(start, map) || !isOpen(goal, map)) return null;
  var queue = [{ pos: start, depth: 0 }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length; head++) {
    var item = queue[head];
    if (samePos(item.pos, goal)) return item.depth;
    if (item.depth > 40) continue;
    var dirs = ["up", "right", "down", "left"];
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !isOpen(next, map)) continue;
      if (avoid && samePos(next, avoid)) continue;
      seen[k] = true;
      queue.push({ pos: next, depth: item.depth + 1 });
    }
  }
  return null;
}

function canShoot(a, b, map) {
  if (!isAligned(a, b) || samePos(a, b)) return false;
  return clearLine(a, b, map);
}

function clearLine(a, b, map) {
  if (!isAligned(a, b) || samePos(a, b)) return false;
  var dir = directionTo(a, b);
  var step = delta(dir);
  var pos = add(a, step);
  while (!samePos(pos, b)) {
    if (!isOpen(pos, map)) return false;
    pos = add(pos, step);
  }
  return true;
}

function isAheadOnLine(from, dir, pos) {
  if (dir === "up") return pos[0] === from[0] && pos[1] < from[1];
  if (dir === "right") return pos[1] === from[1] && pos[0] > from[0];
  if (dir === "down") return pos[0] === from[0] && pos[1] > from[1];
  if (dir === "left") return pos[1] === from[1] && pos[0] < from[0];
  return false;
}

function orderedDirs(from, goal) {
  var dirs = [];
  if (!goal) return ["up", "right", "down", "left"];
  if (Math.abs(goal[0] - from[0]) >= Math.abs(goal[1] - from[1])) {
    dirs.push(goal[0] >= from[0] ? "right" : "left");
    dirs.push(goal[1] >= from[1] ? "down" : "up");
  } else {
    dirs.push(goal[1] >= from[1] ? "down" : "up");
    dirs.push(goal[0] >= from[0] ? "right" : "left");
  }
  dirs.push(turnLeftOf(dirs[0]));
  dirs.push(turnRightOf(dirs[0]));
  return uniqueDirs(dirs);
}

function uniqueDirs(dirs) {
  var out = [];
  var seen = {};
  for (var i = 0; i < dirs.length; i++) {
    if (!seen[dirs[i]]) {
      seen[dirs[i]] = true;
      out.push(dirs[i]);
    }
  }
  return out;
}

function isAligned(a, b) {
  return a && b && (a[0] === b[0] || a[1] === b[1]);
}

function directionTo(a, b) {
  if (b[0] > a[0]) return "right";
  if (b[0] < a[0]) return "left";
  if (b[1] > a[1]) return "down";
  return "up";
}

function turnDirection(currentDir, targetDir) {
  var dirs = ["up", "right", "down", "left"];
  var current = dirs.indexOf(currentDir);
  var target = dirs.indexOf(targetDir);
  if (current < 0 || target < 0) return "right";
  var diff = (target - current + 4) % 4;
  return diff === 3 ? "left" : "right";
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

function inside(pos, map) {
  return !!(map && map[pos[0]] && typeof map[pos[0]][pos[1]] !== "undefined");
}

function isOpen(pos, map) {
  return inside(pos, map) && map[pos[0]][pos[1]] !== "x" && map[pos[0]][pos[1]] !== "m";
}

function isDirt(pos, map) {
  return inside(pos, map) && map[pos[0]][pos[1]] === "m";
}

function samePos(a, b) {
  return a && b && a[0] === b[0] && a[1] === b[1];
}

function manhattan(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function key(pos) {
  return pos[0] + "," + pos[1];
}
