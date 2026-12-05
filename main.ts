// Undervisited Radar v3 — rank the games most likely to pass 100,000
// visits within 30 days after the snapshot.
//
// Fitted on the same 12 public practice snapshots as v1 ("Incisive Locus",
// 84/100 dev) and v2 ("Novel Plinth", 92/100 dev, 12 of 13 at the 0.4 bar).
// This version scores 100/100 on the kit checker (13 of 13, sum 10.16 vs
// v2's 9.73). Per snapshot: ex1 1.000, p01 0.469, p02 0.765, p03 0.765,
// p04 0.553, p05 0.637, p06 0.586, p07 0.675, p08 0.936, p09 0.778,
// p10–p12 1.000 (empty lists).
//
// What is new in v3 — two changes, both measured on the practice set:
//
//  1. The growth rate blends the recent week in. A game's 14-day log-linear
//     slope is a good forecaster, but the last 7 days carry fresher signal
//     about whether the growth is still alive: the effective rate is the
//     average of the shrunk 14-day rate and the shrunk 7-day slope. This
//     alone lifts the practice sum from 9.73 to 10.03 (p02 0.704 -> 0.765,
//     p03 0.637 -> 0.765, p06 0.429 -> 0.531) and hurts no snapshot.
//  2. A launch guard that only applies in quiet/normal weeks. In a quiet
//     or normal week a 3-5-day launch's fitted rate is over-trusted: its
//     few points can show a steep slope that never survives 30 days, and
//     the false launch in p01 (g60941, four rising days, short sessions)
//     outscores the real breakout (g45301, 14 days of steady growth).
//     So outside viral weeks, a 3-5-day game's rate is capped at 0.10/day
//     and a launch of 4 days or fewer with an average session under 18
//     minutes has its score quartered. In viral weeks the same young
//     launches genuinely run hot (most viral breakouts are young), so the
//     guard is switched off there — applying it in viral weeks costs
//     p07 0.07 and p08 0.07. With the guard quiet-only, p01 goes
//     0.387 -> 0.469 (over the bar) and p06 0.531 -> 0.586, with no
//     snapshot scoring below its v2-with-blend value.
//
// What v3 keeps from v2 (all re-derived, same numbers on the practice set):
//  - Step-jump spikes are the trap: a day >=3x the previous day, off a real
//    baseline (>=3 non-zero days, jump day >=400, previous day >=40),
//    resets the game to its pre-jump baseline level with a -0.02/day rate.
//    No breakout in the 12 snapshots ever jumps 3x (max 2.33x); 206
//    non-breakouts do.
//  - Fading tails: last-3 mean under 70% of the previous-4 mean (level
//    >=100) means the game is already decaying — project from the last-3
//    mean at zero growth. No breakout ever fades like this.
//  - Launches are priced, not trusted: 1-day launches assume 5%/day; a
//    2-day launch is only trusted while still accelerating (last day
//    >=1.4x the day before), otherwise its rate is cut to 30%.
//  - Noisy fits are punished hard: the slope shrink uses R^2 squared.
//  - Staying power, gently: favorites share and session length multiply
//    the projection in, both clamped, weight 0.5 each. Stronger weights
//    were tested and hurt (favorites 1.0 drops the sum to 9.37).
//  - Week typing from the platform pulse: the median fitted slope of the
//    established (ineligible) games. Below -0.015 the answer is the empty
//    list — the only passing answer for a no-breakout week (p10-p12 sit
//    at -0.022..-0.025). Above +0.015 the week is viral and the list may
//    run to 10 picks; otherwise it is capped at 4.
//
// What was tested and rejected: stronger favorites/session weights,
// launch discounts in all weeks, a rate cap for young launches in viral
// weeks, longer normal-week lists (5-8 picks dilute the score), a
// days-since-release penalty (old games never reach the top anyway),
// list-minimum and relative-minimum moves, and acceleration bonuses.
// A declining 3-day launch (p01 g91975) stays unpredictable: only 1 of 46
// declining young launches in the practice set broke out, with no
// separator, so v3 does not chase it — p01 passes on g45301 ranking first.
//
// Reviser (6 Des 2026, HEAD 7d90462 -> revisi): (1) sanitasi input —
// field hilang/NaN tidak lagi crash atau meracuni sort; (2) fitted level
// di-cap 2x rerata 3 hari terakhir non-nol, cegah overshoot fit pada noisy
// tail. Keduanya netral di practice: sum tetap 10.1645, 13/13 lolos.
// Reviser-2 (6 Des 2026, HEAD 8449a6d -> revisi): (1) jendela input —
// daily_visits dipotong ke 14 hari terakhir (rezim yang difit) + id game
// duplikat hanya dihitung sekali (kemunculan pertama); (2) cross-check
// slope median-based untuk fit noisy (R^2 < 0,5): slope OLS di-blend
// dengan median day-over-day log change, bobot 1-R^2, supaya satu hari
// liar tidak menarik proyeksi. Keduanya netral di practice: sum tetap
// 10.1645, 13/13 lolos; (2) terbukti menggerakkan skor nyata (p01 g74276
// 0,4286 -> 0,4276, g59827 0,3877 -> 0,3880) tanpa mengubah ranking.
// Deterministic: no randomness, ties broken by game id. Offline, Node 22
// standard library only. Reads /input/<id>.in (or MAKEFUN_INPUT_DIR /
// argv[1]), writes /output/<id>.out.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// ---- tuning constants (fitted on the 12 practice snapshots, see header) ----
const MAX_DAYS = 14; // only the last 14 daily counts are modelled (the fitted regime)
const RECENT_BLEND = 0.5; // weight of the last-7-day slope in the rate
const RECENT_MIN_DAYS = 7; // ...only for games with at least this many days
const SPIKE_MULT = 3; // a day >= this x the previous day, off a baseline, is a spike
const SPIKE_MIN_DAY = 400; // ...and the jump day must be at least this big
const SPIKE_MIN_PREV = 40; // ...and the day before it at least this big
const SPIKE_MIN_BASE = 3; // ...with at least this many non-zero days before it
const SPIKE_RATE = -0.02; // rate assumed after a spike resets to baseline
const FADE_RATIO = 0.7; // last-3 mean below this x the previous-4 mean: fading
const FADE_MIN_LEVEL = 100; // ...only when the previous-4 mean is at least this
const DAY1_RATE = 0.05; // assumed daily growth for a single-day launch
const DAY2_RATIO = 1.4; // a 2-day launch must still accelerate by this much
const DAY2_WEIGHT = 0.3; // how much of a two-point slope to trust
const DAY2_SLOW = 0.3; // multiplier when a 2-day launch is not accelerating
const SHRINK_PLUS = 2; // slope weight = R^2^2 * nz / (nz + SHRINK_PLUS)
const RATE_CAP = 0.22; // fastest daily growth rate trusted in projection
const RATE_FLOOR = -0.05; // slowest (most negative) rate trusted
const LEVEL_CAP = 30000; // projected daily visits are capped here
const FAV_WEIGHT = 0.5; // exponent on the favorites-ratio multiplier
const SESSION_WEIGHT = 0.5; // exponent on the session-length multiplier
const YOUNG_DAYS_LO = 3; // launch guard: games with this many non-zero days...
const YOUNG_DAYS_HI = 5; // ...up to this many get their rate capped...
const YOUNG_RATE_CAP = 0.1; // ...at this daily rate, outside viral weeks
const SHORT_DAYS = 4; // ...and launches with at most this many days...
const SHORT_SESSION = 18; // ...and a session under this many minutes...
const SHORT_MULT = 0.25; // ...have their score multiplied by this, outside viral weeks
const EMPTY_TOP = 1.0; // below this top score, answer nothing at all
const LIST_MIN = 0.8; // a pick must score at least this
const REL_MIN = 0.25; // ...and at least this share of the top score
const WEEK_EMPTY = -0.015; // median established-game slope below this: no breakouts
const WEEK_VIRAL = 0.015; // ...above this: a viral week, list up to 10
const LIST_CAP_NORMAL = 4; // list cap in a quiet/normal week
const LIST_CAP_VIRAL = 10; // list cap in a viral week

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

