// 策略擂台：每期每個策略自動選 4 碼（虛擬前向測試），並用歷史資料做 walk-forward 回測。
// 純邏輯（無 DOM），可在 Node 與瀏覽器執行。所有策略只看「該期以前」的開獎資料。
import { mulberry32, validNumbers, cutoffInstant, addDays, isDrawDay } from './logic.js';
import { ORIGINAL, originalPicks } from './original.js';

export const PICK_N = 4;
export const WARMUP = 30; // 回測前 30 期只當暖身資料，不計分

export const ARENA = [
  { id: 'random', name: '純隨機', kind: 'baseline', group: 'baseline', desc: '從 1–39 隨機抽 4 碼（基準線）' },
  { id: 'hotcold', name: '冷熱混合', kind: 'baseline', group: 'baseline', desc: '近 100 期最熱 10 碼抽 2、遺漏最久 10 碼抽 2' },
  { id: 'coverage', name: '覆蓋最大化', kind: 'baseline', group: 'baseline', desc: '4 碼等距分散（r、r+10、r+20、r+30），涵蓋整個號碼範圍' },
  { id: 'hot30', name: '近期熱號', kind: 'new', group: 'new', desc: '近 30 期出現次數最多的 4 碼' },
  { id: 'omission', name: '遺漏回補', kind: 'new', group: 'new', desc: '目前連續未開出期數最長的 4 碼' },
  { id: 'momentum', name: '短期趨勢', kind: 'new', group: 'new', desc: '近 10 期出現率減近 100 期出現率，上升最多的 4 碼' },
  { id: 'pair', name: '共現配對', kind: 'new', group: 'new', desc: '近 300 期最常一起開出的號碼組合，貪婪擴充到 4 碼' },
  { id: 'balance', name: '區間均衡', kind: 'new', group: 'new', desc: '四個區間（1–10、11–20、21–30、31–39）各 1 碼，且 2 單 2 雙' },
  { id: 'lastdigit', name: '尾數分散', kind: 'new', group: 'new', desc: '4 碼的尾數各不相同' },
  { id: 'neighbor', name: '鄰號', kind: 'new', group: 'new', desc: '上一期開獎號碼的前後鄰號（±1）中隨機取 4 碼' },
  { id: 'weighted', name: '加權隨機', kind: 'new', group: 'new', desc: '依近 100 期出現次數加權的隨機抽 4 碼' },
  { id: 'ensemble', name: '多策略投票', kind: 'new', group: 'new', desc: '其他非隨機策略各投票，得票最高的 4 碼' },
];
/** 原本 12 個策略（舊紀錄都有這些；指紋、多策略投票、新投票策略的票源只用它們） */
export const BASE_IDS = ARENA.map(s => s.id);
// 「你的策略」：原版 Python 專案的 8 個每日策略（kind 'original'，名稱加「（原版）」避免與擂台同名策略混淆）
for (const o of ORIGINAL) ARENA.push({ id: o.id, name: `${o.py}（原版）`, py: o.py, kind: 'original', group: 'original', desc: o.desc });
export const ORIG_IDS = ORIGINAL.map(o => o.id);
/** 由原本 12 策略投票衍生的 2 個策略（不計入重複號／殺牌票數，以免改寫歷史殺牌） */
export const EXTRA = [
  { id: 'dropprev', name: '扣上期擂台高票', kind: 'extra', group: 'extra', desc: '原本 12 個策略投票後，去掉上一期開過的號碼，取得票最高的 4 碼' },
  { id: 'coldnear', name: '超冷2＋鄰號高票2', kind: 'extra', group: 'extra', desc: '先取最久沒開的 2 碼（不含上期），再從上期鄰號裡取擂台得票最高的 2 碼' },
];
for (const s of EXTRA) ARENA.push(s);
export const EXTRA_IDS = EXTRA.map(s => s.id);
/** 刪去法：先拿掉當天合併殺牌，再從剩下號碼挑 4 碼。不計入投票／殺牌／今日重點。 */
export const KILL = [
  { id: 'killrand', name: '刪去＋隨機', kind: 'kill', group: 'kill', desc: '先拿掉當天合併殺牌，再從剩下號碼隨機抽 4 碼' },
  { id: 'killvote', name: '刪去＋高票', kind: 'kill', group: 'kill', desc: '先拿掉當天合併殺牌，再從剩下號碼挑擂台得票最高的 4 碼' },
  { id: 'killhot', name: '刪去＋近期熱號', kind: 'kill', group: 'kill', desc: '先拿掉當天合併殺牌，再從剩下號碼挑近 30 期最常開的 4 碼' },
  { id: 'killcold', name: '刪去＋遺漏回補', kind: 'kill', group: 'kill', desc: '先拿掉當天合併殺牌，再從剩下號碼挑最久沒開的 4 碼' },
  { id: 'killnear', name: '刪去＋上期鄰號', kind: 'kill', group: 'kill', desc: '先拿掉當天合併殺牌，優先從上期 ±1 鄰號裡挑擂台高票 4 碼' },
  { id: 'killkeep', name: '保牌＋刪去高票', kind: 'kill', group: 'kill', desc: '先留沒撞殺牌的藍底保牌，不夠 4 碼再從非殺牌高票補滿' },
];
for (const s of KILL) ARENA.push(s);
export const KILL_IDS = KILL.map(s => s.id);
/** 衍生策略：不計入重複號、殺牌票數、今日重點 */
export const SKIP_VOTE_IDS = [...EXTRA_IDS, ...KILL_IDS];
export const ARENA_IDS = ARENA.map(s => s.id);
/** 擂台原本畫面用的 22 個策略；刪去法另外放在「刪去法」分頁。 */
export const CORE_IDS = ARENA_IDS.filter(id => !KILL_IDS.includes(id));
export const CORE = ARENA.filter(s => !KILL_IDS.includes(s.id));
export const nameOf = id => ARENA.find(s => s.id === id)?.name ?? id;
/** 拿掉刪去法後的命中分布，讓即時排行／回測維持原本 22 個策略。 */
export function coreDist(dist = {}) {
  return Object.fromEntries(Object.entries(dist).filter(([id]) => !KILL_IDS.includes(id)));
}

