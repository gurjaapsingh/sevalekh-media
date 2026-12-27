import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN, HOUR, EVERY, AFTER_START, untilSixPm, nextLook } from './watch-plan.mjs';
import { fingerprintDocs, mukhwakScope } from './fingerprint.mjs';

const at = (s) => Date.parse(s);

test('waits for 6 pm Alberta (00:00 UTC), winter and summer', () => {
  assert.equal(untilSixPm(at('2026-12-27T23:00:00Z')), HOUR);
  assert.equal(untilSixPm(at('2027-07-01T18:30:00Z')), 5.5 * HOUR);
  assert.equal(untilSixPm(at('2026-12-28T00:00:00Z')), 0);
  assert.equal(untilSixPm(at('2026-12-28T18:29:00Z')), 0);   // still the same day in India
});

test('every 15 minutes until SGPC has it, however late', () => {
  for (const t of ['00:00', '03:00', '09:00', '17:00']) assert.equal(nextLook('waiting', at(`2026-12-28T${t}:00Z`)), EVERY);
  assert.equal(nextLook('new', at('2026-12-28T00:15:00Z')), AFTER_START);
});

test('published: stays for the evening, one look in the day, stays again before the next', () => {
  assert.equal(nextLook('done', at('2026-12-28T04:59:00Z')), EVERY);
  assert.equal(nextLook('done', at('2026-12-28T05:01:00Z')), null);
  assert.equal(nextLook('done', at('2026-12-28T16:29:00Z')), null);
  assert.equal(nextLook('done', at('2026-12-28T16:31:00Z')), EVERY);
  assert.equal(nextLook('settling', at('2026-12-28T10:00:00Z')), EVERY);
});

const doc = (id, f, updateTime = '2026-12-28T01:00:00Z') => ({ name: `x/${id}`, updateTime, fields: f });
const int = (n) => ({ integerValue: String(n) }), str = (s) => ({ stringValue: s });
const scope = mukhwakScope([{ shabadInfo: { shabadId: 7, pageNo: 20 }, verses: [{ verseId: 100, pageNo: 20 }, { verseId: 101, pageNo: 21 }] }]);

test('only the MukhWak\'s own meanings change the fingerprint', () => {
  assert.deepEqual(scope, { angs: [20, 21], verseIds: [100, 101], shabadIds: [7] });
  const base = { verseId: int(100), shabadId: int(7), currentVersion: int(1), commentCount: int(0) };
  const h = (...d) => fingerprintDocs(d, scope).hash;
  const was = h(doc('a', base));
  assert.equal(h(doc('a', { ...base, commentCount: int(3) }, '2026-12-28T02:00:00Z')), was, 'a comment');
  assert.equal(h(doc('a', base), doc('b', { verseId: int(500), shabadId: int(9) })), was, 'another verse on the Ang');
  assert.equal(h(doc('a', { commentCount: int(0), currentVersion: int(1), shabadId: int(7), verseId: int(100) })), was, 'field order');
  assert.notEqual(h(doc('a', { ...base, currentVersion: int(2) })), was, 'an edit');
  assert.notEqual(h(doc('a', base), doc('c', { verseId: int(101), shabadId: int(7) })), was, 'a new one');
  assert.notEqual(h(doc('a', base), doc('s', { verseId: int(1), shabadId: int(7), scope: str('shabad') })), was, 'Shabad commentary');
});

test('the hour is counted from the latest change', () => {
  const r = fingerprintDocs([doc('a', { verseId: int(100) }), doc('b', { verseId: int(101) }, '2026-12-28T01:30:00Z')], scope);
  assert.equal(r.changedAt, at('2026-12-28T01:30:00Z'));
  assert.equal(r.changedAt - at('2026-12-28T01:00:00Z'), 30 * MIN);
});
