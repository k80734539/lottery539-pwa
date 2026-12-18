// 三顆選號：選號頁新區塊，伺服器每天自動選 3 組、每組 3 顆（純隨機／冷熱混合／覆蓋最大化），預設沒買。
// 純邏輯（無 DOM），可在 Node 與瀏覽器執行。決定性種子：同一天、同一份歷史 → 永遠同一組。
import { mulberry32, cutoffInstant, fingerprint } from './logic.js';

export const THREE_PRICE = 25; // 39樂合彩 三合，每注 NT$25
export const THREE_PRIZE = 11250; // 三合（3 顆全中）獎金
export const THREE_STRATEGIES = { random: '純隨機', hotcold: '冷熱混合', coverage: '覆蓋最大化' };
const ORDER = ['hotcold', 'random', 'coverage']; // 與今日 5 顆自動選號的顯示順序一致
const ALL = Array.from({ length: 39 }, (_, i) => i + 1);
const sortNum = a => a.slice().sort((x, y) => x - y);
function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function seedFor(date, tag, histKey = '') {
  let h = 2166136261;
  for (const c of 'three|' + date + '|' + tag + '|' + histKey) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export const histKeyOf = past => past.length + ':' + (past.length ? past[past.length - 1].date : '');

export function validThree(nums) {
  return Array.isArray(nums) && nums.length === 3 && new Set(nums).size === 3 && nums.every(n => Number.isInteger(n) && n >= 1 && n <= 39);
}

function random3(rng) { return sortNum(shuffle(ALL, rng).slice(0, 3)); }

/** 冷熱混合（3 顆）：近 100 期最熱 10 碼取 1、遺漏最久 10 碼取 1、其餘任取 1。 */
function hotCold3(draws, rng, window = 100) {
  const recent = draws.slice(-window);
  if (recent.length < 10) return random3(rng);
  const freq = new Array(40).fill(0);
  for (const d of recent) for (const n of d) freq[n]++;
  const omit = new Array(40).fill(draws.length);
  for (let i = draws.length - 1, step = 0; i >= 0; i--, step++) for (const n of draws[i]) if (omit[n] === draws.length) omit[n] = step;
  const byHot = ALL.slice().sort((a, b) => freq[b] - freq[a] || a - b).slice(0, 10);
  const byCold = ALL.slice().sort((a, b) => omit[b] - omit[a] || a - b).slice(0, 10);
  const chosen = new Set();
  const take = (pool, k) => { for (const n of shuffle(pool.filter(n => !chosen.has(n)), rng).slice(0, k)) chosen.add(n); };
  take(byHot, 1);
  take(byCold, 1);
  take(ALL.filter(n => !byHot.includes(n) && !byCold.includes(n)), 1);
  if (chosen.size < 3) take(ALL, 3 - chosen.size);
  return sortNum([...chosen]);
}

/** 覆蓋最大化（3 顆）：避開其他組已用的號碼，分散在不同區間。 */
function coverage3(used, rng) {
  const zoneOf = n => (n <= 10 ? 0 : n <= 20 ? 1 : n <= 30 ? 2 : 3);
  const usedSet = new Set(used);
  const chosen = [], zoneCount = [0, 0, 0, 0], usedZone = [0, 0, 0, 0];
  for (const n of usedSet) usedZone[zoneOf(n)]++;
  while (chosen.length < 3) {
    let pool = ALL.filter(n => !usedSet.has(n) && !chosen.includes(n));
    if (!pool.length) pool = ALL.filter(n => !chosen.includes(n));
    const score = z => zoneCount[z] * 2 + usedZone[z] * 0.01;
    const min = Math.min(...pool.map(n => score(zoneOf(n))));
    const best = pool.filter(n => score(zoneOf(n)) === min);
    const n = best[Math.floor(rng() * best.length)];
    chosen.push(n); zoneCount[zoneOf(n)]++;
  }
  return sortNum(chosen);
}

/** past：該期以前、由舊到新的開獎 [{date, numbers}]。回傳依 ORDER 排列的 3 組。 */
export function generateThree(date, past) {
  const key = histKeyOf(past);
  const nums = past.map(d => d.numbers);
  const a = random3(mulberry32(seedFor(date, 'random', key)));
  const b = hotCold3(nums, mulberry32(seedFor(date, 'hotcold', key)));
  const c = coverage3([...a, ...b], mulberry32(seedFor(date, 'coverage', key)));
  const by = { random: a, hotcold: b, coverage: c };
  return ORDER.map(strategy => ({ strategy, numbers: by[strategy], bought: false }));
}

/** 伺服器紀錄內容指紋（不含產生時間，重跑結果相同）。 */
export async function threeFingerprint(drawDate, sets) {
  return fingerprint(drawDate, sets, 'three');
}

export function serverThreeValid(e) {
  return !!e && /^\d{4}-\d{2}-\d{2}$/.test(e.drawDate) && Array.isArray(e.sets) && e.sets.length > 0
    && e.sets.every(s => s && validThree(s.numbers) && s.strategy in THREE_STRATEGIES)
    && !isNaN(Date.parse(e.lockedAt)) && new Date(e.lockedAt) < cutoffInstant(e.drawDate);
}

/** 對獎：中幾顆；3 顆全中＝三合。 */
export function settleThree(set, draw) {
  const hitNumbers = set.numbers.filter(n => draw.includes(n));
  return { matches: hitNumbers.length, hitNumbers, triple: hitNumbers.length === 3 };
}
