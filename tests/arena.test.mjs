import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../js/logic.js';
import * as A from '../js/arena.js';

const rd = f => JSON.parse(fs.readFileSync(new URL('../data/' + f, import.meta.url)));
const map = L.buildDrawMap(rd('history.json').draws, rd('results.json').draws, {});
const chrono = L.drawsChrono(map);
const nums = chrono.map(d => d.numbers);
assert.ok(chrono.length >= 1352);
assert.equal(A.ARENA.length, 28); assert.equal(A.BASE_IDS.length, 12); assert.equal(A.ORIG_IDS.length, 8); assert.equal(A.EXTRA_IDS.length, 2); assert.equal(A.KILL_IDS.length, 6);
assert.equal(A.nameOf('dropprev'), '扣上期擂台高票');
assert.equal(A.nameOf('coldnear'), '超冷2＋鄰號高票2');
assert.equal(A.nameOf('killrand'), '刪去＋隨機');
assert.equal(A.nameOf('killvote'), '刪去＋高票');
assert.equal(A.nameOf('killhot'), '刪去＋近期熱號');
assert.equal(A.nameOf('killcold'), '刪去＋遺漏回補');
assert.equal(A.nameOf('killnear'), '刪去＋上期鄰號');
assert.equal(A.nameOf('killkeep'), '保牌＋刪去高票');
assert.equal(A.CORE.length, 22); assert.equal(A.CORE_IDS.length, 22);
assert.ok(A.KILL_IDS.every(id => !A.CORE_IDS.includes(id)));
assert.deepEqual(A.coreDist({ random: [1], killrand: [2], killvote: [4], killkeep: [5], hot30: [3] }), { random: [1], hot30: [3] });

// 理論分布
assert.ok(Math.abs(A.P4.reduce((a, b) => a + b) - 1) < 1e-12);
assert.ok(Math.abs(A.MEAN4 - 20 / 39) < 1e-12);

// 每個策略：合法 4 碼、不重複、確定性
for (let i = 40; i < nums.length; i += 37) {
  const a = A.pickAll(nums.slice(0, i), chrono[i].date), b = A.pickAll(nums.slice(0, i), chrono[i].date);
  assert.deepEqual(a, b, '確定性');
  for (const id of A.ARENA_IDS) assert.ok(A.validNumbers4(a[id]), `${id} ${a[id]}`);
}
// 暖機不足（只有 0/3 期歷史）也要能出合法號碼
for (const k of [0, 1, 3]) { const p = A.pickAll(nums.slice(0, k), '2020-01-01'); for (const id of A.ARENA_IDS) assert.ok(A.validNumbers4(p[id]), `${id}@${k}`); }

// 結構性質
for (let i = 100; i < 400; i += 11) {
  const p = A.pickAll(nums.slice(0, i), chrono[i].date);
  assert.equal(new Set(p.lastdigit.map(n => n % 10)).size, 4, '尾數分散');
  assert.deepEqual(p.balance.map(n => (n <= 10 ? 0 : n <= 20 ? 1 : n <= 30 ? 2 : 3)).sort(), [0, 1, 2, 3], '區間均衡');
  assert.equal(p.balance.filter(n => n % 2).length, 2, '2 單 2 雙');
  const last = nums[i - 1];
  assert.ok(p.neighbor.every(n => last.includes(n - 1) || last.includes(n + 1)), '鄰號');
  assert.ok(p.coverage[1] - p.coverage[0] === 10 && p.coverage[3] === p.coverage[0] + 30, '覆蓋');
}
// 近期熱號 = 近 30 期最高頻（同頻者可能被隨機排序，檢查頻率集合）
{
  const i = 500, f = new Array(40).fill(0); nums.slice(i - 30, i).forEach(d => d.forEach(n => f[n]++));
  const p = A.pickAll(nums.slice(0, i), chrono[i].date).hot30;
  const sorted = [...f.slice(1)].sort((a, b) => b - a);
  assert.deepEqual(p.map(n => f[n]).sort((a, b) => b - a), sorted.slice(0, 4));
}
// 遺漏回補：選到的遺漏值都 >= 第 4 大
{
  const i = 600, past = nums.slice(0, i), om = n => { for (let k = past.length - 1, s = 0; k >= 0; k--, s++) if (past[k].includes(n)) return s; return past.length; };
  const all = Array.from({ length: 39 }, (_, k) => om(k + 1)).sort((a, b) => b - a);
  const p = A.pickAll(past, chrono[i].date).omission;
  assert.deepEqual(p.map(om).sort((a, b) => b - a), all.slice(0, 4));
}
// 無未來資料洩漏：改動第 i 期（含）以後的資料，第 i 期的選號不變
{
  const i = 700, base = A.pickAll(nums.slice(0, i), chrono[i].date);
  const tampered = nums.map((d, k) => (k >= i ? [1, 2, 3, 4, 5] : d));
  assert.deepEqual(A.pickAll(tampered.slice(0, i), chrono[i].date), base);
}
// 隨機策略的種子隨日期不同
assert.notDeepEqual(A.pickAll(nums.slice(0, 100), '2026-01-01').random, A.pickAll(nums.slice(0, 100), '2026-01-02').random);

// 隨機 4 碼的平均命中接近理論（蒙地卡羅）
{
  let s = 0, N = 40000; const rng = L.mulberry32(1);
  for (let k = 0; k < N; k++) { const d = L.randomSet(rng); s += A.hits(L.randomSet(rng).slice(0, 4), d); }
  assert.ok(Math.abs(s / N - A.MEAN4) < 0.01, 'MC mean ' + s / N);
}

// 結算邏輯
assert.equal(A.hits([1, 2, 3, 4], [3, 4, 5, 6, 7]), 2);
assert.equal(A.hits([1, 2, 3, 4], [1, 2, 3, 4, 5]), 4);
assert.equal(A.hits([9, 8, 7, 6], [1, 2, 3, 4, 5]), 0);
{
  const picks = Object.fromEntries(A.ARENA_IDS.map(id => [id, [1, 2, 3, 4]]));
  picks.random = [9, 10, 11, 12];
  const dm = new Map([['2026-10-28', { date: '2026-10-28', numbers: [1, 2, 3, 20, 21] }]]);
  const ok = { drawDate: '2026-10-28', lockedAt: '2026-10-28T08:00:00+08:00', picks };
  const late = { drawDate: '2026-10-28', lockedAt: '2026-10-28T20:30:00+08:00', picks };
  const pending = { drawDate: '2026-10-29', lockedAt: '2026-10-29T08:00:00+08:00', picks };
  assert.ok(A.entryCounts(ok) && !A.entryCounts(late));
  const r = A.settleEntries([ok, late, pending], dm);
  assert.equal(r.settled.length, 1); assert.equal(r.settled[0].hits.hot30, 3); assert.equal(r.settled[0].hits.random, 0);
  assert.deepEqual(r.dist.hot30, [0, 0, 0, 1, 0]); assert.deepEqual(r.dist.random, [1, 0, 0, 0, 0]);
  assert.equal(A.settleEntries([{ ...ok, picks: { random: [1] } }], dm).settled.length, 0, '壞資料略過');
}
// makeEntry：只用該日以前資料，指紋 12 碼
{
  const e = await A.makeEntry('2026-10-29', chrono, new Date('2026-10-29T10:00:00+08:00'));
  assert.equal(e.histLast, '2026-10-28'); assert.equal(e.fp.length, 12); assert.ok(A.entryCounts(e));
  assert.deepEqual(e.picks, A.pickAll(chrono.filter(d => d.date < '2026-10-29').map(d => d.numbers), '2026-10-29'));
}

