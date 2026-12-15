'use strict';

const crypto = require('node:crypto');

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

function randomInt(max) {
  return crypto.randomInt(0, max);
}

// Build and freshly shuffle a standard 52-card deck on the server for every hand.
// Fisher–Yates with crypto.randomInt gives an unbiased order; there is no fixed seed.
function makeDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ rank, suit });
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function draw(room) {
  if (!room.deck.length) throw new Error('Kortstokken er tom.');
  return room.deck.pop();
}

function nextIndex(room, fromIndex, predicate) {
  const n = room.players.length;
  if (!n) return -1;
  for (let step = 1; step <= n; step += 1) {
    const index = (fromIndex + step + n) % n;
    if (predicate(room.players[index])) return index;
  }
  return -1;
}

function pay(player, amount) {
  const paid = Math.min(player.stack, Math.max(0, Math.floor(amount)));
  player.stack -= paid;
  player.streetBet += paid;
  player.totalBet += paid;
  if (player.stack === 0) player.allIn = true;
  return paid;
}

function activePlayers(room) {
  return room.players.filter((p) => p.inHand && !p.folded);
}

function actionablePlayers(room) {
  return room.players.filter((p) => p.inHand && !p.folded && !p.allIn);
}

function potTotal(room) {
  return room.players.reduce((sum, p) => sum + (p.inHand ? p.totalBet : 0), 0);
}

function log(room, playerName, action, amount = null) {
  room.history.unshift({
    playerName,
    action,
    amount,
    at: new Date().toISOString()
  });
  room.history = room.history.slice(0, 24);
}

function rankName(rank) {
  return ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[rank] || String(rank);
}

function evaluateFive(cards) {
  const values = cards.map((c) => c.rank).sort((a, b) => b - a);
  const counts = new Map();
  values.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
  const groups = [...counts.entries()]
    .map(([rank, count]) => ({ rank, count }))
    .sort((a, b) => b.count - a.count || b.rank - a.rank);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const unique = [...new Set(values)];
  let straightHigh = 0;
  if (unique.length === 5) {
    if (unique[0] - unique[4] === 4) straightHigh = unique[0];
    else if (unique.join(',') === '14,5,4,3,2') straightHigh = 5;
  }

  if (flush && straightHigh) return { score: [8, straightHigh], name: 'Straight flush' };
  if (groups[0].count === 4) return { score: [7, groups[0].rank, groups[1].rank], name: 'Fire like' };
  if (groups[0].count === 3 && groups[1].count === 2) return { score: [6, groups[0].rank, groups[1].rank], name: 'Hus' };
  if (flush) return { score: [5, ...values], name: 'Flush' };
  if (straightHigh) return { score: [4, straightHigh], name: 'Straight' };
  if (groups[0].count === 3) {
    return { score: [3, groups[0].rank, ...groups.slice(1).map((g) => g.rank).sort((a, b) => b - a)], name: 'Triss' };
  }
  if (groups[0].count === 2 && groups[1].count === 2) {
    const pairs = groups.filter((g) => g.count === 2).map((g) => g.rank).sort((a, b) => b - a);
    return { score: [2, ...pairs, groups.find((g) => g.count === 1).rank], name: 'To par' };
  }
  if (groups[0].count === 2) {
    return { score: [1, groups[0].rank, ...groups.filter((g) => g.count === 1).map((g) => g.rank).sort((a, b) => b - a)], name: 'Par' };
  }
  return { score: [0, ...values], name: 'Høyt kort' };
}

function compareScore(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function bestHand(cards) {
  if (cards.length < 5) return { score: [0], name: 'Høyt kort' };
  let best = null;
  for (let a = 0; a < cards.length - 4; a += 1)
    for (let b = a + 1; b < cards.length - 3; b += 1)
      for (let c = b + 1; c < cards.length - 2; c += 1)
        for (let d = c + 1; d < cards.length - 1; d += 1)
          for (let e = d + 1; e < cards.length; e += 1) {
            const candidate = evaluateFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || compareScore(candidate.score, best.score) > 0) best = candidate;
          }
  return best;
}