// ---------- 確定性隨機：同一天、同一策略、同一份歷史 → 永遠同一組 ----------
export function seedFor(date, id) {
  let h = 2166136261;
  for (const c of `${date}|${id}`) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
const ALL = Array.from({ length: 39 }, (_, i) => i + 1);
const sortNum = a => a.slice().sort((x, y) => x - y);
function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function topK(score, k, rng, pool = ALL) {
  const tie = new Array(40).fill(0).map(() => rng());
  return pool.slice().sort((a, b) => score[b] - score[a] || tie[b] - tie[a]).slice(0, k);
}
function freqOf(past, window) {
  const f = new Array(40).fill(0);
  const from = Math.max(0, past.length - window);
  for (let i = from; i < past.length; i++) for (const n of past[i]) f[n]++;
  return f;
}
function omissionOf(past) {
  const o = new Array(40).fill(past.length); // 沒出現過 = 整段歷史長度
  const seen = new Array(40).fill(false);
  for (let i = past.length - 1, step = 0; i >= 0; i--, step++) {
    for (const x of past[i]) if (!seen[x]) { seen[x] = true; o[x] = step; }
  }
  return o;
}

/** past：由舊到新的開獎號碼陣列（只含該期以前）。ctx.kmPicks 有給時，刪去法會把 KM 殺牌算進去。回傳 {strategyId: [4 碼]}。 */
export function pickAll(past, date, ctx = {}) {
  const R = id => mulberry32(seedFor(date, id));
  const n = past.length;
  const f10 = freqOf(past, 10), f30 = freqOf(past, 30), f100 = freqOf(past, 100);
  const omit = omissionOf(past);
  const out = {};

  out.random = sortNum(shuffle(ALL, R('random')).slice(0, 4));

  { // 冷熱混合
    const rng = R('hotcold');
    if (n < 10) out.hotcold = sortNum(shuffle(ALL, rng).slice(0, 4));
    else {
      const hot = topK(f100, 10, rng), cold = topK(omit, 10, rng);
      const chosen = new Set();
      for (const x of shuffle(hot, rng)) if (chosen.size < 2) chosen.add(x);
      for (const x of shuffle(cold.filter(c => !chosen.has(c)), rng)) if (chosen.size < 4) chosen.add(x);
      out.hotcold = sortNum([...chosen]);
    }
  }
  { const r = 1 + Math.floor(R('coverage')() * 9); out.coverage = [r, r + 10, r + 20, r + 30]; }
  out.hot30 = sortNum(topK(f30, 4, R('hot30')));
  out.omission = sortNum(topK(omit, 4, R('omission')));
  { // 短期趨勢
    const w10 = Math.min(10, n) || 1, w100 = Math.min(100, n) || 1;
    const sc = new Array(40).fill(0);
    for (const x of ALL) sc[x] = f10[x] / w10 - f100[x] / w100;
    out.momentum = sortNum(topK(sc, 4, R('momentum')));
  }
  { // 共現配對
    const rng = R('pair');
    const cnt = Array.from({ length: 40 }, () => new Array(40).fill(0));
    for (let i = Math.max(0, n - 300); i < n; i++) {
      const d = past[i];
      for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) { cnt[d[a]][d[b]]++; cnt[d[b]][d[a]]++; }
    }
    const tie = new Array(40).fill(0).map(() => rng());
    let best = -1, bp = [1, 2];
    for (let a = 1; a <= 39; a++) for (let b = a + 1; b <= 39; b++) {
      const s = cnt[a][b] + 1e-6 * (tie[a] + tie[b]);
      if (s > best) { best = s; bp = [a, b]; }
    }
    const chosen = [...bp];
    while (chosen.length < 4) {
      let bn = 0, bs = -1;
      for (const x of ALL) {
        if (chosen.includes(x)) continue;
        const s = chosen.reduce((acc, c) => acc + cnt[x][c], 0) + 1e-6 * tie[x];
        if (s > bs) { bs = s; bn = x; }
      }
      chosen.push(bn);
    }
    out.pair = sortNum(chosen);
  }
  { // 區間均衡
    const rng = R('balance');
    const zones = [[1, 10], [11, 20], [21, 30], [31, 39]];
    const par = shuffle([1, 1, 0, 0], rng);
    out.balance = sortNum(zones.map(([lo, hi], i) => {
      const c = ALL.filter(x => x >= lo && x <= hi && x % 2 === par[i]);
      return c[Math.floor(rng() * c.length)];
    }));
  }
  { // 尾數分散
    const rng = R('lastdigit');
    const digits = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], rng).slice(0, 4);
    out.lastdigit = sortNum(digits.map(d => { const c = ALL.filter(x => x % 10 === d); return c[Math.floor(rng() * c.length)]; }));
  }
  { // 鄰號
    const rng = R('neighbor');
    const last = n ? past[n - 1] : [];
    const cand = new Set();
    for (const x of last) for (const y of [x - 1, x + 1]) if (y >= 1 && y <= 39 && !last.includes(y)) cand.add(y);
    let pool = shuffle([...cand], rng);
    if (pool.length < 4) pool = pool.concat(shuffle(ALL.filter(x => !cand.has(x)), rng));
    out.neighbor = sortNum(pool.slice(0, 4));
  }
  { // 加權隨機
    const rng = R('weighted');
    const w = ALL.map(x => f100[x] + 1);
    const chosen = [];
    for (let k = 0; k < 4; k++) {
      let tot = 0; for (let i = 0; i < 39; i++) if (!chosen.includes(i + 1)) tot += w[i];
      let r = rng() * tot;
      for (let i = 0; i < 39; i++) {
        if (chosen.includes(i + 1)) continue;
        r -= w[i]; if (r <= 0) { chosen.push(i + 1); break; }
      }
      if (chosen.length <= k) chosen.push(ALL.find(x => !chosen.includes(x)));
    }
    out.weighted = sortNum(chosen);
  }
  { // 多策略投票：除了隨機與自己以外的策略
    const votes = new Array(40).fill(0);
    for (const id of BASE_IDS) if (id !== 'random' && id !== 'ensemble') for (const x of out[id]) votes[x]++;
    out.ensemble = sortNum(topK(votes, 4, R('ensemble')));
  }
  Object.assign(out, pickOriginal(past, date));
  Object.assign(out, pickExtra(past, out));
  Object.assign(out, pickKillAll(past, date, out, ctx.kmPicks));
  return out;
}
/** 原本 12 個策略各投 1 票（同一策略重複號碼只算一次）。 */
export function baseVoteCounts(picks = {}) {
  const votes = new Array(40).fill(0);
  for (const id of BASE_IDS) {
    const nums = picks?.[id];
    if (!Array.isArray(nums)) continue;
    for (const n of new Set(nums)) {
      const k = +n;
      if (Number.isInteger(k) && k >= 1 && k <= 39) votes[k]++;
    }
  }
  return votes;
}
const rankScoreThenSmall = (cands, score) => cands.slice().sort((a, b) => score[b] - score[a] || a - b);
/** 兩個衍生策略：只用該期以前的開獎，以及原本 12 策略的鎖定／當期選號。 */
export function pickExtra(past, picks) {
  const votes = baseVoteCounts(picks);
  const prev = past.length ? past[past.length - 1] : [];
  const prevSet = new Set(prev);
  const dropPool = ALL.filter(n => !prevSet.has(n));
  const dropprev = sortNum(rankScoreThenSmall(dropPool, votes).slice(0, 4));

  const omit = omissionOf(past);
  const cold = rankScoreThenSmall(ALL.filter(n => !prevSet.has(n)), omit).slice(0, 2);
  const coldSet = new Set(cold);
  const neigh = [];
  const seen = new Set();
  for (const x of prev) {
    for (const y of [x - 1, x + 1]) {
      if (y >= 1 && y <= 39 && !prevSet.has(y) && !coldSet.has(y) && !seen.has(y)) { seen.add(y); neigh.push(y); }
    }
  }
  const near = rankScoreThenSmall(neigh, votes).slice(0, 2);
  const chosen = [...cold, ...near];
  if (near.length < 2) {
    const fill = ALL.filter(n => !prevSet.has(n) && !chosen.includes(n));
    chosen.push(...rankScoreThenSmall(fill, votes).slice(0, 2 - near.length));
  }
  return { dropprev, coldnear: sortNum(chosen) };
}
/** 刪去＋隨機：合併殺牌拿掉後，從剩下號碼用當日種子抽 4 碼。須在其他策略之後計算。 */
export function pickKillRand(past, date, picks, kmPicks = null) {
  const prev = past.length ? past[past.length - 1] : [];
  const kill = new Set(killPicks(picks, prev, kmPicks).all);
  let pool = ALL.filter(n => !kill.has(n));
  const rng = mulberry32(seedFor(date, 'killrand'));
  if (pool.length < PICK_N) pool = pool.concat(shuffle([...kill], rng));
  return sortNum(shuffle(pool, rng).slice(0, PICK_N));
}
/** 刪去法 5 策略：先拿掉當天合併殺牌，再各自用不同規則從剩下號碼挑 4 碼。 */
export function pickKillAll(past, date, picks, kmPicks = null) {
  const prev = past.length ? past[past.length - 1] : [];
  const kill = new Set(killPicks(picks, prev, kmPicks).all);
  const pool = ALL.filter(n => !kill.has(n));
  const counts = pickCounts(picks || {});
  const votes = new Array(40).fill(0);
  for (let n = 1; n <= 39; n++) votes[n] = counts[n] || 0;
  const f30 = freqOf(past, 30);
  const omit = omissionOf(past);
  const take = (primary, score) => {
    const chosen = rankScoreThenSmall(primary, score).slice(0, PICK_N);
    if (chosen.length < PICK_N) {
      const restPool = pool.filter(n => !chosen.includes(n));
      chosen.push(...rankScoreThenSmall(restPool, score).slice(0, PICK_N - chosen.length));
    }
    if (chosen.length < PICK_N) {
      const restAll = ALL.filter(n => !chosen.includes(n));
      chosen.push(...rankScoreThenSmall(restAll, score).slice(0, PICK_N - chosen.length));
    }
    return sortNum(chosen);
  };
  const neigh = pool.filter(n => prev.some(x => Math.abs(x - n) === 1));
  const keepPool = keepPicks(picks).filter(n => !kill.has(n));
  return {
    killrand: pickKillRand(past, date, picks, kmPicks),
    killvote: take(pool, votes),
    killhot: take(pool, f30),
    killcold: take(pool, omit),
    killnear: take(neigh, votes),
    killkeep: take(keepPool, votes),
  };
}
/** 從開獎資料與 KM 對照表組出 pickAll 需要的殺牌上下文。 */
export function killPickCtx(date, chrono, kmByIssue = {}) {
  const list = Array.isArray(chrono) ? chrono : [];
  const drawMap = new Map(list.filter(d => d?.date).map(d => [d.date, d]));
  const issue = issueOnDate(date, drawMap);
  return { kmPicks: kmPicksOf(issue, kmByIssue) };
}
/** 只算「你的策略」8 碼組（同樣的種子方式）；沒有歷史資料時退回種子隨機 4 碼 */
export function pickOriginal(past, date) {
  const R = id => mulberry32(seedFor(date, id));
  const o = past.length ? originalPicks(past, R) : null;
  const out = {};
  for (const id of ORIG_IDS) out[id] = sortNum(o?.[id] ?? shuffle(ALL, R(id)).slice(0, 4));
  return out;
}

// ---------- 理論分布（隨機 4 碼對 5 個開獎號碼）：超幾何 ----------
function C(n, k) { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; }
export const P4 = Array.from({ length: 5 }, (_, k) => C(5, k) * C(34, 4 - k) / C(39, 4));
export const MEAN4 = P4.reduce((a, p, k) => a + p * k, 0); // = 20/39 ≈ 0.5128
export const VAR4 = P4.reduce((a, p, k) => a + p * (k - MEAN4) ** 2, 0);

export function hits(pick, draw) { const s = new Set(draw); return pick.filter(n => s.has(n)).length; }

/** 該期各號碼被幾個策略選到（同一策略重複出現只算一次）。衍生策略不計票，歷史重複號與殺牌維持原樣。 */
export function pickCounts(picks = {}) {
  const c = Object.create(null);
  for (const [id, nums] of Object.entries(picks)) {
    if (SKIP_VOTE_IDS.includes(id) || !Array.isArray(nums)) continue;
    for (const n of new Set(nums)) {
      const k = +n;
      if (!Number.isInteger(k)) continue;
      c[k] = (c[k] || 0) + 1;
    }
  }
  return c;
}
/** 被 min 個以上策略選到的號碼，依次數高到低、同次數由小到大。draw 有給時標記 hit。 */
export function repeatsOf(picks, draw = null, min = 2) {
  const counts = pickCounts(picks);
  const hit = draw ? new Set(draw) : null;
  return Object.keys(counts).map(Number).filter(n => counts[n] >= min)
    .sort((a, b) => counts[b] - counts[a] || a - b)
    .map(n => hit ? { n, count: counts[n], hit: hit.has(n) } : { n, count: counts[n] });
}
export const REPEAT_MIN = 3;
export const REPEAT_MAX = 8;
/** 擂台「重複號」方塊要顯示的號碼：3 個以上策略選到，最多 8 顆。 */
export function repeatHighlights(picks, draw = null) {
  return repeatsOf(picks, draw, REPEAT_MIN).slice(0, REPEAT_MAX);
}
/** 命中率：平均命中顆數 ÷ 每期選 4 碼。沒有已開獎期數時回傳 null。 */
export function hitRatePct(mean, n) {
  if (!n) return null;
  return mean / PICK_N * 100;
}
/** 依平均命中（即時排行主指標）由高到低。無資料者排最後。 */
export function rankByHitRate(rows = []) {
  return [...rows].sort((a, b) => (b.mean - a.mean) || (b.n - a.n) || String(a.id).localeCompare(String(b.id)));
}
/** 今日重點：選得最多的前 3 碼，以及用它們組成的二合、三合。 */
export function focusCard(picks, draw = null) {
  const top = repeatsOf(picks, draw, 1).slice(0, 3);
  const pair = top.slice(0, 2).map(r => r.n);
  const trip = top.slice(0, 3).map(r => r.n);
  const hitSet = draw ? new Set(draw) : null;
  return {
    top,
    pair,
    trip,
    hits: hitSet ? top.filter(r => r.hit).length : null,
    pairHit: hitSet && pair.length === 2 ? pair.every(n => hitSet.has(n)) : null,
    tripHit: hitSet && trip.length === 3 ? trip.every(n => hitSet.has(n)) : null,
  };
}