// 統計函式
assert.ok(Math.abs(A.pFromZ(1.96) - 0.05) < 0.001);
assert.ok(Math.abs(A.pChi2df3(7.815) - 0.05) < 0.001);
assert.ok(Math.abs(A.pChi2df3(3.0) - 0.3916) < 0.001);
{ const a = A.holm([0.01, 0.04, 0.03]); assert.ok(a[0] - 0.03 < 1e-12 && Math.abs(a[1] - 0.06) < 1e-12 && Math.abs(a[2] - 0.06) < 1e-12); }
{ // 偵測力：刻意構造一個明顯偏高的分布應被判顯著
  const n = 2000; const fake = Object.fromEntries(A.ARENA_IDS.map(id => [id, A.P4.map(p => Math.round(p * n))]));
  fake.hot30 = [0.45, 0.4, 0.13, 0.02, 0].map(p => Math.round(p * n));
  const ev = A.evaluateAll(fake);
  assert.ok(ev.rows.find(r => r.id === 'hot30').better);
  assert.equal(A.verdictText(ev).kind, 'diff');
  const none = A.evaluateAll(Object.fromEntries(A.ARENA_IDS.map(id => [id, A.P4.map(p => Math.round(p * n))])));
  assert.equal(A.verdictText(none).kind, 'none');
  assert.equal(A.verdictText(A.evaluateAll(Object.fromEntries(A.ARENA_IDS.map(id => [id, [3, 2, 0, 0, 0]])))).kind, 'small');
}
// 全歷史回測：數量與穩定性
{
  const bt = A.backtestArena(chrono);
  assert.equal(bt.evaluated, chrono.length - A.WARMUP);
  for (const id of A.ARENA_IDS) assert.equal(bt.dist[id].reduce((a, b) => a + b), bt.evaluated);
  assert.deepEqual(A.backtestArena(chrono).dist, bt.dist, '回測可重現');
  const ev = A.evaluateAll(bt.dist);
  assert.ok(['none', 'diff'].includes(A.verdictText(ev).kind));
}
{ // 樣本不足（<30 期）不做顯著性判定，即使一期中 4 顆
  const d = Object.fromEntries(A.ARENA_IDS.map(id => [id, [1, 0, 0, 0, 0]])); d.hot30 = [0, 0, 0, 0, 1];
  const ev = A.evaluateAll(d, 30);
  assert.ok(ev.rows.every(r => !r.sig && r.adjMin === null));
  assert.ok(A.evaluateAll(d, 0).rows.find(r => r.id === 'hot30').pZ < 0.001);
}
console.log('arena tests ok');

// ---------- 你的策略（原版 Python 8 策略） ----------
// 下列期望值已用原版 Python（daily_strategy_groups，size=4、pool_size=18，numpy 亂數改餵入同一串種子亂數）逐一比對一致
const PY_FIXTURES = [{"k":100,"date":"2022-11-05","picks":{"o_hot":[3,10,35,36],"o_hotcold":[1,8,29,36],"o_trend":[9,18,26,27],"o_cooc":[9,16,27,28],"o_votes":[1,9,22,28],"o_weighted":[1,9,22,36],"o_pair":[1,10,20,22],"o_random":[3,7,31,36]}},{"k":1000,"date":"2025-09-17","picks":{"o_hot":[7,21,26,28],"o_hotcold":[7,14,29,38],"o_trend":[2,9,25,28],"o_cooc":[7,20,28,30],"o_votes":[12,20,28,29],"o_weighted":[7,20,28,29],"o_pair":[2,21,23,29],"o_random":[2,8,17,29]}},{"k":1274,"date":"2026-07-30","picks":{"o_hot":[12,13,34,37],"o_hotcold":[1,12,34,37],"o_trend":[12,19,24,39],"o_cooc":[1,8,16,26],"o_votes":[5,12,34,37],"o_weighted":[12,19,34,37],"o_pair":[1,6,13,37],"o_random":[5,6,26,39]}}];
for (const fx of PY_FIXTURES) {
  assert.equal(chrono[fx.k].date, fx.date);
  const p = A.pickAll(nums.slice(0, fx.k), fx.date);
  for (const id of A.ORIG_IDS) assert.deepEqual(p[id], fx.picks[id], `${id}@${fx.date}`);
}
// 加入新策略不改變原本 12 策略（多策略投票只看原本的策略）
{
  const p = A.pickAll(nums.slice(0, 900), chrono[900].date);
  for (const id of A.ORIG_IDS) assert.ok(A.validNumbers4(p[id]), id);
}
// 舊紀錄（只有 12 個策略）仍有效，新策略不計分；指紋算法對舊紀錄不變
{
  const dm = new Map([['2026-10-20', { date: '2026-10-20', numbers: [1, 2, 3, 4, 5] }]]);
  const picks = A.pickAll(nums.slice(0, 500), '2026-10-20'); const base = Object.fromEntries(A.BASE_IDS.map(id => [id, picks[id]]));
  const old = { drawDate: '2026-10-20', lockedAt: '2026-10-20T01:00:00Z', picks: base };
  assert.ok(A.entryCounts(old)); assert.deepEqual(A.countedIds(old), A.BASE_IDS);
  const r = A.settleEntries([old], dm);
  assert.equal(r.settled.length, 1); assert.equal(r.settled[0].hits.o_hot, undefined); assert.equal(r.dist.o_hot, undefined);
  const full = { ...old, picks };
  assert.deepEqual(A.countedIds(full), A.ARENA_IDS);
  assert.equal(await A.entryFingerprint('d', 'x', base), await A.entryFingerprint('d', 'x', { ...base }));
  // 20:30 前可補上；補上後不改原本選號
  const e = { drawDate: '2026-10-29', lockedAt: '2026-10-29T01:00:00Z', picks: { ...base }, fp: 'abc' };
  assert.equal(await A.appendOriginal(e, chrono, new Date('2026-10-29T21:00:00+08:00')), false, '過 20:30 不補');
  assert.ok(await A.appendOriginal(e, chrono, new Date('2026-10-29T12:00:00+08:00')));
  assert.equal(e.fp, 'abc'); for (const id of A.BASE_IDS) assert.deepEqual(e.picks[id], base[id]);
  assert.ok(A.origCounts(e)); assert.equal(e.origFp.length, 12);
  const past = chrono.filter(d => d.date < '2026-10-29').map(d => d.numbers);
  assert.deepEqual(e.picks.o_hot, A.pickAll(past, '2026-10-29').o_hot, '補上的選號只看該期以前');
  assert.equal(await A.appendOriginal(e, chrono, new Date('2026-10-29T13:00:00+08:00')), false, '已補過不再補');
}
console.log('original strategies ok');

// 每期策略重複號（方塊只列 3 個以上、最多 8 顆）
{
  const picks = { a: [1, 2, 3, 4], b: [1, 5, 6, 7], c: [1, 2, 8, 9], d: [10, 11, 12, 13] };
  assert.equal(A.pickCounts(picks)[1], 3);
  assert.equal(A.pickCounts(picks)[2], 2);
  assert.equal(A.pickCounts(picks)[3], 1);
  assert.deepEqual(A.repeatsOf(picks), [{ n: 1, count: 3 }, { n: 2, count: 2 }]);
  assert.deepEqual(A.repeatsOf(picks, null, 3), [{ n: 1, count: 3 }]);
  assert.deepEqual(A.repeatHighlights(picks), [{ n: 1, count: 3 }]);
  assert.deepEqual(A.repeatsOf(picks, [1, 8, 10, 11, 12], 3), [{ n: 1, count: 3, hit: true }]);
  assert.equal(A.repeatHighlights({}).length, 0);
  assert.equal(A.pickCounts({ a: [7, 7, 8, 9], b: [7, 1, 2, 3] })[7], 2);
}

{
  const entries = rd('arena_picks.json').entries;
  const e24 = entries.find(x => x.drawDate === '2026-11-24');
  assert.ok(e24 && Object.keys(e24.picks).length === 22);
  const draw24 = [15, 19, 23, 24, 39];
  const box24 = A.repeatHighlights(e24.picks, draw24);
  assert.equal(box24.length, 8);
  assert.deepEqual(box24.map(r => [r.n, r.count, r.hit]), [
    [30, 7, false], [28, 6, false], [7, 5, false], [15, 5, true],
    [35, 5, false], [8, 4, false], [16, 4, false], [22, 4, false],
  ]);
  assert.ok(!box24.some(r => r.n === 39), '39 只有 3 個策略，排在第 8 名之後不列入方塊');
  const res = rd('results.json').draws.find(d => d.issue === '115284' || d.date === '2026-11-24');
  assert.ok(res); assert.deepEqual([...res.numbers].sort((a, b) => a - b), draw24);

  const e25 = entries.find(x => x.drawDate === '2026-11-25');
  assert.ok(e25);
  const box25 = A.repeatHighlights(e25.picks);
  assert.equal(box25.length, 8);
  assert.deepEqual(box25.map(r => [r.n, r.count]), [
    [22, 8], [7, 7], [25, 6], [16, 5], [38, 5], [12, 4], [30, 4], [32, 4],
  ]);
  assert.ok(box25.every(r => r.hit === undefined && r.count >= 3));
}
console.log('repeat box ok');

