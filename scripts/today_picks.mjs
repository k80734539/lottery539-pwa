// 伺服器端「今日」選號：用與 App 相同的 js/logic.js generateBatch，為「下一期」產生 3 組（純隨機／冷熱混合／覆蓋最大化各 1 組），
// 追加到 data/today_picks.json。全部預設 bought:false（沒買，只記錄）。
// 只產生下一期（不回補過去）；已存在的日期絕不覆寫；20:30 以後不產生當期。由 today-picks workflow 在開獎號碼進來後馬上執行（早上 arena-picks 再補一次）。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { generateBatch, nextDrawDate, buildDrawMap, drawsChrono, cutoffPassed, fingerprint, cryptoRng, validNumbers, addDays, isDrawDay } from '../js/logic.js';

const root = new URL('../', import.meta.url);
const read = f => JSON.parse(readFileSync(new URL(f, root), 'utf8'));
const out = new URL('data/today_picks.json', root);
const hist = read('data/history.json').draws;
const res = read('data/results.json').draws;
const chrono = drawsChrono(buildDrawMap(hist, res, {}));
const file = existsSync(out) ? read('data/today_picks.json') : { note: '伺服器每日自動產生的「今日」3 組選號（GitHub Actions，開獎日 20:30 前），預設沒買。', entries: [] };
const now = new Date();
const date = process.argv[2] || nextDrawDate(now);
if (file.entries.some(e => e.drawDate === date)) { console.log('exists', date); process.exit(0); }
if (cutoffPassed(date, now)) { console.log('past cutoff, skip', date); process.exit(0); }
const past = chrono.filter(d => d.date < date);
// REQUIRE_LATEST=1（晚上開獎後那幾次）：一定要等上一期開獎號碼進來才選，避免用舊資料
if (process.env.REQUIRE_LATEST) {
  let prev = addDays(date, -1); while (!isDrawDay(prev)) prev = addDays(prev, -1);
  const last = past.length ? past[past.length - 1].date : '';
  if (last < prev) { console.log('waiting for draw', prev, 'have', last); process.exit(0); }
}
let rng; try { rng = cryptoRng(); } catch { rng = Math.random; }
const sets = generateBatch(past.map(d => d.numbers), rng).map(s => ({ strategy: s.strategy, numbers: s.numbers, bought: false }));
if (sets.length !== 3 || !sets.every(s => validNumbers(s.numbers))) { console.error('bad sets'); process.exit(1); }
const lockedAt = now.toISOString();
const e = { drawDate: date, lockedAt, histLast: past.length ? past[past.length - 1].date : null, histCount: past.length, sets, fp: await fingerprint(date, sets, lockedAt), source: 'server' };
file.entries.push(e);
file.entries.sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
file.updated = lockedAt;
writeFileSync(out, JSON.stringify(file, null, 1) + '\n');
console.log('added', date, JSON.stringify(sets));