function orderedWinners(room, winners) {
  const dealer = room.dealerIndex;
  const n = room.players.length;
  return [...winners].sort((a, b) => {
    const ai = room.players.findIndex((p) => p.id === a.id);
    const bi = room.players.findIndex((p) => p.id === b.id);
    return ((ai - dealer - 1 + n) % n) - ((bi - dealer - 1 + n) % n);
  });
}

function distributePots(room) {
  const levels = [...new Set(room.players.filter((p) => p.inHand).map((p) => p.totalBet).filter((v) => v > 0))].sort((a, b) => a - b);
  let previous = 0;
  const awards = [];

  for (const level of levels) {
    const contributors = room.players.filter((p) => p.inHand && p.totalBet >= level);
    const amount = (level - previous) * contributors.length;
    previous = level;
    const eligible = contributors.filter((p) => !p.folded);
    if (!amount || !contributors.length) continue;

    // Chips from a side-pot layer can become dead money when every player who
    // contributed at that level has folded. The remaining live players still
    // contest that money; it must never be refunded to folded players.
    const potEligible = eligible.length ? eligible : activePlayers(room);
    if (!potEligible.length) throw new Error('Ingen aktive spillere kan vinne potten.');
    let winningPlayers = [];
    let winningHand = null;
    for (const player of potEligible) {
      const evaluated = bestHand([...player.hand, ...room.board]);
      if (!winningHand || compareScore(evaluated.score, winningHand.score) > 0) {
        winningHand = evaluated;
        winningPlayers = [player];
      } else if (compareScore(evaluated.score, winningHand.score) === 0) {
        winningPlayers.push(player);
      }
    }

    winningPlayers = orderedWinners(room, winningPlayers);
    const share = Math.floor(amount / winningPlayers.length);
    let remainder = amount - share * winningPlayers.length;
    winningPlayers.forEach((winner) => {
      const extra = remainder > 0 ? 1 : 0;
      remainder -= extra;
      const won = share + extra;
      winner.stack += won;
      awards.push({ playerId: winner.id, playerName: winner.name, amount: won, handName: winningHand.name });
    });
  }
  return awards;
}

function finishHand(room, awards, reason) {
  room.handOver = true;
  room.status = 'hand-over';
  room.round = 'showdown';
  room.turnPlayerId = null;
  room.lastWinners = awards;
  room.tableMessage = reason;
  if (awards.length) {
    log(room, 'SYSTEM', 'Hånden er avgjort', awards.reduce((s, a) => s + a.amount, 0));
  }
}

function awardUncontested(room, winner) {
  room.showdown = false;
  const amount = potTotal(room);
  winner.stack += amount;
  winner.won += amount;
  finishHand(room, [{ playerId: winner.id, playerName: winner.name, amount, handName: 'Vant uten showdown' }], `${winner.name} vinner — alle andre foldet`);
}

function dealBoardToShowdown(room) {
  if (room.board.length === 0) {
    draw(room); // burn
    room.board.push(draw(room), draw(room), draw(room));
  }
  if (room.board.length === 3) {
    draw(room); // burn
    room.board.push(draw(room));
  }
  if (room.board.length === 4) {
    draw(room); // burn
    room.board.push(draw(room));
  }
}

function showdown(room) {
  room.showdown = true;
  dealBoardToShowdown(room);
  const awards = distributePots(room);
  const names = [...new Set(awards.map((a) => a.playerName))];
  finishHand(room, awards, names.length ? `${names.join(' / ')} vinner` : 'Potten er avgjort');
}

