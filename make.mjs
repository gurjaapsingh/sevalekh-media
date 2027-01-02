/**
 * 📦 SevaLekh media robot — makes the day's MukhWak pictures and videos.
 *
 * 1. Opens SevaLekh's own MukhWak page in a headless browser and asks it
 *    (window.sevalekhMukhwak, src/mediaBot.ts) for the cards — the same
 *    pictures phones draw, with SevaLekh's approved vyakhya.
 * 2. Downloads SGPC's recording (no browser here, so no CORS problem).
 * 3. ffmpeg turns the cards + audio into videos — each shape only the lengths
 *    its places take (LENGTHS below), plus the whole MukhWak — each kept under
 *    44 MB so phones can share them. (16:9 — YouTube, Facebook feed, X — is the
 *    4:5 cards on a blurred copy of themselves.)
 * 4. Writes site/mukhwak/latest.json (read by the app) and the files; the
 *    workflow publishes site/ on GitHub Pages.
 *
 * 5. Optionally posts the day's video and text to a Telegram channel
 *    (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID — see SOCIAL-AUTOPOST.md).
 *
 * Env: APP_URL (https://granth.web.app), LANGS (pa,en,hi), PAGES_URL (to skip
 * when today's are already published), FORCE=1 to make them again, POST=1 to
 * post to Telegram (scheduled runs, or "post" ticked on a manual run).
 */
import { chromium } from 'playwright';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { meaningsFingerprint, mukhwakScope, banidbScope } from './fingerprint.mjs';
import { writeSnapshot } from './snapshot.mjs';
import { sgpcMukhwak } from './sgpc.mjs';
import * as tts from './speak.mjs';

const APP = (process.env.APP_URL || 'https://granth.web.app').replace(/\/+$/, '');
const LANGS = (process.env.LANGS || 'pa,en,pnb,hi').split(',').map((s) => s.trim()).filter(Boolean);
const PAGES = (process.env.PAGES_URL || '').replace(/\/+$/, '');
const FORCE = !!process.env.FORCE;
const OUT = path.resolve('site');
const DIR = path.join(OUT, 'mukhwak');
const LIMIT = 44 * 1024 * 1024;
// What each shape is for, and only the lengths those places take (limits checked
// October 2026). Each length is the whole MukhWak sped up just enough — at most
// MAX_SPEED (the Admin's, ×1.6 by default; the voice keeps its pitch) — or, when
// even that is too long, its start at MAX_SPEED cut to the length (the cards
// follow the recitation). The whole MukhWak at normal speed is always made too.
// Any other length, speed or shape: the Telegram bot makes it on request
// (telegram-video.mjs), and phones can make their own.
//   9:16  min   1:00  Stories & Status — Instagram / Facebook Story, WhatsApp Status, Snapchat
//         reel  1:30  Reels — Instagram (90 s: what Instagram lets apps post) and Facebook, TikTok
//         fit   2:59  Shorts — YouTube Shorts, Instagram Reels (3 min), TikTok
//   4:5   feed  2:20  Feed posts — Instagram, Facebook, X (2:20 without Premium), LinkedIn, Threads
//   16:9  feed  2:20  X; YouTube and the Facebook feed take the whole one
const LENGTHS = { story: { min: 60, reel: 90, fit: 179 }, post: { feed: 140 }, wide: { feed: 140 } };
// ffmpeg jobs at once — GitHub's runners have 4 cores.
const PARALLEL = 3;
// The cards follow the recitation: the title card over the opening (25 s), the verses
// in proportion, and the closing card over the repeat at the recording's end (12 s:
// the last verses and the opening again) — at 1×, scaled by the speed. A chopped
// video keeps these timings and just ends earlier, without the closing card.
const FULL_TITLE = 25;
// The repeat at the end grows with the MukhWak (Oct 7, 2026: almost a minute of 6:33): ~14%, 12–90 s.
const tailFor = (T) => Math.min(90, Math.max(12, T * 0.14));