// ---------- 統計 ----------
function erfc(x) { // Numerical Recipes erfcc，相對誤差 < 1.2e-7
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
export const pFromZ = z => erfc(Math.abs(z) / Math.SQRT2); // 雙尾
/** 卡方（df=3）上尾機率：Q(3/2, x/2) = erfc(√(x/2)) + 2√(x/(2π))·e^(−x/2) */
export function pChi2df3(chi2) { const x = chi2 / 2; return erfc(Math.sqrt(x)) + 2 * Math.sqrt(x / Math.PI) * Math.exp(-x); }
/** Holm–Bonferroni 校正後 p 值（保持原順序）。 */
export function holm(ps) {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  const adj = new Array(m); let run = 0;
  order.forEach(([p, i], k) => { run = Math.max(run, Math.min(1, p * (m - k))); adj[i] = run; });
  return adj;
}
/** dist: 命中 0..4 顆的次數 */
export function statsFromDist(dist) {
  const n = dist.reduce((a, b) => a + b, 0);
  const sum = dist.reduce((a, c, k) => a + c * k, 0);
  const mean = n ? sum / n : 0;
  const z = n ? (sum - n * MEAN4) / Math.sqrt(n * VAR4) : 0;
  const sampleVar = n > 1 ? dist.reduce((a, c, k) => a + c * (k - mean) ** 2, 0) / (n - 1) : VAR4;
  const se = Math.sqrt((n > 1 ? sampleVar : VAR4) / Math.max(n, 1));
  const cats = [dist[0], dist[1], dist[2], dist[3] + dist[4]];
  const pr = [P4[0], P4[1], P4[2], P4[3] + P4[4]];
  const exp = pr.map(p => n * p);
  const chiOk = n > 0 && exp.every(e => e >= 5);
  const chi2 = chiOk ? cats.reduce((a, o, i) => a + (o - exp[i]) ** 2 / exp[i], 0) : null;
  return { n, sum, mean, z, pZ: n ? pFromZ(z) : 1, se, lo: mean - 1.96 * se, hi: mean + 1.96 * se, chi2, pChi: chiOk ? pChi2df3(chi2) : null, dist: dist.slice() };
}
/** 對全部策略做 Holm 校正（Z 檢定＋可用的卡方檢定共同一個家族）。 */
export function evaluateAll(distById, minN = 0) {
  const ids = ARENA_IDS.filter(id => distById[id]);
  const rows = ids.map(id => ({ id, ...statsFromDist(distById[id]) }));
  const ps = []; const idx = [];
  rows.forEach((r, i) => { if (r.n < minN) return; ps.push(r.pZ); idx.push([i, 'z']); if (r.pChi !== null) { ps.push(r.pChi); idx.push([i, 'chi']); } });
  const adj = holm(ps);
  adj.forEach((a, k) => { const [i, t] = idx[k]; if (t === 'z') rows[i].adjZ = a; else rows[i].adjChi = a; });
  rows.forEach(r => {
    r.adjMin = r.n < minN ? null : Math.min(r.adjZ ?? 1, r.adjChi ?? 1);
    r.sig = r.adjMin !== null && r.adjMin < 0.05;
    r.better = r.sig && r.mean > MEAN4;
    r.worse = r.sig && r.mean < MEAN4;
  });
  const n = Math.max(0, ...rows.map(r => r.n));
  // 在 Holm 校正下（最嚴格的門檻 α/m），80% 檢定力能偵測到的最小平均命中差
  let zc = 0, lo = 0, hi = 10; const target = 0.05 / ps.length;
  for (let k = 0; k < 50; k++) { zc = (lo + hi) / 2; if (pFromZ(zc) > target) lo = zc; else hi = zc; }
  const detect = n ? (zc + 0.8416) * Math.sqrt(VAR4 / n) : null;
  if (!ps.length) return { rows, m: 0, detect: null, n };
  return { rows, m: ps.length, detect, n };
}
/** 單一額外 4 碼策略（如冠軍、冠軍避殺牌）併入 coreDist 做與 evaluateAll 同公式的 z 與 Holm 校正 p。 */
export function evalExtraDist(coreDistMap, extraDist, minN = 30) {
  const target = statsFromDist(extraDist || [0, 0, 0, 0, 0]);
  const rows = [
    ...CORE_IDS.filter(id => coreDistMap?.[id]).map(id => statsFromDist(coreDistMap[id])),
    target,
  ];
  const ps = []; const idx = [];
  rows.forEach((r, i) => {
    if (r.n < minN) return;
    ps.push(r.pZ); idx.push([i, 'z']);
    if (r.pChi !== null) { ps.push(r.pChi); idx.push([i, 'chi']); }
  });
  const adj = holm(ps);
  adj.forEach((a, k) => { const [i, t] = idx[k]; if (t === 'z') rows[i].adjZ = a; else rows[i].adjChi = a; });
  const adjMin = target.n < minN ? null : Math.min(target.adjZ ?? 1, target.adjChi ?? 1);
  return {
    ...target,
    adjZ: target.adjZ ?? null,
    adjChi: target.adjChi ?? null,
    adjMin,
    sig: adjMin !== null && adjMin < 0.05,
    better: adjMin !== null && adjMin < 0.05 && target.mean > MEAN4,
    m: ps.length,
  };
}
export function verdictText(ev, minN = 30) {
  if (!ev.n || ev.n < minN) return { kind: 'small', text: `樣本只有 ${ev.n} 期，太少了，無法判斷任何策略是否比隨機好。` };
  const better = ev.rows.filter(r => r.better), worse = ev.rows.filter(r => r.worse);
  if (!better.length && !worse.length) return { kind: 'none', text: `✅ 結論：經 Holm 多重比較校正（共 ${ev.m} 項檢定）後，沒有任何策略顯著優於（或劣於）純隨機理論基準。這符合預期：每期開獎彼此獨立，選號方法不會改變命中機率。` };
  const nm = a => a.map(r => nameOf(r.id)).join('、');
  return { kind: 'diff', text: `${better.length ? `${nm(better)} 在校正後顯著高於隨機基準` : ''}${better.length && worse.length ? '；' : ''}${worse.length ? `${nm(worse)} 顯著低於基準` : ''}。請謹慎：這是事後檢視，且開獎彼此獨立，更可能是資料窺探或統計誤差；請累積新的樣本外資料再驗證，不要據此加碼。` };
}

// ---------- walk-forward 回測 ----------
/** chrono: [{date, numbers}] 由舊到新。第 i 期只用 0..i-1 期的資料選號。前 warm 期只當暖身。 */
export function backtestArena(chrono, warm = WARMUP, kmByIssue = {}) {
  const nums = chrono.map(d => d.numbers);
  const dist = Object.fromEntries(ARENA_IDS.map(id => [id, [0, 0, 0, 0, 0]]));
  let evaluated = 0;
  const cum = Object.fromEntries(ARENA_IDS.map(id => [id, 0]));
  const curve = { dates: [], byId: Object.fromEntries(ARENA_IDS.map(id => [id, []])) }; // 累計平均命中（抽樣約 200 點）
  const step = Math.max(1, Math.ceil((nums.length - warm) / 200));
  const recentHits = []; // 滑動視窗（近 CHAMP_DAYS 期各 CORE_IDS 命中）
  const champAcc = emptyChampionAcc();
  const champNkAcc = emptyChampionAcc();
  const champSigAcc = emptyChampionAcc();
  const top3Acc = emptyChampionAcc();
  const top3SigAcc = emptyChampionAcc();
  const wheelAcc = emptyWheelAcc();
  const keepPartnerAcc = Object.fromEntries(KEEP_PARTNERS.map(p => [p.id, { n: 0, hit: 0 }]));
  const focusAcc = emptyFocusAcc();
  const voteAcc = emptyVoteTierAcc();
  const killAcc = { prev: emptyKillAcc(), zero: emptyKillAcc(), kmOverlap: emptyKillAcc(), trendOverlap: emptyKillAcc(), all: emptyKillAcc() };
  const keepAcc = emptyKeepStatsAcc();
  for (let i = warm; i < nums.length; i++) {
    const ctx = killPickCtx(chrono[i].date, chrono, kmByIssue);
    const picks = pickAll(nums.slice(0, i), chrono[i].date, ctx);
    const draw = nums[i];
    const kp = killPicks(picks, i > 0 ? nums[i - 1] : [], ctx.kmPicks);
    // 1. 依開獎前已知的近 CHAMP_DAYS 期成績決定本期冠軍、避殺牌、前3強共識、保牌膽拖（零未來資料）
    if (recentHits.length >= CHAMP_DAYS) {
      const { ids: champIds, topIds } = rankChampionInfo(CORE_IDS, recentHits, cum);
      const sigActive = keepSignalOf(picks, kp.all).active;
      addChampionDay(champAcc, champIds, picks, draw);
      addChampionNoKillDay(champNkAcc, champIds, topIds, picks, kp.all, draw);
      if (sigActive) addChampionNoKillDay(champSigAcc, champIds, topIds, picks, kp.all, draw);
      const p3 = top3ConsensusPicks(picks, topIds.slice(0, 3), kp.all, nums.slice(0, i));
      addPick4Day(top3Acc, p3, draw);
      if (sigActive) addPick4Day(top3SigAcc, p3, draw);
      const curRates = Object.fromEntries(KEEP_PARTNERS.map(p => {
        const { n, hit } = keepPartnerAcc[p.id];
        return [p.id, { n, hit, rate: n ? hit / n : null }];
      }));
      const wheel = keepAnchorWheelPicks(picks, topIds, kp.all, keepShadesOf(picks, curRates), nums.slice(0, i));
      if (wheel) addWheelDay(wheelAcc, wheel, draw);
    }
    // 2. 今日重點（前 3 高票）、票數分層、殺牌準度、保牌準度
    addFocusDay(focusAcc, focusCard(picks, draw));
    addVoteTierDay(voteAcc, picks, draw);
    if (i > 0) addKillAcc(killAcc.prev, kp.prev, draw);
    addKillAcc(killAcc.zero, kp.zero, draw);
    if (kp.kmReady) addKillAcc(killAcc.kmOverlap, kp.kmOverlap, draw);
    addKillAcc(killAcc.trendOverlap, kp.trendOverlap, draw);
    addKillAcc(killAcc.all, kp.all, draw);
    addKeepStatsDay(keepAcc, picks, kp.all, draw);
    const drawnSet = new Set(draw);
    for (const p of KEEP_PARTNERS) {
      const ov = keepPartnerOverlap(picks, p.id);
      keepPartnerAcc[p.id].n += ov.length;
      keepPartnerAcc[p.id].hit += ov.filter(n => drawnSet.has(n)).length;
    }
    // 3. 更新各策略命中與滑動視窗
    const dayHit = {};
    for (const id of ARENA_IDS) {
      const k = hits(picks[id], draw);
      dist[id][k]++;
      cum[id] += k;
      dayHit[id] = k;
    }
    recentHits.push(dayHit);
    if (recentHits.length > CHAMP_DAYS) recentHits.shift();
    evaluated++;
    if ((i - warm) % step === 0 || i === nums.length - 1) { curve.dates.push(chrono[i].date); for (const id of ARENA_IDS) curve.byId[id].push(cum[id] / evaluated); }
  }
  return {
    dist, evaluated, curve, total: nums.length, warm,
    from: chrono[warm]?.date, to: chrono[chrono.length - 1]?.date,
    champion: finishChampionAcc(champAcc),
    championNoKill: finishChampionAcc(champNkAcc),
    championSignal: finishChampionAcc(champSigAcc),
    top3Consensus: finishChampionAcc(top3Acc),
    top3ConsensusSignal: finishChampionAcc(top3SigAcc),
    keepWheel: finishWheelAcc(wheelAcc),
    focus: finishFocusAcc(focusAcc),
    voteTiers: finishVoteTierAcc(voteAcc),
    killStats: {
      prev: finishKillAcc(killAcc.prev),
      zero: finishKillAcc(killAcc.zero),
      kmOverlap: finishKillAcc(killAcc.kmOverlap),
      trendOverlap: finishKillAcc(killAcc.trendOverlap),
      all: finishKillAcc(killAcc.all),
    },
    keepStats: finishKeepStatsAcc(keepAcc),
  };
}

// ---------- 前向（即時）追蹤 ----------
export function validPicks(p) { return !!p && BASE_IDS.every(id => validNumbers4(p[id])); }
/** 這筆紀錄「你的策略」是否有效：8 組都合法，且（補上的話）補上時間也早於當期 20:30 */
export function origCounts(e) {
  if (!e?.picks || !ORIG_IDS.every(id => validNumbers4(e.picks[id]))) return false;
  const at = e.origLockedAt ?? e.lockedAt;
  return !isNaN(Date.parse(at)) && new Date(at) < cutoffInstant(e.drawDate);
}
/** 這筆紀錄「衍生策略」是否有效：2 組都是合法 4 碼 */
export function extraCounts(e) {
  return !!e?.picks && EXTRA_IDS.every(id => validNumbers4(e.picks[id]));
}
/** 這筆紀錄「刪去法」是否全部齊全 */
export function killCounts(e) {
  return !!e?.picks && KILL_IDS.every(id => validNumbers4(e.picks[id]));
}
/** 這筆紀錄會計分的策略 id */
export function countedIds(e) {
  if (!entryCounts(e)) return [];
  const ids = origCounts(e) ? [...BASE_IDS, ...ORIG_IDS] : [...BASE_IDS];
  if (extraCounts(e)) ids.push(...EXTRA_IDS);
  for (const id of KILL_IDS) if (validNumbers4(e.picks?.[id])) ids.push(id);
  return ids;
}
/** 舊紀錄補上兩個衍生策略：不改原本選號、鎖定時間與指紋。票數用該筆已鎖定的原本 12 策略。 */
export async function appendExtra(entry, chrono) {
  if (!entry?.picks || extraCounts(entry) || !BASE_IDS.every(id => validNumbers4(entry.picks[id]))) return false;
  const past = (chrono || []).filter(d => d.date < entry.drawDate);
  Object.assign(entry.picks, pickExtra(past.map(d => d.numbers), entry.picks));
  return extraCounts(entry);
}
/** 尚未開獎的鎖定紀錄補上缺漏的刪去法策略：不改原本選號、鎖定時間與指紋。已開獎的舊日期不回補。 */
export async function appendKill(entry, chrono, kmByIssue = {}, now = new Date()) {
  if (!entry?.picks || killCounts(entry) || !BASE_IDS.every(id => validNumbers4(entry.picks[id]))) return false;
  if (!(now < cutoffInstant(entry.drawDate))) return false;
  const past = (chrono || []).filter(d => d.date < entry.drawDate);
  const ctx = killPickCtx(entry.drawDate, chrono, kmByIssue);
  const kp = pickKillAll(past.map(d => d.numbers), entry.drawDate, entry.picks, ctx.kmPicks);
  let changed = false;
  for (const id of KILL_IDS) {
    if (!validNumbers4(entry.picks[id])) { entry.picks[id] = kp[id]; changed = true; }
  }
  return changed;
}
/** 舊紀錄（只有 12 個策略）在開獎日 20:30 前補上「你的策略」：不改動原本的選號與指紋，另存補上時間與指紋。 */
export async function appendOriginal(entry, chrono, now = new Date()) {
  if (!entryCounts(entry) || ORIG_IDS.some(id => entry.picks[id]) || !(now < cutoffInstant(entry.drawDate))) return false;
  const past = chrono.filter(d => d.date < entry.drawDate);
  const op = pickOriginal(past.map(d => d.numbers), entry.drawDate);
  const at = now.toISOString();
  Object.assign(entry.picks, op);
  entry.origLockedAt = at; entry.origHistCount = past.length;
  entry.origFp = await fingerprintIds(entry.drawDate, at, op, ORIG_IDS);
  return true;
}
export function validNumbers4(a) { return Array.isArray(a) && a.length === 4 && new Set(a).size === 4 && a.every(n => Number.isInteger(n) && n >= 1 && n <= 39); }
/** 為 date 這一期建立紀錄：用 date 以前的開獎資料。 */
export async function makeEntry(date, chrono, now = new Date(), kmByIssue = {}) {
  const past = chrono.filter(d => d.date < date);
  const picks = pickAll(past.map(d => d.numbers), date, killPickCtx(date, chrono, kmByIssue));
  const lockedAt = now.toISOString();
  return { drawDate: date, lockedAt, histLast: past.length ? past[past.length - 1].date : null, histCount: past.length, picks, fp: await entryFingerprint(date, lockedAt, picks) };
}
export async function entryFingerprint(date, lockedAt, picks) {
  // 只串接紀錄中有的策略（舊 12 策略紀錄的指紋計算方式不變）
  return fingerprintIds(date, lockedAt, picks, ARENA_IDS.filter(id => picks[id]));
}
async function fingerprintIds(date, lockedAt, picks, ids) {
  const text = `${date}|${lockedAt}|` + ids.map(id => `${id}:${picks[id].join(',')}`).join(';');
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  }
  let h = 5381; for (const c of text) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0;
  return h.toString(16).padStart(8, '0');
}
/** 只有在開獎日台灣時間 20:30 以前鎖定的紀錄才算前向測試。 */
export function entryCounts(entry) {
  return validPicks(entry.picks) && !isNaN(Date.parse(entry.lockedAt)) && new Date(entry.lockedAt) < cutoffInstant(entry.drawDate);
}
/** 結算：回傳 {dist, settled:[{date, draw, hits:{id:n}}]}（僅計入有效、已開獎者） */
export function settleEntries(entries, drawMap) {
  const dist = Object.fromEntries(ARENA_IDS.map(id => [id, [0, 0, 0, 0, 0]]));
  const settled = [];
  for (const e of entries) {
    if (!entryCounts(e)) continue;
    const draw = drawMap.get(e.drawDate);
    if (!draw) continue;
    const h = {};
    for (const id of countedIds(e)) { h[id] = hits(e.picks[id], draw.numbers); dist[id][h[id]]++; }
    settled.push({ date: e.drawDate, draw, hits: h, picks: e.picks, fp: e.fp });
  }
  settled.sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const id of ORIG_IDS) if (!dist[id].some(Boolean)) delete dist[id]; // 還沒有已開獎紀錄的「你的策略」不列入檢定
  for (const id of EXTRA_IDS) if (!dist[id].some(Boolean)) delete dist[id];
  for (const id of KILL_IDS) if (!dist[id].some(Boolean)) delete dist[id];
  return { dist, settled };
}