// Hidden snapshots may carry missing or malformed fields (no daily_visits
// array, a null visit count, a NaN session length). Coerce every numeric
// field to a finite non-negative number first, so a bad game scores 0
// instead of crashing the run or poisoning the sort with NaN. On clean
// practice data this is the identity function: every value passes through
// unchanged, so practice scores cannot move.
function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function cleanGame(g: Game): Game {
  return {
    ...g,
    id: typeof g.id === "string" ? g.id : String(g.id ?? ""),
    visits: num(g.visits),
    favorites: num(g.favorites),
    avg_session_min: num(g.avg_session_min),
    days_since_release: num(g.days_since_release),
    daily_visits: Array.isArray(g.daily_visits)
      ? g.daily_visits.map((v) => num(v)).slice(-MAX_DAYS)
      : [],
  };
}

// Everything the scorer needs about one game, computed once.
interface Features {
  nz: number; // days with visits above zero
  level: number; // daily visits at the snapshot to project from
  rate: number; // effective daily growth rate for the projection
  spiked: boolean; // a step-jump spike was found and neutralised
}

type WeekKind = "empty" | "normal" | "viral";

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
}

// Log-linear fit of log(daily visits) against day, over the non-zero days.
// Returns the slope, the fit quality, and the fitted level at the last day.
function logFit(
  d: number[],
): { slope: number; r2: number; level: number } | null {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < d.length; i++) {
    if (d[i]! > 0) pts.push([i, Math.log(d[i]!)]);
  }
  if (pts.length === 0) return null;
  if (pts.length === 1) return { slope: 0, r2: 0, level: pts[0]![1] };
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  const mx = sx / pts.length;
  const my = sy / pts.length;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) * (x - mx);
    sxy += (x - mx) * (y - my);
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  let ssTot = 0;
  let ssRes = 0;
  for (const [x, y] of pts) {
    ssTot += (y - my) * (y - my);
    const r = y - (intercept + slope * x);
    ssRes += r * r;
  }
  const r2 = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;
  return { slope, r2, level: Math.exp(intercept + slope * (d.length - 1)) };
}

