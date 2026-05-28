var Brain = {
  lastEnemyPosition: null,
  lastEnemyDirection: null,
  lastSeenFrame: -999,
  lastMyPosition: null,
  stuckFrames: 0
};

function onIdle(me, enemy, game) {
  var myPos = me.tank.position;
  var myDir = me.tank.direction;
  var enemyTank = enemy.tank;
  var map = game.map;
  var frame = game.frames || 0;

  if (enemyTank && enemyTank.position) {
    Brain.lastEnemyPosition = [enemyTank.position[0], enemyTank.position[1]];
    Brain.lastEnemyDirection = enemyTank.direction || Brain.lastEnemyDirection;
    Brain.lastSeenFrame = frame;
  }

  if (me.status && (me.status.frozen || me.status.stunned)) {
    return;
  }

  if (Brain.lastMyPosition && samePos(myPos, Brain.lastMyPosition)) {
    Brain.stuckFrames++;
  } else {
    Brain.stuckFrames = 0;
    Brain.lastMyPosition = [myPos[0], myPos[1]];
  }

  var target = game.star || null;
  var threat = bulletThreat(myPos, enemy.bullet, map) || inferredLineThreat(myPos, map, enemyTank, frame);
  if (threat) {
    var safe = safeEscape(myPos, myDir, threat, map, enemyTank);
    if (safe) {
      moveToward(me, myDir, myPos, safe);
    } else {
      me.turn("right");
    }
    return;
  }

  if (enemyTank && enemyTank.position) {
    var enemyPos = enemyTank.position;
    var distToEnemy = manhattan(myPos, enemyPos);
    var readyShot = !me.bullet && !(me.status && me.status.fireLocked);
    var shielded = enemy.status && enemy.status.shielded;
    var hasShotLine = canShoot(myPos, enemyPos, map);
    var shotDir = hasShotLine ? directionTo(myPos, enemyPos) : null;
    var canFireNow = readyShot && !shielded && hasShotLine && myDir === shotDir;
    var snapThreat = enemyAimsAt(myPos, enemyTank, map);

    if (snapThreat && !canFireNow && canFreeze(me) && !isEnemyFrozen(enemy) && distToEnemy <= 6) {
      me.freeze();
      return;
    }

    if (canFreeze(me) && !isEnemyFrozen(enemy) && shouldFreezeStarRace(myPos, enemyPos, target, readyShot, hasShotLine, shotDir, myDir, map)) {
      me.freeze();
      return;
    }

    if (enemyCanShootMe(myPos, enemyTank, map) && !canFireNow) {
      if (canFreeze(me) && distToEnemy <= 8) {
        me.freeze();
        return;
      }

      var escape = safeEscape(myPos, myDir, {
        position: enemyPos,
        direction: directionTo(enemyPos, myPos),
        distance: manhattan(myPos, enemyPos)
      }, map, enemyTank);
      if (escape) {
        moveToward(me, myDir, myPos, escape);
      } else {
        me.turn("right");
      }
      return;
    }

    if (readyShot && !shielded && hasShotLine) {
      if (myDir === shotDir) {
        if (canFreeze(me) && !isEnemyFrozen(enemy) && distToEnemy <= 6) {
          me.freeze();
          me.fire();
        } else {
          me.fire();
        }
      } else {
        if (canFreeze(me) && enemyCanShootMe(myPos, enemyTank, map) && distToEnemy <= 6) {
          me.freeze();
          return;
        }
        me.turn(turnDirection(myDir, shotDir));
      }
      return;
    }

    if (canFreeze(me) && enemyCanShootMe(myPos, enemyTank, map) && distToEnemy <= 6) {
      me.freeze();
      return;
    }
  }

  if (target && Brain.stuckFrames >= 4) {
    var unstuck = relaxedNextStep(myPos, target, map, enemyTank, enemy.bullet);
    if (unstuck) {
      moveToward(me, myDir, myPos, unstuck);
      return;
    }
  }

  var next = target && nextStep(myPos, target, map, enemyTank, enemy.bullet, frame);
  if (next) {
    var nextDanger = moveDanger(next, map, enemyTank, enemy.bullet, frame);
    if (nextDanger) {
      if (enemyTank && enemyAimsAt(next, enemyTank, map) && canFreeze(me)) {
        me.freeze();
        return;
      }
      var nextSafe = safeEscape(myPos, myDir, nextDanger, map, enemyTank);
      if (nextSafe) {
        moveToward(me, myDir, myPos, nextSafe);
      } else {
        me.turn("right");
      }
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
      var digDanger = moveDanger(dig, map, enemyTank, enemy.bullet, frame);
      if (digDanger) {
        if (enemyTank && enemyAimsAt(dig, enemyTank, map) && canFreeze(me)) {
          me.freeze();
          return;
        }
        var digSafe = safeEscape(myPos, myDir, digDanger, map, enemyTank);
        if (digSafe) {
          moveToward(me, myDir, myPos, digSafe);
        } else {
          me.turn("right");
        }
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

  patrol(me, myDir, myPos, map, enemyTank, enemy.bullet, frame);
}

function canFreeze(me) {
  return me.skill && me.skill.type === "freeze" && me.skill.remainingCooldownFrames === 0 && typeof me.freeze === "function";
}

function isEnemyFrozen(enemy) {
  return !!(enemy.status && enemy.status.frozen);
}

function shouldFreezeStarRace(myPos, enemyPos, target, readyShot, hasShotLine, shotDir, myDir, map) {
  if (!target || !enemyPos) return false;
  if (!inside(target, map) || !isOpen(target, map)) return false;

  var myStarDist = manhattan(myPos, target);
  var enemyStarDist = manhattan(enemyPos, target);
  var enemyDist = manhattan(myPos, enemyPos);

  if (myStarDist <= 1) return false;
  if (enemyDist > 10) return false;
  if (enemyStarDist < myStarDist) return true;
  if (enemyStarDist === myStarDist && enemyDist <= 8) return true;
  return readyShot && hasShotLine && shotDir !== myDir && enemyDist <= 6;
}

function knownEnemyPosition(enemyTank) {
  if (enemyTank && enemyTank.position) return enemyTank.position;
  return Brain.lastEnemyPosition;
}

function moveDanger(pos, map, enemyTank, bullet, frame) {
  var bulletRisk = bulletThreat(pos, bullet, map);
  if (bulletRisk && bulletRisk.distance <= 6) return bulletRisk;

  if (enemyAimsAt(pos, enemyTank, map)) {
    return {
      position: enemyTank.position,
      direction: directionTo(enemyTank.position, pos),
      distance: manhattan(enemyTank.position, pos),
      inferred: true
    };
  }

  return inferredLineThreat(pos, map, enemyTank, frame);
}

function inferredLineThreat(pos, map, enemyTank, frame) {
  var enemyPos = enemyTank && enemyTank.position ? enemyTank.position : Brain.lastEnemyPosition;
  if (!enemyPos || samePos(pos, enemyPos) || !isAligned(pos, enemyPos)) return null;
  if (!clearLine(enemyPos, pos, map)) return null;

  var dist = manhattan(enemyPos, pos);
  if (dist > 8) return null;

  var laneDir = directionTo(enemyPos, pos);
  if (enemyTank && enemyTank.direction) {
    if (laneDir !== enemyTank.direction) return null;
  } else if (frame - Brain.lastSeenFrame > 10) {
    return null;
  }

  return {
    position: enemyPos,
    direction: laneDir,
    distance: dist,
    inferred: true
  };
}

function enemyCanShootMe(myPos, enemyTank, map) {
  if (!enemyTank || !enemyTank.position) return false;
  if (!canShoot(enemyTank.position, myPos, map)) return false;
  return directionTo(enemyTank.position, myPos) === enemyTank.direction;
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
    if (dir === myDir) score += 2;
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

function patrol(me, currentDir, position, map, enemyTank, bullet, frame) {
  var forward = add(position, delta(currentDir));
  var avoid = knownEnemyPosition(enemyTank);
  if (isOpen(forward, map) && !(avoid && samePos(forward, avoid)) && !moveDanger(forward, map, enemyTank, bullet, frame)) {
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

function relaxedNextStep(start, goal, map, enemyTank, bullet) {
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
      if (bulletThreat(next, bullet, map)) continue;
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
