// 伺服器端「三顆選號」：為「下一期」產生 3 組、每組 3 顆（冷熱混合／純隨機／覆蓋最大化），追加到 data/three_picks.json。
// 決定性種子（日期＋歷史），重跑不會變號；全部 bought:false（沒買）。只產生下一期；已存在的日期絕不覆寫；20:30 以後不產生當期。
// REQUIRE_LATEST=1：一定要等上一期開獎號碼進來才選。與 today_picks 同時機執行。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { nextDrawDate, buildDrawMap, drawsChrono, cutoffPassed, addDays, isDrawDay } from '../js/logic.js';
import { generateThree, threeFingerprint, validThree } from '../js/three.js';

const root = new URL('../', import.meta.url);
const read = f => JSON.parse(readFileSync(new URL(f, root), 'utf8'));
const out = new URL('data/three_picks.json', root);
const hist = read('data/history.json').draws;
const res = read('data/results.json').draws;
const chrono = drawsChrono(buildDrawMap(hist, res, {}));
const file = existsSync(out) ? read('data/three_picks.json') : { note: '伺服器每日自動產生的「三顆選號」3 組（每組 3 顆，GitHub Actions，開獎日 20:30 前），預設沒買。', entries: [] };
const now = new Date();
const date = process.argv[2] || nextDrawDate(now);
if (file.entries.some(e => e.drawDate === date)) { console.log('exists', date); process.exit(0); }
if (cutoffPassed(date, now)) { console.log('past cutoff, skip', date); process.exit(0); }
const past = chrono.filter(d => d.date < date);
if (process.env.REQUIRE_LATEST) {
  let prev = addDays(date, -1); while (!isDrawDay(prev)) prev = addDays(prev, -1);
  const last = past.length ? past[past.length - 1].date : '';
  if (last < prev) { console.log('waiting for draw', prev, 'have', last); process.exit(0); }
}
const sets = generateThree(date, past);
if (sets.length !== 3 || !sets.every(s => validThree(s.numbers))) { console.error('bad sets'); process.exit(1); }
const lockedAt = now.toISOString();
const e = { drawDate: date, lockedAt, histLast: past.length ? past[past.length - 1].date : null, histCount: past.length, sets, fp: await threeFingerprint(date, sets), source: 'server' };
file.entries.push(e);
file.entries.sort((a, b) => (a.drawDate < b.drawDate ? -1 : 1));
file.updated = lockedAt;
writeFileSync(out, JSON.stringify(file, null, 1) + '\n');
console.log('added', date, JSON.stringify(sets));
