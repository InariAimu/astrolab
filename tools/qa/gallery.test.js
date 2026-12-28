import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.ts';
import { galleryCaption, organize } from '../../src/galleryModel.ts';

test('gallery titles suppress repeated catalog names without cutting custom text', () => {
  setLanguage('zh-CN');
  assert.deepEqual(galleryCaption(['M31'], '仙女座星系'), {
    title: 'M 31 仙女座星系', name: '', version: '',
  });
  assert.deepEqual(galleryCaption(['M31'], '仙女座星系 · 单夜预览', '精修'), {
    title: 'M 31 仙女座星系', name: '单夜预览', version: '精修',
  });
  assert.equal(galleryCaption(['M31'], '仙女座星系的尘埃带').name, '仙女座星系的尘埃带');
  setLanguage('en');
  assert.equal(galleryCaption(['M31'], 'M31 Andromeda Galaxy').name, '');
});

function entry(id, target, ...starts) {
  const times = starts.map(start => [start, start, 1, 1, 'LP', 10, target]);
  const work = { id, times, variants: [] };
  const sessions = times.map((t, i) => ({ id: id + i, t }));
  const visible = [{ id, im: { targets: [target], role: 'featured' } }];
  return { work, visible, sessions };
}

test('gallery, viewer and target sections use the latest matching observation', () => {
  const db = { catalog: {} };
  const a = entry('a', 'M31', '2023-01-05T20:00:00');
  const b = entry('b', 'M42', '2026-12-22T01:00:00');
  const c = entry('c', 'M42', '2026-12-22T02:00:00', '2023-01-05T19:00:00');
  c.visible.push({ id: 'c2', im: { targets: ['M42'], role: 'variant' } });
  const all = organize(db, [a, b, c], 'work', 'all');
  assert.deepEqual(all.ids, ['c', 'c2', 'b', 'a']);
  const targets = organize(db, [a, b, c], 'target', 'cover');
  assert.deepEqual(targets.groups.map(([key]) => key), ['M42', 'M31']);
  assert.deepEqual(targets.ids, ['c', 'b', 'a']);
  const filtered = organize(db, [a, { ...c, sessions: c.sessions.slice(1) }], 'work', 'cover');
  assert.deepEqual(filtered.ids, ['a', 'c']);
  const nights = organize(db, [a, b, c], 'date', 'cover');
  assert.deepEqual(nights.groups.map(([key, items]) => [key, items.map(p => p.id)]), [
    ['2026-12-21', ['c', 'b']], ['2023-01-05', ['a', 'c']],
  ]);
  assert.equal(nights.seconds, 40);
});