// ---------- 近 7 期冠軍 ----------
export const CHAMP_DAYS = 7;
/** 兩兩組合（二合）：4 碼 → 6 組，由小到大 */
export function pairCombos(nums = []) {
  const a = [...nums].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) out.push([a[i], a[j]]);
  return out;
}
export const fmtCombo = c => c.map(n => String(n).padStart(2, '0')).join('-');
/**
 * 近 N 期冠軍：只看「伺服器鎖定、已開獎」的最近 N 天，每個策略加總命中顆數；
 * 同分比 ≥2 顆的天數（二合天數），再同分比全部紀錄的總命中顆數；仍同分就全部列出。
 * 回傳 { ids:[冠軍 id...], rows:[{id,total,pairDays,allTotal}...由高到低], dates:[...] }；沒有資料回 null。
 */
export function weekChampion(entries, drawMap, days = CHAMP_DAYS) {
  const done = (entries || []).filter(e => e && entryCounts(e) && drawMap.get(e.drawDate))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const recent = done.slice(-days);
  if (!recent.length) return null;
  const ids = CORE_IDS.filter(id => recent.every(e => countedIds(e).includes(id)));
  if (!ids.length) return null;
  const rows = ids.map(id => {
    let total = 0, pairDays = 0, allTotal = 0;
    for (const e of done) {
      if (!countedIds(e).includes(id)) continue;
      const h = hits(e.picks[id], drawMap.get(e.drawDate).numbers);
      allTotal += h;
      if (recent.includes(e)) { total += h; if (h >= 2) pairDays++; }
    }
    return { id, total, pairDays, allTotal };
  }).sort((a, b) => (b.total - a.total) || (b.pairDays - a.pairDays) || (b.allTotal - a.allTotal) || (ARENA_IDS.indexOf(a.id) - ARENA_IDS.indexOf(b.id)));
  const top = rows[0];
  const champs = rows.filter(r => r.total === top.total && r.pairDays === top.pairDays && r.allTotal === top.allTotal).map(r => r.id);
  return { ids: champs, rows, dates: recent.map(e => e.drawDate) };
}

const LEHE_DEFAULT = { price: 25, prizes: { 2: 1125, 3: 11250, 4: 212500 } };

function rankChampionInfo(ids, recentHits, allTotalById) {
  const rows = ids.map(id => {
    let total = 0, pairDays = 0;
    for (const h of recentHits) {
      const k = h[id] || 0;
      total += k;
      if (k >= 2) pairDays++;
    }
    return { id, total, pairDays, allTotal: allTotalById[id] || 0 };
  }).sort((a, b) => (b.total - a.total) || (b.pairDays - a.pairDays) || (b.allTotal - a.allTotal) || (ARENA_IDS.indexOf(a.id) - ARENA_IDS.indexOf(b.id)));
  const top = rows[0];
  return {
    ids: rows.filter(r => r.total === top.total && r.pairDays === top.pairDays && r.allTotal === top.allTotal).map(r => r.id),
    topIds: rows.slice(0, 5).map(r => r.id),
  };
}
/** 今日出手訊號：只要有至少 1 顆「保牌扣殺牌」（沒撞到殺牌的藍底保牌）即為建議出手日。 */
export function keepSignalOf(picks, killAll = []) {
  const killSet = new Set(killAll || []);
  const cleanKeep = keepPicks(picks).filter(n => !killSet.has(n));
  return { active: cleanKeep.length > 0, cleanKeep };
}
/**
 * 冠軍避殺牌（優先補保牌）：把冠軍策略撞到殺牌的號碼換掉，先從「保牌扣殺牌」補位，
 * 不夠再補「近 N 期前 5 強策略」非殺牌最高票（同票比全擂台票數、再比小號）。
 */
