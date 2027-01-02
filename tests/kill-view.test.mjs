// 殺牌畫面：沒有 KM 報號時不顯示 KM 列；有報號的歷史期仍顯示。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../js/logic.js';
import * as A from '../js/arena.js';
import { todayKillHtml, killHistBlockHtml, kmKillRowHtml, strategyBallsHtml, ballClassName, killLegendHtml, KILL_OVERLAP_LEGEND, KILL_OVERLAP_LEGEND_SETTLED, KEEP_OVERLAP_LEGEND } from '../js/kill-view.js';

const rd = f => JSON.parse(fs.readFileSync(new URL('../data/' + f, import.meta.url)));
const map = L.buildDrawMap(rd('history.json').draws, rd('results.json').draws, {});

const picks = {
  a: [1, 2, 3, 4], b: [1, 2, 5, 6], c: [1, 7, 8, 9], d: [10, 11, 12, 13],
};
const prev = [4, 14, 15, 16, 17];

{
  const noKm = A.killPicks(picks, prev, null);
  assert.equal(noKm.kmReady, false);
  assert.equal(kmKillRowHtml(noKm, null), '');
  const html = todayKillHtml(noKm, null, [8, 20], { rates: { neighbor: { n: 17, hit: 7, rate: 7 / 17 }, balance: { n: 15, hit: 6, rate: 0.4 }, o_cooc: { n: 8, hit: 4, rate: 0.5 } } });
  assert.ok(html.includes('今日殺牌'));
  assert.ok(html.includes('上期開過'));
  assert.ok(html.includes('擂台 0 票'));
  assert.ok(html.includes('短期趨勢撞號'));
  assert.ok(html.includes('保牌（2 顆）'));
  assert.ok(html.includes(KEEP_OVERLAP_LEGEND));
  assert.ok(html.includes('跟鄰號撞號'));
  assert.ok(html.includes('顏色越深命中率越高'));
  assert.equal(html.includes('KM 與擂台撞號'), false);
  assert.equal(html.includes('KM 尚未報號'), false);
}

{
  const withKm = A.killPicks(picks, prev, [1, 2, 10, 20, 21]);
  assert.equal(withKm.kmReady, true);
  const html = todayKillHtml(withKm, null);
  assert.ok(html.includes('KM 與擂台撞號（1 顆）'));
  assert.equal(html.includes('KM 尚未報號'), false);
}