const log = (...a) => console.log('•', ...a);
const output = async (k, v) => { if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

function indiaDate() {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// ── Already done today? ──
if (PAGES && !FORCE) {
  try {
    const r = await fetch(`${PAGES}/mukhwak/latest.json`, { cache: 'no-store' });
    if (r.ok && (await r.json()).date === indiaDate()) {
      log(`Today's (${indiaDate()}) are already published — nothing to do.`);
      await output('skip', 'true');
      process.exit(0);
    }
  } catch { /* not published yet */ }
}

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(DIR, { recursive: true });

// ── 1. The cards, from SevaLekh itself ──
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 1400 }, deviceScaleFactor: 1 });
// BaniDB's /hukamnamas can lag SGPC by hours. When it hasn't today's yet but
// SGPC's page has, SevaLekh's page is answered with today's MukhWak read from
// SGPC (sgpc.mjs) in BaniDB's own shape — the page itself doesn't change.
let sgpcSpec = null;
{
  const [y, m, d] = indiaDate().split('-').map(Number);
  const b = await fetch(`https://api.banidb.com/v2/hukamnamas/${y}/${m}/${d}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const bj = b?.ok ? await b.json().catch(() => null) : null;
  if (!bj?.shabads?.length) {
    const s = await sgpcMukhwak(indiaDate()).catch((e) => ({ error: e.message }));
    if (s.error) log(`BaniDB hasn't today's MukhWak yet; SGPC: ${s.error}.`);
    else {
      sgpcSpec = s;
      log(`BaniDB hasn't today's MukhWak yet — using SGPC's page: Ang ${s.sgpc.ang}, shabads ${s.shabadIds.join(', ')} (${s.sgpc.verseIds.length} lines).`);
      const body = JSON.stringify({ isLatest: true, date: s.date, shabadIds: s.shabadIds, shabads: s.shabads });
      await page.route(/api\.banidb\.com\/v2\/hukamnamas\//, (route) => route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body,
      }));
    }
  }
}
page.on('pageerror', (e) => console.warn('page error:', e.message));
// Not 'networkidle': SevaLekh keeps a live Firebase connection open, so the
// network never goes quiet. Wait for the page's own "ready" instead.
page.on('console', (m) => { if (m.type() === 'error') console.warn('page console:', m.text()); });
await page.goto(`${APP}/#/mukhwak`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
try {
  await page.waitForFunction(() => window.sevalekhMukhwak && window.sevalekhMukhwak.ready, null, { timeout: 120_000 });
} catch {
  // The vyakhya didn't finish loading in time: go on with what the page has
  // (Gurbani, teeka) rather than make nothing — if the page has the MukhWak at all.
  const has = await page.evaluate(() => !!window.sevalekhMukhwak);
  if (!has) {
    console.error('The MukhWak page never got ready. Page text:\n' + (await page.evaluate(() => document.body.innerText.slice(0, 800))));
    process.exit(1);
  }
  console.warn('Vyakhya still loading after 2 min — making the media with what is there.');
}
const info = await page.evaluate(() => {
  const m = window.sevalekhMukhwak;
  return { date: m.date, ang: m.ang, langs: m.langs, audioUrl: m.audioUrl, bot: m.bot || {} };
});
log(`Admin's robot settings as the page sees them: ${JSON.stringify(info.bot)}`);
const day = `${info.date.year}-${String(info.date.month).padStart(2, '0')}-${String(info.date.day).padStart(2, '0')}`;
log(`MukhWak ${day}, Ang ${info.ang}; languages on the page: ${info.langs.join(', ')}`);
// Admin → 2 · MukhWak → What the robot makes
const FULL_RES = info.bot.fullRes === 720 ? 720 : 1080;
// The fastest a shortened video may go: 1.6× unless the Admin chose another
// (1.5 was the old default, saved with every change: now 1.6).
const MAX_SPEED = [1, 1.25, 1.6, 2].includes(Number(info.bot.chopSpeed)) ? Number(info.bot.chopSpeed) : 1.6;
// 16:9 videos too (YouTube, Facebook feed, X): repository variable WIDE_VIDEOS=0 turns them off.
const WIDE = process.env.WIDE_VIDEOS !== '0';
const FIT = info.bot.fit !== false;                 // the 3-minute 9:16 one (default on)
if (!FIT) delete LENGTHS.story.fit;
const POST_VIDEOS = info.bot.postVideos !== false;  // 4:5 videos too (default on)
log(`Full video ${FULL_RES}p; shorter ones at most ×${MAX_SPEED}: 9:16 ${Object.values(LENGTHS.story).join('/')} s; 4:5 ${POST_VIDEOS ? `${Object.values(LENGTHS.post).join('/')} s` : 'off'}; 16:9 ${WIDE ? `${Object.values(LENGTHS.wide).join('/')} s` : 'off'}`);
if (day !== indiaDate() && !FORCE) {
  console.error(`The page still shows ${day}, not ${indiaDate()} — too early. Will try again at the next run.`);
  process.exit(1);
}

// SGPC's own Nanakshahi date from its MukhWak page ("੧੮ ਅੱਸੂ (ਸੰਮਤ ੫੫੮ ਨਾਨਕਸ਼ਾਹੀ)"),
// handed to the page so the pictures carry exactly SGPC's date.
try {
  const r = await fetch('https://hs.sgpc.net/index.php', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Safari/537.36' }, signal: AbortSignal.timeout(20_000) });
  // NFD on both sides: SGPC writes ਸ਼ as ਸ + ਼ (and the like).
  const t = (await r.text()).normalize('NFD').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const months = ['ਚੇਤ', 'ਵੈਸਾਖ', 'ਜੇਠ', 'ਹਾੜ', 'ਸਾਵਣ', 'ਭਾਦੋਂ', 'ਅੱਸੂ', 'ਕੱਤਕ', 'ਮੱਘਰ', 'ਪੋਹ', 'ਮਾਘ', 'ਫੱਗਣ'].map((m) => m.normalize('NFD'));
  const num = (x) => Number(x.replace(/[੦-੯]/g, (c) => String('੦੧੨੩੪੫੬੭੮੯'.indexOf(c))));
  const mm = t.match(new RegExp(`([੦-੯0-9]{1,2})\\s+(${months.join('|')})[^()]{0,20}\\(\\s*${'ਸੰਮਤ'.normalize('NFD')}\\s+([੦-੯0-9]{3})\\s+${'ਨਾਨਕ'.normalize('NFD')}`));
  // Only when SGPC's page shows the same MukhWak (its Ang matches).
  const angOk = new RegExp(`${'ਅੰਗ'.normalize('NFD')}:?\\s*${String(info.ang).replace(/[0-9]/g, (c) => '੦੧੨੩੪੫੬੭੮੯'[c])}`).test(t);
  if (mm && angOk) {
    const fix = { g: day, day: num(mm[1]), month: months.indexOf(mm[2]), year: num(mm[3]) };
    await page.evaluate((f) => window.sevalekhMukhwak.setNanakshahi?.(f), fix);
    log(`Nanakshahi date from SGPC: ${mm[1]} ${mm[2]} (ਸੰਮਤ ${mm[3]})`);
  } else log('Nanakshahi date: SGPC\'s page didn\'t match today — using SevaLekh\'s own reckoning.');
} catch (e) { log(`Nanakshahi date: couldn't read SGPC's page (${e.message}) — using SevaLekh's own reckoning.`); }

// ── 2. SGPC's recording ──
const audioPath = path.resolve('audio.mp3');
// A normal browser's identity (SGPC's Cloudflare may turn away bare scripts),
// then the Admin's audio relay (repository variable AUDIO_RELAY) if that fails.
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' };
const relay = (process.env.AUDIO_RELAY || '').trim();
const audioTries = [info.audioUrl, ...(relay ? [relay.includes('{url}') ? relay.replace('{url}', encodeURIComponent(info.audioUrl)) : relay + encodeURIComponent(info.audioUrl)] : [])];
let audioBuf = null;
for (const u of audioTries) {
  try {
    const ar = await fetch(u, { headers: UA });
    if (ar.ok) { audioBuf = Buffer.from(await ar.arrayBuffer()); if (audioBuf.length > 10_000) break; audioBuf = null; }
    console.warn(`Audio ${u.startsWith(info.audioUrl) ? 'from SGPC' : 'via relay'}: HTTP ${ar.status}`);
  } catch (e) { console.warn(`Audio fetch failed: ${e.message}`); }
}
if (!audioBuf) { console.error('SGPC audio not available (not up yet, or blocked) — will try again at the next run.'); process.exit(1); }
await fs.writeFile(audioPath, audioBuf);
const audioSec = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audioPath]).toString().trim());
log(`Audio: ${audioSec.toFixed(1)} s`);
// 🎵 A copy of the recording for SevaLekh's own makers (sevalekh.com → 🎬): SGPC's
// site turns away the Cloudflare audio relay now, but GitHub Pages lets any page
// read this file. Kept under SGPC's own file name, so a page asks for today's by name.
const sgpcName = (info.audioUrl.split('?')[0].split('/').pop() || '').replace(/[^\w.-]/g, '');
if (/\.mp3$/i.test(sgpcName)) {
  await fs.mkdir(path.join(DIR, 'sgpc'), { recursive: true });
  await fs.copyFile(audioPath, path.join(DIR, 'sgpc', sgpcName));
}

