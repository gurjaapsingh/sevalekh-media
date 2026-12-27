/**
 * ⏰ The watcher (.github/workflows/watch.yml). GitHub starts only a few of a
 * day's scheduled runs, hours late, so a run that does start stays on: it waits
 * for 6 pm Alberta time, looks every 15 minutes until SGPC has the new MukhWak,
 * starts "Daily MukhWak media", then keeps an eye on edited meanings until 11 pm.
 * A run that would outlast GitHub's 6 hours hands over to a fresh one.
 *
 * Env: GITHUB_TOKEN (actions: write), GITHUB_REPOSITORY, GITHUB_REF_NAME, PAGES_URL.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOUR, MIN, AFTER_START, untilSixPm, nextLook } from './watch-plan.mjs';

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REF_NAME = 'main' } = process.env;
const END = Date.now() + 5 * HOUR + 10 * MIN;
const say = (m) => console.log(`[${new Date(Date.now() - 6 * HOUR).toISOString().slice(11, 16)} Alberta] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, p, body) {
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/workflows/${p}`, {
    method, signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`GitHub ${method} ${p}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}
const start = (file, inputs) => api('POST', `${file}/dispatches`, { ref: GITHUB_REF_NAME, ...(inputs ? { inputs } : {}) });

/** GitHub switches scheduled workflows off after 60 quiet days: switch ours on again.
 *  One that a person disabled is left alone. */
async function keepOn() {
  for (const f of ['watch.yml', 'push.yml', 'daily-mukhwak.yml']) {
    try {
      const { state } = await api('GET', f);
      if (state === 'active' || state === 'disabled_inactivity') await api('PUT', `${f}/enable`);
      else say(`${f} is ${state}: left as it is.`);
    } catch (e) { console.log(`::warning::${e.message}`); }
  }
}

/** One look: check.mjs, as the build itself runs it. */
function look() {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'look-')), 'out');
  fs.writeFileSync(out, '');
  execFileSync('node', ['check.mjs'], { stdio: 'inherit', timeout: 5 * MIN, env: { ...process.env, GITHUB_OUTPUT: out, FORCE: '' } });
  return fs.readFileSync(out, 'utf8').match(/^reason=(.*)$/m)?.[1] ?? 'waiting';
}

/** Sleeps, or hands over to a fresh run when this one's time is up. */
async function wait(ms) {
  // Never hand over while a build is going: the next run would start it again.
  if (Date.now() + ms <= END || ms === AFTER_START) return sleep(ms);
  await sleep(Math.max(0, END - Date.now()));
  say('Six hours is GitHub\'s limit for a run: handing over to a new one.');
  await start('watch.yml');
  process.exit(0);
}

await keepOn();
for (;;) {
  const early = untilSixPm(Date.now());
  if (early) { say(`Waiting ${Math.round(early / MIN)} min for 6 pm.`); await wait(early); continue; }
  let state = 'waiting';
  try {
    state = look();
    if (state === 'new' || state === 'edited') {
      await start('daily-mukhwak.yml', { auto: 'true' });
      say(`Started "Daily MukhWak media" (${state}).`);
    }
  } catch (e) { console.log(`::warning::${e.message}`); state = 'waiting'; }
  const ms = nextLook(state, Date.now());
  if (ms === null) { say('Nothing more to watch for now.'); break; }
  await wait(ms);
}
