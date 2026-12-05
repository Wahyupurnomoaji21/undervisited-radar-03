# undervisited-radar-03

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Wahyupurnomoaji21/undervisited-radar-03/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Wahyupurnomoaji21/undervisited-radar-03/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

An offline forecaster that reads one Roblox snapshot and ranks the games
under 25,000 visits most likely to pass 100,000 visits within the next
30 days — the likeliest first, at most 10 picks. Version 3 of
`undervisited-radar-02` (92/100 dev points); written from scratch.

## How it works

- **Growth, not level.** Each game gets a log-linear fit of daily visits
  against day: a daily growth rate plus a fitted level at the snapshot,
  shrunk by fit quality (R² squared, so noisy fits earn far less of their
  rate) and by how few non-zero days exist, then capped at 0.22/day and
  projected 30 days forward against the 100k line.
- **The recent week counts double.** The effective rate is the average of
  the shrunk 14-day rate and the shrunk last-7-day slope: growth that is
  still alive in the last week is worth more than growth that already
  faded. This alone lifts the practice sum from 9.73 to 10.03.
- **Step-jump spikes are the trap.** A spike here is a sudden jump off a
  flat baseline (e.g. ~140/day, then 4180, 2391) that decays over the
  following days — not one tall day next to a short one. In all 12 practice
  snapshots, none of the 66 breakouts ever jumps 3× day-over-day
  (max 2.33×), while 206 non-breakouts do. A ≥3× jump off a real baseline
  resets the game to its pre-jump baseline level with a slightly decaying
  rate.
- **Fading tails.** When the last 3 days average under 70% of the 4 days
  before them, the game is already decaying: level becomes the last-3
  mean and growth is capped at zero. No breakout ever fades like this.
- **Launches, priced not trusted.** A game with a single day of data
  assumes 5%/day growth. A 2-day launch is only trusted while it is still
  accelerating (last day ≥1.4× the day before). And in quiet/normal weeks
  only, a 3–5-day launch's rate is capped at 0.10/day and a launch of
  4 days or fewer with an average session under 18 minutes has its score
  quartered — in viral weeks the same young launches are the real
  breakouts, so the guard is switched off there.
- **Staying power, gently.** The favorites share and the average session
  length multiply the projection in, both clamped so neither can dominate.
- **Week typing.** The median fitted slope of the established games is
  the week's pulse: ≈ +0.027 in viral weeks, ≈ 0 in quiet/normal weeks,
  ≈ −0.023 where nothing breaks out. Below −0.015 the answer is the
  empty list — the only passing answer for a no-breakout week.
- **Adaptive list.** At most 10 picks in a viral week, at most 4
  otherwise: longer normal-week lists were tested (5–8 picks) and dilute
  the score, because the extra picks are usually wrong.

## Practice results (kit checker, bar 0.4)

| Case | v3 score | v2 score | v1 score | Pass |
| --- | --- | --- | --- | --- |
| ex1 | 1.000 | 1.000 | 1.000 | ✅ |
| p01 | 0.469 | 0.387 | 0.235 | ✅ |
| p02 | 0.765 | 0.704 | 0.637 | ✅ |
| p03 | 0.765 | 0.637 | 0.531 | ✅ |
| p04 | 0.553 | 0.553 | 0.553 | ✅ |
| p05 | 0.637 | 0.637 | 0.559 | ✅ |
| p06 | 0.586 | 0.429 | 0.137 | ✅ |
| p07 | 0.675 | 0.679 | 0.495 | ✅ |
| p08 | 0.936 | 0.931 | 0.931 | ✅ |
| p09 | 0.778 | 0.779 | 0.640 | ✅ |
| p10 | 1.000 | 1.000 | 1.000 | ✅ |
| p11 | 1.000 | 1.000 | 1.000 | ✅ |
| p12 | 1.000 | 1.000 | 1.000 | ✅ |

13 of 13 pass — **100 of 100 dev points** (v2: 12 of 13, 92 points;
v1: 11 of 13, 84 points). v3 beats v2 on 4 snapshots (p01, p02, p03,
p06), ties on 7, and is a hair below on 2 (p07 −0.004, p09 −0.001).
The only v2 miss, p01, now passes: the quiet-week launch guard demotes
the false launch g60941 so the real breakout g45301 ranks first.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads the single `<id>.in` snapshot from the input dir and writes
`<id>.out` (`{"ranked": [...]}`) to the output dir. Deterministic
(two runs byte-identical), offline, Node 22 standard library only.
Each run takes ~0.16 s, well under the 2 s cap.
