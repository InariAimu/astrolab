import { test } from 'node:test';
import assert from 'node:assert/strict';
import { astroView, beijing, observation, statsOf, suggestions, yearOf } from '../../src/data.ts';
import { organize } from '../../src/galleryModel.ts';
import { setLanguage } from '../../src/i18n.ts';

test('shared recording is counted once, with no deep-sky exposure or static sky layer', () => {
  setLanguage('zh-CN');
  const video = { recordingId: 'r', start: '2026-12-28T20:27:46.649101Z', durationSeconds: 331,
    frameIntervalUs: 94000, totalFrames: 3531, qualifiedFrames: 1767 };
  const db = { catalog: {}, entities: { 'captures/rec': { recordingId: 'r', mountMode: 'altaz' } },
    observationIds: { gray: ['rec'], mineral: ['rec'] } };
  const sets = ['gray', 'mineral'].map(id => {
    const work = { id, subjectType: 'moon', times: [], variants: [], videoSessions: [video] };
    db.entities['works/' + id] = work;
    const row = observation(db, work, 0);
    assert.equal(row.capture.mountMode, 'altaz');
    assert.equal(row.start, '2026-12-29T04:27:46.649101');
    assert.equal(row.t, undefined);
    const photo = { id, work, im: { targets: ['月球'], role: 'featured' } };
    assert.equal(statsOf(photo), '录像 5分 31秒');
    return { work, sessions: [row], visible: [photo] };
  });
  const night = organize(db, sets, 'date', 'all');
  assert.equal(night.groups[0][0], '2026-12-28');
  assert.equal(night.recordings, 1);
  assert.equal(night.videoSeconds, 331);
  assert.equal(night.videoFrames, 3531);
  assert.equal(night.seconds, 0);
  assert.equal(night.frames, 0);
  assert.deepEqual(organize(db, sets, 'target', 'cover').ids, ['gray', 'mineral']);
  assert.deepEqual(astroView(db), []);
  assert.deepEqual(suggestions(db, sets[0].work), []);
});

test('finished stills remain visible with a date, timestamp or no time at all', () => {
  setLanguage('zh-CN');
  const sets = ['2026-12-21', undefined, '2026-12-31T16:00:00Z'].map((observedAt, i) => ({
    work: { id: String(i), subjectType: 'sun', observedAt, variants: [], times: [] },
    sessions: [], visible: [{ id: String(i), im: { targets: ['太阳'] } }],
  }));
  const gallery = organize({ catalog: {} }, sets, 'date', 'all');
  assert.deepEqual(gallery.groups.map(([date]) => date), ['2026-12-31', '2026-12-21', '日期未记录']);
  assert.deepEqual(gallery.ids, ['2', '0', '1']);
  assert.equal(yearOf(sets[2].work), '2027');
  assert.equal(beijing('2026-12-21'), '2026-12-21');
  assert.equal(gallery.recordings, 0);
});