/**
 * How a length is made: { whole, speed, T } — the whole MukhWak sped up (at most
 * MAX_SPEED), else its start at MAX_SPEED cut to the length. Null: the whole at
 * normal speed already fits (the 'full' video serves that place).
 */
function lengthPlan(L) {
  if (audioSec <= L + 0.5) return null;
  const sp = Math.ceil((audioSec / L) * 100) / 100;
  return sp <= MAX_SPEED ? { whole: true, speed: sp, T: audioSec / sp } : { whole: false, speed: MAX_SPEED, T: L };
}
// Lengths asked of the page, in seconds of the RECORDING: each cut one's audio span, and the whole.
const cutSpans = [...new Set(Object.values(LENGTHS).flatMap((m) => Object.values(m)))]
  .filter((L) => lengthPlan(L)?.whole === false).map((L) => L * MAX_SPEED);
const totals = [...cutSpans, audioSec];
// Today's approved meanings, fingerprinted: the quick check makes everything
// again later in the day if they change (an edit or a new approval).
// The scope is published too, so the check compares exactly the same verses.
const scope = sgpcSpec ? mukhwakScope(sgpcSpec.shabads) : await banidbScope(info.date.year, info.date.month, info.date.day);
const fingerprint = (await meaningsFingerprint(scope))?.hash ?? null;
const index = { date: day, ang: info.ang, made: new Date().toISOString(), fingerprint, scope, langs: {},
  // Read from SGPC (BaniDB not updated yet): the app uses these until BaniDB has today's.
  ...(sgpcSpec ? { sgpc: { shabadIds: sgpcSpec.shabadIds, verseIds: sgpcSpec.sgpc.verseIds } } : {}) };

