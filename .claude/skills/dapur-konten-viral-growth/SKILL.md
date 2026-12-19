---
name: dapur-konten-viral-growth
description: Dapur Konten's cross-platform viral growth rubric for Uco & Ocu episodes (YouTube Shorts, Instagram Reels, TikTok, Facebook Reels). Use when writing or reviewing scripts, hooks, CTAs, captions, pinned comments or /insights analysis, or when changing src/lib/viralGrowthSkill.ts or src/lib/publish/viralCaptions.ts.
---

# Dapur Konten Viral Growth Skill

The runtime source of truth is `src/lib/viralGrowthSkill.ts` (brief, hook rotation, Viral Readiness scorer) and
`src/lib/publish/viralCaptions.ts` (the 4-platform caption pack). This file explains the same rules for people and
coding sessions. `tests/unit/viral-growth-skill.test.mts` fails when the numbers here and in the code drift apart, so
change both together.

Every scheduled Comedy Debate and Koran Kinetik episode gets a structured viral brief with its script, is scored on 5
criteria before any voice or render time is spent, and ships with native packaging for 4 platforms from one master MP4.
Only `gemini-3.8-flash` writes; manual episodes get the rule-based pack (zero-AI mode). No Anthropic call.

## 1. What each platform rewards (studio weights, 2026)

Working assumptions from the platforms' public statements (for example Instagram naming watch time, likes per reach
and sends per reach as its main Reels signals), not published formulas. /insights data re-tunes them.

| Platform | Signal | Weight |
|---|---|---|
| YouTube Shorts | Viewed vs. swiped away in the first seconds | 35 |
| YouTube Shorts | Average percentage viewed and rewatch loops | 30 |
| YouTube Shorts | Shares | 15 |
| YouTube Shorts | Search title and keyword match | 10 |
| YouTube Shorts | Likes and comments | 10 |
| Instagram Reels | Sends per reach (DM shares) | 35 |
| Instagram Reels | Watch time and completion | 30 |
| Instagram Reels | Likes per reach | 15 |
| Instagram Reels | Saves | 10 |
| Instagram Reels | Comments | 10 |
| TikTok | Completion and rewatches | 35 |
| TikTok | Shares | 20 |
| TikTok | Comments | 15 |
| TikTok | Search keyword match (caption, on-screen text, speech) | 15 |
| TikTok | Follows after watching | 15 |
| Facebook Reels | Watch time and completion | 35 |
| Facebook Reels | Shares | 30 |
| Facebook Reels | Comment threads | 25 |
| Facebook Reels | Reactions | 10 |

## 2. The 4 hook archetypes

Line 1 is at most **8 words**, hits a conflict, a number or a contrarian claim, and shows a callout of at most
**4 words** or a prop from the first frame. The scheduler rotates archetypes: never the one the last episode used, the
least recently used first.

| Archetype | How it opens | Example |
|---|---|---|
| `contrarian_open` | A firm claim against common belief, from the first word | "Antibiotik bikin flu lo makin lama, bukan makin cepet!" |
| `specific_number_stake` | One specific number that shows the stake (Rupiah, years, percent, people) | "Lowongan ini minta maksimal 25 tahun, pengalaman lima tahun!" |
| `mid_conflict_accusation` | Mid-argument: one character accuses the other of something concrete | "Lo barusan transfer ke nomor yang ngaku anak lo?!" |
| `myth_reversal` | Names a popular myth and flips it in the same breath | "Katanya tambah jalur tol bikin lancar? Kebalik, malah makin macet!" |

Never a greeting, "di video ini", "pernah nggak sih", or an invented premise ("aturan viral kantor").

## 3. High arousal and STEPPS

Pick one high-arousal emotion per episode: `outrage` (a real injustice), `awe_surprise` (an unexpected fact),
`practical_urgency` (the viewer loses something tomorrow without this), `sharp_irony` (hypocrisy that stings). Calm,
textbook framing is banned. Koran Kinetik defaults to `practical_urgency`, Comedy Debate to `sharp_irony`.

STEPPS (Jonah Berger, *Contagious*) in every brief:
- **Social currency**: one checkable receipt (a number, a rule, a named concept) that makes the sharer look smart.
- **Triggers**: the send target's everyday situation (every flu, every family WA forward).
- **Emotion**: the high-arousal emotion above.
- **Public**: on-screen callouts and stat cards that read on mute.
- **Practical value**: what the viewer does differently tomorrow.
- **Stories**: the Uco vs. Ocu argument carries the fact.

