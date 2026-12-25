import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setLanguage } from '../../src/i18n.ts';
import { geometry } from '../../src/atlas/windows.js';
import {
  availability, day, dir, forecast, hms, minute, nightModel, planCsv, selectedSite, siteWindows, tonight,
} from '../../src/atlas/forecast.ts';

// Exercise the exact ephemeris shipped with the desktop app, independent of host time zone.
const browser = {};
runInNewContext(readFileSync(new URL('../../public/atlas/astronomy.js', import.meta.url), 'utf8'),
  { window: browser, Date });
const A = browser.Astronomy;
const site = { id: 'hill', lat: 31.2, lon: 121.5, minAltitude: 30, twilight: -15, efficiency: 72 };
const start = new Date('2026-12-25T10:00:00Z');
const model = nightModel(A, site, start);
const open = geometry({ kind: 'open' }, site.minAltitude);
const m42 = dir(83.82, -5.39);

test('local selection falls back from last site to default to first, with an open sky fallback', () => {
  const lake = { id: 'lake' };
  assert.equal(selectedSite([site, lake], { selectedSiteId: 'lake', defaultSite: 'hill' }), lake);
  assert.equal(selectedSite([site, lake], { selectedSiteId: 'gone', defaultSite: 'lake' }), lake);
  assert.equal(selectedSite([site, lake], {}), site);
  assert.equal(selectedSite([], {}), undefined);
  assert.equal(siteWindows(site)[0].kind, 'open');
  assert.equal(hms(83.8167, true, ' '), '05ʰ 35ᵐ 16ˢ');
  assert.equal(hms(-5.3897, false, ' '), '−05° 23′ 23″');
  assert.equal(hms(359.99999), '00ʰ00ᵐ00ˢ');
  assert.equal(hms(83.8167, true, ' ', true), '05ʰ 35ᵐ');
  assert.equal(hms(-5.3897, false, ' ', true), '−05° 23′');
  assert.equal(hms(359.99, true, ' ', true), '00ʰ 00ᵐ');
});

test('astronomical dusk and dawn, illumination and a 24-hour strip independent of the imaging cutoff', () => {
  assert.equal(model.samples.length, 1441);
  assert.deepEqual(model.bands.map(b => b.kind), ['twilight', 'night', 'twilight', 'day', 'twilight']);
  assert.equal(model.bands.reduce((total, b) => total + b.end - b.start, 0), day);
  assert.equal(model.night.start, Date.parse('2026-12-25T10:25Z'));
  assert.equal(model.night.end, Date.parse('2026-12-25T21:24Z'));
  assert.equal(Math.round(model.illumination), 97);
  const late = nightModel(A, site, new Date(+start + 5 * 60 * minute));
  assert.deepEqual(late.night, model.night);
  assert.equal(late.bands[0].start, late.start);
});

test('tonight keeps an ongoing night and otherwise starts at 18:00 local time', () => {
  const morning = new Date(2026, 11, 25, 4, 23, 46);
  assert.equal(+tonight(A, { lat: 89, lon: 0 }, morning), +new Date(2026, 11, 25, 4, 23));
  assert.equal(+tonight(A, { lat: -89, lon: 0 }, morning), +new Date(2026, 11, 25, 18));
});

test('atlas samples and compact rows agree on slots, moon separation, peak and effective seconds', () => {
  const result = forecast(model, site, open, m42, true);
  const compact = forecast(model, site, open, m42);
  assert.deepEqual(compact.slots, result.slots);
  assert.equal(Math.round(result.moonDistance), 42);
  assert.equal(Math.round(result.peak), 53);
  assert.equal(result.series.filter(p => p.ok).length, 399);
  assert.equal(result.seconds, 17236);
  assert.equal(result.slots[0].start, Date.parse('2026-12-25T11:55Z'));
  assert.equal(result.slots[0].end - result.slots[0].start, 399 * minute);
  assert.equal(forecast(model, site, open, dir(270.92, -24.38)).peak, null);
  const m31 = dir(10.68, 41.27);
  assert.ok(forecast(model, site, open, m31).slots[0].start < model.night.start);
  assert.equal(forecast(model, { ...site, twilight: -18 }, open, m31).slots[0].start, model.night.start);
});

test('the plan and quick preview compare exact effective seconds, independently of overlapping slots', () => {
  const orion = forecast(model, site, open, m42);
  const andromeda = forecast(model, site, open, dir(10.68, 41.27));
  assert.ok(andromeda.slots[0].end > orion.slots[0].start);
  assert.equal(availability(orion.seconds, orion), 'enough');
  assert.equal(availability(orion.seconds + 1, orion), 'partial');
  assert.equal(availability(1800, andromeda), 'enough');
  assert.equal(availability(1800, forecast(model, site, open, dir(270.92, -24.38))), 'unavailable');
});

test('horizon splits a transit, polygon rejects it, last exposure closes at the day boundary', () => {
  const trees = geometry({ kind: 'horizon', points: [[0, 20], [150, 20], [180, 75], [210, 20]] });
  const f = forecast(model, site, trees, m42);
  assert.equal(f.slots.length, 2);
  assert.ok(f.slots[0].end < f.slots[1].start);
  assert.equal(f.seconds, f.slots.reduce((sum, slot) => sum + slot.seconds, 0));
  const north = geometry({ kind: 'polygon', points: [[340, 10], [20, 10], [20, 70], [340, 70]] });
  assert.equal(forecast(model, site, north, m42).seconds, 0);
  const polar = nightModel(A, { lat: 89, lon: 0 }, start);
  const all = forecast(polar, site, open, dir(0, 89));
  assert.equal(all.slots[0].m, 1440);
  assert.equal(all.slots[0].end, +start + day);
  assert.equal(nightModel(A, { lat: -89, lon: 0 }, start).night, undefined);
});

test('CSV retains the 14 localized columns, one row per slot and a zero row for unavailable targets', () => {
  const q = { title: 'Orion, "A"', ra: 83.82, dec: -5.39, goal: 3600 };
  const f = forecast(model, site, open, m42);
  const rows = [{ ...q, slots: [...f.slots, ...f.slots] }, { ...q, title: 'M 8', slots: [] }];
  setLanguage('en');
  const csv = planCsv(rows, site, { kind: 'open' }).split('\r\n');
  assert.equal(csv.length, 4);
  assert.ok(csv[0].startsWith('\ufeff"Target","RA J2000 (deg)"'));
  assert.equal(csv[0].split(',').length, 14);
  assert.ok(csv[1].startsWith('"Orion, ""A""",'));
  assert.ok(csv[1].endsWith('"17236","3600","72","open","-15","30"'));
  assert.ok(csv[3].endsWith('"","","0","","0","3600","72","open","-15","30"'));
  setLanguage('zh-CN');
  assert.ok(planCsv(rows, site, { kind: 'open' }).startsWith('\ufeff"目标","赤经J2000度"'));
});