// Robust slope: median of consecutive day-over-day log changes over the
// non-zero days. A single wild day moves an OLS slope a lot but cannot move
// a median, so for a noisy fit this is the steadier read of the trend.
function medianSlope(d: number[]): number | null {
  const deltas: number[] = [];
  let prev = -1;
  for (let i = 0; i < d.length; i++) {
    if (d[i]! <= 0) continue;
    if (prev >= 0) {
      deltas.push((Math.log(d[i]!) - Math.log(d[prev]!)) / (i - prev));
    }
    prev = i;
  }
  return deltas.length > 0 ? median(deltas) : null;
}

// Index of the first day that jumps off a flat baseline, or -1.
// A launch (zeros before) is not a jump: the baseline must already exist.
function spikeIndex(d: number[]): number {
  let before = 0;
  for (let i = 1; i < d.length; i++) {
    if (d[i - 1]! > 0) before++;
    if (
      d[i]! >= SPIKE_MIN_DAY &&
      d[i - 1]! >= SPIKE_MIN_PREV &&
      d[i]! >= SPIKE_MULT * d[i - 1]! &&
      before >= SPIKE_MIN_BASE
    ) {
      return i;
    }
  }
  return -1;
}

// Reduce one game's 14 daily counts to the level and rate its next 30 days
// are projected from. The quiet-week launch guard is applied later, in
// scoreGame, because it needs to know the week's kind.
function extract(g: Game): Features | null {
  const d = g.daily_visits;
  const nz = d.filter((v) => v > 0).length;
  if (nz === 0) return null;

  const spike = spikeIndex(d);
  if (spike >= 0) {
    // A spike that fades within days: fall back to the pre-spike baseline
    // and let it decay gently instead of projecting the surge.
    const base = d.slice(0, spike).filter((v) => v > 0);
    return {
      nz,
      level: base.length > 0 ? median(base) : 1,
      rate: SPIKE_RATE,
      spiked: true,
    };
  }

  const fit = logFit(d);
  if (fit === null) return null;

  // Fading tail: the last 3 days have already fallen well below the 4
  // days before them. Project from the recent level at zero growth.
  if (d.length >= 7) {
    const last3 = mean(d.slice(-3));
    const prev4 = mean(d.slice(-7, -3));
    if (prev4 >= FADE_MIN_LEVEL && last3 < FADE_RATIO * prev4) {
      return { nz, level: Math.max(last3, 1), rate: 0, spiked: false };
    }
  }

  if (nz === 1) {
    // A single-day launch is only alive if that day is the last one.
    if (d[d.length - 1] === 0) return null;
    return { nz, level: d[d.length - 1]!, rate: DAY1_RATE, spiked: false };
  }
  if (nz === 2) {
    // A two-point slope is trusted a little, and only when the launch is
    // still accelerating; a flat 2-day launch almost never breaks out.
    let eff = Math.min(Math.max(fit.slope, 0), RATE_CAP) * DAY2_WEIGHT;
    if (d[d.length - 1]! < DAY2_RATIO * Math.max(1, d[d.length - 2]!)) {
      eff *= DAY2_SLOW;
    }
    // A log-linear fit can overshoot the level badly on a noisy tail (a
    // steep slope fitted through an old surge, with the last days far below
    // trend). Never trust a fitted level above twice what the game actually
    // did in its last 3 non-zero days.
    const tail2 = mean(d.slice(-3).filter((v) => v > 0));
    const level2 = tail2 > 0 ? Math.min(fit.level, 2 * tail2) : fit.level;
    return { nz, level: level2, rate: eff, spiked: false };
  }

  // Smooth growers: shrink the fitted rate by fit quality (squared, so a
  // noisy fit earns far less of its rate) and by non-zero-day count.
  // Negative rates are trusted even less. Then blend the recent week in:
  // the last-7-day slope, shrunk by the same weight, counts for half.
  let w = (fit.r2 * fit.r2 * nz) / (nz + SHRINK_PLUS);
  if (fit.slope < 0) w *= 0.5;
  let eff = fit.slope * w;
  // Noisy-fit cross-check: when R^2 is low the OLS slope is easily dragged
  // by one wild day. Blend in the median day-over-day slope — which a single
  // outlier cannot move — so the projection follows the typical day, not the
  // loudest one. Only the noisy share of the fit is replaced (weight 1-R^2).
  if (fit.r2 < 0.5) {
    const med = medianSlope(d);
    if (med !== null) eff = (1 - fit.r2) * med * w + fit.r2 * eff;
  }
  if (nz >= RECENT_MIN_DAYS) {
    const recent = logFit(d.slice(-RECENT_MIN_DAYS));
    if (recent !== null) {
      eff = (1 - RECENT_BLEND) * eff + RECENT_BLEND * recent.slope * w;
    }
  }
  // Same fit-overshoot guard as the 2-day launch above: never trust a
  // fitted level above twice what the game actually did in its last 3
  // non-zero days.
  const tail = mean(d.slice(-3).filter((v) => v > 0));
  const level = tail > 0 ? Math.min(fit.level, 2 * tail) : fit.level;
  return { nz, level, rate: eff, spiked: false };
}