export function championNoKillPicks(picks, champId, topIds, killAll = []) {
  const orig = picks?.[champId];
  if (!validNumbers4(orig)) return null;
  const killSet = new Set(killAll || []);
  const kept = orig.filter(n => !killSet.has(n));
  const removed = orig.filter(n => killSet.has(n));
  if (kept.length === PICK_N) return { picks: sortNum(kept), removed: [], added: [] };
  const topVotes = new Array(40).fill(0);
  for (const id of topIds || []) {
    const nums = picks?.[id];
    if (!Array.isArray(nums)) continue;
    for (const n of new Set(nums)) {
      const k = +n;
      if (Number.isInteger(k) && k >= 1 && k <= 39) topVotes[k]++;
    }
  }
  const allCounts = pickCounts(picks || {});
  const rank = list => list.slice().sort((a, b) => (topVotes[b] - topVotes[a]) || ((allCounts[b] || 0) - (allCounts[a] || 0)) || (a - b));
  const need = PICK_N - kept.length;
  const cleanKeep = keepSignalOf(picks, killAll).cleanKeep.filter(n => !kept.includes(n));
  const added = rank(cleanKeep).slice(0, need);
  if (added.length < need) {
    const cands = rank(ALL.filter(n => !killSet.has(n) && !kept.includes(n) && !added.includes(n)));
    added.push(...cands.slice(0, need - added.length));
  }
  if (added.length < need) {
    const fallback = rank(ALL.filter(n => !kept.includes(n) && !added.includes(n)));
    added.push(...fallback.slice(0, need - added.length));
  }
  return { picks: sortNum([...kept, ...added]), removed: sortNum(removed), added: sortNum(added) };
}
function coocCountsFor(anchors, pastDraws, window = 300) {
  const cnt = new Array(40).fill(0);
  const list = Array.isArray(anchors) ? anchors : [anchors];
  if (!list.length || !Array.isArray(pastDraws) || !pastDraws.length) return cnt;
  const start = window > 0 ? Math.max(0, pastDraws.length - window) : 0;
  for (let i = start; i < pastDraws.length; i++) {
    const nums = Array.isArray(pastDraws[i]) ? pastDraws[i] : pastDraws[i]?.numbers;
    if (!Array.isArray(nums)) continue;
    let has = 0;
    for (const a of list) if (nums.includes(a)) has++;
    if (!has) continue;
    for (const x of nums) if (x >= 1 && x <= 39) cnt[x] += has;
  }
  return cnt;
}
/**
 * 近 N 期前 3 強共識＋保牌＋避殺牌：先留保牌扣殺牌；
 * 若有保牌扣殺牌且提供過去開獎 pastDraws，剩下空位採「前 3 強投票＋近 300 期共現」混合分數補滿 4 碼；
 * 否則依前 3 強非殺牌得票最高補滿 4 碼。
 */
export function top3ConsensusPicks(picks, top3Ids, killAll = [], pastDraws = null, { coocWindow = 300 } = {}) {
  const killSet = new Set(killAll || []);
  const topVotes = new Array(40).fill(0);
  for (const id of top3Ids || []) {
    const nums = picks?.[id];
    if (!Array.isArray(nums)) continue;
    for (const n of new Set(nums)) {
      const k = +n;
      if (Number.isInteger(k) && k >= 1 && k <= 39) topVotes[k]++;
    }
  }
  const allCounts = pickCounts(picks || {});
  const rank = list => list.slice().sort((a, b) => (topVotes[b] - topVotes[a]) || ((allCounts[b] || 0) - (allCounts[a] || 0)) || (a - b));
  const cleanKeep = rank(keepSignalOf(picks, killAll).cleanKeep);
  const chosen = cleanKeep.slice(0, PICK_N);
  const useHybrid = chosen.length > 0 && chosen.length < PICK_N && Array.isArray(pastDraws) && pastDraws.length > 0;
  let fillRank = rank;
  if (useHybrid) {
    const cooc = coocCountsFor(chosen, pastDraws, coocWindow);
    let maxC = 1;
    for (let x = 1; x <= 39; x++) if (cooc[x] > maxC) maxC = cooc[x];
    const topDenom = Math.max(1, (top3Ids || []).length);
    fillRank = list => list.slice().sort((a, b) => ((topVotes[b] / topDenom + cooc[b] / maxC) - (topVotes[a] / topDenom + cooc[a] / maxC)) || (a - b));
  }
  if (chosen.length < PICK_N) {
    const pool = fillRank(ALL.filter(n => !killSet.has(n) && !chosen.includes(n)));
    chosen.push(...pool.slice(0, PICK_N - chosen.length));
  }
  if (chosen.length < PICK_N) {
    const fallback = fillRank(ALL.filter(n => !chosen.includes(n)));
    chosen.push(...fallback.slice(0, PICK_N - chosen.length));
  }
  return sortNum(chosen);
}
export const WHEEL_DRAG_N = 3;
/**
 * 保牌一膽拖三（二合 3 注，NT$75）：取最強（最深色）的 1 顆「保牌扣殺牌」當膽，
 * 有提供歷史開獎 pastDraws 時，拖近 300 期最常與膽碼一起開出的非殺牌前 3 碼；
 * 沒有 pastDraws 時退回近 N 期前 5 強非殺牌得票最高的前 3 碼。沒有保牌扣殺牌時回傳 null。
 */
export function keepAnchorWheelPicks(picks, top5Ids, killAll = [], keepShades = null, pastDraws = null, { coocWindow = 300, dragCount = WHEEL_DRAG_N } = {}) {
  const cleanKeep = keepSignalOf(picks, killAll).cleanKeep;
  if (!cleanKeep.length) return null;
  const killSet = new Set(killAll || []);
  const topVotes = new Array(40).fill(0);
  for (const id of top5Ids || []) {
    const nums = picks?.[id];
    if (!Array.isArray(nums)) continue;
    for (const n of new Set(nums)) {
      const k = +n;
      if (Number.isInteger(k) && k >= 1 && k <= 39) topVotes[k]++;
    }
  }
  const allCounts = pickCounts(picks || {});
  const shadeOf = n => +(keepShades?.[n] || 0);
  const anchor = cleanKeep.slice().sort((a, b) => (shadeOf(b) - shadeOf(a)) || (topVotes[b] - topVotes[a]) || ((allCounts[b] || 0) - (allCounts[a] || 0)) || (a - b))[0];
  const useCooc = Array.isArray(pastDraws) && pastDraws.length > 0;
  const cooc = useCooc ? coocCountsFor(anchor, pastDraws, coocWindow) : null;
  const rank = useCooc
    ? list => list.slice().sort((a, b) => (cooc[b] - cooc[a]) || (a - b))
    : list => list.slice().sort((a, b) => (topVotes[b] - topVotes[a]) || ((allCounts[b] || 0) - (allCounts[a] || 0)) || (a - b));
  const dragPool = rank(ALL.filter(n => !killSet.has(n) && n !== anchor));
  const drag = dragPool.slice(0, dragCount);
  if (drag.length < dragCount) {
    const fb = rank(ALL.filter(n => n !== anchor && !drag.includes(n)));
    drag.push(...fb.slice(0, dragCount - drag.length));
  }
  const sortedDrag = sortNum(drag);
  return { anchor, drag: sortedDrag, pairs: sortedDrag.map(d => sortNum([anchor, d])) };
}
function addPick4Day(acc, pick4, drawNums) {
  if (!validNumbers4(pick4)) return null;
  const drawn = new Set(drawNums);
  const hitNumbers = pick4.filter(n => drawn.has(n));
  const h = hitNumbers.length;
  const pairHits = C(h, 2), tripHits = C(h, 3), quadHits = C(h, 4);
  acc.days++;
  acc.sets++;
  acc.totalHits += h;
  acc.dist[h]++;
  acc.pairHits += pairHits;
  acc.tripHits += tripHits;
  acc.quadHits += quadHits;
  return { hits: h, hitNumbers, pairHits, tripHits, quadHits };
}
function emptyWheelAcc() {
  return { days: 0, pairs: 0, anchorHits: 0, pairHits: 0, hitDays: 0 };
}
function addWheelDay(acc, wheel, drawNums) {
  if (!wheel) return null;
  const drawn = new Set(drawNums);
  const anchorHit = drawn.has(wheel.anchor);
  const hitDrags = wheel.drag.filter(n => drawn.has(n));
  const pairHits = anchorHit ? hitDrags.length : 0;
  acc.days++;
  acc.pairs += wheel.pairs.length;
  if (anchorHit) acc.anchorHits++;
  acc.pairHits += pairHits;
  if (pairHits > 0) acc.hitDays++;
  return { anchorHit, hitDrags, pairHits };
}
function finishWheelAcc(acc, settings = LEHE_DEFAULT) {
  const price = settings?.price ?? LEHE_DEFAULT.price;
  const prizes = settings?.prizes ?? LEHE_DEFAULT.prizes;
  const cost = acc.pairs * price;
  const win = acc.pairHits * (prizes[2] || 0);
  return {
    days: acc.days,
    pairs: acc.pairs,
    anchorHits: acc.anchorHits,
    pairHits: acc.pairHits,
    hitDays: acc.hitDays,
    cost,
    win,
    net: win - cost,
  };
}
function emptyChampionAcc() {
  return { days: 0, sets: 0, totalHits: 0, dist: [0, 0, 0, 0, 0], pairHits: 0, tripHits: 0, quadHits: 0 };
}
function addChampionDay(acc, champIds, picks, drawNums) {
  const drawn = new Set(drawNums);
  const items = [];
  for (const id of champIds || []) {
    const p = picks?.[id];
    if (!validNumbers4(p)) continue;
    const hitNumbers = p.filter(n => drawn.has(n));
    const h = hitNumbers.length;
    const pairHits = C(h, 2), tripHits = C(h, 3), quadHits = C(h, 4);
    acc.sets++;
    acc.totalHits += h;
    acc.dist[h]++;
    acc.pairHits += pairHits;
    acc.tripHits += tripHits;
    acc.quadHits += quadHits;
    items.push({ id, picks: p, hits: h, hitNumbers, pairHits, tripHits, quadHits });
  }
  if (items.length) acc.days++;
  return items;
}
function addChampionNoKillDay(acc, champIds, topIds, picks, killAll, drawNums) {
  const drawn = new Set(drawNums);
  const items = [];
  for (const id of champIds || []) {
    const nk = championNoKillPicks(picks, id, topIds, killAll);
    if (!nk) continue;
    const hitNumbers = nk.picks.filter(n => drawn.has(n));
    const h = hitNumbers.length;
    const pairHits = C(h, 2), tripHits = C(h, 3), quadHits = C(h, 4);
    acc.sets++;
    acc.totalHits += h;
    acc.dist[h]++;
    acc.pairHits += pairHits;
    acc.tripHits += tripHits;
    acc.quadHits += quadHits;
    items.push({ id, picks: nk.picks, removed: nk.removed, added: nk.added, hits: h, hitNumbers, pairHits, tripHits, quadHits });
  }
  if (items.length) acc.days++;
  return items;
}
function finishChampionAcc(acc, settings = LEHE_DEFAULT) {
  const price = settings?.price ?? LEHE_DEFAULT.price;
  const prizes = settings?.prizes ?? LEHE_DEFAULT.prizes;
  const ge2 = acc.dist[2] + acc.dist[3] + acc.dist[4];
  const pairCost = acc.sets * 6 * price;
  const pairWin = acc.pairHits * (prizes[2] || 0);
  return {
    days: acc.days,
    sets: acc.sets,
    totalHits: acc.totalHits,
    mean: acc.sets ? acc.totalHits / acc.sets : 0,
    dist: acc.dist.slice(),
    ge2,
    pairHits: acc.pairHits,
    tripHits: acc.tripHits,
    quadHits: acc.quadHits,
    pairCost,
    pairWin,
    pairNet: pairWin - pairCost,
  };
}
function emptyFocusAcc() {
  return { days: 0, totalHits: 0, dist: [0, 0, 0, 0], pairDays: 0, pairHits: 0, tripDays: 0, tripHits: 0 };
}
function addFocusDay(acc, f) {
  if (!f || !f.top?.length) return false;
  acc.days++;
  acc.totalHits += f.hits;
  acc.dist[Math.min(3, Math.max(0, f.hits))]++;
  if (f.pair.length === 2) { acc.pairDays++; if (f.pairHit) acc.pairHits++; }
  if (f.trip.length === 3) { acc.tripDays++; if (f.tripHit) acc.tripHits++; }
  return true;
}
function finishFocusAcc(acc, settings = LEHE_DEFAULT) {
  const price = settings?.price ?? LEHE_DEFAULT.price;
  const prizes = settings?.prizes ?? LEHE_DEFAULT.prizes;
  const pairCost = acc.pairDays * price;
  const pairWin = acc.pairHits * (prizes[2] || 0);
  const tripCost = acc.tripDays * price;
  const tripWin = acc.tripHits * (prizes[3] || 0);
  const totalCost = pairCost + tripCost;
  const totalWin = pairWin + tripWin;
  return {
    days: acc.days,
    totalHits: acc.totalHits,
    mean: acc.days ? acc.totalHits / acc.days : 0,
    dist: acc.dist.slice(),
    pairDays: acc.pairDays,
    pairHits: acc.pairHits,
    tripDays: acc.tripDays,
    tripHits: acc.tripHits,
    pairCost,
    pairWin,
    pairNet: pairWin - pairCost,
    tripCost,
    tripWin,
    tripNet: tripWin - tripCost,
    totalCost,
    totalWin,
    totalNet: totalWin - totalCost,
  };
}

