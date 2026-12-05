// Undervisited Radar v3b — rewrite from scratch.
// Ranks eligible Roblox games (< 25k visits) by their chance of passing
// 100k visits within 30 days after the snapshot.
//
// Idea in one paragraph: every game's 14 daily counts are turned into a
// "typical daily level" and a "daily growth rate" by a log-linear fit that
// is guarded against one-day spikes, launch fades and noisy short histories.
// The level and rate are projected 30 days forward, then adjusted by how
// sticky the game looks (favorites share and session length). The whole
// platform's mood — quiet / normal / viral — is read off the established
// games (25k+ visits) and gates how many picks we dare to list.
//
// Node 22, stdlib only, deterministic, offline. Reads one snapshot JSON,
// writes {"ranked": [...]} with at most 10 ids.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------- tuning
// Every number below is part of the forecast model; changing one changes
// the practice score, so they are kept exactly as calibrated.
const TUNING = Object.freeze({
  maxWindow: 14, // days of history we ever look at
  recentBlend: 0.5, // weight of the last-7-days slope in the blend
  recentMinDays: 7, // nonzero days needed before the recent blend applies
  spikeMult: 3, // a day counts as a spike when it is >= this x the day before
  spikeMinDay: 400, // ... and the spike day itself is at least this big
  spikeMinPrev: 40, // ... and the day before it is at least this big
  spikeMinBase: 3, // ... and at least this many nonzero days precede it
  spikeRate: -0.02, // growth assumed right after a spike (it fades)
  fadeRatio: 0.7, // tail is "fading" when the last 3 days average below this x the prior 4
  fadeMinLevel: 100, // ... and the prior 4 days averaged at least this
  day1Rate: 0.05, // growth assumed for a game with a single nonzero day
  day2Ratio: 1.4, // two-day game: last day must beat this x the day before to keep its rate
  day2Weight: 0.3, // two-day games only get this share of their fitted slope
  day2Slow: 0.3, // ... and this share again when the last day is not clearly up
  shrinkPlus: 2, // shrinkage denominator offset: w = r2^2 * nz / (nz + 2)
  rateCap: 0.22, // fastest daily growth we ever project
  rateFloor: -0.05, // slowest daily growth we ever project
  levelCap: 30000, // projected daily visits never exceed this
  favWeight: 0.5, // exponent applied to the favorites multiplier
  sessionWeight: 0.5, // exponent applied to the session-length multiplier
  youngDaysLo: 3, // launch-guard window starts here (nonzero days)
  youngDaysHi: 5, // ... and ends here
  youngRateCap: 0.1, // young non-viral games never project faster than this
  shortDays: 4, // short-history guard: at most this many nonzero days
  shortSession: 18, // ... with sessions shorter than this many minutes ...
  shortMult: 0.25, // ... get their score cut to this
  emptyTop: 1.0, // best score must reach this or we answer with nothing
  listMin: 0.8, // a pick must score at least this in absolute terms
  relMin: 0.25, // ... and at least this share of the best score
  weekEmpty: -0.015, // platform slope below this: a week where nothing breaks out
  weekViral: 0.015, // platform slope above this: a viral week
  listCapNormal: 4, // picks allowed in a quiet / normal week
  listCapViral: 10, // picks allowed in a viral week
});

// ---------------------------------------------------------------- helpers
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// A numeric field is only trusted when it is a finite number >= 0.
const cleanNumber = (v) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

const median = (xs) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ------------------------------------------------------- series analysis
// Fit log(count) against the day index over the nonzero days only.
// Returns { slope, r2, level } where level is the fitted value on the last
// day of the window. null when the series has no nonzero day at all.
function fitLogLine(days) {
  const pts = [];
  for (let i = 0; i < days.length; i++) {
    if (days[i] > 0) pts.push([i, Math.log(days[i])]);
  }
  if (pts.length === 0) return null;
  if (pts.length === 1) return { slope: 0, r2: 0, level: days[pts[0][0]] };
  const n = pts.length;
  const mx = mean(pts.map((p) => p[0]));
  const my = mean(pts.map((p) => p[1]));
  let sxx = 0;
  let sxy = 0;
  let sst = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
    sst += (y - my) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  let sse = 0;
  for (const [x, y] of pts) {
    const e = y - (intercept + slope * x);
    sse += e * e;
  }
  const r2 = sst === 0 ? 1 : clamp(1 - sse / sst, 0, 1);
  return { slope, r2, level: Math.exp(intercept + slope * (days.length - 1)) };
}

