var Brain = {
  lastEnemyPosition: null,
  lastEnemyDirection: null,
  lastSeenFrame: -999,
  lastEnemySkillType: null,
  lastEnemyCloakFrame: -999,
  lastEnemyOverloadFrame: -999
};

function onIdle(me, enemy, game) {
  var myPos = me.tank.position;
  var myDir = me.tank.direction;
  var enemyTank = enemy.tank;
  var map = game.map;
  var frame = game.frames || 0;
  var enemyStatus = enemy.status || {};
  var enemySkill = enemy.skill || {};
  var enemySelfEffect = enemy.effects && enemy.effects.self;

  if (enemySkill.type) {
    Brain.lastEnemySkillType = enemySkill.type;
  }

  if (enemyStatus.cloaked || enemySkill.activeType === "cloak" || (enemySelfEffect && enemySelfEffect.type === "cloak")) {
    Brain.lastEnemyCloakFrame = frame;
  }

  if (enemyStatus.overloaded || enemySkill.activeType === "overload" || (enemySelfEffect && enemySelfEffect.type === "overload")) {
    Brain.lastEnemyOverloadFrame = frame;
  }

  if (enemyTank && enemyTank.position) {
    Brain.lastEnemyPosition = [enemyTank.position[0], enemyTank.position[1]];
    Brain.lastEnemyDirection = enemyTank.direction || Brain.lastEnemyDirection;
    Brain.lastSeenFrame = frame;
  }

  if (me.status && (me.status.frozen || me.status.stunned)) {
    return;
  }

  var threat = bulletThreat(myPos, enemy.bullet, map) || inferredLineThreat(myPos, map, enemyTank, frame, enemy);
  if (threat) {
    if (canFreeze(me) && shouldFreezeThreat(threat, enemy, frame)) {
      me.freeze();
      return;
    }

    if (executeEscape(me, myDir, myPos, threat, map, enemyTank, enemy.bullet, frame)) return;
    me.turn("right");
    return;
  }

  if (enemyTank && enemyTank.position) {
    var enemyPos = enemyTank.position;
    var readyShot = !me.bullet && !(me.status && me.status.fireLocked);
    var shielded = enemy.status && enemy.status.shielded;
    var hasShotLine = canShoot(myPos, enemyPos, map);
    var shotDir = hasShotLine ? directionTo(myPos, enemyPos) : null;
    var canFireNow = readyShot && !shielded && hasShotLine && myDir === shotDir;

    if (canFreeze(me) && shouldFreezeVisible(myPos, myDir, enemyTank, enemy, map, readyShot, hasShotLine, shotDir, frame)) {
      if (readyShot && hasShotLine && myDir === shotDir && !shielded) {
        me.freeze();
        me.fire();
      } else {
        me.freeze();
      }
      return;
    }

    if (enemyCanShootMe(myPos, enemyTank, map) && !canFireNow) {
      if (canFreeze(me) && manhattan(myPos, enemyPos) <= 8) {
        me.freeze();
        return;
      }

      var escapeThreat = {
        position: enemyPos,
        direction: directionTo(enemyPos, myPos),
        distance: manhattan(myPos, enemyPos),
        inferred: true,
        urgent: true
      };
      if (executeEscape(me, myDir, myPos, escapeThreat, map, enemyTank, enemy.bullet, frame)) return;
      me.turn("right");
      return;
    }

    if (readyShot && !shielded && hasShotLine) {
      if (myDir === shotDir) {
        if (canFreeze(me) && !isEnemyFrozen(enemy) && manhattan(myPos, enemyPos) <= 8) {
          me.freeze();
          me.fire();
        } else {
          me.fire();
        }
      } else {
        if (canFreeze(me) && enemyCanShootMe(myPos, enemyTank, map) && manhattan(myPos, enemyPos) <= 6) {
          me.freeze();
          return;
        }
        me.turn(turnDirection(myDir, shotDir));
      }
      return;
    }

    if (canFreeze(me) && enemyCanShootMe(myPos, enemyTank, map) && manhattan(myPos, enemyPos) <= 6) {
      me.freeze();
      return;
    }

    if (canFreeze(me) && shouldUseReadyFreeze(myPos, myDir, enemyTank, enemy, game, map, readyShot, hasShotLine, shotDir, frame)) {
      me.freeze();
      return;
    }
  }

  var target = game.star || null;
  var next = target && nextStep(myPos, target, map, enemyTank, enemy.bullet, frame);
  if (next) {
    var nextDanger = moveDanger(next, map, enemyTank, enemy.bullet, frame, enemy);
    if (nextDanger) {
      if (canFreeze(me) && shouldFreezeThreat(nextDanger, enemy, frame)) {
        me.freeze();
        return;
      }
      if (executeEscape(me, myDir, myPos, nextDanger, map, enemyTank, enemy.bullet, frame)) return;
      me.turn("right");
      return;
    }
    if (enemyAimsAt(next, enemyTank, map) && canFreeze(me)) {
      me.freeze();
      return;
    }
    moveToward(me, myDir, myPos, next);
    return;
  }

  var dig = target && digStep(myPos, target, map, enemyTank, enemy.bullet, frame);
  if (dig) {
    if (isDirt(dig, map)) {
      clearDirt(me, myDir, myPos, dig);
    } else {
      var digDanger = moveDanger(dig, map, enemyTank, enemy.bullet, frame, enemy);
      if (digDanger) {
        if (canFreeze(me) && shouldFreezeThreat(digDanger, enemy, frame)) {
          me.freeze();
          return;
        }
        if (executeEscape(me, myDir, myPos, digDanger, map, enemyTank, enemy.bullet, frame)) return;
        me.turn("right");
        return;
      }
      if (enemyAimsAt(dig, enemyTank, map) && canFreeze(me)) {
        me.freeze();
        return;
      }
      moveToward(me, myDir, myPos, dig);
    }
    return;
  }

  var pressure = pressureStep(myPos, map, enemyTank, enemy.bullet, frame, enemy);
  if (pressure) {
    moveToward(me, myDir, myPos, pressure);
    return;
  }

  patrol(me, myDir, myPos, map, enemyTank, enemy.bullet, frame, enemy);
}

