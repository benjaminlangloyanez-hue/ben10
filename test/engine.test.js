'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeDeck, bestHand, startHand, applyPlayerAction, publicRoom, privatePlayer } = require('../engine');

function roomWith(names, stack = 1000) {
  const players = names.map((name, i) => ({
    id: `p${i}`, sessionToken: `t${i}`, socketId: null, name, avatar: '🦊', stack,
    connected: true, inHand: false, folded: false, allIn: false, streetBet: 0, totalBet: 0,
    acted: false, raiseLocked: false, hand: [], won: 0
  }));
  return {
    code: 'FELT-TEST1', name: 'Test', hostId: 'p0', players,
    config: { smallBlind: 5, bigBlind: 10, startingStack: stack, maxPlayers: 6 },
    status: 'lobby', deck: [], board: [], history: [], lastWinners: [], handNo: 0,
    dealerIndex: -1, smallBlindIndex: -1, bigBlindIndex: -1, turnIndex: -1,
    turnPlayerId: null, currentBet: 0, minRaise: 10, round: 'lobby', handOver: true,
    showdown: false, tableMessage: 'Waiting'
  };
}

test('deck has 52 unique cards', () => {
  const deck = makeDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(c => `${c.rank}${c.suit}`)).size, 52);
});
test('each fresh hand gets a newly randomized 52-card deck order', () => {
  const first = makeDeck();
  const second = makeDeck();
  const key = (card) => `${card.rank}${card.suit}`;
  assert.equal(first.length, 52);
  assert.equal(second.length, 52);
  assert.equal(new Set(first.map(key)).size, 52);
  assert.equal(new Set(second.map(key)).size, 52);
  assert.notDeepEqual(first.map(key), second.map(key));
});


test('evaluates a flush above a straight', () => {
  const flush = bestHand([
    {rank:2,suit:'♥'},{rank:5,suit:'♥'},{rank:8,suit:'♥'},
    {rank:11,suit:'♥'},{rank:14,suit:'♥'},{rank:3,suit:'♣'},{rank:4,suit:'♦'}
  ]);
  assert.equal(flush.name, 'Flush');
});

test('three-player hand runs through flop, turn, river and showdown', () => {
  const room = roomWith(['A', 'B', 'C']);
  startHand(room);
  assert.equal(room.round, 'preflop');
  assert.equal(room.turnPlayerId, 'p0');
  assert.equal(room.players.filter(p => p.inHand).length, 3);
  assert.equal(room.players.every(p => p.hand.length === 2), true);
  assert.equal(privatePlayer(room, 'p0').hand.length, 2);
  assert.equal(publicRoom(room).players[0].revealedHand, null);

  for (const id of ['p0','p1','p2']) applyPlayerAction(room, id, {type:'check-call'});
  assert.equal(room.round, 'flop');
  for (const id of ['p1','p2','p0']) applyPlayerAction(room, id, {type:'check-call'});
  assert.equal(room.round, 'turn');
  for (const id of ['p1','p2','p0']) applyPlayerAction(room, id, {type:'check-call'});
  assert.equal(room.round, 'river');
  for (const id of ['p1','p2','p0']) applyPlayerAction(room, id, {type:'check-call'});
  assert.equal(room.handOver, true);
  assert.equal(room.board.length, 5);
  assert.ok(room.lastWinners.length >= 1);
  assert.ok(room.players.reduce((s,p) => s + p.stack, 0) === 3000);
  assert.ok(publicRoom(room).players.some(p => p.revealedHand));
});

test('fold awards the pot to the remaining player', () => {
  const room = roomWith(['A','B']);
  startHand(room);
  assert.equal(room.turnPlayerId, 'p0');
  applyPlayerAction(room, 'p0', {type:'fold'});
  assert.equal(room.handOver, true);
  assert.equal(room.lastWinners[0].playerId, 'p1');
  assert.equal(room.players[1].stack, 1005);
});

test('rejects actions from the wrong player', () => {
  const room = roomWith(['A','B']);
  startHand(room);
  assert.throws(() => applyPlayerAction(room, 'p1', {type:'fold'}), /ikke din tur/);
});

test('side pots preserve all chips with three unequal all-ins', () => {
  const room = roomWith(['A','B','C']);
  room.players[0].stack = 1000;
  room.players[1].stack = 500;
  room.players[2].stack = 250;
  startHand(room);
  let guard = 0;
  while (!room.handOver && guard++ < 20) {
    const player = room.players.find(p => p.id === room.turnPlayerId);
    assert.ok(player, 'Expected a player to act');
    applyPlayerAction(room, player.id, { type: 'all-in' });
  }
  assert.equal(room.handOver, true);
  assert.equal(room.board.length, 5);
  assert.equal(room.players.reduce((sum, p) => sum + p.stack, 0), 1750);
});


test('last player with chips must still decide whether to call an all-in', () => {
  const room = roomWith(['A','B','C']);
  room.players[0].stack = 20;
  room.players[1].stack = 100;
  room.players[2].stack = 5;
  startHand(room);
  assert.equal(room.turnPlayerId, 'p0');
  applyPlayerAction(room, 'p0', {type:'all-in'});
  assert.equal(room.turnPlayerId, 'p1');
  const privateB = privatePlayer(room, 'p1');
  assert.equal(privateB.canAct, true);
  assert.equal(privateB.canRaise, false);
  assert.equal(privateB.toCall, 15);
  applyPlayerAction(room, 'p1', {type:'check-call'});
  assert.equal(room.handOver, true);
  assert.equal(room.board.length, 5);
  assert.equal(room.players[1].totalBet, 20);
  assert.equal(room.players.reduce((sum, player) => sum + player.stack, 0), 125);
});

test('a short all-in does not reopen raising for a player who already acted', () => {
  const room = roomWith(['A','B','C']);
  room.players[1].stack = 25; // Small blind becomes all-in for 25 after posting 5.
  startHand(room);
  applyPlayerAction(room, 'p0', {type:'raise', target:20});
  applyPlayerAction(room, 'p1', {type:'all-in'});
  applyPlayerAction(room, 'p2', {type:'check-call'});
  assert.equal(room.turnPlayerId, 'p0');
  const p0 = privatePlayer(room, 'p0');
  assert.equal(p0.toCall, 5);
  assert.equal(p0.canRaise, false);
  assert.throws(() => applyPlayerAction(room, 'p0', {type:'raise', target:35}), /kan ikke raise igjen/);
  applyPlayerAction(room, 'p0', {type:'check-call'});
  assert.equal(room.round, 'flop');
  for (const id of ['p2','p0']) applyPlayerAction(room, id, {type:'check-call'});
  for (const id of ['p2','p0']) applyPlayerAction(room, id, {type:'check-call'});
  for (const id of ['p2','p0']) applyPlayerAction(room, id, {type:'check-call'});
  assert.equal(room.handOver, true);
  assert.equal(room.players.reduce((sum, player) => sum + player.stack, 0), 2025);
});

test('heads-up dealer posts the small blind and acts first preflop', () => {
  const room = roomWith(['A','B']);
  startHand(room);
  assert.equal(room.dealerIndex, 0);
  assert.equal(room.smallBlindIndex, 0);
  assert.equal(room.bigBlindIndex, 1);
  assert.equal(room.turnPlayerId, 'p0');
  applyPlayerAction(room, 'p0', {type:'check-call'});
  assert.equal(room.turnPlayerId, 'p1');
});
