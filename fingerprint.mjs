/**
 * A fingerprint of the approved SevaLekh meanings of today's MukhWak: if anyone
 * edits or adds one after the videos were made, it changes and the robot makes
 * them again (an hour after the last change — check.mjs).
 *
 * Only the MukhWak's own verses, and commentary on its Shabads, count — not the
 * rest of the Ang; nor do comments and flags, which the videos don't show.
 *
 * Reads Firestore's public REST API with no key — the same approved entries
 * any visitor can read (firestore.rules allows that while public mode is on).
 */
import { createHash } from 'node:crypto';

const PROJECT = process.env.FIREBASE_PROJECT || 'sttmpure';
const RUN_QUERY = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`;

/** What a MukhWak covers, from its shabads in BaniDB's shape: { angs, verseIds, shabadIds }. */
export function mukhwakScope(shabads) {
  const angs = new Set(), verseIds = new Set(), shabadIds = new Set();
  for (const s of shabads ?? []) {
    if (s?.shabadInfo?.pageNo) angs.add(Number(s.shabadInfo.pageNo));
    if (s?.shabadInfo?.shabadId) shabadIds.add(Number(s.shabadInfo.shabadId));
    for (const v of s?.verses ?? []) {
      if (v?.pageNo) angs.add(Number(v.pageNo));
      if (v?.verseId) verseIds.add(Number(v.verseId));
      if (v?.shabadId) shabadIds.add(Number(v.shabadId));
    }
  }
  const list = (x) => [...x].sort((a, b) => a - b);
  return { angs: list(angs), verseIds: list(verseIds), shabadIds: list(shabadIds) };
}

/** The same for a date's MukhWak on BaniDB; null if it can't be read. */
export async function banidbScope(y, m, d) {
  const r = await fetch(`https://api.banidb.com/v2/hukamnamas/${y}/${m}/${d}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  return j?.shabads?.length ? mukhwakScope(j.shabads) : null;
}

// Bookkeeping that changes without the meaning changing.
const IGNORE = new Set(['history', 'commentCount', 'flagged', 'createdBy', 'createdByName', 'createdAt',
  'lastEditedBy', 'lastEditedByName', 'lastEditedAt', 'transMeta']);
/** Same content, same text: Firestore doesn't promise an order of fields. */
const stable = (x) => (Array.isArray(x) ? `[${x.map(stable).join(',')}]`
  : x && typeof x === 'object' ? `{${Object.keys(x).sort().map((k) => `${k}:${stable(x[k])}`).join(',')}}` : JSON.stringify(x));

/** Firestore documents → { hash, changedAt (ms of the latest change to any of them) }. */
export function fingerprintDocs(docs, scope) {
  const verses = new Set(scope.verseIds), shabads = new Set(scope.shabadIds);
  const parts = [];
  let changedAt = 0;
  for (const d of docs) {
    const f = d.fields ?? {};
    const num = (k) => Number(f[k]?.integerValue ?? f[k]?.doubleValue ?? 0);
    const wholeShabad = (f.scope?.stringValue ?? 'verse') !== 'verse';
    if (!verses.has(num('verseId')) && !(wholeShabad && shabads.has(num('shabadId')))) continue;
    parts.push(`${d.name.split('/').pop()}@${stable(Object.fromEntries(Object.entries(f).filter(([k]) => !IGNORE.has(k))))}`);
    changedAt = Math.max(changedAt, Date.parse(d.updateTime) || 0);
  }
  return { hash: createHash('sha1').update(parts.sort().join('\n')).digest('hex').slice(0, 16), changedAt };
}

/** The approved meanings of a MukhWak, fingerprinted; null if they can't be read. */
export async function meaningsFingerprint(scope) {
  if (!scope?.angs?.length) return null;
  const docs = [];
  try {
    for (const ang of scope.angs) {
      const body = {
        structuredQuery: {
          from: [{ collectionId: 'interpretations' }],
          where: { compositeFilter: { op: 'AND', filters: [
            { fieldFilter: { field: { fieldPath: 'ang' }, op: 'EQUAL', value: { integerValue: String(ang) } } },
            { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'approved' } } },
          ] } },
        },
      };
      const r = await fetch(RUN_QUERY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      if (!r.ok) return null;
      for (const row of await r.json()) if (row.document) docs.push(row.document);
    }
  } catch { return null; }
  return fingerprintDocs(docs, scope);
}