function canFreeze(me) {
  return me.skill && me.skill.type === "freeze" && me.skill.remainingCooldownFrames === 0 && typeof me.freeze === "function";
}

function isEnemyFrozen(enemy) {
  return !!(enemy.status && enemy.status.frozen);
}

function knownEnemyPosition(enemyTank) {
  if (enemyTank && enemyTank.position) return enemyTank.position;
  return Brain.lastEnemyPosition;
}

function moveDanger(pos, map, enemyTank, bullet, frame, enemy) {
  var bulletRisk = bulletThreat(pos, bullet, map);
  if (bulletRisk && bulletRisk.distance <= 8) return bulletRisk;

  if (enemyAimsAt(pos, enemyTank, map)) {
    return {
      position: enemyTank.position,
      direction: directionTo(enemyTank.position, pos),
      distance: manhattan(enemyTank.position, pos),
      inferred: true,
      urgent: manhattan(enemyTank.position, pos) <= 6
    };
  }

  return inferredLineThreat(pos, map, enemyTank, frame, enemy);
}

function inferredLineThreat(pos, map, enemyTank, frame, enemy) {
  var enemyPos = enemyTank && enemyTank.position ? enemyTank.position : Brain.lastEnemyPosition;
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

function enemyCanShootMe(myPos, enemyTank, map) {
  if (!enemyTank || !enemyTank.position) return false;
  if (!canShoot(enemyTank.position, myPos, map)) return false;
  return directionTo(enemyTank.position, myPos) === enemyTank.direction;
}

function shouldFreezeThreat(threat, enemy, frame) {
  if (!threat || !threat.inferred || isEnemyFrozen(enemy)) return false;
  if (threat.recentCloak || threat.recentOverload || threat.hidden) return threat.distance <= 10;
  return threat.distance <= 8 || threat.urgent;
}

function shouldFreezeVisible(myPos, myDir, enemyTank, enemy, map, readyShot, hasShotLine, shotDir, frame) {
  if (!enemyTank || !enemyTank.position || isEnemyFrozen(enemy)) return false;
  var dist = manhattan(myPos, enemyTank.position);
  var enemyStatus = enemy.status || {};
  var enemySkill = enemy.skill || {};
  var recentlyPowered = enemyStatus.overloaded || enemySkill.activeType === "overload" || frame - Brain.lastEnemyOverloadFrame <= 10;

  if (enemyCanShootMe(myPos, enemyTank, map) && dist <= 10) return true;
  if (recentlyPowered && isAligned(myPos, enemyTank.position) && clearLine(enemyTank.position, myPos, map) && dist <= 12) return true;
  if (readyShot && hasShotLine && shotDir !== myDir && dist <= 5) return true;
  return false;
}

function shouldUseReadyFreeze(myPos, myDir, enemyTank, enemy, game, map, readyShot, hasShotLine, shotDir, frame) {
  if (!enemyTank || !enemyTank.position || isEnemyFrozen(enemy)) return false;

  var target = game.star || null;
  if (canTakeImmediateSafeStar(myPos, myDir, target, map, enemyTank, enemy.bullet, frame, enemy)) return false;

  var enemyPos = enemyTank.position;
  var dist = manhattan(myPos, enemyPos);

  if (dist <= 10) return true;
  if (hasShotLine && readyShot && shotDir !== myDir && dist <= 12) return true;
  if (isAligned(myPos, enemyPos) && clearLine(enemyPos, myPos, map) && dist <= 12) return true;
  if (target && manhattan(enemyPos, target) < manhattan(myPos, target) && dist <= 14) return true;
  if (frame - Brain.lastEnemyCloakFrame <= 8 && dist <= 12) return true;
  return false;
}

function canTakeImmediateSafeStar(myPos, myDir, target, map, enemyTank, bullet, frame, enemy) {
  if (!target) return false;
  var forward = add(myPos, delta(myDir));
  if (!samePos(forward, target) || !isOpen(forward, map)) return false;
  return !moveDanger(forward, map, enemyTank, bullet, frame, enemy);
}

function executeEscape(me, currentDir, myPos, threat, map, enemyTank, enemyBullet, frame) {
  var safe = safeEscape(myPos, currentDir, threat, map, enemyTank);
  if (!safe) return false;

  var dir = directionTo(myPos, safe);
  if (currentDir === dir) {
    me.go();
    return true;
  }

  if (threat.urgent && canFreeze(me) && threat.inferred) {
    me.freeze();
    return true;
  }

  me.turn(turnDirection(currentDir, dir));
  return true;
}

function safeEscape(myPos, myDir, threat, map, enemyTank) {
  var avoid = knownEnemyPosition(enemyTank);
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
    if (bulletThreat(pos, { position: threat.position, direction: threat.direction }, map)) continue;

    var score = manhattan(pos, threat.position);
    if (!isAligned(pos, threat.position)) score += 5;
    if (dir === myDir) score += threat.urgent ? 12 : 3;
    if (threat.recentOverload && !isAligned(pos, threat.position)) score += 4;
    if (threat.urgent && dir !== myDir) score -= 6;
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
      position: bulletPos,
      direction: bulletDir,
      distance: manhattan(bulletPos, pos)
    };
  }

  if (isAligned(pos, bulletPos) && clearLine(bulletPos, pos, map) && manhattan(pos, bulletPos) <= 5) {
    return {
      position: bulletPos,
      direction: directionTo(bulletPos, pos),
      distance: manhattan(pos, bulletPos)
    };
  }

  return null;
}

