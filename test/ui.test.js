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