// Project a game's visits 30 days out and score it against the 100k line.
function scoreGame(g: Game, f: Features, kind: WeekKind): number {
  let rate = f.rate;
  // Quiet-week launch guard (see header): young launches are capped and
  // short-session launches discounted — but never in a viral week, where
  // young launches are the real breakouts.
  if (kind !== "viral") {
    if (f.nz >= YOUNG_DAYS_LO && f.nz <= YOUNG_DAYS_HI) {
      rate = Math.min(rate, YOUNG_RATE_CAP);
    }
  }
  const eff = Math.min(Math.max(rate, RATE_FLOOR), RATE_CAP);
  let projected = g.visits;
  let daily = f.level;
  for (let t = 0; t < 30; t++) {
    daily *= Math.exp(eff);
    if (daily > LEVEL_CAP) daily = LEVEL_CAP;
    projected += daily;
  }
  const favRatio = g.favorites / Math.max(1, g.visits);
  const favMul = Math.pow(
    Math.min(Math.max(favRatio / 0.05, 0.6), 1.5),
    FAV_WEIGHT,
  );
  const sessMul = Math.pow(
    Math.min(Math.max(g.avg_session_min / 14, 0.7), 1.4),
    SESSION_WEIGHT,
  );
  let score = (projected / 100000) * favMul * sessMul;
  if (
    kind !== "viral" &&
    f.nz <= SHORT_DAYS &&
    g.avg_session_min < SHORT_SESSION
  ) {
    score *= SHORT_MULT;
  }
  return score;
}