/** Plan timings scaled into a video `speed` times faster. */
const scale = (plan, speed) => plan.map((p) => ({ ...p, start: p.start / speed, end: p.end / speed }));

/**
 * The whole recording's plan: a 25 s title card, the body cards stretched in
 * proportion, and the closing card over the last 12 s (the repeat at the end).
 */
function fullPlan(plan, T) {
  const body = plan.filter((p, i) => i > 0 && i < plan.length - 1);
  if (!body.length) return plan;
  const title = Math.min(FULL_TITLE, T * 0.4);
  const tail = tailFor(T);
  const from = body[0].start, to = body[body.length - 1].end;
  const k = (T - title - tail) / Math.max(1, to - from);
  return [{ ...plan[0], start: 0, end: title },
    ...body.map((p) => ({ ...p, start: title + (p.start - from) * k, end: title + (p.end - from) * k })),
    { ...plan[plan.length - 1], start: T - tail, end: T }];
}
/**
 * A chopped video: the same timings, ending at T on a few seconds of the
 * closing card. When the cut is close to the whole (≥ 75%), every card of the
 * Bani still shows — the cards after the title are drawn a little closer.
 */
function cutPlan(plan, T, whole) {
  const closing = plan[plan.length - 1];
  const limit = Math.max(plan[0].end + 1, T - Math.min(4, T * 0.06));
  const body = plan.slice(1, -1);
  const last = body[body.length - 1];
  let ps;
  if (last && last.start >= limit - 3 && whole && T >= whole * 0.75) {
    const from = plan[0].end;
    const k = (limit - from) / Math.max(1, last.end - from);
    ps = [plan[0], ...body.map((p) => ({ ...p, start: from + (p.start - from) * k, end: from + (p.end - from) * k }))];
  } else {
    ps = plan.slice(0, -1).filter((p) => p.start < limit - 0.05).map((p) => ({ ...p, end: Math.min(p.end, limit) }));
  }
  ps[ps.length - 1].end = limit;
  return [...ps, { ...closing, start: limit, end: T }];
}