/**
 * 追蹤「近 N 期冠軍」的實戰戰績：每一期只用該日以前的已開獎紀錄選出近 N 期冠軍，再用冠軍當期 4 碼對獎。
 * 需累積滿 N 期暖身後才開始統計。回傳統計摘要與由新到舊的每期明細 rows。
 */
export function championHistory(entries, drawMap, { days = CHAMP_DAYS, settings = LEHE_DEFAULT } = {}) {
  const done = (entries || []).filter(e => e && entryCounts(e) && drawMap.get(e.drawDate))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const acc = emptyChampionAcc();
  const rows = [];
  for (let i = 0; i < done.length; i++) {
    const ch = weekChampion(done.slice(0, i), drawMap, days);
    if (!ch || ch.dates.length < days) continue;
    const e = done[i];
    const draw = drawMap.get(e.drawDate);
    const items = addChampionDay(acc, ch.ids, e.picks, draw.numbers);
    if (items.length) {
      rows.push({
        date: e.drawDate,
        issue: String(draw.issue || ''),
        draw: draw.numbers,
        picks: e.picks,
        items,
      });
    }
  }
  rows.reverse();
  return { ...finishChampionAcc(acc, settings), windowDays: days, totalSettled: done.length, rows };
}

/**
 * 追蹤「冠軍避殺牌」的實戰戰績：把近 N 期冠軍撞到當期合併殺牌的號碼換掉，先補保牌再補前 5 強非殺牌高票。
 * 同時另算只在「建議出手日（有保牌扣殺牌）」出手的戰績放在 .signal。
 */
export function championNoKillHistory(entries, drawMap, kmByIssue = {}, { days = CHAMP_DAYS, settings = LEHE_DEFAULT } = {}) {
  const done = (entries || []).filter(e => e && entryCounts(e) && drawMap.get(e.drawDate))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const acc = emptyChampionAcc();
  const sigAcc = emptyChampionAcc();
  const rows = [];
  for (let i = 0; i < done.length; i++) {
    const ch = weekChampion(done.slice(0, i), drawMap, days);
    if (!ch || ch.dates.length < days) continue;
    const e = done[i];
    const draw = drawMap.get(e.drawDate);
    const prev = prevDrawBefore(e.drawDate, drawMap);
    const issue = draw.issue || issueOnDate(e.drawDate, drawMap);
    const km = kmPicksOf(issue, kmByIssue);
    const killAll = killPicks(e.picks, prev?.numbers || [], km).all;
    const topIds = ch.rows.slice(0, 5).map(r => r.id);
    const sig = keepSignalOf(e.picks, killAll);
    const items = addChampionNoKillDay(acc, ch.ids, topIds, e.picks, killAll, draw.numbers);
    if (sig.active) addChampionNoKillDay(sigAcc, ch.ids, topIds, e.picks, killAll, draw.numbers);
    if (items.length) {
      rows.push({
        date: e.drawDate,
        issue: String(draw.issue || ''),
        draw: draw.numbers,
        picks: e.picks,
        signal: sig.active,
        cleanKeep: sig.cleanKeep,
        items,
      });
    }
  }
  rows.reverse();
  return {
    ...finishChampionAcc(acc, settings),
    signal: finishChampionAcc(sigAcc, settings),
    windowDays: days,
    totalSettled: done.length,
    rows,
  };
}

/**
 * 追蹤「近 N 期前 3 強共識＋保牌＋避殺牌」的實戰戰績。
 */
export function top3ConsensusHistory(entries, drawMap, kmByIssue = {}, { days = CHAMP_DAYS, settings = LEHE_DEFAULT, coocWindow = 300 } = {}) {
  const done = (entries || []).filter(e => e && entryCounts(e) && drawMap.get(e.drawDate))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const allDraws = [...drawMap.values()].filter(d => d?.date && Array.isArray(d.numbers))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const acc = emptyChampionAcc();
  const sigAcc = emptyChampionAcc();
  const rows = [];
  for (let i = 0; i < done.length; i++) {
    const ch = weekChampion(done.slice(0, i), drawMap, days);
    if (!ch || ch.dates.length < days) continue;
    const e = done[i];
    const draw = drawMap.get(e.drawDate);
    const prev = prevDrawBefore(e.drawDate, drawMap);
    const issue = draw.issue || issueOnDate(e.drawDate, drawMap);
    const km = kmPicksOf(issue, kmByIssue);
    const killAll = killPicks(e.picks, prev?.numbers || [], km).all;
    const top3Ids = ch.rows.slice(0, 3).map(r => r.id);
    const pastDraws = allDraws.filter(d => d.date < e.drawDate);
    const pick4 = top3ConsensusPicks(e.picks, top3Ids, killAll, pastDraws, { coocWindow });
    const sig = keepSignalOf(e.picks, killAll);
    const res = addPick4Day(acc, pick4, draw.numbers);
    if (sig.active) addPick4Day(sigAcc, pick4, draw.numbers);
    if (res) {
      rows.push({
        date: e.drawDate,
        issue: String(draw.issue || ''),
        draw: draw.numbers,
        picks: e.picks,
        top3Ids,
        pick4,
        signal: sig.active,
        ...res,
      });
    }
  }
  rows.reverse();
  return {
    ...finishChampionAcc(acc, settings),
    signal: finishChampionAcc(sigAcc, settings),
    windowDays: days,
    totalSettled: done.length,
    rows,
  };
}

/**
 * 追蹤「保牌一膽拖四」（二合 4 注，NT$100）的實戰戰績：只在有「保牌扣殺牌」的日子出手。
 */
export function keepAnchorWheelHistory(entries, drawMap, kmByIssue = {}, { days = CHAMP_DAYS, settings = LEHE_DEFAULT, coocWindow = 300 } = {}) {
  const done = (entries || []).filter(e => e && entryCounts(e) && drawMap.get(e.drawDate))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const allDraws = [...drawMap.values()].filter(d => d?.date && Array.isArray(d.numbers))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const acc = emptyWheelAcc();
  const rows = [];
  for (let i = 0; i < done.length; i++) {
    const ch = weekChampion(done.slice(0, i), drawMap, days);
    if (!ch || ch.dates.length < days) continue;
    const e = done[i];
    const draw = drawMap.get(e.drawDate);
    const prev = prevDrawBefore(e.drawDate, drawMap);
    const issue = draw.issue || issueOnDate(e.drawDate, drawMap);
    const km = kmPicksOf(issue, kmByIssue);
    const killAll = killPicks(e.picks, prev?.numbers || [], km).all;
    const top5Ids = ch.rows.slice(0, 5).map(r => r.id);
    const shades = keepShadesOf(e.picks, keepPartnerRates(e.drawDate, done.slice(0, i), drawMap));
    const pastDraws = allDraws.filter(d => d.date < e.drawDate);
    const wheel = keepAnchorWheelPicks(e.picks, top5Ids, killAll, shades, pastDraws, { coocWindow });
    if (!wheel) continue;
    const res = addWheelDay(acc, wheel, draw.numbers);
    if (res) {
      rows.push({
        date: e.drawDate,
        issue: String(draw.issue || ''),
        draw: draw.numbers,
        picks: e.picks,
        ...wheel,
        ...res,
      });
    }
  }
  rows.reverse();
  return { ...finishWheelAcc(acc, settings), windowDays: days, totalSettled: done.length, rows };
}

/**
 * 追蹤「今日重點」（得票最高前 3 碼，組二合／三合）的實戰戰績。
 * 回傳統計摘要與由新到舊的每期明細 rows。
 */
export function focusHistory(entries, drawMap, { settings = LEHE_DEFAULT } = {}) {
  const done = (entries || []).filter(e => e && entryCounts(e) && drawMap.get(e.drawDate))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const acc = emptyFocusAcc();
  const rows = [];
  for (const e of done) {
    const draw = drawMap.get(e.drawDate);
    const f = focusCard(e.picks, draw.numbers);
    if (!addFocusDay(acc, f)) continue;
    rows.push({
      date: e.drawDate,
      issue: String(draw.issue || ''),
      draw: draw.numbers,
      top: f.top,
      pair: f.pair,
      trip: f.trip,
      hits: f.hits,
      pairHit: !!f.pairHit,
      tripHit: !!f.tripHit,
    });
  }
  rows.reverse();
  return { ...finishFocusAcc(acc, settings), rows };
}

/** 某個開獎日的下一個開獎日（週日不開獎）。 */
export function followingDrawDate(dateStr) {
  let d = addDays(dateStr, 1);
  while (!isDrawDay(d)) d = addDays(d, 1);
  return d;
}

/**
 * 每個策略已開獎紀錄的命中整理。
 * settled 來自 settleEntries；某策略那天沒有選號就不算那天。
 */
export function hitSummary(settled, ids = ARENA_IDS) {
  const out = Object.fromEntries(ids.map(id => [id, { n: 0, total: 0, d0: 0, d1: 0, d2: 0, d3: 0, ge2: 0 }]));
  for (const st of settled || []) {
    for (const id of ids) {
      const h = st.hits?.[id];
      if (h === undefined) continue;
      const o = out[id];
      o.n++; o.total += h;
      if (h <= 0) o.d0++;
      else if (h === 1) o.d1++;
      else if (h === 2) o.d2++;
      else o.d3++;
      if (h >= 2) o.ge2++;
    }
  }
  return out;
}