// Median day-over-day log change between consecutive nonzero days,
// divided by the gap in days. A robust second opinion on the growth rate.
function typicalDailySlope(days) {
  const steps = [];
  let prev = -1;
  for (let i = 0; i < days.length; i++) {
    if (days[i] <= 0) continue;
    if (prev >= 0) steps.push((Math.log(days[i]) - Math.log(days[prev])) / (i - prev));
    prev = i;
  }
  return steps.length === 0 ? 0 : median(steps);
}

// First day that looks like a one-off spike: big, at least 3x the day
// before, with enough real history in front of it to call it an outlier.
function findSpike(days) {
  for (let i = 1; i < days.length; i++) {
    if (days[i] < TUNING.spikeMinDay) continue;
    if (days[i - 1] < TUNING.spikeMinPrev) continue;
    if (days[i] < TUNING.spikeMult * days[i - 1]) continue;
    let before = 0;
    for (let j = 0; j < i; j++) if (days[j] > 0) before++;
    if (before >= TUNING.spikeMinBase) return i;
  }
  return -1;
}

// Mean of the nonzero values inside the last three days (0 when none).
function recentTailMean(days) {
  const tail = days.slice(-3).filter((d) => d > 0);
  return tail.length === 0 ? 0 : mean(tail);
}

// Collapse one game's 14 daily counts into { level, rate, nz }:
// level = typical daily visits now, rate = daily log-growth to project.
// null means "no usable signal" (all zeros, or a lone day long ago).
function summarizeSeries(days) {
  const nz = days.reduce((c, d) => c + (d > 0 ? 1 : 0), 0);
  if (nz === 0) return null;

  const spikeAt = findSpike(days);
  if (spikeAt >= 0) {
    // A spike day is not a trend: the game's real level is the median of
    // the ordinary days before it, and we assume a slight fade after.
    const base = days.slice(0, spikeAt).filter((d) => d > 0);
    return { level: base.length === 0 ? 1 : median(base), rate: TUNING.spikeRate, nz };
  }

  const fit = fitLogLine(days);

  // Fading tail: the last three days collapsed against the four before
  // them, at a meaningful volume. Trust the tail, not the old fit.
  if (days.length >= TUNING.recentMinDays) {
    const last3 = mean(days.slice(-3));
    const prev4 = mean(days.slice(-7, -3));
    if (prev4 >= TUNING.fadeMinLevel && last3 < TUNING.fadeRatio * prev4) {
      return { level: Math.max(last3, 1), rate: 0, nz };
    }
  }

  if (nz === 1) {
    // One day of history only counts if it is the most recent day.
    if (days[days.length - 1] === 0) return null;
    return { level: days[days.length - 1], rate: TUNING.day1Rate, nz };
  }

  if (nz === 2) {
    let eff = clamp(fit.slope, 0, TUNING.rateCap) * TUNING.day2Weight;
    const last = days[days.length - 1];
    const prev = days[days.length - 2];
    if (last < TUNING.day2Ratio * Math.max(1, prev)) eff *= TUNING.day2Slow;
    const tail = recentTailMean(days);
    const level = tail > 0 ? Math.min(fit.level, TUNING.shrinkPlus * tail) : fit.level;
    return { level, rate: eff, nz };
  }

  // Three or more nonzero days: shrink the fitted slope by how well the
  // fit explains the data, cross-check noisy fits against the median
  // day-over-day slope, and blend in the last week's own slope.
  let w = (fit.r2 * fit.r2 * nz) / (nz + TUNING.shrinkPlus);
  if (fit.slope < 0) w *= 0.5;
  let eff = fit.slope * w;
  if (fit.r2 < 0.5) {
    eff = (1 - fit.r2) * typicalDailySlope(days) * w + fit.r2 * eff;
  }
  if (nz >= TUNING.recentMinDays) {
    const recent = fitLogLine(days.slice(-TUNING.recentMinDays));
    if (recent) {
      eff =
        TUNING.recentBlend * eff +
        (1 - TUNING.recentBlend) * recent.slope * w;
    }
  }
  const tail = recentTailMean(days);
  const level = tail > 0 ? Math.min(fit.level, TUNING.shrinkPlus * tail) : fit.level;
  return { level, rate: eff, nz };
}

