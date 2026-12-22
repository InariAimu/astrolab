import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coordinate, pastedPair, preview } from '../../public/atlas/coordinates.js';

function parsePair(text) {
  const fields = pastedPair(text);
  assert.ok(fields, text);
  return [coordinate(fields.lat, 'lat').value, coordinate(fields.lon, 'lon').value];
}

test('WGS84 clipboard sample and both preview directions preserve the original precision', () => {
  const text = "N12°03'45.67 E145°15'12.34（WGS84）";
  const fields = pastedPair(text);
  const lat = coordinate(fields.lat, 'lat');
  const lon = coordinate(fields.lon, 'lon');
  assert.equal(preview(lat, 'lat'), '12.06268611°');
  assert.equal(preview(lon, 'lon'), '145.25342778°');
  assert.ok(Math.abs(lat.value - (12 + 3/60 + 45.67/3600)) < 1e-13);
  assert.ok(Math.abs(lon.value - (145 + 15/60 + 12.34/3600)) < 1e-13);
  assert.equal(preview(coordinate(String(lat.value), 'lat'), 'lat'), 'N12°03′45.67″');
  assert.equal(preview(coordinate(String(lon.value), 'lon'), 'lon'), 'E145°15′12.34″');
});

test('direction takes precedence over order and accepts Chinese, smart quotes and full-width input', () => {
  for (const text of ['西经121度15分0秒 南纬31度3分0秒', 'Ｓ３１°０３’００”　Ｗ１２１°１５’００”',
    '121°15′W, 31°03′S', 'W121.25S31.05', '31°03’00”S 121°15’00”W',
    'WGS 84: -31.05，-121.25', '-31.05\t-121.25', '-31.05\n-121.25', '-31.05 -121.25',
    '-31 03 0 -121 15 0', "-31°03'00 -121°15'00"]) {
    assert.deepEqual(parsePair(text), [-31.05, -121.25], text);
  }
});

test('single field paste, signed degrees, fractional minutes and space-separated DMS', () => {
  for (const text of ['31.125', '31°07.5′', 'N31 07.5', '31 07 30', '31 07 30N', '北纬31度7分30秒']) {
    assert.equal(pastedPair(text), null);
    assert.equal(coordinate(text, 'lat').value, 31.125);
  }
  assert.equal(coordinate('-0°30′', 'lon').value, -0.5);
  assert.equal(coordinate('0', 'lat').value, 0);
  assert.deepEqual(parsePair('90°S 180°W'), [-90, -180]);
  assert.equal(preview(coordinate('-89.9999999', 'lat'), 'lat'), 'S90°00′00.00″');
});

test('invalid input cannot silently turn into a different coordinate', () => {
  for (const text of ['', ' ', 'Infinity', '91', '90°00′00.1″', '31°60′', '31 00 60',
    '31°3.5′20″', 'E31', '-31N', 'S+31', 'N31S', '31°abc', '31°30″']) {
    assert.throws(() => coordinate(text, 'lat'), undefined, text);
  }
  for (const text of ['N31 E180°00′01″', 'E121 E122', 'N31 N30', 'N-31 E121',
    '91,10', '31,', '31,121,50', '31,121 GCJ-02', '31.5 121.5（BD09）']) {
    assert.throws(() => pastedPair(text), undefined, text);
  }
});
