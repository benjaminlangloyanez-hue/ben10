'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeDeck, bestHand, startHand, applyPlayerAction, publicRoom, privatePlayer, distributePots } = require('../engine');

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
  const roles = publicRoom(room).players;
  assert.equal(roles[0].dealer, true);
  assert.equal(roles[0].smallBlind, true);
  assert.equal(roles[1].bigBlind, true);
  assert.equal(roles[1].dealer, false);
  assert.equal(room.turnPlayerId, 'p0');
  applyPlayerAction(room, 'p0', {type:'check-call'});
  assert.equal(room.turnPlayerId, 'p1');
});


test('dead side-pot money is awarded to live players when all higher contributors folded', () => {
  const room = roomWith(['A', 'B', 'C', 'D'], 1000);
  // Four players have contributed 10 each to the main pot.
  // A and B each also contributed 90 to a side pot, then folded.
  // C and D remain live but did not match that side-pot level.
  room.players.forEach((p) => { p.inHand = true; p.hand = []; p.totalBet = 10; });
  room.players[0].totalBet = 100;
  room.players[1].totalBet = 100;
  room.players[0].folded = true;
  room.players[1].folded = true;
  room.players[2].hand = [
    {rank:14,suit:'♠'},{rank:14,suit:'♥'}
  ];
  room.players[3].hand = [
    {rank:13,suit:'♠'},{rank:13,suit:'♥'}
  ];
  room.board = [
    {rank:2,suit:'♠'},{rank:7,suit:'♥'},{rank:9,suit:'♦'},
    {rank:4,suit:'♣'},{rank:6,suit:'♠'}
  ];
  const before = room.players.reduce((sum,p)=>sum+p.stack,0) + room.players.reduce((sum,p)=>sum+p.totalBet,0);
  const awards = distributePots(room);
  assert.equal(awards.reduce((sum,a)=>sum+a.amount,0), 220);
  assert.ok(awards.every(a => a.playerId === 'p2'));
  assert.equal(room.players[0].stack, 1000);
  assert.equal(room.players[1].stack, 1000);
  assert.equal(room.players[2].stack, 1220);
  assert.equal(room.players[3].stack, 1000);
  const after = room.players.reduce((sum,p)=>sum+p.stack,0);
  assert.equal(after, before);
  assert.ok(publicRoom(room));
});



test('a player can make a short all-in below the minimum raise, but cannot raise over an all-in opponent alone', () => {
  const room = roomWith(['A','B','C']);
  room.players[0].stack = 100;
  room.players[1].stack = 35;
  room.players[2].stack = 100;
  startHand(room);
  // p0 makes a full raise to 25; p1 can only re-raise to 35, below the required 40.
  applyPlayerAction(room, 'p0', {type:'raise', target:25});
  assert.equal(room.turnPlayerId, 'p1');
  applyPlayerAction(room, 'p1', {type:'all-in'});
  assert.equal(room.turnPlayerId, 'p2');
  applyPlayerAction(room, 'p2', {type:'check-call'});
  const p0 = privatePlayer(room, 'p0');
  assert.equal(p0.canAct, true);
  assert.equal(p0.toCall, 10);
  assert.equal(p0.raiseLocked, true);
  assert.equal(p0.canRaise, false);
});

test('each freshly created deck is a new shuffled order of all 52 cards', () => {
  const first = makeDeck();
  const second = makeDeck();
  const key = (card) => `${card.rank}${card.suit}`;
  assert.equal(first.length, 52);
  assert.equal(second.length, 52);
  assert.equal(new Set(first.map(key)).size, 52);
  assert.equal(new Set(second.map(key)).size, 52);
  assert.notDeepEqual(first.map(key), second.map(key));
});

test('odd-chip split gives the extra chip to the first tied player left of the dealer', () => {
  const room = roomWith(['Dealer', 'Player B', 'Player C']);
  room.dealerIndex = 0;
  room.board = [
    {rank:10,suit:'♠'},{rank:11,suit:'♠'},{rank:12,suit:'♠'},
    {rank:13,suit:'♠'},{rank:14,suit:'♠'}
  ];
  room.players.forEach((p) => { p.inHand = true; p.totalBet = 1; p.hand = []; });
  room.players[0].folded = true;
  const { distributePots } = require('../engine');
  const awards = distributePots(room);
  assert.equal(awards.find(a => a.playerId === 'p1').amount, 2);
  assert.equal(awards.find(a => a.playerId === 'p2').amount, 1);
});

test('public room snapshots never include private hole cards or session tokens', () => {
  const room = roomWith(['A','B']);
  startHand(room);
  const snapshot = publicRoom(room);
  for (const player of snapshot.players) {
    assert.equal(Object.hasOwn(player, 'hand'), false);
    assert.equal(Object.hasOwn(player, 'sessionToken'), false);
  }
  assert.equal(privatePlayer(room, 'p0').hand.length, 2);
  assert.equal(privatePlayer(room, 'p1').hand.length, 2);
});

test('the only player facing an all-in cannot make an unmatched raise', () => {
  const room = roomWith(['Short stack', 'Deep stack']);
  room.players[0].stack = 50;
  room.players[1].stack = 100;
  startHand(room);
  applyPlayerAction(room, 'p0', {type:'all-in'});
  const deep = privatePlayer(room, 'p1');
  assert.equal(deep.canAct, true);
  assert.equal(deep.toCall, 40);
  assert.equal(deep.maxTo, 100);
  assert.equal(deep.canRaise, false);
  assert.throws(() => applyPlayerAction(room, 'p1', {type:'all-in'}), /kan ikke raise/);
  applyPlayerAction(room, 'p1', {type:'check-call'});
  assert.equal(room.handOver, true);
  assert.equal(room.board.length, 5);
  assert.equal(room.players.reduce((sum,p)=>sum+p.stack,0),150);
});