// ---------------------------------------------------------- week reading
// The platform's mood from the established games (25k+ visits): the
// median of their fitted log slopes. Quiet weeks drift down, viral weeks
// drift up, normal weeks sit flat.
function classifyWeek(games) {
  const slopes = [];
  for (const g of games) {
    if (g.visits < 25000) continue;
    const fit = fitLogLine(g.daily);
    if (fit) slopes.push(fit.slope);
  }
  const pulse = slopes.length === 0 ? 0 : median(slopes);
  if (pulse < TUNING.weekEmpty) return "empty";
  if (pulse > TUNING.weekViral) return "viral";
  return "normal";
}

// ------------------------------------------------------------- scoring
// Project one eligible game 30 days out and turn the projection into a
// score: how close it gets to 100k, times how sticky it looks.
function rankScore(game, summary, kind) {
  let rate = summary.rate;
  // Young launches in a non-viral week: do not let a hot first few days
  // extrapolate into a breakout on their own.
  if (kind !== "viral" && summary.nz >= TUNING.youngDaysLo && summary.nz <= TUNING.youngDaysHi) {
    rate = Math.min(rate, TUNING.youngRateCap);
  }
  const eff = clamp(rate, TUNING.rateFloor, TUNING.rateCap);

  let projected = game.visits;
  let daily = summary.level;
  for (let d = 0; d < 30; d++) {
    daily = Math.min(daily * Math.exp(eff), TUNING.levelCap);
    projected += daily;
  }

  const favRatio = game.favorites / Math.max(1, game.visits);
  const favMul = clamp(favRatio / 0.05, 0.6, 1.5) ** TUNING.favWeight;
  const sessMul = clamp(game.avgSession / 14, 0.7, 1.4) ** TUNING.sessionWeight;
  let score = (projected / 100000) * favMul * sessMul;

  // Short history plus short sessions is a weak signal: discount hard.
  if (
    kind !== "viral" &&
    summary.nz <= TUNING.shortDays &&
    game.avgSession < TUNING.shortSession
  ) {
    score *= TUNING.shortMult;
  }
  return score;
}

// ------------------------------------------------------------ input prep
// Sanitize one raw record: numbers forced finite and >= 0, id stringified,
// history trimmed to the newest 14 days. Missing pieces become safe zeros.
function sanitizeGame(raw) {
  const dailyRaw = Array.isArray(raw?.daily_visits) ? raw.daily_visits : [];
  const daily = dailyRaw.slice(-TUNING.maxWindow).map(cleanNumber);
  return {
    id: String(raw?.id ?? ""),
    visits: cleanNumber(raw?.visits),
    favorites: cleanNumber(raw?.favorites),
    avgSession: cleanNumber(raw?.avg_session_min),
    daily,
  };
}

// First occurrence of each id wins, input order kept.
function dedupeGames(games) {
  const seen = new Set();
  const out = [];
  for (const g of games) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    out.push(g);
  }
  return out;
}

// ----------------------------------------------------------------- main
function run() {
  const args = process.argv.slice(2);
  let inputPath;
  let outputPath;
  if (args[0] && args[0].endsWith(".in")) {
    // Direct file mode, used for local testing: node main.ts <in> [out]
    inputPath = args[0];
    outputPath = args[1] ?? args[0].replace(/\.in$/, ".out");
  } else if (args[0] && args[1] && args[1].endsWith(".out")) {
    inputPath = args[0];
    outputPath = args[1];
  } else {
    // Grader mode: an id plus MAKEFUN_*_DIR, falling back to /input, /output.
    const id = args[0] ?? "ex1";
    const inDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
    const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
    inputPath = join(inDir, `${id}.in`);
    outputPath = join(outDir, `${id}.out`);
  }

  const raw = JSON.parse(readFileSync(inputPath, "utf8"));
  const games = dedupeGames(
    (Array.isArray(raw?.games) ? raw.games : []).map(sanitizeGame),
  );

  const kind = classifyWeek(games);
  let ranked = [];
  if (kind !== "empty") {
    const scored = [];
    for (const g of games) {
      if (g.visits >= 25000) continue;
      const summary = summarizeSeries(g.daily);
      if (!summary) continue;
      scored.push({ id: g.id, score: rankScore(g, summary, kind) });
    }
    scored.sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const top = scored.length === 0 ? 0 : scored[0].score;
    if (top >= TUNING.emptyTop) {
      const cap = kind === "viral" ? TUNING.listCapViral : TUNING.listCapNormal;
      ranked = scored
        .filter((s) => s.score >= TUNING.listMin && s.score >= TUNING.relMin * top)
        .slice(0, cap)
        .map((s) => s.id);
    }
  }

  mkdirSync(join(outputPath, ".."), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify({ ranked })}\n`, "utf8");
}

run();