// ---------- 殺牌（比較不會開的號碼） ----------
const uniqSort = nums => [...new Set((nums || []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 39))].sort((a, b) => a - b);
const drawList = drawMap => (drawMap instanceof Map ? [...drawMap.values()] : Object.values(drawMap || {}));

/** 某個開獎日之前最近一次已開獎。 */
export function prevDrawBefore(date, drawMap) {
  let best = null;
  for (const d of drawList(drawMap)) {
    if (!d?.date || d.date >= date) continue;
    if (!best || d.date > best.date) best = d;
  }
  return best;
}

/** 開獎日對應期號：已開獎用資料裡的期號；還沒開獎就從最近一期往後數開獎日。 */
export function issueOnDate(date, drawMap) {
  const hit = drawMap instanceof Map ? drawMap.get(date) : drawMap?.[date];
  if (hit?.issue) return String(hit.issue);
  const prev = prevDrawBefore(date, drawMap);
  if (!prev?.issue) return '';
  const raw = String(prev.issue);
  let k = /^\d{9}$/.test(raw) ? +(raw.slice(0, 3) + raw.slice(-3)) : +raw.replace(/\D/g, '');
  if (!Number.isFinite(k)) return '';
  let cur = prev.date;
  while (cur < date) {
    cur = addDays(cur, 1);
    if (isDrawDay(cur)) k++;
  }
  return cur === date && isDrawDay(date) ? String(k) : '';
}

/** 期號對應的 KM 報號；沒有就回 null。 */
export function kmPicksOf(issue, kmByIssue) {
  if (!issue || !kmByIssue) return null;
  const p = kmByIssue[issue] || kmByIssue[String(issue)];
  const nums = uniqSort(p);
  return nums.length ? nums : null;
}

/** 殺牌撞號組合：兩策略都選到的號碼列入短期趨勢撞號。 */
export const KILL_PAIRS = [
  ['momentum', 'o_trend'],
  ['momentum', 'o_cooc'],
  ['o_trend', 'o_votes'],
];

/** 殺牌撞號：任一殺牌組合兩策略都選到的號碼。 */
export function trendOverlapOf(picks) {
  const out = new Set();
  for (const [a, b] of KILL_PAIRS) {
    const left = new Set(uniqSort(picks?.[a]));
    for (const n of uniqSort(picks?.[b])) if (left.has(n)) out.add(n);
  }
  return uniqSort([...out]);
}

/**
 * 某一期的殺牌號碼。
 * prev：上期開過的號碼；zero：擂台 0 票；kmOverlap：KM 報號且被 ≥3 個策略選到；
 * trendOverlap：短期趨勢撞號；all：合併去重。
 */
export function killPicks(picks, prevDraw, kmPicks) {
  const prev = uniqSort(Array.isArray(prevDraw) ? prevDraw : prevDraw?.numbers);
  const counts = pickCounts(picks || {});
  const zero = [];
  for (let n = 1; n <= 39; n++) if (!counts[n]) zero.push(n);
  const km = uniqSort(kmPicks);
  const kmReady = km.length > 0;
  const kmOverlap = kmReady ? km.filter(n => (counts[n] || 0) >= REPEAT_MIN) : [];
  const trendOverlap = trendOverlapOf(picks);
  return { prev, zero, kmOverlap, trendOverlap, all: uniqSort([...prev, ...zero, ...kmOverlap, ...trendOverlap]), kmReady };
}

/** 該日擂台選號的合併殺牌清單。沒有擂台選號時回空陣列，呼叫端略過撞號標記。 */
export function killAllOnDate(date, entries, drawMap, kmByIssue = {}) {
  const e = (entries || []).find(x => x && x.drawDate === date && x.picks && Object.keys(x.picks).length);
  if (!e) return [];
  const prev = prevDrawBefore(date, drawMap);
  const draw = drawMap instanceof Map ? drawMap.get(date) : drawMap?.[date];
  const issue = draw?.issue || issueOnDate(date, drawMap);
  const km = kmPicksOf(issue, kmByIssue);
  return killPicks(e.picks, prev?.numbers || [], km).all;
}

export const KEEP_PARTNERS = [
  { id: 'neighbor', name: '鄰號' },
  { id: 'balance', name: '區間均衡' },
  { id: 'o_cooc', name: '共現模型（原版）' },
  { id: 'dropprev', name: '扣上期擂台高票' },
];

/**
 * 某一期的保牌號碼：冷熱混合（原版）選到，且任一搭配策略也選到。
 */
export function keepPicks(picks) {
  const base = new Set(uniqSort(picks?.o_hotcold));
  const others = new Set(KEEP_PARTNERS.flatMap(p => uniqSort(picks?.[p.id])));
  return uniqSort([...base].filter(n => others.has(n)));
}

/** 該日擂台選號的保牌清單。沒有擂台選號時回空陣列。 */
export function keepAllOnDate(date, entries) {
  const e = (entries || []).find(x => x && x.drawDate === date && x.picks && Object.keys(x.picks).length);
  if (!e) return [];
  return keepPicks(e.picks);
}

/** 冷熱混合（原版）與某一個搭配策略都選到的號碼。 */
export function keepPartnerOverlap(picks, partnerId) {
  const base = new Set(uniqSort(picks?.o_hotcold));
  return uniqSort(picks?.[partnerId]).filter(n => base.has(n));
}

/**
 * 各搭配策略的保牌命中率。只算 beforeDate 之前、已鎖定且已開獎的紀錄；
 * beforeDate 空白時用全部已開獎紀錄。
 */
export function keepPartnerRates(beforeDate, entries, drawMap) {
  const acc = Object.fromEntries(KEEP_PARTNERS.map(p => [p.id, { n: 0, hit: 0 }]));
  const dm = drawMap instanceof Map ? drawMap : new Map(Object.entries(drawMap || {}));
  for (const e of entries || []) {
    if (!e?.picks || !entryCounts(e)) continue;
    if (beforeDate && !(e.drawDate < beforeDate)) continue;
    const draw = dm.get(e.drawDate);
    if (!draw?.numbers) continue;
    const drawn = new Set(draw.numbers);
    for (const p of KEEP_PARTNERS) {
      const ov = keepPartnerOverlap(e.picks, p.id);
      acc[p.id].n += ov.length;
      acc[p.id].hit += ov.filter(n => drawn.has(n)).length;
    }
  }
  const out = {};
  for (const p of KEEP_PARTNERS) {
    const { n, hit } = acc[p.id];
    out[p.id] = { n, hit, rate: n ? hit / n : null };
  }
  return out;
}

/** 依當天各搭配策略的命中率高低，排出 1～4 的藍色深淺（越高越深）。 */
export function keepPartnerShadeLevels(rates = {}) {
  const rows = KEEP_PARTNERS
    .map(p => ({ id: p.id, n: rates[p.id]?.n || 0, rate: rates[p.id]?.rate }))
    .filter(r => r.n > 0 && r.rate != null);
  const uniq = [...new Set(rows.map(r => r.rate))].sort((a, b) => a - b);
  const levelOf = rate => {
    if (!uniq.length) return 1;
    if (uniq.length === 1) return 2;
    const i = uniq.indexOf(rate);
    if (uniq.length === 2) return i === 0 ? 1 : 4;
    if (uniq.length === 3) return [1, 3, 4][i] || 1;
    return Math.min(4, i + 1);
  };
  return Object.fromEntries(KEEP_PARTNERS.map(p => [p.id, rows.some(r => r.id === p.id) ? levelOf(rates[p.id].rate) : 1]));
}

/** 每顆保牌的藍色深淺：取它當天撞到的搭配策略裡，命中率最高的那一階。 */
export function keepShadesOf(picks, rates) {
  const levels = keepPartnerShadeLevels(rates);
  const shades = {};
  for (const n of keepPicks(picks)) {
    let best = 1;
    for (const p of KEEP_PARTNERS) {
      if (!keepPartnerOverlap(picks, p.id).includes(n)) continue;
      best = Math.max(best, levels[p.id] || 1);
    }
    shades[n] = best;
  }
  return shades;
}

export function keepRateLegendText(rates = {}) {
  const pct = r => (r?.n ? `${Math.round(r.rate * 100)}%（${r.n}顆）` : '—');
  const bits = KEEP_PARTNERS.map((p, i) => `${i === 0 ? `跟${p.name}撞號` : p.name} ${pct(rates[p.id])}`);
  return `${bits.join('、')}，顏色越深命中率越高`;
}

/** 該日保牌深淺。沒有擂台選號時回空物件。 */
export function keepShadesOnDate(date, entries, drawMap) {
  const e = (entries || []).find(x => x && x.drawDate === date && x.picks && Object.keys(x.picks).length);
  if (!e) return {};
  return keepShadesOf(e.picks, keepPartnerRates(date, entries, drawMap));
}

function emptyKeepRuleAcc() { return { days: 0, total: 0, hit: 0, hitDays: 0 }; }
function addKeepRuleAcc(acc, nums, drawnSet) {
  const list = uniqSort(nums);
  if (!list.length) return;
  const h = list.filter(n => drawnSet.has(n)).length;
  acc.days++;
  acc.total += list.length;
  acc.hit += h;
  if (h > 0) acc.hitDays++;
}
function finishKeepRuleAcc(r) {
  return {
    days: r.days,
    total: r.total,
    hit: r.hit,
    avg: r.days ? r.total / r.days : 0,
    hitPct: r.total ? r.hit / r.total * 100 : null,
    hitDays: r.hitDays,
    hitDayPct: r.days ? r.hitDays / r.days * 100 : null,
  };
}
function emptyKeepStatsAcc() {
  return {
    ...Object.fromEntries(KEEP_PARTNERS.map(p => [p.id, emptyKeepRuleAcc()])),
    all: emptyKeepRuleAcc(),
    clean: emptyKeepRuleAcc(),
  };
}
function addKeepStatsDay(acc, picks, killAll, drawNums) {
  const drawn = new Set(uniqSort(drawNums));
  const killSet = new Set(killAll || []);
  for (const p of KEEP_PARTNERS) addKeepRuleAcc(acc[p.id], keepPartnerOverlap(picks, p.id), drawn);
  const all = keepPicks(picks);
  addKeepRuleAcc(acc.all, all, drawn);
  addKeepRuleAcc(acc.clean, all.filter(n => !killSet.has(n)), drawn);
}
function finishKeepStatsAcc(acc) {
  return {
    ...Object.fromEntries(KEEP_PARTNERS.map(p => [p.id, finishKeepRuleAcc(acc[p.id])])),
    all: finishKeepRuleAcc(acc.all),
    clean: finishKeepRuleAcc(acc.clean),
  };
}

/**
 * 伺服器鎖定且已開獎的擂台紀錄：各保牌搭配、合併保牌與保牌扣殺牌的出現期數、開出率與至少中 1 顆比例。
 */