function startNextStreet(room) {
  if (room.round === 'preflop') {
    draw(room); // burn
    room.board.push(draw(room), draw(room), draw(room));
    room.round = 'flop';
  } else if (room.round === 'flop') {
    draw(room);
    room.board.push(draw(room));
    room.round = 'turn';
  } else if (room.round === 'turn') {
    draw(room);
    room.board.push(draw(room));
    room.round = 'river';
  } else {
    showdown(room);
    return;
  }

  room.players.forEach((p) => {
    p.streetBet = 0;
    p.acted = !p.inHand || p.folded || p.allIn;
    p.raiseLocked = false;
  });
  room.currentBet = 0;
  room.minRaise = room.config.bigBlind;
  room.tableMessage = `${room.round.toUpperCase()} er delt ut`;

  const actionable = actionablePlayers(room);
  if (activePlayers(room).length === 1) {
    awardUncontested(room, activePlayers(room)[0]);
    return;
  }
  if (actionable.length <= 1) {
    showdown(room);
    return;
  }
  room.turnIndex = nextIndex(room, room.dealerIndex, (p) => p.inHand && !p.folded && !p.allIn);
  room.turnPlayerId = room.turnIndex >= 0 ? room.players[room.turnIndex].id : null;
  log(room, 'SYSTEM', `${room.round.toUpperCase()} delt ut`);
}

function settleRound(room) {
  while (!room.handOver) {
    const alive = activePlayers(room);
    if (alive.length === 1) {
      awardUncontested(room, alive[0]);
      return;
    }

    const canAct = actionablePlayers(room);
    if (canAct.length === 0) {
      showdown(room);
      return;
    }
    if (canAct.length === 1 && canAct[0].streetBet >= room.currentBet && canAct[0].acted) {
      showdown(room);
      return;
    }

    const complete = canAct.every((p) => p.acted && p.streetBet === room.currentBet);
    if (complete) {
      startNextStreet(room);
      if (room.handOver) return;
      // A new street can immediately run out if everyone except one player is all-in.
      if (actionablePlayers(room).length <= 1) {
        showdown(room);
        return;
      }
      return;
    }

    const next = nextIndex(room, room.turnIndex, (p) => p.inHand && !p.folded && !p.allIn && (!p.acted || p.streetBet < room.currentBet));
    if (next < 0) {
      startNextStreet(room);
      return;
    }
    room.turnIndex = next;
    room.turnPlayerId = room.players[next].id;
    return;
  }
}

function startHand(room) {
  const available = room.players.filter((p) => p.connected && p.stack > 0);
  if (available.length < 2) throw new Error('Minst to tilkoblede spillere med chips må være klare.');
  if (room.status === 'playing' && !room.handOver) throw new Error('En hånd er allerede i gang.');

  room.handNo += 1;
  room.nextHandAt = null;
  room.deck = makeDeck();
  room.board = [];
  room.history = [];
  room.lastWinners = [];
  room.handOver = false;
  room.showdown = false;
  room.status = 'playing';
  room.round = 'preflop';
  room.currentBet = room.config.bigBlind;
  room.minRaise = room.config.bigBlind;
  room.tableMessage = 'Pre-flop';
  room.players.forEach((p) => {
    p.inHand = p.connected && p.stack > 0;
    p.folded = false;
    p.allIn = false;
    p.streetBet = 0;
    p.totalBet = 0;
    p.acted = false;
    p.raiseLocked = false;
    p.won = 0;
    p.hand = p.inHand ? [draw(room), draw(room)] : [];
  });

  const firstIndex = nextIndex(room, room.dealerIndex, (p) => p.inHand);
  if (firstIndex < 0) throw new Error('Fant ingen spiller til dealer-knappen.');
  room.dealerIndex = firstIndex;
  const inHandCount = room.players.filter((p) => p.inHand).length;
  if (inHandCount === 2) {
    room.smallBlindIndex = room.dealerIndex;
    room.bigBlindIndex = nextIndex(room, room.smallBlindIndex, (p) => p.inHand);
  } else {
    room.smallBlindIndex = nextIndex(room, room.dealerIndex, (p) => p.inHand);
    room.bigBlindIndex = nextIndex(room, room.smallBlindIndex, (p) => p.inHand);
  }

  const sb = room.players[room.smallBlindIndex];
  const bb = room.players[room.bigBlindIndex];
  const sbPaid = pay(sb, room.config.smallBlind);
  const bbPaid = pay(bb, room.config.bigBlind);
  log(room, 'SYSTEM', 'Blinds', `${room.config.smallBlind} / ${room.config.bigBlind}`);
  log(room, sb.name, 'small blind', sbPaid);
  log(room, bb.name, 'big blind', bbPaid);
  room.turnIndex = nextIndex(room, room.bigBlindIndex, (p) => p.inHand && !p.folded && !p.allIn);
  room.turnPlayerId = room.turnIndex >= 0 ? room.players[room.turnIndex].id : null;
  const canAct = actionablePlayers(room);
  if (canAct.length === 0) showdown(room);
  else if (canAct.length === 1 && canAct[0].streetBet >= room.currentBet) showdown(room);
  else if (room.turnIndex < 0 && canAct.length === 1) {
    room.turnIndex = room.players.findIndex((p) => p.id === canAct[0].id);
    room.turnPlayerId = canAct[0].id;
  }
}

