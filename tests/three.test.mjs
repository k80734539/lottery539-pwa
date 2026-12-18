// 三顆選號：產生、決定性、驗證、對獎、有買標記同步
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as TH from '../js/three.js';
import { buildDrawMap, drawsChrono } from '../js/logic.js';
import { mergeDocs, toDoc, stamp, applyDoc } from '../js/sync.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('PASS ' + name); };
const chrono = drawsChrono(buildDrawMap(JSON.parse(fs.readFileSync('data/history.json')).draws, JSON.parse(fs.readFileSync('data/results.json')).draws, {}));
const past = chrono.filter(d => d.date < '2026-12-18');

t('每組剛好 3 顆、合法、三種策略各 1 組', () => {
  const s = TH.generateThree('2026-12-18', past);
  assert.equal(s.length, 3);
  assert.deepEqual(s.map(x => x.strategy).sort(), ['coverage', 'hotcold', 'random']);
  for (const x of s) { assert.ok(TH.validThree(x.numbers)); assert.equal(x.bought, false); }
});
t('決定性：同日期同歷史重跑結果相同；不同日期不同', () => {
  assert.deepEqual(TH.generateThree('2026-12-18', past), TH.generateThree('2026-12-18', past));
  const all = new Set();
  for (let i = chrono.length - 60; i < chrono.length; i++) all.add(JSON.stringify(TH.generateThree(chrono[i].date, chrono.slice(0, i)).map(x => x.numbers)));
  assert.ok(all.size > 50);
});
t('歷史資料足夠時每一期都產生合法 3 顆', () => {
  for (let i = 100; i < chrono.length; i += 7) for (const x of TH.generateThree(chrono[i].date, chrono.slice(0, i))) assert.ok(TH.validThree(x.numbers), chrono[i].date);
});
t('validThree 拒絕 5 顆、重複、超範圍', () => {
  assert.ok(!TH.validThree([1, 2, 3, 4, 5])); assert.ok(!TH.validThree([1, 1, 2])); assert.ok(!TH.validThree([0, 2, 3])); assert.ok(!TH.validThree([1, 2, 40]));
});
t('對獎：3 顆全中＝三合', () => {
  assert.deepEqual(TH.settleThree({ numbers: [1, 2, 3] }, [1, 2, 3, 4, 5]), { matches: 3, hitNumbers: [1, 2, 3], triple: true });
  assert.equal(TH.settleThree({ numbers: [1, 2, 9] }, [1, 2, 3, 4, 5]).matches, 2);
  assert.equal(TH.settleThree({ numbers: [1, 2, 9] }, [1, 2, 3, 4, 5]).triple, false);
});
await t('data/three_picks.json：12/18 已鎖定、合法、與決定性產生一致、指紋正確', async () => {
  const f = JSON.parse(fs.readFileSync('data/three_picks.json'));
  const e = f.entries.find(x => x.drawDate === '2026-12-18');
  assert.ok(e && TH.serverThreeValid(e));
  assert.deepEqual(e.sets.map(s => s.numbers), TH.generateThree('2026-12-18', past).map(s => s.numbers));
  assert.equal(e.fp, await TH.threeFingerprint(e.drawDate, e.sets));
  assert.ok(e.sets.every(s => s.bought === false));
});
t('20:30 後產生的伺服器紀錄無效', () => {
  assert.ok(!TH.serverThreeValid({ drawDate: '2026-12-18', lockedAt: '2026-12-18T13:00:00Z', sets: TH.generateThree('2026-12-18', past) }));
});
t('同步：有買標記會帶到另一台裝置', () => {
  const A = { batches: [], threeBought: { '2026-12-18': { random: true } } };
  const B = { batches: [], threeBought: {} };
  stamp(A, 100); stamp(B, 50);
  const m = mergeDocs(toDoc(A), toDoc(B));
  applyDoc(B, m);
  assert.deepEqual(B.threeBought, { '2026-12-18': { random: true } });
});
t('同步：較新的切換（改回沒買）勝出', () => {
  const A = { batches: [], threeBought: { '2026-12-18': { random: true } } };
  stamp(A, 100);
  const B = { batches: [], threeBought: { '2026-12-18': { random: true } } };
  stamp(B, 100);
  B.threeBought['2026-12-18'] = { random: false }; stamp(B, 300);
  assert.deepEqual(mergeDocs(toDoc(A), toDoc(B)).records['tb:2026-12-18'], { random: false });
});
const fp = await TH.threeFingerprint('x', []);
console.log(n + ' tests passed');
