# undervisited-radar-03

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Wahyupurnomoaji21/undervisited-radar-03/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Wahyupurnomoaji21/undervisited-radar-03/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Entry for **Undervisited Radar: Rank the Next Roblox Breakout** — a forecaster that reads one snapshot of Roblox games and names the under-visited ones (under 25,000 total visits) most likely to pass 100,000 visits within the next 30 days.

## How it works

1. **Clean the input.** Every numeric field is forced to a finite value ≥ 0, ids are stringified, duplicate ids keep only their first record, and each game's daily history is trimmed to its newest 14 days.
2. **Read the platform's mood.** The established games (25,000+ visits) reveal what kind of week this is: the median of their fitted log-slopes. A slope below −0.015 means a week where nothing breaks out (answer: an empty list); above +0.015 means a viral week; anything in between is normal.
3. **Summarize each eligible game.** Its 14 daily counts become a typical daily level and a daily growth rate from a log-linear fit, with guards against the ways real trajectories mislead:
   - a one-day spike (≥ 400 visits, ≥ 3× the day before, with real history behind it) is treated as an outlier — the level becomes the median of the ordinary days before it and growth is assumed slightly negative;
   - a fading tail (last 3 days averaging under 70% of the 4 days before, at real volume) overrides the old fit;
   - short histories are handled specially: one nonzero day only counts if it is the most recent day; two days get a heavily discounted slope; three or more days get a slope shrunk by fit quality (r²), cross-checked against the median day-over-day slope, and blended 50/50 with the last week's own slope.
4. **Project 30 days forward.** Daily visits grow at the (clamped) rate, capped at 30,000 a day, and accumulate on top of current visits. The projection is then adjusted by stickiness: the share of visits that became favorites and the average session length, each softened with a square root.
5. **Rank and filter.** Games are sorted by score, ties broken by id. A young launch (3–5 nonzero days) in a non-viral week has its rate capped, and a short-history game with short sessions gets its score cut to a quarter. The list holds at most 4 picks in a quiet/normal week and 10 in a viral week, only scores ≥ 0.8 and ≥ 25% of the best score — and nothing at all unless the best score reaches 1.0.

Everything is deterministic (ties by id), uses only the Node.js 22 standard library, and runs offline in well under the 2-second cap.

## Practice results

Measured locally with the kit checker (`node examples/reference/checker/pack/main.ts`), bar 0.4 per snapshot:

| Snapshot | Score | Bar | Result |
| --- | --- | --- | --- |
| ex1 | 1.0000 | 1.0 | ✅ pass |
| p01 | 0.4693 | 0.4 | ✅ pass |
| p02 | 0.7654 | 0.4 | ✅ pass |
| p03 | 0.7654 | 0.4 | ✅ pass |
| p04 | 0.5531 | 0.4 | ✅ pass |
| p05 | 0.6367 | 0.4 | ✅ pass |
| p06 | 0.5857 | 0.4 | ✅ pass |
| p07 | 0.6746 | 0.4 | ✅ pass |
| p08 | 0.9364 | 0.4 | ✅ pass |
| p09 | 0.7779 | 0.4 | ✅ pass |
| p10 | 1.0000 | 0.4 | ✅ pass |
| p11 | 1.0000 | 0.4 | ✅ pass |
| p12 | 1.0000 | 0.4 | ✅ pass |

**Total: 100/100 — 13/13 snapshots pass, sum of scores 10.1645.** The previous version (v2) scored 92/100 on the server.

## Run it

```bash
node main.ts <input-file> [output-file]
```

Or in grader mode, with an id and the make.fun directories:

```bash
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts <id>
```

Input is one JSON object, `{"snapshot_date": "YYYY-MM-DD", "games": [...]}`; each game carries `id`, `visits`, `favorites`, `avg_session_min`, `days_since_release` and `daily_visits` (14 integers, oldest first). Output is `{"ranked": ["g123", ...]}` — at most 10 ids, each an eligible game from the snapshot.