const texts = {};   // lang → the MukhWak's Gurbani as text messages (no meanings / pad arth / audio link), for Telegram
const videoJobs = [];   // ffmpeg work, run after all the pictures are drawn
for (const lang of LANGS.filter((l) => info.langs.includes(l))) {
  const entry = { caption: await page.evaluate((c) => window.sevalekhMukhwak.caption(c), lang) };
  // Gurbani only + SevaLekh's link. (A SevaLekh deployed before this hook existed has none — then no text is sent.)
  texts[lang] = await page.evaluate((c) => (window.sevalekhMukhwak.gurbani ? window.sevalekhMukhwak.gurbani(c) : []), lang);
  await fs.mkdir(path.join(DIR, lang), { recursive: true });

  for (const fmt of ['story', 'post']) {
    const res = await page.evaluate(([c, f, t]) => window.sevalekhMukhwak.render(c, f, t), [lang, fmt, totals]);
    const images = [];
    for (let i = 0; i < res.images.length; i++) {
      const name = `${lang}/${fmt}-${String(i + 1).padStart(2, '0')}.jpg`;
      await fs.writeFile(path.join(DIR, name), Buffer.from(res.images[i].split(',')[1], 'base64'));
      images.push(name);
    }
    entry[fmt] = { images };
    log(`${lang} ${fmt}: ${images.length} pictures`);

    // A wide (1200×630) link-preview picture for SevaLekh's video pages (/v/…): the
    // first 4:5 card whole, on a blurred copy of itself. Facebook, WhatsApp and X crop
    // tall pictures to this shape.
    if (fmt === 'post' && images.length) {
      const prev = `${lang}/preview.jpg`;
      const hasWide = await page.evaluate(() => typeof window.sevalekhMukhwak.wide === 'function');
      if (hasWide) {
        // Drawn by the page itself: "ਮੁੱਖਵਾਕ · date", the opening Gurbani, granth.web.app.
        const save = async (name, w, h) => fs.writeFile(path.join(DIR, name),
          Buffer.from((await page.evaluate(([c, ww, hh]) => window.sevalekhMukhwak.wide(c, ww, hh), [lang, w, h])).split(',')[1], 'base64'));
        await save(prev, 1200, 630);
        await save(`${lang}/thumb.jpg`, 1280, 720);      // YouTube video thumbnail
        entry.thumb = `${lang}/thumb.jpg`;
      } else {
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(DIR, images[0]), '-filter_complex',
          '[0]scale=1200:630:force_original_aspect_ratio=increase,crop=1200:630,boxblur=30:2,eq=brightness=-0.06[bg];' +
          '[0]scale=-2:630[fg];[bg][fg]overlay=(W-w)/2:0', '-q:v', '3', path.join(DIR, prev)]);
      }
      entry.preview = prev;
    }

    // ── 3. Videos: 9:16 (Reels, Shorts, TikTok, status), 4:5 (Instagram / Facebook feed),
    //       16:9 from the 4:5 cards (YouTube, Facebook feed, X) ──
    // The whole MukhWak at normal speed (cards following the recitation).
    const full = fullPlan(res.plans[res.plans.length - 1], audioSec);
    const shapes = fmt === 'story' ? [['story', '', false]] : [...(POST_VIDEOS ? [['post', '-4x5', false]] : []), ...(WIDE ? [['wide', '-16x9', true]] : [])];
    for (const [into, tag, wide] of shapes) {
      if (wide) entry.wide = { images: entry.post.images };
      const videos = entry[into].videos = {};
      // Queued now, made all together after the pictures (several at once — see PARALLEL).
      // whole: the whole MukhWak (sped up or not); false: its start, cut to the length.
      const make = (key, plan, T, speed, long, whole) => videoJobs.push(async () => {
        const file = `${lang}/video${tag}-${key}.mp4`;
        const bytes = await makeVideo(plan, images, T, path.join(DIR, file), { width: long ? FULL_RES : 1080, long, speed, wide });
        videos[key] = { file, seconds: Math.round(T), bytes, whole, ...(speed !== 1 ? { speed: Math.round(speed * 100) / 100 } : {}) };
        log(`${lang} ${into} ${key}: ${Math.round(T)} s${speed !== 1 ? ` at ×${videos[key].speed}` : ''}${whole ? '' : ' (the start)'}, ${(bytes / 1e6).toFixed(1)} MB`);
      });
      // Only the lengths this shape's places take (LENGTHS).
      for (const [key, L] of Object.entries(LENGTHS[into])) {
        const p = lengthPlan(L);
        if (!p) continue;
        if (p.whole) make(key, scale(full, p.speed), p.T, p.speed, p.T > 200, true);
        else make(key, cutPlan(scale(full, MAX_SPEED), L, audioSec / MAX_SPEED), L, MAX_SPEED, false, false);
      }
      make('full', full, audioSec, 1, audioSec > 200, true);
    }
  }
  index.langs[lang] = entry;
}

// ── 3b. 🗣 The MukhWak with its meanings spoken (Admin → ✨ AI → 🗣 Voices): a Listen
// video and an MP3 per language — English, Punjabi / Hindi when ticked. The app draws
// and mixes them (mediaBot.ts listen()); this robot gives the voice (speak.mjs).
// Never stops the day's other media.
{
  const want = Array.isArray(info.bot.ttsLangs) ? info.bot.ttsLangs : ['en'];
  const hasHook = await page.evaluate(() => typeof window.sevalekhMukhwak.listen === 'function');
  if (!hasHook) log('🗣 spoken MukhWak: the app has no listen() yet (deploy SevaLekh 0.36+)');
  else if (process.env.NO_TTS) log('🗣 spoken MukhWak: off (NO_TTS)');
  else {
    await page.exposeFunction('robotSpeak', (text, lang) => tts.robotSpeak(text, lang));
    index.listen = {};
    for (const lang of want.filter((l) => ['en', 'pa', 'hi'].includes(l))) {
      const t0 = Date.now();
      try {
        const e = {};
        for (const kind of ['mp4', 'mp3']) {
          const r = await page.evaluate(([c, k]) => window.sevalekhMukhwak.listen(c, k), [lang, kind]);
          const file = `${lang}/listen.${r.ext}`;
          await fs.mkdir(path.join(DIR, lang), { recursive: true });
          const buf = Buffer.from(r.data, 'base64');
          await fs.writeFile(path.join(DIR, file), buf);
          e[kind === 'mp4' ? 'video' : 'audio'] = { file, seconds: Math.round(r.seconds), bytes: buf.length };
        }
        index.listen[lang] = e;
        log(`🗣 ${lang}: spoken MukhWak ${e.video.seconds} s (${(e.video.bytes / 1e6).toFixed(1)} MB video, ${(e.audio.bytes / 1e6).toFixed(1)} MB MP3) in ${Math.round((Date.now() - t0) / 1000)} s`);
      } catch (err) {
        log(`🗣 ${lang}: spoken MukhWak not made — ${String(err?.message ?? err).slice(0, 300)}`);
      }
    }
    index.listenVoice = tts.ENGINE;
    log(`🗣 voice: ${tts.ENGINE === 'azure' ? 'Azure' : 'edge-tts'} · ${tts.charsUsed.toLocaleString()} characters`);
  }
}
await browser.close();