function faceOrFire(me, currentDir, targetDir) {
  if (currentDir === targetDir) {
    me.fire();
  } else {
    me.turn(turnDirection(currentDir, targetDir));
  }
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
  var avoid = knownEnemyPosition(enemyTank);
  if (isOpen(forward, map) && !(avoid && samePos(forward, avoid)) && !moveDanger(forward, map, enemyTank, bullet, frame, enemy)) {
    me.go();
  } else {
    me.turn("right");
  }
}

function clearDirt(me, currentDir, from, dirtPos) {
  var dir = directionTo(from, dirtPos);
  if (currentDir !== dir) {
    me.turn(turnDirection(currentDir, dir));
    return;
  }

  if (!me.bullet && !(me.status && me.status.fireLocked)) {
    me.fire();
  }
}

function nextStep(start, goal, map, enemyTank, bullet, frame) {
  var queue = [{ pos: start, first: null }];
  var seen = {};
  seen[key(start)] = true;
  var avoid = knownEnemyPosition(enemyTank);

  for (var head = 0; head < queue.length; head++) {
    var item = queue[head];
    if (samePos(item.pos, goal)) return item.first;

    var dirs = ["up", "right", "down", "left"];
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !isOpen(next, map)) continue;
      if (avoid && samePos(next, avoid)) continue;
      if (moveDanger(next, map, enemyTank, bullet, frame)) continue;
      seen[k] = true;
      queue.push({ pos: next, first: item.first || next });
    }
  }
  return null;
}

