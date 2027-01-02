# 📦 SevaLekh media robot (backup)

As soon as SGPC publishes it, this makes the day's **ਮੁੱਖਵਾਕ pictures and videos** — the same cards phones draw, with SevaLekh's approved vyakhya — and publishes them on **GitHub Pages**. The app can then hand people ready-made files instead of making videos on their phones.

It is **free**: GitHub Actions and GitHub Pages cost nothing for a public repository. Nothing here touches Firebase, so SevaLekh stays on the free Spark plan.

What it makes, for each language in `LANGS` (default `pa,en,pnb,hi` — ਪੰਜਾਬੀ, English, شاہمکھی, हिन्दी):

| | |
|---|---|
| Pictures 9:16 and 4:5 | `mukhwak/pa/story-01.jpg …`, `mukhwak/pa/post-01.jpg …` |
| Videos 9:16 | `video-min.mp4` **1:00** — Stories & Status (Instagram / Facebook Story, WhatsApp Status, Snapchat) · `video-reel.mp4` **1:30** — Reels (Instagram, Facebook), TikTok · `video-fit.mp4` **2:59** — Shorts (YouTube Shorts, Instagram Reels, TikTok) · `video-full.mp4` the whole MukhWak — each under 44 MB |
| Videos 4:5 | `video-4x5-feed.mp4` **2:20** — feed posts (Instagram, Facebook, X, LinkedIn, Threads) · `video-4x5-full.mp4` the whole (switch in Admin) |
| Videos 16:9 | `video-16x9-feed.mp4` **2:20** — X · `video-16x9-full.mp4` the whole — YouTube, Facebook feed: the 4:5 cards on a blurred copy of themselves. Variable `WIDE_VIDEOS=0` turns them off |
| How the lengths are made | the whole MukhWak sped up just enough, **at most ×1.6** (the Admin's setting; the voice keeps its pitch) — if even that is too long, its start at ×1.6, cut to the length. A MukhWak already shorter than a length skips it (the whole one serves). |
| Thumbnails | `thumb.jpg` 1280×720 (YouTube) and `preview.jpg` 1200×630 (link previews): ਮੁੱਖਵਾਕ · date, the opening Gurbani, granth.web.app |
| Index for the app | `mukhwak/latest.json` |
| A page for people | `index.html` |

## How it works

1. A headless browser opens `https://sevalekh.com/#/mukhwak` and asks the page for its cards (`window.sevalekhMukhwak`, in `src/mediaBot.ts`). So the robot needs no keys and no copy of SevaLekh's data — it sees what any visitor sees.
2. It downloads SGPC's recording directly (no browser, so SGPC's CORS block doesn't matter).
3. ffmpeg turns cards + audio into the videos. The cards follow the recitation: the first card stays over the opening (25 s at 1×), the verses in proportion, and the closing card over the repeat at the recording's end (about 14% of it, 12–90 s — the last verses and the opening sung again). The 90-second video keeps those timings and ends on a few seconds of the closing card. Videos are encoded three at a time with x264's `veryfast` preset (still pictures don't gain from slower presets), so a run of about 28 videos (4 + 2 + 2 per language × 4 languages) takes a few minutes.
4. The workflow publishes the result on GitHub Pages, replacing yesterday's.

**When it runs** (`watch.yml` → `watch.mjs`): three looks a day, at **6:07, 7:07 and 8:07 pm Alberta time** (00:07–02:07 UTC, about 05:37–07:37 in India). A look starts *Daily MukhWak media* once SGPC has the new MukhWak and its audio; if it isn't up yet, the next look tries again. Each look reads the approved meanings on the MukhWak's Angs (about 60 database reads). GitHub sometimes starts scheduled runs late or skips one; *Run workflow* on the Actions tab starts a look by hand. (Alberta stopped changing its clocks in 2026, so the hour never shifts.)

**Edited meanings:** if meanings of the MukhWak's own verses, or commentary on its Shabads, are edited or added after that, the next look makes everything again once the last change is **an hour old** (without posting again). After the 8:07 pm look, a remake needs *Run workflow* by hand. A remake keeps the day's visitors' copy (`data/*.json`) instead of reading every approved entry again. Changes are noticed by a fingerprint of the approved entries (`fingerprint.mjs`, Firestore's public API — no key). Tests: `npm run test:watch`.

**Visitors' copy (`snapshot.mjs`):** each build also writes `data/approved.json` and `data/definitions.json` — every approved meaning and Shabadkosh definition, without volunteers' account ids or edit history. SevaLekh's public view and public dictionary load these instead of reading each entry from the database, which keeps Firebase's free plan (50,000 reads a day) from running out. The Ang a visitor opens is still read live.

## Set up (about 10 minutes, once)

1. On GitHub, create a **new public repository**, e.g. `sevalekh-media`.
2. Copy **the contents of this `media-bot` folder** (including the hidden `.github` folder) into the repository's root, and push. In PowerShell from `D:\github_projects\sevalekh\media-bot`:
   ```
   git init
   git add -A
   git commit -m "SevaLekh media robot"
   git branch -M main
   git remote add origin https://github.com/YOUR-NAME/sevalekh-media.git
   git push -u origin main
   ```
3. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Actions** tab → *Daily MukhWak media* → **Run workflow** (tick *force* the first time). It takes a few minutes.
5. Open `https://YOUR-NAME.github.io/sevalekh-media/` — today's pictures and videos should be there.
6. In SevaLekh: **Admin → 2 · MukhWak → 📦 Ready-made pictures & videos** — paste `https://YOUR-NAME.github.io/sevalekh-media`, **Save**, **Check**, and switch it on. Tick *Use only those* if phones should stop making videos themselves.

Optional (repository **Settings → Secrets and variables → Actions → Variables**):

- `LANGS` — e.g. `pa,en,pnb,hi` (any language the MukhWak page offers that day)
- `APP_URL` — if SevaLekh moves to its own domain
- `AUDIO_RELAY` — your Cloudflare audio relay address (same as in SevaLekh's Admin), used only if SGPC turns the robot away

## Posting to social media

- **Telegram bot — videos on request.** Tag the bot (or type `@yourbot ` in any chat) for a menu: Insta Story / Reel, FB Reel / Story / feed, YouTube Short / 16:9, TikTok, WhatsApp Status, X, 4:5 post — any language and size, or your own length and speed (`@yourbot 1.25x 2:00`), made in about a minute. See [telegram-bot/README.md](telegram-bot/README.md).
- **Telegram channel — built in.** Add the secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` and every morning's run posts the video file (caption without the audio link) and the MukhWak text (with the audio link) to your channel.
- Facebook, Instagram, YouTube, WhatsApp, X, TikTok and others: step-by-step in **[SOCIAL-AUTOPOST.md](SOCIAL-AUTOPOST.md)**.

## Karaoke clips (`karaoke-video.mjs`)

A few lines of the paath as a 9:16 clip: the recording's audio, and the Gurbani over it with **each word turning gold as it is recited**. It reads the timing files SevaLekh's `tools/paath-align/align.py` writes (`public/paath/<reciter>/<ang>.json`, `[verseId, recording, lineStart, lineEnd, [wordStart…]]`, seconds into the recording) and cuts the audio with `ffmpeg -ss … -to …`, so the subtitles' `t = 0` is the start of the cut.

```
node karaoke-video.mjs --align ../sevalekh/public/paath/mehnga-singh --audio D:/paath --verses 18686-18690 --out out/clip.mp4
```

- `--align` an Ang's file or the reciter's folder (all Angs are searched; `--ang 1-3` narrows it). `--audio` the recording, or the folder holding `<recording>.mp3` — the name the timing file gives. `--verses 5-9` (or one verse id) all from one recording.
- **Text:** the timing files hold no Gurmukhi. It comes from `--text file.json` (`{"<verseId>": "…"}`), else the cached Ang pages in `--cache-dir` (default `.cache/ang`, the cache SevaLekh's tools fill — point it at `../sevalekh/.cache/ang` to reuse it), else BaniDB (then cached). A line whose words don't match its timings stops the run, naming the verse.
- Needs **ffmpeg with libass and libx264** and a **font with Gurmukhi** — `apt install fonts-noto-core` gives *Noto Sans Gurmukhi*, the default; `--font` and `--fonts-dir` use another. `--bg solid|gradient`, `--bg-color`, `--bg-color2`, `--font-size`, `--pad-start/--pad-end` (seconds of recording kept either side), `--ass file` keeps the subtitles, `--accurate-seek` for VBR mp3s without a seek table.
- In ASS the *Primary* colour is what a sung word becomes and *Secondary* what it is until then, so the style is Primary = gold `&H0000D7FF&`, Secondary = white `&H00FFFFFF&`.

**Try it** (makes a stand-in recording with a beep at every word, then a clip of Ang 1's first six lines from the mock timings in `samples/karaoke/`; the demo lands in `out/karaoke-demo.mp4`):

```
node samples/karaoke/make-mock-audio.mjs samples/karaoke/alignment/1.json out/mock-audio
node karaoke-video.mjs --align samples/karaoke/alignment --audio out/mock-audio \
     --text samples/karaoke/text.json --verses 1-6 --out out/karaoke-demo.mp4
npm run test:karaoke      # the same, with checks on the MP4: audio against the source, colours, when each word lights
```

## 🔔 Notifications (phones and browsers)

The same public repository also sends SevaLekh's notifications: `push/push.mjs`, once an hour
(`.github/workflows/push.yml`). Free — GitHub Actions for a public repository, and Firebase Cloud
Messaging on the Spark plan; a run with nothing to send takes seconds and a handful of database reads.

**What it sends** — each device chooses in ☰ → 🔔 (the app invites everyone after ~20 s on a page):

| | When |
|---|---|
| 📖 Today's MukhWak | once a day, after this robot publishes it |
| 📝 Vyakhya & Shabad commentary — new **and** edited | once approved and untouched for an hour; gathered, at most every 4 hours; the Ang and the first line with meanings |
| 📚 Dictionary words — new and edited | the same; each word with its meaning |
| 📢 News | Admin announcements ticked "🔔 also send", the Important Notice's 🔔, Admin → 🔔 → Send a notification |
| 🆕 New Ardas in the Sangat (off by default) | gathered, at most every 4 hours |
| 🙏🏽 Replies & ੴ ਸਤਿਨਾਮ on my Ardas, replies to my reply | at once (personal) |
| 🙋🏽 Vyakhya on an Ang I requested | at once (personal) |
| 👥 Seva (volunteers): comments / ⚑ on my entries, approved / sent back; reports for Moderators | at once (personal) |

Everything for everyone arrives in the hours each device chose — ☀ daytime (8:00–21:00 where the
phone is, the default), 🌙 night-time, or 🕐 any time — so what comes out at night reaches daytime
people in their morning, in one notification. Devices are grouped by time zone automatically (topics
like `sl_vyakhya_pa_America.Edmonton_day`); nothing to manage.

### Set up (about 10 minutes, once)

1. **Web Push key.** [Firebase console](https://console.firebase.google.com/project/sttmpure/settings/cloudmessaging)
   → ⚙ Project settings → **Cloud Messaging** → *Web configuration* → **Web Push certificates** →
   **Generate key pair**. Copy the key (starts with `B…`), then in SevaLekh: **☰ → Admin → 📱 Apps → 🔔
   Notifications → Web Push key → Save**. From that moment the app offers notifications.
2. **A key for this robot.** [Google Cloud → IAM → Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts?project=sttmpure)
   → **Create service account** (e.g. `sevalekh-push`) → give it two roles: **Cloud Datastore User** and
   **Firebase Cloud Messaging API Admin** → Done. Open it → **Keys → Add key → Create new key → JSON**.
3. In this repository: **Settings → Secrets and variables → Actions → New repository secret**:
   name `FIREBASE_PUSH_SA`, value = the whole JSON file. Then delete the downloaded file from your PC.
4. **Actions → Notifications → Run workflow**, tick *dry run*: the log shows what it would send. After
   that it runs by itself.
5. Admin → 📱 → 🔔 shows "Robot: last checked … · last sent …" and how many devices are listening.

If phones can't turn notifications on ("Could not turn them on"), check in Google Cloud → APIs that
**Firebase Cloud Messaging API** and **FCM Registration API** are enabled, and — if the browser API key
has API restrictions — that it allows **Firebase Installations API** and **FCM Registration API**.

Optional repository *variables*: `PUSH_QUIET_MINUTES` (60), `PUSH_MIN_GAP_HOURS` (4),
`PUSH_DAY_START` (8), `PUSH_DAY_END` (21). Tests: `cd push && npm ci && npm test` (no network needed).

## Good to know

- **Speeds:** each shortened video is the whole MukhWak at the speed that fits (recording length ÷ the length), at most the Admin's speed (1.6× by default); beyond that, its start at that speed. The JSON marks each video `whole: true/false`. Any other speed can be made on a phone in the app (⏩ ×), or asked of the Telegram bot (`@yourbot 1.25x 2:00`). Each run's log prints the settings it saw.

- **GitHub switches scheduled workflows off** in a repository with no activity for 60 days (it did on 12 December 2026). The watcher now asks GitHub to keep them on at every run. If they stop all the same: Actions → *MukhWak watcher* → **Enable workflow**, the same for *Notifications*, then **Run workflow** on the watcher.
- **Limits:** GitHub Pages sites up to 1 GB, about 100 GB of downloads a month — far more than a day's files (roughly 60–80 MB for three languages).
- The **audio is SGPC's**. Sharing their recording is common, but if you also upload these videos to YouTube regularly, asking SGPC first is wise; YouTube may also flag the audio.
- To test locally: `npm install`, `npx playwright install chromium`, have `ffmpeg` installed, then `node make.mjs` (output in `site/`).
