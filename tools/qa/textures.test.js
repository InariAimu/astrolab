import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AtlasTextures } from '../../public/atlas/textures.js';

const photo = (id, size = [4096, 2048]) => ({ path: id, work: id, size });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('selects by projected pixels, shares the cover, and keeps a fallback until sharp', async () => {
  const image = photo('target');
  const atlas = new AtlasTextures(() => {}, async task => ({ edge: task.edge, close() {} }));
  atlas.photo(image, 27, 3);
  atlas.photo(image, 1100, 5);
  atlas.commit();
  await tick();
  assert.equal(atlas.cache.size, 1);
  assert.equal(atlas.photo(image, 1100, 5).edge, 256);
  atlas.commit();
  await tick();
  assert.equal(atlas.photo(image, 1100, 5).edge, 2048);
  atlas.moving();
  atlas.commit();
  assert.equal([...atlas.plan.values()][0].edge, 256);
  atlas.dispose();
  assert.equal(atlas.bytes, 0);
});

test('only two loads run, and switching versions closes stale results', async () => {
  const jobs = [], released = [];
  const atlas = new AtlasTextures(() => {}, task => new Promise(resolve => {
    jobs.push(() => resolve({ close: () => released.push(task.image.path) }));
  }));
  for (const id of ['a', 'b', 'c']) atlas.photo(photo(id), 40, 2);
  atlas.commit();
  assert.equal(jobs.length, 2);
  atlas.photo(photo('variant'), 40, 5);
  atlas.commit();
  jobs.forEach(finish => finish());
  await tick();
  assert.deepEqual(released, ['a', 'b']);
  assert.equal(atlas.cache.size, 0);
  assert.equal(atlas.plan.size, 1);
  atlas.commit(); // hidden work layer
  assert.equal(atlas.plan.size, 0);
});

test('uses decoded bytes, releases the least recently used bitmap and respects the cap', async () => {
  const closed = [];
  const atlas = new AtlasTextures(() => {}, async ({ image }) => ({
    close: () => closed.push(image.path),
  }), 2 * 64 * 32 * 4);
  for (const id of ['a', 'b', 'a', 'c']) {
    atlas.photo(photo(id), 45, 2);
    atlas.commit();
    await tick();
    assert.ok(atlas.bytes <= atlas.limit);
  }
  assert.deepEqual(closed, ['b']);
  atlas.dispose();
  assert.deepEqual(closed, ['b', 'a', 'c']);
});

test('downgrades a full-budget original when sharing space with grids and visible neighbours', async () => {
  const big = { ...photo('big', [8192, 4096]), grid: [1024, 512] };
  const atlas = new AtlasTextures(() => {}, async () => ({ close() {} }));
  for (let i = 0; i < 4; ++i) {
    atlas.photo(big, 5000, 5);
    atlas.grid(big, 5);
    atlas.photo(photo('small'), 32, 2);
    atlas.commit();
    await tick();
    assert.ok(atlas.bytes <= atlas.limit);
  }
  assert.deepEqual([...atlas.plan.keys()], ['big:2048', 'grid:big', 'small:64']);
  assert.equal(atlas.bytes, (256 * 128 + 2048 * 1024 + 64 * 32) * 4 + 1024 * 512 * 6);
  atlas.photo(big, 5000, 5);
  atlas.commit();
  await tick();
  assert.equal(atlas.bytes, atlas.limit);
  assert.deepEqual([...atlas.cache.keys()], ['big:0']);
});
