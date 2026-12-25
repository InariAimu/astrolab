import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { duration, errorText, getLocale, resolveLocale, setLanguage, subscribe, tr } from '../../src/i18n.ts';
import { messages } from '../../src/i18n/messages.ts';
import { commonName, desktopCatalog, norm } from '../../src/i18n/targets.ts';
import { brightStars, constellation, constellations, starName } from '../../src/atlas/names.js';
import { coordinate } from '../../src/atlas/coordinates.js';
import targets from '../../src-tauri/src/target_names.json' with { type: 'json' };

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('explicit language takes precedence and only zh systems default to Chinese', () => {
  assert.equal(resolveLocale('system', 'zh-Hant-TW'), 'zh-CN');
  assert.equal(resolveLocale('system', 'ZH'), 'zh-CN');
  for (const system of ['en-GB', 'de', 'ja', '']) assert.equal(resolveLocale('system', system), 'en');
  assert.equal(resolveLocale('zh-CN', 'en'), 'zh-CN');
  assert.equal(resolveLocale('en', 'zh-Hans'), 'en');
});

test('hot switching updates formatters, plurals, errors and coordinate validation', () => {
  const seen = [];
  const stop = subscribe(() => seen.push(getLocale()));
  setLanguage('en');
  assert.equal(tr('{0} 张图片', 1), '1 image');
  assert.equal(tr('{0} 张图片', 1200), '1,200 images');
  assert.equal(tr('北京时间'), 'Beijing Time (UTC+8)');
  assert.equal(duration(3661), '1h 1m 1s');
  assert.match(errorText('等待本地数据库超时，请稍后重试本次操作。'), /Timed out/);
  assert.equal(errorText('同步连接失败：timeout'), 'Sync connection failed. timeout');
  assert.equal(errorText('works/M31 版本 v1: 图片 SHA-256 校验失败'), 'works/M31 version v1: Image SHA-256 verification failed');
  assert.throws(() => coordinate('91', 'lat'), /Latitude.*90/);
  setLanguage('zh-CN');
  assert.equal(tr('{0} 张图片', 1), '1 张图片');
  assert.equal(duration(3661), '1时 1分 1秒');
  assert.throws(() => coordinate('91', 'lat'), /纬度/);
  stop();
  setLanguage('system');
  assert.deepEqual(seen, ['en', 'zh-CN']);
});

test('desktop aliases work both ways without changing user text or the backend catalog', () => {
  const original = { M42: ['M42', 'NGC1976', '猎户座大星云'] };
  const catalog = desktopCatalog(original);
  assert.equal(Object.keys(targets).length, 29);
  for (const [id, names] of Object.entries(targets)) {
    for (const locale of ['en', 'zh-CN']) {
      setLanguage(locale);
      assert.equal(commonName(id), names[locale]);
      assert.equal(catalog[norm(names[locale])][0], id);
    }
  }
  setLanguage('en');
  assert.equal(commonName('M 42'), 'Orion Nebula');
  assert.equal(commonName('M31'), 'Andromeda Galaxy');
  assert.equal(commonName('NGC7635'), 'Bubble Nebula');
  assert.equal(catalog[norm('ngc 1976')], catalog[norm('Orion Nebula')]);
  assert.equal(original.M42.length, 3);
  assert.equal(tr('自定义标题'), '自定义标题');
});

test('all star and constellation labels in the shipped catalog have both languages', () => {
  const raw = read('public/atlas/CAT.js');
  const cat = JSON.parse(raw.slice(raw.indexOf('=') + 1).trim().replace(/;$/, ''));
  const ids = [...new Set(cat.lines.map(([id]) => id))];
  assert.deepEqual(Object.keys(constellations).sort(), ids.sort());
  assert.deepEqual(Object.keys(brightStars).sort(), Object.keys(cat.labels).sort());
  setLanguage('zh-CN');
  for (const id of ids) assert.match(constellation(id), /座$/);
  for (const id of Object.keys(cat.labels)) assert.match(starName(id), /\p{Script=Han}/u);
  setLanguage('en');
  assert.equal(constellation('Ori'), 'Orion');
  assert.equal(starName('Polaris'), 'Polaris');
});

test('English messages cover UI literals, preserve placeholders and exclude Chinese copy', () => {
  const indexes = s => [...new Set([...s.matchAll(/\{(\d+)\}/g)].map(m => m[1]))].sort();
  for (const [source, translation] of Object.entries(messages)) {
    assert.ok(translation.trim(), source);
    assert.doesNotMatch(translation, /\p{Script=Han}/u, source);
    assert.deepEqual(indexes(translation), indexes(source), source);
  }
  for (const file of ['main', 'Gallery', 'Lightbox', 'Settings', 'Equipment', 'Editor', 'Sites',
    'CaptureStats', 'Plans', 'Sync'].map(name => name + '.tsx').concat(
      'data.ts', 'atlas/SkyAtlas.tsx', 'atlas/PlanPreview.tsx', 'atlas/app.js', 'atlas/forecast.ts', 'atlas/coordinates.js', 'atlas/coordinate-fields.js')) {
    for (const [, source] of read('src/' + file).matchAll(/\btr\('([^']+)'/g)) {
      assert.ok(Object.hasOwn(messages, source), file + ' ' + source);
    }
  }
  for (const match of read('src/atlas/shell.html').matchAll(/>([^<]+)<|(?:aria-label|title|placeholder|data-compact)="([^"]*)"/g)) {
    const source = (match[1] || match[2]).trim();
    if (/\p{Script=Han}/u.test(source)) assert.ok(Object.hasOwn(messages, source), source);
  }
});