// ── The videos: several ffmpeg runs at once ──
{
  const t0 = Date.now();
  let next = 0;
  const worker = async () => { while (next < videoJobs.length) await videoJobs[next++](); };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, videoJobs.length) }, worker));
  log(`${videoJobs.length} videos in ${Math.round((Date.now() - t0) / 1000)} s`);
}

/** Slideshow + audio with ffmpeg; made again smaller if it comes out too big to share. */
async function makeVideo(plan, images, T, out, { width: w0 = 1080, long = false, speed = 1, wide = false } = {}) {
  const list = `${out}.txt`;   // one list per video: several are made at once
  const lines = [];
  for (const p of plan) {
    lines.push(`file '${path.join(DIR, images[p.card]).replace(/'/g, "'\\''")}'`, `duration ${Math.max(0.1, p.end - p.start).toFixed(3)}`);
  }
  lines.push(`file '${path.join(DIR, images[plan[plan.length - 1].card])}'`);   // concat needs the last one twice
  await fs.writeFile(list, lines.join('\n'));
  const fade = Math.min(2.5, T * 0.1);
  let width = w0, crf = long ? (w0 >= 1080 ? 28 : 30) : 26, fps = long ? 6 : 24;
  // atempo takes at most 2× per step, so 2.5× is 2 × 1.25.
  const tempo = [];
  for (let left = speed; left > 1.0001;) { const f = Math.min(2, left); tempo.push(`atempo=${f.toFixed(4)}`); left /= f; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const maxrate = Math.max(100_000, Math.round((LIMIT * 8 * 0.85) / T - 96_000));
    await ffmpeg([
      '-y', '-loglevel', 'error',
      '-f', 'concat', '-safe', '0', '-i', list,
      '-i', audioPath,
      '-t', T.toFixed(2),
      '-map', '0:v', '-map', '1:a',
      // 16:9: the 4:5 card whole, on a blurred, darkened copy of itself filling the frame.
      ...(wide
        ? ['-vf', `split[a][b];[a]scale=${Math.round(width * 16 / 9 / 2) * 2}:${width}:force_original_aspect_ratio=increase,crop=${Math.round(width * 16 / 9 / 2) * 2}:${width},boxblur=30:2,eq=brightness=-0.08[bg];[b]scale=-2:${width}:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:0,fps=${fps},format=yuv420p`]
        : ['-vf', `scale=${width}:-2:flags=lanczos,fps=${fps},format=yuv420p`]),
      // veryfast: still pictures gain little from slower presets, and it's several times quicker.
      '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', String(crf),
      '-maxrate', String(maxrate), '-bufsize', String(maxrate * 2),
      '-c:a', 'aac', '-b:a', '96k',
      '-af', [...tempo, `afade=t=out:st=${Math.max(0, T - fade).toFixed(2)}:d=${fade.toFixed(2)}`].join(','),
      '-movflags', '+faststart',
      out,
    ]);
    const { size } = await fs.stat(out);
    if (size <= LIMIT) { await fs.rm(list, { force: true }); return size; }
    log(`${path.basename(out)} is ${(size / 1e6).toFixed(1)} MB — making it smaller`);
    width = Math.min(width, 540); crf += 4; fps = Math.min(fps, 4);
  }
  await fs.rm(list, { force: true });
  return (await fs.stat(out)).size;
}

/** ffmpeg without blocking, so several can run at once. */
function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { maxBuffer: 1 << 24 }, (err, _out, stderr) => (err ? reject(new Error(`ffmpeg: ${stderr || err.message}`)) : resolve()));
  });
}

// ── 4. The index the app reads, and a small page for people ──
await fs.writeFile(path.join(DIR, 'latest.json'), JSON.stringify(index, null, 1));

