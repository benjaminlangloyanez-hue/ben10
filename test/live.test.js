'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'live.html'), 'utf8');
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(m => m[1]).filter(s => s.trim());

test('physical table ledger validates integer buy-ins and distinct player names', () => {
  assert.match(html, /Number\.isSafeInteger\(buy\)/);
  assert.match(html, /uniqueNames\.size!==names\.length/);
});

test('physical table ledger validates rebuys and final stacks as nonnegative whole chips', () => {
  assert.match(html, /function rebuy\(i\)[\s\S]*?Number\.isSafeInteger\(value\)/);
  assert.match(html, /function updateFinalStack\(i,raw\)[\s\S]*?Number\.isSafeInteger\(value\)/);
  assert.match(html, /step="1"/);
});

test('changing a final stack invalidates an old settlement result', () => {
  assert.match(html, /updateFinalStack[\s\S]*?\$\('result'\)\.classList\.remove\('show'\)/);
});

test('physical table inline JavaScript parses', () => {
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0]));
});


test('settlement result uses valid block structure for transfer rows', () => {
  assert.match(html, /class="transfers"/);
  assert.doesNotMatch(html, /<p>[^<]*<div>/);
});