/**
 * ⏰ The watcher (.github/workflows/watch.yml): one look per run, three runs a
 * day an hour apart from 6 pm Alberta time. A look starts "Daily MukhWak media"
 * when the new MukhWak is up, or when its meanings were edited and left alone
 * for an hour; otherwise the next run looks again. (It used to stay on and look
 * every 15 minutes, which read the database far more often.)
 *
 * Env: GITHUB_TOKEN (actions: write), GITHUB_REPOSITORY, GITHUB_REF_NAME, PAGES_URL.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const MIN = 60_000, HOUR = 60 * MIN;

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REF_NAME = 'main' } = process.env;
const say = (m) => console.log(`[${new Date(Date.now() - 6 * HOUR).toISOString().slice(11, 16)} Alberta] ${m}`);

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

await keepOn();
try {
  const state = look();
  if (state === 'new' || state === 'edited') {
    await start('daily-mukhwak.yml', { auto: 'true' });
    say(`Started "Daily MukhWak media" (${state}).`);
  } else say(`Nothing to start (${state}).`);
} catch (e) { console.log(`::warning::${e.message}`); }