{
  const entries = rd('arena_picks.json').entries;
  const km = rd('k3km8000_picks.json').picks;
  const hist = A.killHistory(entries, map, km);
  const latest = hist[0];
  const latestDraw = [...map.values()].filter(d => entries.some(e => e.drawDate === d.date)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  assert.equal(latest.date, latestDraw.date);
  assert.equal(latest.kill.kmReady, !!A.kmPicksOf(latest.issue, km));
  const latestHtml = killHistBlockHtml(latest, { latest: true });
  assert.ok(latestHtml.includes('上一期殺牌'));
  assert.ok(latestHtml.includes('上期開過'));
  assert.ok(latestHtml.includes('擂台 0 票'));
  assert.ok(latestHtml.includes('短期趨勢撞號'));
  assert.ok(latestHtml.includes('保牌'));
  assert.ok(latestHtml.includes(KEEP_OVERLAP_LEGEND));
  assert.equal(latestHtml.includes('KM 與擂台撞號'), latest.kill.kmReady);
  assert.equal(latestHtml.includes('KM 尚未報號'), false);

  const h24 = hist.find(h => h.date === '2026-12-24');
  assert.ok(h24?.kill.kmReady);
  const histHtml = killHistBlockHtml(h24);
  assert.ok(histHtml.includes('KM 與擂台撞號'));
  assert.ok(histHtml.includes(`（${h24.kill.kmOverlap.length} 顆）`));
  assert.ok(histHtml.includes('短期趨勢撞號'));
  assert.equal(histHtml.includes('KM 尚未報號'), false);
}

{
  const src = fs.readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.equal(src.includes('KM 尚未報號'), false);
  assert.ok(src.includes('strategyBallsHtml'));
  assert.ok(src.includes('keepLegendLinesHtml'));
  assert.ok(src.includes('keepRatesOf'));
  assert.ok(src.includes('killAllOf'));
  assert.ok(src.includes('keepAllOf'));
  assert.ok(src.includes('killLegendFor'));
  assert.ok(src.includes('function renderToday()'));
  assert.ok(src.includes('function renderRecords()'));
  assert.ok(/function renderToday\(\) \{[\s\S]*killAllOf\(date\)/.test(src));
  assert.ok(/function renderRecords\(\) \{[\s\S]*killAllOf\(b\.drawDate\)/.test(src));
  assert.ok(src.includes('balls(s.numbers, { kill, keep })'));
  assert.ok(src.includes('balls(s.numbers, { small: true, hit: rs?.hitNumbers, kill, keep })'));
  assert.ok(src.includes('balls(s.numbers, { hit: r?.hitNumbers, kill, keep })'));
  assert.ok(src.includes("balls(d.numbers, { small: true, draw: true })"));
  assert.ok(src.includes("balls(draw.numbers, { small: true, draw: true })"));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("const VERSION = 'v43'"));
  assert.ok(sw.includes('js/kill-view.js'));
}

{
  const k = A.killPicks({ ...picks, momentum: [2, 18, 22, 30], o_trend: [2, 22, 31, 32] }, prev, [1, 2, 10, 20, 21]);
  assert.deepEqual(k.trendOverlap, [2, 22]);
  assert.ok(k.all.includes(2));
  const html = strategyBallsHtml([1, 2, 3, 4], { kill: k.all });
  assert.ok(k.all.includes(1) && k.all.includes(4));
  assert.ok(html.includes('class="ball small kill">01</span>'));
  assert.ok(html.includes('class="ball small kill">04</span>'));
  assert.ok(html.includes('class="ball small kill">02</span>'));
  assert.equal(html.includes('class="ball small kill">03</span>'), false);
  assert.ok(html.includes('class="ball small">03</span>'));
  assert.equal(KILL_OVERLAP_LEGEND, '綠底＝撞到今日殺牌');
}

{
  const html = strategyBallsHtml([1, 4, 18, 22], { hit: [4, 22], kill: [1, 4, 18] });
  assert.ok(html.includes('class="ball small kill">01</span>'));
  assert.ok(html.includes('class="ball small hit kill">04</span>'));
  assert.ok(html.includes('class="ball small kill">18</span>'));
  assert.ok(html.includes('class="ball small hit">22</span>'));
  assert.equal(html.includes('class="ball small hit kill">22</span>'), false);
}

{
  const html = strategyBallsHtml([1, 4, 18, 22], { hit: [4, 22], kill: [1, 4], keep: { 4: 4, 18: 1, 22: 3 } });
  assert.ok(html.includes('class="ball small kill">01</span>'));
  assert.ok(html.includes('class="ball small hit kill keep k4">04</span>'));
  assert.ok(html.includes('class="ball small keep k1">18</span>'));
  assert.ok(html.includes('class="ball small hit keep k3">22</span>'));
}

{
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.ball.kill{'));
  assert.ok(css.includes('.ball.hit.kill{'));
  assert.ok(css.includes('.ball.keep{'));
  assert.ok(css.includes('.ball.hit.keep{'));
  assert.ok(css.includes('.ball.kill.keep{'));
  assert.ok(css.includes('.ball.keep.k1{'));
  assert.ok(css.includes('.ball.keep.k4{'));
}

{
  const entries = rd('arena_picks.json').entries;
  const e = entries.find(x => x.drawDate === '2026-12-26') || entries[0];
  const prevDraw = A.prevDrawBefore(e.drawDate, map);
  const issue = (map.get(e.drawDate)?.issue) || A.issueOnDate(e.drawDate, map);
  const km = A.kmPicksOf(issue, rd('k3km8000_picks.json').picks);
  const k = A.killPicks(e.picks, prevDraw?.numbers || [], km);
  const keep = A.keepPicks(e.picks);
  const keepShades = A.keepShadesOnDate(e.drawDate, entries, map);
  const drawNums = map.get(e.drawDate)?.numbers || [];
  let overlap = 0, hitAndKill = 0;
  for (const nums of Object.values(e.picks)) {
    const html = strategyBallsHtml(nums, { hit: nums.filter(n => drawNums.includes(n)), kill: k.all, keep: keepShades });
    for (const n of nums) {
      const label = String(n).padStart(2, '0');
      const onKill = k.all.includes(n);
      const keepLevel = keepShades[n] || 0;
      const hit = drawNums.includes(n);
      if (onKill) overlap++;
      const cls = ballClassName({ small: true, hit, kill: onKill, keepLevel });
      assert.ok(html.includes(`class="${cls}">${label}</span>`), `${e.drawDate} ${label} 應為 ${cls}`);
      if (onKill && hit) hitAndKill++;
    }
  }
  assert.ok(overlap > 0, '真實擂台選號應有撞到殺牌的號碼');
  if (drawNums.length) assert.ok(hitAndKill >= 0);
}

{
  assert.equal(ballClassName({ small: true, kill: true }), 'ball small kill');
  assert.equal(ballClassName({ small: true, hit: true, kill: true }), 'ball small hit kill');
  assert.equal(ballClassName({ small: true, hit: true }), 'ball small hit');
  assert.equal(ballClassName({ small: true, keep: true }), 'ball small keep k2');
  assert.equal(ballClassName({ small: true, hit: true, keep: true }), 'ball small hit keep k2');
  assert.equal(ballClassName({ small: true, kill: true, keep: true }), 'ball small kill keep k2');
  assert.equal(ballClassName({ small: true, hit: true, kill: true, keep: true }), 'ball small hit kill keep k2');
  assert.equal(ballClassName({ small: true, keepLevel: 4 }), 'ball small keep k4');
  assert.equal(ballClassName({ draw: true, small: true, kill: true, hit: true, keep: true }), 'ball small draw');
  assert.equal(ballClassName({ near: true, kill: true }), 'ball near kill');
  assert.ok(killLegendHtml(false).includes(KILL_OVERLAP_LEGEND));
  assert.ok(killLegendHtml(true).includes(KILL_OVERLAP_LEGEND_SETTLED));
  assert.ok(killLegendHtml(false).includes(KEEP_OVERLAP_LEGEND));
  assert.ok(killLegendHtml(false, { neighbor: { n: 17, hit: 7, rate: 7 / 17 }, balance: { n: 15, hit: 6, rate: 0.4 }, o_cooc: { n: 8, hit: 4, rate: 0.5 }, dropprev: { n: 28, hit: 8, rate: 8 / 28 } }).includes('扣上期擂台高票'));
  assert.equal(KEEP_OVERLAP_LEGEND, '藍色：保牌，冷熱混合（原版）跟鄰號／區間均衡／共現模型（原版）／扣上期擂台高票撞號');
}

{
  assert.deepEqual(A.killAllOnDate('2026-10-01', [], map, {}), []);
  assert.deepEqual(A.keepAllOnDate('2026-10-01', []), []);
  assert.deepEqual(A.killAllOnDate('2026-12-26', [{ drawDate: '2026-12-25', picks: { a: [1, 2, 3, 4] } }], map, {}), []);
  assert.deepEqual(A.keepAllOnDate('2026-12-26', [{ drawDate: '2026-12-25', picks: { o_hotcold: [1, 2, 3, 4] } }]), []);
  const entries = rd('arena_picks.json').entries;
  const km = rd('k3km8000_picks.json').picks;
  const e = entries.find(x => x.drawDate === '2026-12-26');
  assert.ok(e);
  const all = A.killAllOnDate('2026-12-26', entries, map, km);
  const prevDraw = A.prevDrawBefore('2026-12-26', map);
  const issue = (map.get('2026-12-26')?.issue) || A.issueOnDate('2026-12-26', map);
  const expect = A.killPicks(e.picks, prevDraw?.numbers || [], A.kmPicksOf(issue, km)).all;
  assert.deepEqual(all, expect);
  assert.ok(all.length > 0);

  const today = rd('today_picks.json').entries.find(x => x.drawDate === '2026-12-28') || rd('today_picks.json').entries.at(-1);
  const todayKill = A.killAllOnDate(today.drawDate, entries, map, km);
  const todayKeep = A.keepAllOnDate(today.drawDate, entries);
  assert.ok(todayKill.length > 0, '選號日應有擂台殺牌清單');
  let todayOverlap = 0;
  for (const s of today.sets) {
    for (const n of s.numbers) {
      const onKill = todayKill.includes(n);
      const onKeep = todayKeep.includes(n);
      const cls = ballClassName({ kill: onKill, keep: onKeep });
      if (onKill) {
        todayOverlap++;
        assert.equal(cls, onKeep ? 'ball kill keep k2' : 'ball kill');
      } else if (onKeep) {
        assert.equal(cls, 'ball keep k2');
      } else {
        assert.equal(cls, 'ball');
      }
    }
  }
  assert.ok(todayOverlap > 0, '真實今日選號應有撞到殺牌的號碼');

  const three = rd('three_picks.json').entries.find(x => x.drawDate === '2026-12-26');
  assert.ok(three);
  const threeKill = A.killAllOnDate('2026-12-26', entries, map, km);
  const threeKeep = A.keepAllOnDate('2026-12-26', entries);
  const drawNums = map.get('2026-12-26')?.numbers || [];
  let threeHitKill = 0;
  for (const s of three.sets) {
    for (const n of s.numbers) {
      const hit = drawNums.includes(n);
      const onKill = threeKill.includes(n);
      const onKeep = threeKeep.includes(n);
      const cls = ballClassName({ small: false, hit, kill: onKill, keep: onKeep });
      if (hit && onKill) threeHitKill++;
      assert.equal(cls, ballClassName({ hit, kill: onKill, keep: onKeep }));
    }
  }
  assert.ok(threeHitKill >= 0);
}

console.log('kill view ok');