// 📚 Visitors' copy of SevaLekh's approved meanings and dictionary (snapshot.mjs) —
// saves the free plan's database reads. Never stops the media if it fails.
await writeSnapshot(OUT, log, PAGES);
const links = Object.entries(index.langs).map(([l, e]) => `<h2>${l}</h2>` +
  Object.entries(e.story?.videos ?? {}).map(([k, v]) => `<p><a href="${APP}/v/${l}/${k}/?d=${day}">🎬 9:16 ${k}${v.speed ? ' ×' + v.speed : ''} · ${v.seconds}s · ${(v.bytes / 1e6).toFixed(1)} MB</a></p>`).join('') +
  Object.entries(e.post?.videos ?? {}).map(([k, v]) => `<p><a href="mukhwak/${v.file}">🎬 4:5 ${k}${v.speed ? ' ×' + v.speed : ''} · ${v.seconds}s · ${(v.bytes / 1e6).toFixed(1)} MB</a></p>`).join('') +
  Object.entries(e.wide?.videos ?? {}).map(([k, v]) => `<p><a href="mukhwak/${v.file}">🎬 16:9 ${k}${v.speed ? ' ×' + v.speed : ''} · ${v.seconds}s · ${(v.bytes / 1e6).toFixed(1)} MB</a></p>`).join('') +
  Object.entries(index.listen?.[l] ?? {}).map(([k, v]) => `<p><a href="mukhwak/${v.file}">🗣 ${k === 'video' ? '🎬' : '🎧'} meanings spoken · ${v.seconds}s · ${(v.bytes / 1e6).toFixed(1)} MB</a></p>`).join('') +
  `<p>${(e.story?.images ?? []).map((f) => `<a href="mukhwak/${f}"><img src="mukhwak/${f}" height="160" loading="lazy"></a>`).join(' ')}</p>`).join('');