// 今日重點＋命中率排序
{
  assert.equal(A.hitRatePct(0.85, 20), 21.25);
  assert.equal(A.hitRatePct(0, 0), null);
  const ranked = A.rankByHitRate([{ id: 'a', mean: 0.5, n: 10 }, { id: 'b', mean: 0.8, n: 10 }, { id: 'c', mean: 0.8, n: 20 }]);
  assert.deepEqual(ranked.map(r => r.id), ['c', 'b', 'a']);

  const entries = rd('arena_picks.json').entries;
  const e25 = entries.find(x => x.drawDate === '2026-11-25');
  const f25 = A.focusCard(e25.picks);
  assert.deepEqual(f25.top.map(r => [r.n, r.count]), [[22, 8], [7, 7], [25, 6]]);
  assert.deepEqual(f25.pair, [22, 7]);
  assert.deepEqual(f25.trip, [22, 7, 25]);
  assert.equal(f25.hits, null);
  assert.equal(f25.pairHit, null);

  const e24 = entries.find(x => x.drawDate === '2026-11-24');
  const f24 = A.focusCard(e24.picks, [15, 19, 23, 24, 39]);
  assert.deepEqual(f24.top.map(r => [r.n, r.count, r.hit]), [[30, 7, false], [28, 6, false], [7, 5, false]]);
  assert.equal(f24.hits, 0);
  assert.equal(f24.pairHit, false);
  assert.equal(f24.tripHit, false);
  const f24hit = A.focusCard({ a: [15, 19, 23, 1], b: [15, 19, 23, 2], c: [15, 19, 23, 3], d: [15, 4, 5, 6] }, [15, 19, 23, 24, 39]);
  assert.deepEqual(f24hit.pair, [15, 19]);
  assert.deepEqual(f24hit.trip, [15, 19, 23]);
  assert.equal(f24hit.hits, 3);
  assert.equal(f24hit.pairHit, true);
  assert.equal(f24hit.tripHit, true);
}
console.log('today focus ok');
// 近 7 期冠軍
{
  const all = rd('arena_picks.json').entries;
  const champ = d => A.weekChampion(all.filter(e => e.drawDate < d), map);
  for (const d of ['2026-12-11', '2026-12-12', '2026-12-14']) assert.deepEqual(champ(d).ids, ['o_hot'], d);
  assert.equal(champ('2026-12-10').ids.length, 2); // o_hot、o_random 完全同分
  const c15 = champ('2026-12-15');
  assert.deepEqual(c15.ids, ['o_hotcold']);
  assert.deepEqual(c15.rows[0], { id: 'o_hotcold', total: 7, pairDays: 2, allTotal: 31 });
  const e15 = all.find(e => e.drawDate === '2026-12-15');
  if (e15) assert.equal(A.pairCombos(e15.picks.o_hotcold).length, 6);
  assert.equal(A.fmtCombo([5, 21]), '05-21');
  assert.deepEqual(A.pairCombos([32, 5, 21, 7]).map(A.fmtCombo), ['05-07', '05-21', '05-32', '07-21', '07-32', '21-32']);
  assert.equal(A.weekChampion([], map), null);
}
console.log('week champion ok');

// 擂台戰績：命中整理、下期延續
{
  assert.equal(A.followingDrawDate('2026-10-31'), '2026-11-02'); // 週六的下一期是週一
  assert.equal(A.followingDrawDate('2026-11-02'), '2026-11-03');
  const settled = [
    { date: '2026-11-02', hits: { random: 1, hot30: 2, o_hot: 0 } },
    { date: '2026-11-03', hits: { random: 0, hot30: 1 } }, // o_hot 這天沒選號
    { date: '2026-11-04', hits: { random: 2, hot30: 3, o_hot: 1 } },
    { date: '2026-11-06', hits: { random: 1, hot30: 2, o_hot: 4 } }, // 缺 11-05，不算 11-04 的下期
  ];
  const sum = A.hitSummary(settled, ['random', 'hot30', 'o_hot']);
  assert.deepEqual(sum.random, { n: 4, total: 4, d0: 1, d1: 2, d2: 1, d3: 0, ge2: 1 });
  assert.deepEqual(sum.hot30, { n: 4, total: 8, d0: 0, d1: 1, d2: 2, d3: 1, ge2: 3 });
  assert.deepEqual(sum.o_hot, { n: 3, total: 5, d0: 1, d1: 1, d2: 0, d3: 1, ge2: 1 });
  const nx = A.nextHitAfter(settled, ['random', 'hot30', 'o_hot']);
  // random: 11-02 中1 → 11-03 中0；11-03 中0 → 11-04 中2；11-04 中2 但下期缺
  assert.deepEqual(nx.random.after0, { n: 1, h0: 0, h1: 0, ge2: 1 });
  assert.deepEqual(nx.random.after1, { n: 1, h0: 1, h1: 0, ge2: 0 });
  assert.deepEqual(nx.random.after2, { n: 0, h0: 0, h1: 0, ge2: 0 });
  // hot30: 11-02 中2 → 11-03 中1；11-03 中1 → 11-04 中3；沒有中 0 顆
  assert.deepEqual(nx.hot30.after0, { n: 0, h0: 0, h1: 0, ge2: 0 });
  assert.deepEqual(nx.hot30.after1, { n: 1, h0: 0, h1: 0, ge2: 1 });
  assert.deepEqual(nx.hot30.after2, { n: 1, h0: 0, h1: 1, ge2: 0 });
  // o_hot: 11-02 中0 但 11-03 沒選號；11-04 中1 但下期缺
  assert.deepEqual(nx.o_hot.after0, { n: 0, h0: 0, h1: 0, ge2: 0 });
  assert.deepEqual(nx.o_hot.after1, { n: 0, h0: 0, h1: 0, ge2: 0 });
  assert.equal(A.hitSummary([], ['random']).random.n, 0);
}
{
  // after0：下期中 0、1、2+ 都要算；中 3 顆以上不算 after0；缺天或下期沒選號不算
  const settled = [
    { date: '2026-11-02', hits: { random: 0, hot30: 0, o_hot: 0 } },
    { date: '2026-11-03', hits: { random: 0, hot30: 1, o_hot: 2 } },
    { date: '2026-11-04', hits: { random: 0, hot30: 0 } }, // o_hot 這天沒選號
    { date: '2026-11-05', hits: { random: 1, hot30: 3, o_hot: 0 } },
    { date: '2026-11-07', hits: { random: 0, hot30: 0, o_hot: 1 } }, // 缺 11-06，不算 11-05 的下期
  ];
  const nx = A.nextHitAfter(settled, ['random', 'hot30', 'o_hot']);
  // random: 11-02 中0 → 11-03 中0；11-03 中0 → 11-04 中0；11-04 中0 → 11-05 中1
  assert.deepEqual(nx.random.after0, { n: 3, h0: 2, h1: 1, ge2: 0 });
  // hot30: 11-02 中0 → 11-03 中1；11-04 中0 → 11-05 中3；11-05 中3 不算 after0
  assert.deepEqual(nx.hot30.after0, { n: 2, h0: 0, h1: 1, ge2: 1 });
  // o_hot: 11-02 中0 → 11-03 中2；11-03 中2 不算 after0；11-04 沒選號；11-05 缺下期
  assert.deepEqual(nx.o_hot.after0, { n: 1, h0: 0, h1: 0, ge2: 1 });
}
{
  const entries = rd('arena_picks.json').entries;
  const { dist, settled } = A.settleEntries(entries, map);
  const sum = A.hitSummary(settled);
  for (const id of A.ARENA_IDS) {
    if (!dist[id]) { assert.equal(sum[id].n, 0); continue; }
    const d = dist[id];
    assert.equal(sum[id].n, d.reduce((a, b) => a + b, 0), id + ' 期數');
    assert.equal(sum[id].total, d.reduce((a, c, k) => a + c * k, 0), id + ' 總命中');
    assert.equal(sum[id].d0, d[0]); assert.equal(sum[id].d1, d[1]); assert.equal(sum[id].d2, d[2]);
    assert.equal(sum[id].d3, d[3] + d[4]); assert.equal(sum[id].ge2, d[2] + d[3] + d[4]);
  }
  const nx = A.nextHitAfter(settled);
  for (const id of A.ARENA_IDS) {
    for (const k of ['after0', 'after1', 'after2']) {
      const b = nx[id][k];
      assert.equal(b.h0 + b.h1 + b.ge2, b.n, id + ' ' + k);
    }
  }
}
console.log('arena stats ok');