function applyPlayerAction(room, playerId, action) {
  if (room.status !== 'playing' || room.handOver) throw new Error('Det er ingen aktiv hånd.');
  if (room.turnPlayerId !== playerId) throw new Error('Det er ikke din tur.');
  const player = room.players.find((p) => p.id === playerId);
  if (!player || !player.inHand || player.folded || player.allIn) throw new Error('Spilleren kan ikke handle nå.');

  const toCall = Math.max(0, room.currentBet - player.streetBet);
  const maxTo = player.streetBet + player.stack;
  const type = String(action.type || '');

  if (type === 'fold') {
    player.folded = true;
    player.acted = true;
    player.raiseLocked = true;
    room.tableMessage = `${player.name} folder`;
    log(room, player.name, 'folder');
  } else if (type === 'check-call') {
    const paid = pay(player, toCall);
    player.acted = true;
    player.raiseLocked = true;
    if (toCall === 0) {
      room.tableMessage = `${player.name} checker`;
      log(room, player.name, 'checker');
    } else {
      room.tableMessage = `${player.name} caller`;
      log(room, player.name, paid < toCall ? 'caller all-in' : 'caller', paid);
    }
  } else if (type === 'raise') {
    const target = Math.floor(Number(action.target));
    if (!Number.isFinite(target) || target <= room.currentBet || target > maxTo) throw new Error('Ugyldig innsats.');
    const isAllIn = target === maxTo;
    if (actionablePlayers(room).length <= 1) throw new Error('Du kan ikke raise når ingen andre spillere kan svare.');
    if (player.raiseLocked && player.acted) throw new Error('Du kan ikke raise igjen etter en kort all-in.')
    const minimumTo = room.currentBet === 0 ? room.config.bigBlind : room.currentBet + room.minRaise;
    if (target < minimumTo && !isAllIn) throw new Error(`Minste raise er ${minimumTo}.`);

    const raiseSize = target - room.currentBet;
    const paid = pay(player, target - player.streetBet);
    const fullRaise = raiseSize >= room.minRaise;
    room.currentBet = target;
    if (fullRaise) {
      room.minRaise = raiseSize;
      room.players.forEach((p) => {
        if (p.inHand && p.id !== player.id && !p.folded && !p.allIn) {
          p.acted = false;
          p.raiseLocked = false;
        }
      });
    }
    player.acted = true;
    player.raiseLocked = true;
    room.tableMessage = isAllIn ? `${player.name} går all-in` : `${player.name} raiser til ${target}`;
    log(room, player.name, isAllIn ? 'all-in' : 'raiser til', target);
  } else if (type === 'all-in') {
    if (maxTo <= player.streetBet) throw new Error('Du har ingen chips igjen.');
    const target = maxTo;
    if (target > room.currentBet && actionablePlayers(room).length <= 1) throw new Error('Du kan ikke raise når ingen andre spillere kan svare.');
    if (target > room.currentBet && player.raiseLocked && player.acted) throw new Error('Du kan ikke re-raise etter en kort all-in.');
    if (target > room.currentBet) {
      const raiseSize = target - room.currentBet;
      const fullRaise = raiseSize >= room.minRaise;
      pay(player, player.stack);
      room.currentBet = target;
      if (fullRaise) {
        room.minRaise = raiseSize;
        room.players.forEach((p) => {
          if (p.inHand && p.id !== player.id && !p.folded && !p.allIn) {
            p.acted = false;
            p.raiseLocked = false;
          }
        });
      }
    } else {
      pay(player, player.stack);
    }
    player.acted = true;
    player.raiseLocked = true;
    room.tableMessage = `${player.name} går all-in`;
    log(room, player.name, 'all-in', maxTo);
  } else {
    throw new Error('Ukjent handling.');
  }

  settleRound(room);
  return true;
}

