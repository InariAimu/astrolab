import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geometry } from '../../public/atlas/windows.js';

test('open respects zero and the site fallback', () => {
  assert.ok(geometry({kind:'open', minAltitude:0}, 30).contains(182, 0));
  assert.ok(!geometry({kind:'open'}, 30).contains(0, 29.99));
});
test('unsorted horizon interpolates across north and closes exactly', () => {
  const w = geometry({kind:'horizon', points:[[350,20],[10,40],[90,20]]});
  assert.equal(w.floor(0), 30);
  assert.equal(w.floor(360), 30);
  assert.equal(w.floor(355), 25);
  assert.ok(w.contains(50, 30));
  assert.ok(!w.contains(50, 29.99));
  assert.equal(geometry({kind:'horizon', points:[[0,5],[360,5]]}).floor(13), 5);
});
test('closed local polygon accepts both signed and unsigned north crossings', () => {
  for (const west of [-15,345]) {
    const w = geometry({kind:'polygon',points:[[west,56],[15,56],[15,66],[west,66]]});
    for (const az of [345,350,0,15]) assert.ok(w.contains(az, 56));
    for (const point of [[344,60],[180,60],[16,60],[0,67]]) assert.ok(!w.contains(...point));
    assert.deepEqual(w.outline.at(-1), w.outline[0]);
  }
});