## 4. Send-target design

The brief names one specific recipient the viewer instantly thinks of: a recipient (temen, grup keluarga, bos, ...)
plus the situation that makes them the one ("temen yang tiap flu langsung beli antibiotik", "grup WA keluarga yang
gampang ketipu file APK"). "Temen lo" alone is too generic.

The spoken CTA sends it to that target and fits **3.5 s**. Measured on 307 voiced production lines (December 2026),
the cast speaks **2.2 words per second** on the outro CTA, so the CTA is at most **7 words**:
"Kirim ke temen yang hobi antibiotik!". The animated end card carries FOLLOW @UCO.OCU, so the spoken line spends its
3.5 s on the send. Generic CTAs ("jangan lupa like, comment, subscribe") fail the gate.

## 5. Open-loop pacing

Line 1 opens one unresolved question (`openLoopQuestion`). Lines 2-4 raise the tension and never answer it: no
`insight` beat and no "intinya" / "jawabannya" before line 5. The answer or twist lands in the last 2-3 lines before
the CTA. Comedy Debate is 12-14 lines, Koran Kinetik 13-15 (PR #81), with 3-4 substantive middle beats.

## 6. Seamless loop, no outro drop

No wind-down after the payoff: the payoff, then the 3.5 s CTA, then the end card. Where it fits, the punchline echoes
a word from line 1, so a replay feels continuous and the loop counts as a rewatch.

## 7. Search keywords and captions per platform

The brief carries **3-5** natural search phrases (2-5 words, lower case) that people actually type into TikTok and
YouTube Search. One master MP4, packaged per platform:

- **YouTube Shorts**: a title of at most **60 characters**, keyword or curiosity first, no hashtags at all in the title;
  a description of three parts: a one-line curiosity hook (at most **100 characters**), 1-2 keyword-rich sentences that
  name the episode's concept exactly as Ocu says it, and a natural debate question for the comments ("Lo tim A atau tim
  B? Tulis alasan lo di komentar."), with no hashtags inside the text; then #Shorts leading **3-5** Indonesian topic
  hashtags at the very end. `repairYtDescription` fixes any draft to this layout, Gemini's and the rule-based one alike.
- **Instagram Reels**: a first line of at most **80 characters** (above the "...more" fold) that is the DM share,
  "Kirim ke <send target>"; one takeaway sentence; **3-5** topical hashtags, no spam.
- **TikTok**: a natural-language search caption carrying the search keywords and one low-friction comment question;
  **3-5** hashtags; a copy-ready pinned comment of at most **150 characters** (a receipt plus a reply bait), shown on the
  TikTok hand-off card with its own copy button.
- **Facebook Reels**: line 1 is a binary debate ("Tim X atau Tim Y?") that starts comment threads, then the takeaway.

## 8. Viral Readiness (the pre-render QA gate)

Each criterion is worth 20 points (100 = ready). A hard failure triggers the QA gate's one corrective rewrite, with the
critique in the slot's run log; `visual_mute_readability` only lowers the score.

| Criterion | Hard | Passes when |
|---|---|---|
| `hook_stop_power` | yes | Line 1 is at most 8 words, not slow or meta, states a conflict / number / contrarian claim, with a callout of at most 4 words or a prop (5 points off when it doesn't read as the assigned archetype) |
| `open_loop_hold` | yes | The brief has an open-loop question and nothing resolves it by line 4 |
| `send_target_specificity` | yes | The send target is specific and the CTA sends it to them |
| `zero_slow_outro` | yes | No generic like / subscribe CTA and the CTA fits 3.5 s (7 words) |
| `visual_mute_readability` | no | At least 75% of lines carry on-screen text (10 points from 60%) |

The Affiliate Debate keeps its yellow-basket CTA, so `send_target_specificity` and the CTA length check don't apply
to it.

## 9. What gets stored and learned

The brief, the pinned comment and the readiness score live in `content_projects.platform_captions.viral` (no new
column, no migration). /insights shows **Share %** (shares / views x 100; 1% is strong, 2% is viral; "—" when views
are 0 or the platform gave no share count), and the Pattern Analyst compares hook archetype, send target and Share %
between the top and bottom episodes when it writes rules (still at most 12 active).