function digStep(start, goal, map, enemyTank, bullet, frame) {
  if (!goal || !inside(goal, map) || map[goal[0]][goal[1]] === "x") return null;

  var queue = [{ pos: start, first: null }];
  var seen = {};
  seen[key(start)] = true;
  var avoid = knownEnemyPosition(enemyTank);

  for (var head = 0; head < queue.length; head++) {
    var item = queue[head];
    if (samePos(item.pos, goal)) return item.first;

    var dirs = ["up", "right", "down", "left"];
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !inside(next, map) || map[next[0]][next[1]] === "x") continue;
      if (avoid && samePos(next, avoid)) continue;
      if (!isDirt(next, map) && moveDanger(next, map, enemyTank, bullet, frame)) continue;
      seen[k] = true;
      queue.push({ pos: next, first: item.first || next });
    }
  }

  return null;
}

function enemyAimsAt(pos, enemyTank, map) {
  if (!enemyTank || !enemyTank.position || !enemyTank.direction) return false;
  var dist = manhattan(pos, enemyTank.position);
  if (dist > 12) return false;
  if (!clearLine(enemyTank.position, pos, map)) return false;

  var needed = directionTo(enemyTank.position, pos);
  if (needed === enemyTank.direction) return true;
  return dist <= 6 && (needed === turnLeftOf(enemyTank.direction) || needed === turnRightOf(enemyTank.direction));
}

function pressureStep(start, map, enemyTank, bullet, frame, enemy) {
  var target = knownEnemyPosition(enemyTank);
  if (!target) return null;
  if (frame - Brain.lastSeenFrame > 12) return null;

  var queue = [{ pos: start, first: null, depth: 0 }];
  var seen = {};
  seen[key(start)] = true;

  for (var head = 0; head < queue.length; head++) {
    var item = queue[head];
    if (item.depth > 8) continue;
    if (!samePos(item.pos, start) && canShoot(item.pos, target, map) && manhattan(item.pos, target) <= 10) {
      return item.first;
    }

    var dirs = ["up", "right", "down", "left"];
    for (var i = 0; i < dirs.length; i++) {
      var next = add(item.pos, delta(dirs[i]));
      var k = key(next);
      if (seen[k] || !isOpen(next, map)) continue;
      if (samePos(next, target)) continue;
      if (moveDanger(next, map, enemyTank, bullet, frame, enemy)) continue;
      seen[k] = true;
      queue.push({ pos: next, first: item.first || next, depth: item.depth + 1 });
    }
  }

  return null;
}

function canShoot(a, b, map) {
  if (a[0] !== b[0] && a[1] !== b[1]) return false;
  return clearLine(a, b, map);
}

function clearLine(a, b, map) {
  if (!isAligned(a, b)) return false;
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
  return !!(map[pos[0]] && typeof map[pos[0]][pos[1]] !== "undefined");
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