function publicRoom(room) {
  const pot = potTotal(room);
  const players = room.players.map((p, index) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    stack: p.stack,
    folded: p.folded,
    allIn: p.allIn,
    connected: p.connected,
    inHand: p.inHand,
    streetBet: p.streetBet,
    totalBet: p.totalBet,
    dealer: index === room.dealerIndex,
    smallBlind: index === room.smallBlindIndex,
    bigBlind: index === room.bigBlindIndex,
    revealedHand: room.handOver && room.showdown && p.inHand && !p.folded ? p.hand : null,
    revealedHandName: room.handOver && room.showdown && p.inHand && !p.folded ? bestHand([...p.hand, ...room.board]).name : null,
    isWinner: room.lastWinners.some((winner) => winner.playerId === p.id),
    wonAmount: room.lastWinners.filter((winner) => winner.playerId === p.id).reduce((sum, winner) => sum + winner.amount, 0)
  }));
  return {
    code: room.code,
    name: room.name,
    status: room.status,
    hostId: room.hostId,
    config: room.config,
    players,
    board: room.board,
    pot,
    round: room.round,
    currentBet: room.currentBet,
    minRaise: room.minRaise,
    turnPlayerId: room.turnPlayerId,
    turnDeadlineAt: room.turnDeadlineAt || null,
    nextHandAt: room.nextHandAt || null,
    handNo: room.handNo,
    handOver: room.handOver,
    tableMessage: room.tableMessage,
    history: room.history,
    lastWinners: room.lastWinners
  };
}

function privatePlayer(room, playerId) {
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return null;
  const toCall = Math.max(0, room.currentBet - player.streetBet);
  const maxTo = player.streetBet + player.stack;
  const canAct = room.status === 'playing' && !room.handOver && room.turnPlayerId === player.id && player.inHand && !player.folded && !player.allIn;
  const minimumTo = room.currentBet === 0 ? room.config.bigBlind : room.currentBet + room.minRaise;
  const canRaise = canAct && actionablePlayers(room).length > 1 && !(player.raiseLocked && player.acted) && maxTo > room.currentBet;
  return {
    playerId,
    hand: player.hand,
    handName: room.board.length >= 3 && player.inHand && !player.folded ? bestHand([...player.hand, ...room.board]).name : null,
    canAct,
    toCall,
    maxTo,
    minTo: minimumTo,
    canRaise,
    raiseLocked: player.raiseLocked && player.acted
  };
}

module.exports = {
  makeDeck,
  bestHand,
  compareScore,
  startHand,
  applyPlayerAction,
  publicRoom,
  privatePlayer,
  potTotal,
  distributePots,
  activePlayers,
  actionablePlayers
};