export function keepStats(entries, drawMap, kmByIssue = {}) {
  const acc = emptyKeepStatsAcc();
  for (const e of entries || []) {
    if (!e || !entryCounts(e)) continue;
    const draw = drawMap instanceof Map ? drawMap.get(e.drawDate) : drawMap?.[e.drawDate];
    if (!draw?.numbers) continue;
    const prev = prevDrawBefore(e.drawDate, drawMap);
    const issue = draw.issue || issueOnDate(e.drawDate, drawMap);
    const km = kmPicksOf(issue, kmByIssue);
    const killAll = killPicks(e.picks, prev?.numbers || [], km).all;
    addKeepStatsDay(acc, e.picks, killAll, draw.numbers);
  }
  return finishKeepStatsAcc(acc);
}

/** 開獎後：殺中（沒開）與破功（開出來）的號碼。 */
export function killOutcome(nums, draw) {
  const list = uniqSort(nums);
  const drawn = new Set(uniqSort(draw));
  const broke = list.filter(n => drawn.has(n));
  const killed = list.filter(n => !drawn.has(n));
  return { killed, broke, clean: broke.length === 0, n: list.length };
}

/** 開獎後的白話結果。 */
export function killOutcomeText(nums, draw) {
  const o = killOutcome(nums, draw);
  if (!o.n) return '這期沒有殺牌號碼';
  if (o.clean) return `全殺中！這 ${o.n} 顆都沒開`;
  return `殺中 ${o.killed.length}/${o.n} 顆，漏開 ${o.broke.map(n => String(n).padStart(2, '0')).join('、')}`;
}

function emptyKillAcc() { return { n: 0, killed: 0, missed: 0, cleanN: 0 }; }
function finishKillAcc(r) {
  return {
    n: r.n,
    avg: r.n ? r.killed / r.n : 0,
    missPct: r.killed ? r.missed / r.killed * 100 : null,
    cleanN: r.cleanN,
    cleanPct: r.n ? r.cleanN / r.n * 100 : null,
  };
}
function addKillAcc(acc, nums, draw) {
  const o = killOutcome(nums, draw);
  acc.n++;
  acc.killed += o.n;
  acc.missed += o.killed.length;
  if (o.clean) acc.cleanN++;
}

/**
 * 伺服器鎖定且已開獎的擂台紀錄：各殺牌來源與合併殺牌的期數、平均顆數、沒開率、全殺中。
 * KM 撞號只統計該期已有 KM 報號的日子。
 */
export function killStats(entries, drawMap, kmByIssue = {}) {
  const acc = { prev: emptyKillAcc(), zero: emptyKillAcc(), kmOverlap: emptyKillAcc(), trendOverlap: emptyKillAcc(), all: emptyKillAcc() };
  for (const e of entries || []) {
    if (!e || !entryCounts(e)) continue;
    const draw = drawMap instanceof Map ? drawMap.get(e.drawDate) : drawMap?.[e.drawDate];
    if (!draw?.numbers) continue;
    const prev = prevDrawBefore(e.drawDate, drawMap);
    const issue = draw.issue || issueOnDate(e.drawDate, drawMap);
    const km = kmPicksOf(issue, kmByIssue);
    const k = killPicks(e.picks, prev?.numbers || [], km);
    if (prev) addKillAcc(acc.prev, k.prev, draw.numbers);
    addKillAcc(acc.zero, k.zero, draw.numbers);
    if (k.kmReady) addKillAcc(acc.kmOverlap, k.kmOverlap, draw.numbers);
    addKillAcc(acc.trendOverlap, k.trendOverlap, draw.numbers);
    addKillAcc(acc.all, k.all, draw.numbers);
  }
  return { prev: finishKillAcc(acc.prev), zero: finishKillAcc(acc.zero), kmOverlap: finishKillAcc(acc.kmOverlap), trendOverlap: finishKillAcc(acc.trendOverlap), all: finishKillAcc(acc.all) };
}

/**
 * 最近已開獎的殺牌紀錄（新到舊）。
 * 篩選與 killStats 相同：伺服器鎖定（entryCounts）且該日已有開獎。
 * 每筆：{ date, issue, draw, kill, outcomes }；kill 來自 killPicks，outcomes[k] 來自 killOutcome。
 */
export function killHistory(entries, drawMap, kmByIssue = {}, limit = 10) {
  const done = [];
  for (const e of entries || []) {
    if (!e || !entryCounts(e)) continue;
    const draw = drawMap instanceof Map ? drawMap.get(e.drawDate) : drawMap?.[e.drawDate];
    if (!draw?.numbers) continue;
    done.push({ e, draw });
  }
  done.sort((a, b) => (a.e.drawDate < b.e.drawDate ? 1 : a.e.drawDate > b.e.drawDate ? -1 : 0));
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 10;
  return done.slice(0, cap).map(({ e, draw }) => {
    const prev = prevDrawBefore(e.drawDate, drawMap);
    const issue = String(draw.issue || issueOnDate(e.drawDate, drawMap) || '');
    const km = kmPicksOf(issue, kmByIssue);
    const kill = killPicks(e.picks, prev?.numbers, km);
    const nums = draw.numbers;
    return {
      date: e.drawDate,
      issue,
      draw: nums,
      kill,
      keep: keepPicks(e.picks),
      keepRates: keepPartnerRates(e.drawDate, entries, drawMap),
      keepShades: keepShadesOf(e.picks, keepPartnerRates(e.drawDate, entries, drawMap)),
      outcomes: {
        prev: killOutcome(kill.prev, nums),
        zero: killOutcome(kill.zero, nums),
        kmOverlap: killOutcome(kill.kmOverlap, nums),
        trendOverlap: killOutcome(kill.trendOverlap, nums),
        all: killOutcome(kill.all, nums),
      },
    };
  });
}

/**
 * 這期剛好中 0 顆、剛好中 1 顆、或剛好中 2 顆之後，下一個開獎日又中 0、1、或 2 顆以上的次數。
 * 只算「下一個開獎日也有這策略的已開獎紀錄」；中間缺一天就不算。
 */
export function nextHitAfter(settled, ids = ARENA_IDS) {
  const empty = () => ({ n: 0, h0: 0, h1: 0, ge2: 0 });
  const out = Object.fromEntries(ids.map(id => [id, { after0: empty(), after1: empty(), after2: empty() }]));
  const chrono = [...(settled || [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  const byDate = new Map(chrono.map(st => [st.date, st]));
  for (const st of chrono) {
    const nxt = byDate.get(followingDrawDate(st.date));
    if (!nxt) continue;
    for (const id of ids) {
      const h0 = st.hits?.[id], h1 = nxt.hits?.[id];
      if (h0 === undefined || h1 === undefined) continue;
      const bucket = h0 === 0 ? out[id].after0 : h0 === 1 ? out[id].after1 : h0 === 2 ? out[id].after2 : null;
      if (!bucket) continue;
      bucket.n++;
      if (h1 <= 0) bucket.h0++;
      else if (h1 === 1) bucket.h1++;
      else bucket.ge2++;
    }
  }
  return out;
}

// ---------- 擂台票數分層（0票／1票／2票／3票／4票／5+票） ----------
const VOTE_MAX_TIER = 5;
function emptyVoteTierAcc() {
  return { days: 0, buckets: Array.from({ length: VOTE_MAX_TIER + 1 }, () => ({ total: 0, hit: 0 })) };
}
function addVoteTierDay(acc, picks, drawNums) {
  const counts = pickCounts(picks || {});
  const drawn = new Set(drawNums || []);
  acc.days++;
  for (let n = 1; n <= 39; n++) {
    const t = Math.min(VOTE_MAX_TIER, counts[n] || 0);
    acc.buckets[t].total++;
    if (drawn.has(n)) acc.buckets[t].hit++;
  }
}
function finishVoteTierAcc(acc) {
  const rows = acc.buckets.map((b, tier) => ({
    tier,
    label: tier === VOTE_MAX_TIER ? `${VOTE_MAX_TIER}+ 票` : `${tier} 票`,
    total: b.total,
    hit: b.hit,
    avg: acc.days ? b.total / acc.days : 0,
    hitPct: b.total ? b.hit / b.total * 100 : null,
    missPct: b.total ? (b.total - b.hit) / b.total * 100 : null,
  }));
  return { days: acc.days, rows };
}

/**
 * 伺服器鎖定且已開獎的擂台紀錄：各票數層級（0～5+票）的平均顆數、開出率與沒開率。
 */
export function voteTierStats(entries, drawMap) {
  const acc = emptyVoteTierAcc();
  for (const e of entries || []) {
    if (!e || !entryCounts(e)) continue;
    const draw = drawMap instanceof Map ? drawMap.get(e.drawDate) : drawMap?.[e.drawDate];
    if (!draw?.numbers) continue;
    addVoteTierDay(acc, e.picks, draw.numbers);
  }
  return finishVoteTierAcc(acc);
}

/**
 * 唯讀回推：用過去已鎖定、已開獎的伺服器紀錄，對 5 個刪去法策略做同樣規則的模擬對獎（不改寫任何紀錄）。
 */
export function killReplayStats(entries, drawMap, chrono, kmByIssue = {}) {
  const dist = Object.fromEntries(KILL_IDS.map(id => [id, [0, 0, 0, 0, 0]]));
  const done = (entries || []).filter(e => e && entryCounts(e) && (drawMap instanceof Map ? drawMap.get(e.drawDate) : drawMap?.[e.drawDate]))
    .sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
  const list = Array.isArray(chrono) ? chrono : [];
  for (const e of done) {
    const draw = drawMap instanceof Map ? drawMap.get(e.drawDate) : drawMap?.[e.drawDate];
    const past = list.filter(d => d.date < e.drawDate).map(d => d.numbers);
    const issue = draw.issue || issueOnDate(e.drawDate, drawMap);
    const km = kmPicksOf(issue, kmByIssue);
    const kp = pickKillAll(past, e.drawDate, e.picks, km);
    for (const id of KILL_IDS) {
      const nums = validNumbers4(e.picks?.[id]) ? e.picks[id] : kp[id];
      const h = hits(nums, draw.numbers);
      dist[id][h]++;
    }
  }
  const rows = KILL.map(s => {
    const d = dist[s.id];
    const n = d.reduce((a, b) => a + b, 0);
    const total = d.reduce((a, c, k) => a + c * k, 0);
    return {
      id: s.id,
      name: s.name,
      n,
      total,
      mean: n ? total / n : 0,
      dist: d,
      ge2: d[2] + d[3] + d[4],
      pairHits: d[2] * 1 + d[3] * 3 + d[4] * 6,
      tripHits: d[3] * 1 + d[4] * 4,
      quadHits: d[4],
    };
  }).sort((a, b) => (b.mean - a.mean) || (b.ge2 - a.ge2) || (KILL_IDS.indexOf(a.id) - KILL_IDS.indexOf(b.id)));
  return { days: done.length, dist, rows };
}