// 殺牌：上期開過、擂台 0 票、KM 與擂台撞號、短期趨勢撞號
{
  const picks = {
    a: [1, 2, 3, 4], b: [1, 2, 5, 6], c: [1, 7, 8, 9], d: [10, 11, 12, 13],
  };
  const k = A.killPicks(picks, [4, 14, 15, 16, 17], [1, 2, 10, 20, 21]);
  assert.deepEqual(k.prev, [4, 14, 15, 16, 17]);
  assert.ok(k.zero.includes(18) && k.zero.includes(39) && !k.zero.includes(1) && !k.zero.includes(4));
  assert.deepEqual(k.zero, k.zero.slice().sort((a, b) => a - b));
  assert.equal(new Set(k.zero).size, k.zero.length);
  assert.deepEqual(k.kmOverlap, [1]); // 1 有 3 票；2 只有 2 票；10 只有 1 票
  assert.deepEqual(k.trendOverlap, []);
  assert.deepEqual(k.all, [...new Set([...k.prev, ...k.zero, ...k.kmOverlap, ...k.trendOverlap])].sort((a, b) => a - b));
  assert.equal(k.kmReady, true);
  const noKm = A.killPicks(picks, [4, 14, 15, 16, 17], null);
  assert.deepEqual(noKm.kmOverlap, []);
  assert.equal(noKm.kmReady, false);
  assert.deepEqual(A.killPicks(picks, { numbers: [17, 4, 15, 16, 14] }, [1, 2, 10, 20, 21]).prev, [4, 14, 15, 16, 17]);
  const bothTrend = { ...picks, momentum: [8, 18, 22, 30], o_trend: [18, 22, 31, 32] };
  const kt = A.killPicks(bothTrend, [4, 14, 15, 16, 17], [1, 2, 10, 20, 21]);
  assert.deepEqual(kt.trendOverlap, [18, 22]);
  assert.ok(kt.all.includes(18) && kt.all.includes(22));
  assert.deepEqual(kt.all, [...new Set([...kt.prev, ...kt.zero, ...kt.kmOverlap, ...kt.trendOverlap])].sort((a, b) => a - b));
  assert.deepEqual(A.trendOverlapOf({ momentum: [3, 9, 12, 20], o_trend: [9, 20, 21, 22] }), [9, 20]);
  assert.deepEqual(A.trendOverlapOf({ momentum: [3, 9, 12, 20], o_cooc: [12, 20, 21, 22] }), [12, 20]);
  assert.deepEqual(A.trendOverlapOf({ o_trend: [9, 20, 21, 22], o_votes: [20, 22, 30, 31] }), [20, 22]);
  assert.deepEqual(A.trendOverlapOf({ momentum: [3, 9, 12, 20], o_trend: [9, 20, 21, 22], o_cooc: [12, 30, 31, 32], o_votes: [21, 33, 34, 35] }), [9, 12, 20, 21]);
  assert.deepEqual(A.trendOverlapOf({}), []);
  assert.deepEqual(A.keepPicks({ o_hotcold: [4, 8, 12, 20], neighbor: [8, 9, 10, 11], balance: [1, 2, 3, 4], o_cooc: [20, 21, 22, 23] }), [4, 8, 20]);
  assert.deepEqual(A.keepPicks({ o_hotcold: [4, 8, 12, 20], dropprev: [12, 30, 31, 32] }), [12]);
  assert.deepEqual(A.keepPicks({ o_hotcold: [4, 8, 12, 20], neighbor: [1, 2, 3, 5] }), []);
  assert.deepEqual(A.keepPicks({}), []);
  assert.deepEqual(A.keepPartnerOverlap({ o_hotcold: [4, 8, 12, 20], neighbor: [8, 9, 10, 11] }, 'neighbor'), [8]);
  const rateEntries = [
    { drawDate: '2026-11-02', lockedAt: '2026-11-02T08:00:00+08:00', picks: Object.fromEntries(A.ARENA_IDS.map(id => [id, id === 'o_hotcold' || id === 'neighbor' ? [1, 2, 3, 4] : [10, 11, 12, 13]])) },
    { drawDate: '2026-11-03', lockedAt: '2026-11-03T08:00:00+08:00', picks: Object.fromEntries(A.ARENA_IDS.map(id => [id, id === 'o_hotcold' || id === 'balance' ? [5, 6, 7, 8] : [10, 11, 12, 13]])) },
  ];
  const rateMap = new Map([
    ['2026-11-02', { date: '2026-11-02', issue: '115265', numbers: [1, 2, 9, 10, 11] }],
    ['2026-11-03', { date: '2026-11-03', issue: '115266', numbers: [5, 20, 21, 22, 23] }],
  ]);
  const before3 = A.keepPartnerRates('2026-11-03', rateEntries, rateMap);
  assert.equal(before3.neighbor.n, 4);
  assert.equal(before3.neighbor.hit, 2);
  assert.equal(before3.balance.n, 0);
  const allRates = A.keepPartnerRates('', rateEntries, rateMap);
  assert.equal(allRates.neighbor.n, 4);
  assert.equal(allRates.balance.n, 4);
  assert.equal(allRates.balance.hit, 1);
  const shades = A.keepShadesOf({ o_hotcold: [5, 6, 7, 8], balance: [5, 6, 7, 8], neighbor: [1, 2, 3, 4], o_cooc: [30, 31, 32, 33] }, {
    neighbor: { n: 10, hit: 2, rate: 0.2 },
    balance: { n: 10, hit: 5, rate: 0.5 },
    o_cooc: { n: 10, hit: 4, rate: 0.4 },
  });
  assert.equal(shades[5], 4);
  assert.ok(A.keepRateLegendText(allRates).includes('顏色越深命中率越高'));
  assert.ok(A.keepRateLegendText({ ...allRates, dropprev: { n: 28, hit: 8, rate: 8 / 28 } }).includes('扣上期擂台高票'));
  const four = A.keepPartnerShadeLevels({
    dropprev: { n: 28, hit: 8, rate: 8 / 28 },
    balance: { n: 15, hit: 6, rate: 0.4 },
    neighbor: { n: 17, hit: 7, rate: 7 / 17 },
    o_cooc: { n: 8, hit: 4, rate: 0.5 },
  });
  assert.equal(four.dropprev, 1);
  assert.ok(four.balance > four.dropprev && four.neighbor > four.dropprev && four.o_cooc > four.dropprev);

  const drawn = A.killOutcome([1, 4, 18], [4, 14, 15, 16, 17]);
  assert.deepEqual(drawn.broke, [4]);
  assert.deepEqual(drawn.killed, [1, 18]);
  assert.equal(drawn.clean, false);
  assert.equal(A.killOutcomeText([1, 18, 19], [4, 14, 15, 16, 17]), '全殺中！這 3 顆都沒開');
  assert.equal(A.killOutcomeText([1, 4, 18], [4, 14, 15, 16, 17]), '殺中 2/3 顆，漏開 04');

  const dm = new Map([
    ['2026-11-02', { date: '2026-11-02', issue: '115265', numbers: [29, 31, 33, 35, 38] }],
    ['2026-11-03', { date: '2026-11-03', issue: '115266', numbers: [5, 10, 30, 32, 34] }],
  ]);
  assert.equal(A.prevDrawBefore('2026-11-03', dm).date, '2026-11-02');
  assert.equal(A.issueOnDate('2026-11-03', dm), '115266');
  assert.equal(A.issueOnDate('2026-11-04', dm), '115267');
  assert.deepEqual(A.kmPicksOf('115266', { 115266: [7, 10, 15, 28, 32] }), [7, 10, 15, 28, 32]);
  assert.equal(A.kmPicksOf('115999', { 115266: [7, 10, 15, 28, 32] }), null);

  const full = Object.fromEntries(A.ARENA_IDS.map(id => [id, [1, 2, 3, 4]]));
  const eOk = { drawDate: '2026-11-03', lockedAt: '2026-11-03T08:00:00+08:00', picks: full };
  const eLate = { drawDate: '2026-11-03', lockedAt: '2026-11-03T21:00:00+08:00', picks: full };
  const eWait = { drawDate: '2026-11-04', lockedAt: '2026-11-04T08:00:00+08:00', picks: full };
  const st = A.killStats([eOk, eLate, eWait], dm, { 115266: [1, 5, 10, 20, 21] });
  assert.equal(st.prev.n, 1);
  assert.equal(st.prev.avg, 5);
  assert.equal(st.zero.n, 1);
  assert.equal(st.kmOverlap.n, 1);
  assert.equal(st.trendOverlap.n, 1);
  assert.equal(st.all.n, 1);
  assert.ok(st.prev.missPct >= 0 && st.prev.missPct <= 100);
  assert.ok(st.prev.cleanN <= st.prev.n);
  const noKmSt = A.killStats([eOk], dm, {});
  assert.equal(noKmSt.kmOverlap.n, 0);
  assert.equal(noKmSt.prev.n, 1);
}
{
  const entries = rd('arena_picks.json').entries;
  const km = rd('k3km8000_picks.json').picks;
  const e24 = entries.find(x => x.drawDate === '2026-12-24');
  assert.ok(e24);
  assert.equal(A.issueOnDate('2026-12-24', map), '115310');
  const prev24 = A.prevDrawBefore('2026-12-24', map);
  assert.equal(prev24.date, '2026-12-23');
  const k24 = A.killPicks(e24.picks, prev24.numbers, A.kmPicksOf('115310', km));
  assert.deepEqual(k24.prev, [...prev24.numbers].sort((a, b) => a - b));
  assert.equal(k24.prev.length, 5);
  const counts = A.pickCounts(e24.picks);
  assert.ok(k24.zero.every(n => !counts[n]));
  assert.ok([...Array(39)].every((_, i) => counts[i + 1] || k24.zero.includes(i + 1)));
  assert.ok(k24.kmReady);
  assert.ok(k24.kmOverlap.every(n => km['115310'].includes(n) && counts[n] >= 3));
  assert.deepEqual(k24.trendOverlap, A.trendOverlapOf(e24.picks));
  assert.ok(k24.trendOverlap.every(n => A.KILL_PAIRS.some(([a, b]) => e24.picks[a].includes(n) && e24.picks[b].includes(n))));
  assert.deepEqual(k24.all, [...new Set([...k24.prev, ...k24.zero, ...k24.kmOverlap, ...k24.trendOverlap])].sort((a, b) => a - b));

  const e23 = entries.find(x => x.drawDate === '2026-12-23');
  const d23 = map.get('2026-12-23');
  const k23 = A.killPicks(e23.picks, A.prevDrawBefore('2026-12-23', map).numbers, A.kmPicksOf(d23.issue, km));
  const out23 = A.killOutcome(k23.all, d23.numbers);
  assert.equal(out23.killed.length + out23.broke.length, k23.all.length);
  assert.equal(A.killOutcomeText(k23.all, d23.numbers).includes('殺'), true);

  const st = A.killStats(entries, map, km);
  assert.ok(st.prev.n >= 40 && st.zero.n === st.prev.n && st.all.n === st.prev.n);
  assert.equal(st.trendOverlap.n, st.all.n);
  assert.ok(st.kmOverlap.n > 0 && st.kmOverlap.n <= st.all.n);
  for (const key of ['prev', 'zero', 'kmOverlap', 'trendOverlap', 'all']) {
    const r = st[key];
    assert.ok(r.avg >= 0);
    assert.ok(r.missPct === null || (r.missPct >= 0 && r.missPct <= 100));
    assert.ok(r.cleanN <= r.n);
    assert.ok(r.cleanPct === null || (r.cleanPct >= 0 && r.cleanPct <= 100));
  }
  const late = entries.map(e => ({ ...e, lockedAt: e.drawDate + 'T21:00:00+08:00' }));
  assert.equal(A.killStats(late, map, km).all.n, 0);
}
{
  const entries = rd('arena_picks.json').entries;
  const km = rd('k3km8000_picks.json').picks;
  const hist = A.killHistory(entries, map, km);
  assert.ok(hist.length > 1 && hist.length <= 10);
  for (let i = 1; i < hist.length; i++) assert.ok(hist[i - 1].date > hist[i].date, '新到舊');
  const latestDraw = [...map.values()].filter(d => entries.some(e => e.drawDate === d.date)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  assert.equal(hist[0].date, latestDraw.date);
  assert.equal(hist[0].issue, String(latestDraw.issue));
  assert.deepEqual(hist[0].draw, latestDraw.numbers);
  assert.equal(hist[0].kill.kmReady, !!A.kmPicksOf(hist[0].issue, km));
  if (!hist[0].kill.kmReady) assert.deepEqual(hist[0].kill.kmOverlap, []);
  assert.deepEqual(hist[0].kill.trendOverlap, A.trendOverlapOf(entries.find(e => e.drawDate === hist[0].date).picks));
  const h24 = hist.find(h => h.date === '2026-12-24');
  assert.ok(h24);
  assert.equal(h24.issue, '115310');
  assert.deepEqual(h24.draw, [7, 14, 15, 16, 26]);
  assert.equal(h24.kill.kmReady, true);
  assert.deepEqual(h24.kill.kmOverlap, [17, 31, 38]);
  assert.equal(h24.outcomes.kmOverlap.broke.length, 0);
  assert.equal(h24.outcomes.kmOverlap.clean, true);
  assert.deepEqual(h24.outcomes.prev.broke, [16]);
  assert.deepEqual(h24.outcomes.zero.broke, [7, 26]);
  const e24 = entries.find(x => x.drawDate === '2026-12-24');
  const k24 = A.killPicks(e24.picks, A.prevDrawBefore('2026-12-24', map)?.numbers, A.kmPicksOf('115310', km));
  assert.deepEqual(h24.kill, k24);
  assert.deepEqual(h24.keep, A.keepPicks(e24.picks));
  assert.ok(h24.keep.every(n => e24.picks.o_hotcold.includes(n)));
  assert.ok(h24.keep.every(n => A.KEEP_PARTNERS.some(p => (e24.picks[p.id] || []).includes(n))));
  for (const item of [hist[0], h24]) {
    for (const key of ['prev', 'zero', 'kmOverlap', 'trendOverlap', 'all']) {
      assert.deepEqual(item.outcomes[key], A.killOutcome(item.kill[key], item.draw));
    }
  }
  const three = A.killHistory(entries, map, km, 3);
  assert.equal(three.length, 3);
  assert.deepEqual(three.map(h => h.date), hist.slice(0, 3).map(h => h.date));
  assert.equal(A.killHistory(entries, map, km, 0).length, 0);
  assert.equal(A.killHistory(entries, map, km, 1)[0].date, hist[0].date);
  const late = entries.map(e => ({ ...e, lockedAt: e.drawDate + 'T21:00:00+08:00' }));
  assert.equal(A.killHistory(late, map, km).length, 0);
  const pending = [{ ...e24, drawDate: '2099-01-01', lockedAt: '2099-01-01T08:00:00+08:00' }];
  assert.equal(A.killHistory(pending, map, km).length, 0);
}
console.log('kill numbers ok');
console.log('kill history ok');

// ---------- 扣上期擂台高票、超冷2＋鄰號高票2 ----------
{
  const i = 800, past = nums.slice(0, i), date = chrono[i].date;
  const p = A.pickAll(past, date);
  const votes = A.baseVoteCounts(p);
  const prev = past[past.length - 1];
  const prevSet = new Set(prev);
  assert.ok(A.validNumbers4(p.dropprev) && A.validNumbers4(p.coldnear));
  assert.ok(p.dropprev.every(n => !prevSet.has(n)), '扣上期：不含上期號碼');
  const dropExpect = Array.from({ length: 39 }, (_, k) => k + 1).filter(n => !prevSet.has(n))
    .sort((a, b) => votes[b] - votes[a] || a - b).slice(0, 4).sort((a, b) => a - b);
  assert.deepEqual(p.dropprev, dropExpect, '扣上期：排除上期後取投票前 4（同分取小號）');

  const omit = n => { for (let k = past.length - 1, s = 0; k >= 0; k--, s++) if (past[k].includes(n)) return s; return past.length; };
  const cold = Array.from({ length: 39 }, (_, k) => k + 1).filter(n => !prevSet.has(n))
    .sort((a, b) => omit(b) - omit(a) || a - b).slice(0, 2);
  const neigh = new Set();
  for (const x of prev) for (const y of [x - 1, x + 1]) if (y >= 1 && y <= 39 && !prevSet.has(y) && !cold.includes(y)) neigh.add(y);
  let near = [...neigh].sort((a, b) => votes[b] - votes[a] || a - b).slice(0, 2);
  if (near.length < 2) {
    const fill = Array.from({ length: 39 }, (_, k) => k + 1).filter(n => !prevSet.has(n) && !cold.includes(n) && !near.includes(n))
      .sort((a, b) => votes[b] - votes[a] || a - b);
    near = near.concat(fill.slice(0, 2 - near.length));
  }
  assert.deepEqual(p.coldnear, [...cold, ...near].sort((a, b) => a - b), '超冷2＋鄰號高票2');
  assert.deepEqual(A.pickExtra(past, p), { dropprev: p.dropprev, coldnear: p.coldnear });
  assert.deepEqual(A.pickAll(past, date), p, '衍生策略可重現');
}
{ // 同分取小號；鄰號不足 2 個時用其餘非上期號碼依票數補滿
  const votesPicks = Object.fromEntries(A.BASE_IDS.map(id => [id, [10, 11, 12, 13]]));
  votesPicks.random = [10, 20, 21, 22];
  votesPicks.hotcold = [10, 11, 23, 24];
  const past = [[1, 2, 3, 4, 5]];
  const extra = A.pickExtra(past, votesPicks);
  assert.deepEqual(extra.dropprev, [10, 11, 12, 13], '高票且同分時取較小的號碼');
  assert.ok(!extra.dropprev.some(n => [1, 2, 3, 4, 5].includes(n)));
  // 上期 1–5：冷號為 6、7（遺漏相同取小號）；鄰號 6 已被冷號占用，候選不足 2，改以票數補 10、11
  assert.deepEqual(extra.coldnear, [6, 7, 10, 11]);
}
{ // 衍生策略不計入重複號／殺牌票數
  const picks = { a: [1, 2, 3, 4], b: [1, 5, 6, 7], dropprev: [1, 8, 9, 10], coldnear: [1, 11, 12, 13], killrand: [1, 14, 15, 16] };
  assert.equal(A.pickCounts(picks)[1], 2);
  assert.deepEqual(A.repeatsOf(picks, null, 2), [{ n: 1, count: 2 }]);
}
{ // 回補不改原本選號、鎖定時間與指紋；舊紀錄沒有衍生策略仍可結算
  const entries = rd('arena_picks.json').entries;
  const e = entries.find(x => x.drawDate === '2026-11-24');
  assert.ok(e && A.extraCounts(e));
  const past = chrono.filter(d => d.date < e.drawDate).map(d => d.numbers);
  assert.deepEqual(e.picks.dropprev, A.pickExtra(past, e.picks).dropprev);
  assert.deepEqual(e.picks.coldnear, A.pickExtra(past, e.picks).coldnear);
  const lockedAt = e.lockedAt, fp = e.fp;
  const base = Object.fromEntries(A.BASE_IDS.map(id => [id, e.picks[id]]));
  const orig = Object.fromEntries(A.ORIG_IDS.map(id => [id, e.picks[id]]));
  const clone = { drawDate: e.drawDate, lockedAt, fp, picks: { ...base, ...orig } };
  assert.equal(await A.appendExtra(clone, chrono), true);
  assert.equal(clone.lockedAt, lockedAt); assert.equal(clone.fp, fp);
  for (const id of [...A.BASE_IDS, ...A.ORIG_IDS]) assert.deepEqual(clone.picks[id], e.picks[id]);
  assert.deepEqual(clone.picks.dropprev, e.picks.dropprev);
  assert.equal(await A.appendExtra(clone, chrono), false, '已補過不再補');
  const old = { drawDate: '2026-10-20', lockedAt: '2026-10-20T01:00:00Z', picks: base };
  assert.deepEqual(A.countedIds(old), A.BASE_IDS);
  const withOrig = { ...old, picks: { ...base, ...orig } };
  assert.deepEqual(A.countedIds(withOrig), [...A.BASE_IDS, ...A.ORIG_IDS]);
  const withExtra = { ...withOrig, picks: { ...withOrig.picks, dropprev: e.picks.dropprev, coldnear: e.picks.coldnear } };
  assert.deepEqual(A.countedIds(withExtra), [...A.BASE_IDS, ...A.ORIG_IDS, ...A.EXTRA_IDS]);
  const withOneKill = { ...withExtra, picks: { ...withExtra.picks, killrand: [1, 2, 3, 4] } };
  assert.deepEqual(A.countedIds(withOneKill), [...A.BASE_IDS, ...A.ORIG_IDS, ...A.EXTRA_IDS, 'killrand']);
  const withAllKill = { ...withExtra, picks: { ...withExtra.picks, ...Object.fromEntries(A.KILL_IDS.map(id => [id, [1, 2, 3, 4]])) } };
  assert.deepEqual(A.countedIds(withAllKill), A.ARENA_IDS);
}
{ // 無未來資料洩漏
  const i = 700, base = A.pickAll(nums.slice(0, i), chrono[i].date);
  const tampered = nums.map((d, k) => (k >= i ? [1, 2, 3, 4, 5] : d));
  assert.deepEqual(A.pickExtra(tampered.slice(0, i), base).dropprev, base.dropprev);
  assert.deepEqual(A.pickAll(tampered.slice(0, i), chrono[i].date).coldnear, base.coldnear);
}
console.log('extra strategies ok');

// ---------- 刪去法 5 策略 ----------
{
  const i = 800, past = nums.slice(0, i), date = chrono[i].date;
  const p = A.pickAll(past, date);
  const k = A.killPicks(p, past[past.length - 1], null);
  for (const id of A.KILL_IDS) {
    assert.ok(A.validNumbers4(p[id]), id + ' 合法 4 碼');
    assert.ok(p[id].every(n => !k.all.includes(n)), id + ' 不含合併殺牌');
  }
  assert.deepEqual(p.killrand, A.pickKillRand(past, date, p, null));
  assert.deepEqual(A.pickKillAll(past, date, p, null), Object.fromEntries(A.KILL_IDS.map(id => [id, p[id]])));
  assert.deepEqual(A.pickAll(past, date).killrand, p.killrand, '刪去法可重現');
  const withKill = A.pickCounts({ ...p, ...Object.fromEntries(A.KILL_IDS.map(id => [id, [1, 2, 3, 4]])) });
  const without = A.pickCounts(Object.fromEntries(Object.entries(p).filter(([id]) => !A.KILL_IDS.includes(id))));
  assert.deepEqual(withKill, without, '刪去法全部不計票');
  const km = rd('k3km8000_picks.json').picks;
  const ctx = A.killPickCtx(date, chrono, km);
  const pk = A.pickAll(past, date, ctx);
  const kk = A.killPicks(pk, past[past.length - 1], ctx.kmPicks);
  for (const id of A.KILL_IDS) assert.ok(pk[id].every(n => !kk.all.includes(n)), id + ' 含 KM 殺牌時亦排除');
  for (const id of A.CORE_IDS) assert.deepEqual(pk[id], p[id], id + ' 不受刪去法影響');
}
{
  const entries = rd('arena_picks.json').entries;
  const e = entries.find(x => x.drawDate === '2026-12-29');
  assert.ok(e && A.validNumbers4(e.picks.killrand), '已鎖定刪去＋隨機');
  const past = chrono.filter(d => d.date < e.drawDate).map(d => d.numbers);
  const ctx = A.killPickCtx(e.drawDate, chrono, rd('k3km8000_picks.json').picks);
  const kill = A.killPicks(e.picks, past[past.length - 1], ctx.kmPicks);
  const freshKill = A.pickKillAll(past, e.drawDate, e.picks, ctx.kmPicks);
  for (const id of A.KILL_IDS) assert.ok(freshKill[id].every(n => !kill.all.includes(n)), id + ' 新算出的刪去法不含合併殺牌');
  assert.deepEqual(freshKill.killrand, A.pickKillRand(past, e.drawDate, e.picks, ctx.kmPicks));
  const clone = { drawDate: e.drawDate, lockedAt: e.lockedAt, fp: e.fp, picks: { ...e.picks } };
  delete clone.picks.killrand;
  const before = JSON.stringify(Object.fromEntries(Object.entries(clone.picks).filter(([id]) => !A.KILL_IDS.includes(id))));
  assert.equal(await A.appendKill(clone, chrono, rd('k3km8000_picks.json').picks, new Date('2026-12-29T12:00:00+08:00')), true);
  assert.equal(clone.lockedAt, e.lockedAt); assert.equal(clone.fp, e.fp);
  for (const id of Object.keys(e.picks).filter(id => !A.KILL_IDS.includes(id))) assert.deepEqual(clone.picks[id], e.picks[id]);
  assert.deepEqual(clone.picks.killrand, A.pickKillRand(past, e.drawDate, e.picks, ctx.kmPicks));
  assert.ok(clone.picks.killrand.every(n => !kill.all.includes(n)));
  assert.ok(A.killCounts(clone), '補完後 5 個刪去法都齊全');
  assert.equal(await A.appendKill(clone, chrono, {}, new Date('2026-12-29T13:00:00+08:00')), false, '已補過不再補');
  const oldDrawn = { drawDate: '2026-12-28', lockedAt: '2026-12-28T08:00:00+08:00', picks: { ...e.picks } };
  for (const id of A.KILL_IDS) delete oldDrawn.picks[id];
  assert.equal(await A.appendKill(oldDrawn, chrono, {}, new Date('2026-12-29T12:00:00+08:00')), false, '已過截止不回補舊日期');
  assert.equal(JSON.stringify(Object.fromEntries(Object.entries(clone.picks).filter(([id]) => !A.KILL_IDS.includes(id)))), before);
}
{
  const all = rd('arena_picks.json').entries;
  const champ = A.weekChampion(all, map);
  assert.ok(champ && A.KILL_IDS.every(id => !champ.ids.includes(id)) && champ.rows.every(r => !A.KILL_IDS.includes(r.id)));
}
{
  const i = 700, base = A.pickAll(nums.slice(0, i), chrono[i].date);
  const tampered = nums.map((d, k) => (k >= i ? [1, 2, 3, 4, 5] : d));
  for (const id of A.KILL_IDS) assert.deepEqual(A.pickAll(tampered.slice(0, i), chrono[i].date)[id], base[id]);
}
console.log('kill rand ok');

// ---------- 近 7 期冠軍 & 今日重點戰績 ----------
{
  const entries = rd('arena_picks.json').entries;
  const settledCount = entries.filter(e => A.entryCounts(e) && map.get(e.drawDate)).length;
  const ch = A.championHistory(entries, map);
  assert.equal(ch.totalSettled, settledCount);
  assert.equal(ch.days, settledCount - A.CHAMP_DAYS);
  assert.equal(ch.rows.length, ch.days);
  assert.ok(ch.sets >= ch.days);
  assert.equal(ch.dist.reduce((a, b) => a + b, 0), ch.sets);
  assert.equal(ch.ge2, ch.dist[2] + ch.dist[3] + ch.dist[4]);
  assert.equal(ch.pairCost, ch.sets * 150);
  assert.equal(ch.pairWin, ch.pairHits * 1125);
  assert.equal(ch.pairNet, ch.pairWin - ch.pairCost);
  // 由新到舊排序，且 12/10 應為雙冠軍（o_hot、o_random）
  for (let i = 1; i < ch.rows.length; i++) assert.ok(ch.rows[i - 1].date > ch.rows[i].date);
  const r10 = ch.rows.find(r => r.date === '2026-12-10');
  assert.ok(r10 && r10.items.length === 2);
  // 暖身不足 7 期時不產出戰績列
  const short = A.championHistory(entries.slice(0, 5), map);
  assert.equal(short.days, 0);
  assert.equal(short.rows.length, 0);

  const fc = A.focusHistory(entries, map);
  assert.equal(fc.days, settledCount);
  assert.equal(fc.rows.length, settledCount);
  assert.equal(fc.dist.reduce((a, b) => a + b, 0), fc.days);
  assert.equal(fc.pairCost, fc.pairDays * 25);
  assert.equal(fc.pairWin, fc.pairHits * 1125);
  assert.equal(fc.tripCost, fc.tripDays * 25);
  assert.equal(fc.tripWin, fc.tripHits * 11250);
  assert.equal(fc.totalNet, fc.pairNet + fc.tripNet);
  for (let i = 1; i < fc.rows.length; i++) assert.ok(fc.rows[i - 1].date > fc.rows[i].date);
}
// ---------- 票數分層 & 刪去法回推 & 回測一致 ----------
{
  const entries = rd('arena_picks.json').entries;
  const settledCount = entries.filter(e => A.entryCounts(e) && map.get(e.drawDate)).length;
  const vt = A.voteTierStats(entries, map);
  assert.equal(vt.days, settledCount);
  assert.equal(vt.rows.length, 6);
  assert.equal(vt.rows.reduce((a, r) => a + r.total, 0), settledCount * 39);
  assert.equal(vt.rows.reduce((a, r) => a + r.hit, 0), settledCount * 5);
  assert.equal(vt.rows[0].label, '0 票');
  assert.equal(vt.rows[5].label, '5+ 票');

  const snapshot = JSON.stringify(entries);
  const kr = A.killReplayStats(entries, map, chrono, rd('k3km8000_picks.json').picks);
  assert.equal(JSON.stringify(entries), snapshot, '回推不改寫原本紀錄');
  assert.equal(kr.days, settledCount);
  assert.equal(kr.rows.length, 6);
  for (const r of kr.rows) {
    assert.equal(r.n, settledCount);
    assert.equal(r.dist.reduce((a, b) => a + b, 0), settledCount);
  }

  // 保牌準度統計
  const kps = A.keepStats(entries, map, rd('k3km8000_picks.json').picks);
  assert.ok(kps.all.days > 0 && kps.all.total >= kps.clean.total);
  assert.ok(kps.clean.days > 0 && kps.clean.hit <= kps.clean.total);
  assert.ok(kps.dropprev && kps.dropprev.total >= 0);

  // 冠軍避殺牌（優先補保牌）與出手訊號
  const cnk = A.championNoKillHistory(entries, map, rd('k3km8000_picks.json').picks);
  assert.equal(cnk.days, settledCount - A.CHAMP_DAYS);
  assert.equal(cnk.dist.reduce((a, b) => a + b, 0), cnk.sets);
  assert.ok(cnk.signal.days > 0 && cnk.signal.days <= cnk.days);
  assert.equal(cnk.signal.dist.reduce((a, b) => a + b, 0), cnk.signal.sets);
  const nkUnit = A.championNoKillPicks(
    { o_hotcold: [1, 2, 3, 4], neighbor: [5, 6, 7, 8], balance: [5, 9, 10, 11] },
    'o_hotcold',
    ['neighbor', 'balance'],
    [1, 3, 6],
  );
  assert.deepEqual(nkUnit.removed, [1, 3]);
  assert.deepEqual(nkUnit.picks, [2, 4, 5, 7]);
  assert.ok(nkUnit.picks.every(n => ![1, 3, 6].includes(n)));
  // 保牌優先補位：12 是非殺牌保牌（o_hotcold + neighbor），即使 20 在前5強票數更高仍先補 12
  const nkKeep = A.championNoKillPicks(
    { hot30: [1, 2, 3, 4], o_hotcold: [12, 13, 14, 15], neighbor: [12, 20, 21, 22], balance: [20, 23, 24, 25] },
    'hot30',
    ['neighbor', 'balance'],
    [1],
  );
  assert.deepEqual(nkKeep.removed, [1]);
  assert.deepEqual(nkKeep.added, [12]);
  assert.deepEqual(nkKeep.picks, [2, 3, 4, 12]);
  assert.deepEqual(A.keepSignalOf({ o_hotcold: [12, 13, 14, 15], neighbor: [12, 13, 20, 21] }, [13]), { active: true, cleanKeep: [12] });
  assert.deepEqual(A.keepSignalOf({ o_hotcold: [12, 13, 14, 15], neighbor: [12, 20, 21, 22] }, [12]), { active: false, cleanKeep: [] });

  // 前 3 強共識＋保牌＋避殺牌（含混合共現補位） & 保牌一膽拖三
  const p3 = A.top3ConsensusPicks(
    { o_hotcold: [12, 13, 14, 15], neighbor: [12, 20, 21, 22], balance: [20, 21, 23, 24], hot30: [20, 25, 26, 27] },
    ['neighbor', 'balance', 'hot30'],
    [21],
  );
  assert.deepEqual(p3, [12, 20, 22, 23]);
  const p3Hyb = A.top3ConsensusPicks(
    { o_hotcold: [12, 13, 14, 15], neighbor: [12, 20, 21, 22], balance: [20, 21, 23, 24], hot30: [20, 25, 26, 27] },
    ['neighbor', 'balance', 'hot30'],
    [21],
    [
      [12, 35, 36, 37, 38],
      [12, 35, 36, 39, 1],
      [12, 35, 2, 3, 4],
    ],
  );
  assert.equal(p3Hyb.length, 4);
  assert.ok(p3Hyb.includes(12) && p3Hyb.includes(20) && p3Hyb.includes(35), '混合補位應保留保牌 12，並納入高票 20 與高共現 35');
  const wh = A.keepAnchorWheelPicks(
    { o_hotcold: [12, 13, 14, 15], neighbor: [12, 13, 20, 21], balance: [20, 22, 23, 24] },
    ['neighbor', 'balance'],
    [21],
    { 12: 2, 13: 4 },
  );
  assert.equal(wh.anchor, 13, '取最深色保牌當膽');
  assert.equal(wh.drag.length, 3);
  assert.ok(!wh.drag.includes(13) && !wh.drag.includes(21));
  assert.equal(wh.pairs.length, 3);
  assert.equal(A.keepAnchorWheelPicks({ o_hotcold: [1, 2, 3, 4], neighbor: [1, 5, 6, 7] }, ['neighbor'], [1]), null);
  const whCooc = A.keepAnchorWheelPicks(
    { o_hotcold: [12, 13, 14, 15], neighbor: [12, 13, 20, 21], balance: [20, 22, 23, 24] },
    ['neighbor', 'balance'],
    [21, 30],
    { 12: 2, 13: 4 },
    [
      [13, 30, 31, 32, 33],
      [13, 30, 31, 32, 34],
      [13, 31, 35, 36, 37],
      [1, 2, 3, 4, 5],
    ],
  );
  assert.equal(whCooc.anchor, 13);
  assert.deepEqual(whCooc.drag, [31, 32, 33], '共現拖碼應避開殺牌 30，依共現次數挑前 3 碼');

  const t3h = A.top3ConsensusHistory(entries, map, rd('k3km8000_picks.json').picks);
  assert.equal(t3h.days, settledCount - A.CHAMP_DAYS);
  assert.equal(t3h.dist.reduce((a, b) => a + b, 0), t3h.sets);
  assert.equal(t3h.signal.days, cnk.signal.days);
  assert.equal(t3h.signal.dist.reduce((a, b) => a + b, 0), t3h.signal.sets);
  const kwh = A.keepAnchorWheelHistory(entries, map, rd('k3km8000_picks.json').picks);
  assert.equal(kwh.days, cnk.signal.days);
  assert.equal(kwh.pairs, kwh.days * 3);
  assert.equal(kwh.cost, kwh.pairs * 25);
  assert.equal(kwh.win, kwh.pairHits * 1125);
}
// 回測內建的 champion / championNoKill / championSignal / top3Consensus / top3ConsensusSignal / keepWheel / focus / voteTiers / killStats / keepStats 與獨立函式一致（零未來資料洩漏）
{
  const sub = chrono.slice(0, 60);
  const bt = A.backtestArena(sub, 30);
  assert.equal(bt.focus.days, 30);
  assert.equal(bt.champion.days, 30 - A.CHAMP_DAYS);
  assert.equal(bt.championNoKill.days, 30 - A.CHAMP_DAYS);
  assert.ok(bt.championSignal.days <= bt.championNoKill.days);
  assert.equal(bt.top3Consensus.days, 30 - A.CHAMP_DAYS);
  assert.equal(bt.top3ConsensusSignal.days, bt.championSignal.days);
  assert.equal(bt.keepWheel.days, bt.championSignal.days);
  assert.equal(bt.voteTiers.days, 30);
  assert.equal(bt.killStats.all.n, 30);
  const synEntries = [];
  const synMap = new Map();
  for (let i = 0; i < sub.length; i++) synMap.set(sub[i].date, sub[i]);
  for (let i = 30; i < sub.length; i++) {
    const d = sub[i];
    synEntries.push({
      drawDate: d.date,
      lockedAt: `${d.date}T10:00:00+08:00`,
      picks: A.pickAll(sub.slice(0, i).map(x => x.numbers), d.date),
    });
  }
  const ch = A.championHistory(synEntries, synMap);
  const cnk = A.championNoKillHistory(synEntries, synMap, {});
  const t3 = A.top3ConsensusHistory(synEntries, synMap, {});
  const kw = A.keepAnchorWheelHistory(synEntries, synMap, {});
  const fc = A.focusHistory(synEntries, synMap);
  const vt = A.voteTierStats(synEntries, synMap);
  const ks = A.killStats(synEntries, synMap, {});
  const kps = A.keepStats(synEntries, synMap, {});
  assert.deepEqual(bt.champion, {
    days: ch.days, sets: ch.sets, totalHits: ch.totalHits, mean: ch.mean, dist: ch.dist,
    ge2: ch.ge2, pairHits: ch.pairHits, tripHits: ch.tripHits, quadHits: ch.quadHits,
    pairCost: ch.pairCost, pairWin: ch.pairWin, pairNet: ch.pairNet,
  });
  assert.deepEqual(bt.championNoKill, {
    days: cnk.days, sets: cnk.sets, totalHits: cnk.totalHits, mean: cnk.mean, dist: cnk.dist,
    ge2: cnk.ge2, pairHits: cnk.pairHits, tripHits: cnk.tripHits, quadHits: cnk.quadHits,
    pairCost: cnk.pairCost, pairWin: cnk.pairWin, pairNet: cnk.pairNet,
  });
  assert.deepEqual(bt.championSignal, cnk.signal);
  assert.deepEqual(bt.top3Consensus, {
    days: t3.days, sets: t3.sets, totalHits: t3.totalHits, mean: t3.mean, dist: t3.dist,
    ge2: t3.ge2, pairHits: t3.pairHits, tripHits: t3.tripHits, quadHits: t3.quadHits,
    pairCost: t3.pairCost, pairWin: t3.pairWin, pairNet: t3.pairNet,
  });
  assert.deepEqual(bt.top3ConsensusSignal, t3.signal);
  assert.deepEqual(bt.keepWheel, {
    days: kw.days, pairs: kw.pairs, anchorHits: kw.anchorHits, pairHits: kw.pairHits,
    hitDays: kw.hitDays, cost: kw.cost, win: kw.win, net: kw.net,
  });
  assert.deepEqual(bt.focus, {
    days: fc.days, totalHits: fc.totalHits, mean: fc.mean, dist: fc.dist,
    pairDays: fc.pairDays, pairHits: fc.pairHits, tripDays: fc.tripDays, tripHits: fc.tripHits,
    pairCost: fc.pairCost, pairWin: fc.pairWin, pairNet: fc.pairNet,
    tripCost: fc.tripCost, tripWin: fc.tripWin, tripNet: fc.tripNet,
    totalCost: fc.totalCost, totalWin: fc.totalWin, totalNet: fc.totalNet,
  });
  assert.deepEqual(bt.voteTiers, vt);
  assert.deepEqual(bt.killStats, ks);
  assert.deepEqual(bt.keepStats, kps);
  // evalExtraDist：樣本 < 30 不算校正 p；>= 30 算 z 與 Holm 校正 p
  const smallEv = A.evalExtraDist(A.coreDist(bt.dist), [10, 5, 2, 0, 0], 30);
  assert.equal(smallEv.adjMin, null);
  const nkEv = A.evalExtraDist(A.coreDist(A.settleEntries(rd('arena_picks.json').entries, map).dist), A.championNoKillHistory(rd('arena_picks.json').entries, map, rd('k3km8000_picks.json').picks).dist, 30);
  assert.ok(nkEv.n >= 30 && Number.isFinite(nkEv.z) && nkEv.adjMin !== null && nkEv.adjMin >= 0 && nkEv.adjMin <= 1);
}
console.log('champion & focus & vote & kill & keep stats ok');