await fs.writeFile(path.join(OUT, 'index.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>SevaLekh · ਮੁੱਖਵਾਕ ${day}</title><body style="font-family:sans-serif;max-width:60rem;margin:auto;padding:1rem">
<h1>ਅੱਜ ਦਾ ਮੁੱਖਵਾਕ · ${day} · ਅੰਗ ${info.ang}</h1><p><a href="${APP}/#/mukhwak">${APP.replace(/^https?:\/\//, '')}</a></p>${links}</body>`);
await fs.writeFile(path.join(OUT, '.nojekyll'), '');
await output('skip', 'false');
await output('made', index.made);

// ── 5. Telegram channel (optional) ──
// Secrets TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (@channel or -100…); variables
// TELEGRAM_LANG (pa), TELEGRAM_VIDEO (full = the whole MukhWak at normal speed —
// Telegram's player has its own speed button; may be a list: full,reel),
// TELEGRAM_TEXT (1 = also the MukhWak's Gurbani as text with SevaLekh's link, no
// meanings, pad arth or audio link; 0 = video only).
/*
 * The token as BotFather gives it: 123456789:AA… Pasted tokens often carry
 * extras — quotes, spaces or line breaks, a "bot" prefix, or the whole
 * https://api.telegram.org/bot… address — and Telegram then answers only
 * "Not Found". Clean those off; never print the token itself.
 */
function tokenOf(raw) {
  let s = (raw || '').replace(/\s+/g, '').replace(/^["'`]+|["'`]+$/g, '');
  s = s.replace(/^https?:\/\/api\.telegram\.org\//i, '').replace(/^bot(?=\d)/i, '').replace(/\/.*$/, '');
  return s;
}
const TG = tokenOf(process.env.TELEGRAM_BOT_TOKEN);
const TG_SHAPE_OK = /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(TG);
/*
 * The channel as Telegram's API wants it: "@name" for a public channel, or the
 * numeric id (-100…) for a private one. People paste all sorts — a t.me link,
 * the name without @, the channel's title — so tidy the common forms.
 */
function chatIdOf(raw) {
  const s = (raw || '').trim().replace(/^["']|["']$/g, '');
  if (!s) return '';
  if (/^-?\d+$/.test(s)) return s;                                  // numeric id
  const link = s.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/(?:s\/)?([A-Za-z0-9_]{4,})\/?$/i);
  if (link) return `@${link[1]}`;
  if (/^(?:https?:\/\/)?(?:t|telegram)\.me\/(\+|joinchat\/)/i.test(s)) {
    console.warn('::warning::Telegram: the channel is set as a private invite link — the bot needs the channel\'s @name (public) or its numeric id (-100…). See SOCIAL-AUTOPOST.md.');
    return '';
  }
  return s.startsWith('@') ? s : `@${s.replace(/\s+/g, '')}`;
}
const TG_CHAT = chatIdOf(process.env.TELEGRAM_CHAT_ID);
if (process.env.TELEGRAM_TOKEN_IN_VARS) {
  console.warn('Telegram: the bot token is a repository VARIABLE, which anyone who can see the repository can read. Move it to Settings → Secrets and variables → Actions → Secrets (same name), then delete the variable.');
}
if (process.env.POST === '1' && TG && TG_CHAT) {
  log(`Telegram: posting to ${TG_CHAT}`);
  try { await postTelegram(); } catch (e) { console.warn(`::warning::Telegram: ${e.message} — the files are published anyway.`); }
} else if (process.env.POST === '1') {
  const missing = [!TG && 'TELEGRAM_BOT_TOKEN', !TG_CHAT && 'TELEGRAM_CHAT_ID'].filter(Boolean).join(' and ');
  console.warn(`::warning::Telegram: not posting — ${missing} not found. Add it under the repository's Settings → Secrets and variables → Actions → *Secrets* tab → "New repository secret" (not Environment secrets, not Codespaces/Dependabot secrets).`);
} else if (TG && TG_CHAT) log('Telegram: not posting on this run (manual run without "post" ticked).');

async function postTelegram() {
  if (!TG_SHAPE_OK) {
    throw new Error(`the bot token doesn't look like one from BotFather (digits, a colon, then about 35 letters — e.g. 123456789:AAH…; this one is ${TG.length} characters${TG.includes(':') ? '' : ', with no colon'}). In Telegram open @BotFather → /mybots → your bot → API Token, copy it, and paste it as the repository secret again`);
  }
  // Who are we? A clear answer before posting anything.
  const me = await fetch(`https://api.telegram.org/bot${TG}/getMe`).then((r) => r.json()).catch(() => ({}));
  if (!me.ok) throw new Error(`Telegram doesn't accept the bot token (${me.description || 'no answer'}) — copy it again from @BotFather → /mybots → API Token`);
  log(`Telegram: bot @${me.result?.username}`);
  const lang = (process.env.TELEGRAM_LANG || LANGS[0] || 'pa').trim();
  const e = index.langs[lang];
  if (!e) throw new Error(`no media in "${lang}" today`);
  const call = async (method, body) => {
    const r = await fetch(`https://api.telegram.org/bot${TG}/${method}`, { method: 'POST', body });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) {
      const d = j.description || 'HTTP ' + r.status;
      // The usual set-up slips, said plainly in the run's warnings.
      const hint = /chat not found/i.test(d) ? ` — check the channel (${TG_CHAT}) and that the bot is added to it as an admin`
        : /not enough rights|administrator|forbidden/i.test(d) ? ' — make the bot an admin of the channel with "Post messages"'
        : /unauthorized|not found/i.test(d) && r.status === 401 ? ' — the bot token is wrong or was revoked (BotFather → /token)' : '';
      throw new Error(`${method}: ${d}${hint}`);
    }
  };
  const keys = (process.env.TELEGRAM_VIDEO || 'full').split(',').map((k) => k.trim()).filter(Boolean);
  let first = true;
  for (const k of keys) {
    const v = e.story?.videos?.[k] ?? (k === 'short' ? e.story?.videos?.reel : undefined) ?? (k === 'short' || k === 'medium' ? e.story?.videos?.full : undefined);
    if (!v) { console.warn(`Telegram: no "${k}" video today`); continue; }
    // Bots can upload up to 50 MB. A full MukhWak is usually ~5 MB; just in case, fall back to the 3-minute one.
    if (v.bytes > 49e6 && e.story?.videos?.fit && k !== 'fit') {
      console.warn(`::warning::Telegram: the ${k} video is ${(v.bytes / 1e6).toFixed(0)} MB (bots may send up to 50 MB) — sending the 3-minute one instead.`);
      keys.push('fit'); continue;
    }
    const f = new FormData();
    f.append('chat_id', TG_CHAT);
    f.append('video', new Blob([await fs.readFile(path.join(DIR, v.file))], { type: 'video/mp4' }), path.basename(v.file));
    f.append('width', '1080'); f.append('height', '1920');   // 9:16 — Telegram shows it tall, without black bars
    f.append('duration', String(v.seconds));
    f.append('supports_streaming', 'true');
    // The caption has no audio link: the video carries the audio. (Telegram allows 1,024 characters.)
    if (first && e.caption) f.append('caption', e.caption.slice(0, 1024));
    await call('sendVideo', f);
    log(`Telegram: sent ${lang} ${k} video`);
    first = false;
  }
  if (process.env.TELEGRAM_TEXT !== '0') {
    for (const t of texts[lang] ?? []) {
      const f = new FormData();
      f.append('chat_id', TG_CHAT); f.append('text', t);
      await call('sendMessage', f);
    }
    if (texts[lang]?.length) log(`Telegram: sent the MukhWak's Gurbani in ${texts[lang].length} message(s)`);
    else console.warn('Telegram: no Gurbani text today (deploy the latest SevaLekh — it adds the robot\'s gurbani hook).');
  }
}
log('Done.');
