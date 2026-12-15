const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('private cards refresh the visible seats when the private socket update arrives', () => {
  assert.match(html, /socket\.on\('private:update',[\s\S]*?renderSeats\(\);\s*renderActions\(\);/);
  assert.match(html, /id="decisionHand"/);
  assert.match(html, /privateState\.hand/);
});

test('raise amount can be typed and is synchronized with the slider', () => {
  assert.match(html, /<input[^>]*type="number"[^>]*id="raiseInput"/);
  assert.match(html, /function updateRaiseFromSlider\(\)/);
  assert.match(html, /function updateRaiseFromInput\(\)/);
  assert.match(html, /function commitRaiseInput\(\)/);
});

test('room enters full-screen play mode and suppresses page scrolling', () => {
  assert.match(html, /body\.playing-mode\{overflow:hidden\}/);
  assert.match(html, /\.playing-mode #roomView\{position:fixed;inset:0/);
  assert.match(html, /\.playing-mode \.action-panel/);
});

test('actions and all-ins have dedicated visual announcements', () => {
  assert.match(html, /id="actionAnnouncement"/);
  assert.match(html, /announceAction\(newestAction\)/);
  assert.match(html, /triggerAllInBurst\(\)/);
  assert.match(html, /allInTablePulse/);
});


test('dealer, small blind and big blind have distinct table markers', () => {
  assert.match(html, /dealer-marker/);
  assert.match(html, /small-blind-marker/);
  assert.match(html, /big-blind-marker/);
  assert.match(html, /title="Dealer button"/);
  assert.match(html, /title="Small blind"/);
  assert.match(html, /title="Big blind"/);
});

test('pot and player bets use detailed self-contained chip artwork', () => {
  assert.match(html, /class="poker-chip/);
  assert.match(html, /class="stack-chip-icon"/);
  assert.match(html, /class="bet-chip-icon"/);
  assert.match(html, /\.poker-chip\{/);
});

test('current turn is visible at table level and in the acting seat', () => {
  assert.match(html, /id="tableTurnCue"/);
  assert.match(html, /YOUR TURN · MAKE A MOVE/);
  assert.match(html, /ACTING NOW/);
  assert.match(html, /is-your-turn/);
});

test('all-in button cannot offer an illegal raise into only all-in opponents', () => {
  assert.match(html, /const allInCan = canAct && \(maxTo <= room\.currentBet \|\| \(canRaise && !privateState\.raiseLocked\)\)/);
});


test('host can start the next hand from the visible result panel on mobile', () => {
  assert.match(html, /nextHandButton = me\.isHost \? '[\s\S]*?Start next hand/);
  assert.match(html, /next-hand-wait/);
  assert.doesNotMatch(html, /nextHandSideBtn/);
});