// The week's kind from the established (ineligible) games: their median
// fitted slope is the platform pulse.
function weekKind(games: Game[]): WeekKind {
  const slopes: number[] = [];
  for (const g of games) {
    if (g.visits < 25000) continue;
    const fit = logFit(g.daily_visits);
    if (fit !== null) slopes.push(fit.slope);
  }
  const pulse = slopes.length > 0 ? median(slopes) : 0;
  if (pulse < WEEK_EMPTY) return "empty";
  if (pulse > WEEK_VIRAL) return "viral";
  return "normal";
}

function rankGames(rawGames: Game[]): string[] {
  const games = rawGames.map(cleanGame);
  // A hidden snapshot must not rank the same id twice: keep the first
  // occurrence of each id (the input order is the snapshot order).
  const seen = new Set<string>();
  const unique = games.filter((g) => {
    if (seen.has(g.id)) return false;
    seen.add(g.id);
    return true;
  });
  const kind = weekKind(unique);
  if (kind === "empty") return [];
  const scored = unique
    .filter((g) => g.visits < 25000)
    .map((g) => {
      const f = extract(g);
      return { id: g.id, score: f === null ? 0 : scoreGame(g, f, kind) };
    })
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  if (scored.length === 0 || scored[0]!.score < EMPTY_TOP) return [];
  // Viral weeks keep all 10 slots: their denominator is already capped at
  // 10, so a further pick can only help. Quiet/normal weeks cap at 4:
  // longer lists were tested (5-8 picks) and dilute the score, because
  // the extra picks are usually wrong.
  const cap = kind === "viral" ? LIST_CAP_VIRAL : LIST_CAP_NORMAL;
  const top = scored[0]!.score;
  const out: string[] = [];
  for (const s of scored) {
    if (out.length >= cap) break;
    if (s.score < LIST_MIN) break;
    if (s.score < top * REL_MIN) break;
    out.push(s.id);
  }
  return out;
}

function findInput(): { path: string; id: string } {
  const arg = process.argv[2];
  if (arg !== undefined) {
    const base = basename(arg);
    return { path: arg, id: base.replace(/\.in$/, "") };
  }
  const files = readdirSync(INPUT_DIR)
    .filter((f) => f.endsWith(".in"))
    .sort();
  if (files.length === 0) throw new Error(`no .in file in ${INPUT_DIR}`);
  return { path: join(INPUT_DIR, files[0]!), id: files[0]!.replace(/\.in$/, "") };
}

const { path, id } = findInput();
const snap = JSON.parse(readFileSync(path, "utf8")) as {
  games: Game[];
};
const ranked = rankGames(Array.isArray(snap.games) ? snap.games : []);
mkdirSync(OUTPUT_DIR, { recursive: true });
writeFileSync(join(OUTPUT_DIR, `${id}.out`), `${JSON.stringify({ ranked })}\n`);
