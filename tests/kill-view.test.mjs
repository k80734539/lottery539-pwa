// 殺牌畫面：沒有 KM 報號時不顯示 KM 列；有報號的歷史期仍顯示。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../js/logic.js';
import * as A from '../js/arena.js';
import { todayKillHtml, killHistBlockHtml, kmKillRowHtml } from '../js/kill-view.js';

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
  const html = todayKillHtml(noKm, null);
  assert.ok(html.includes('今日殺牌'));
  assert.ok(html.includes('上期開過'));
  assert.ok(html.includes('擂台 0 票'));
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
  assert.equal(latest.date, '2026-12-26');
  assert.equal(latest.kill.kmReady, false);
  const latestHtml = killHistBlockHtml(latest, { latest: true });
  assert.ok(latestHtml.includes('上一期殺牌'));
  assert.ok(latestHtml.includes('上期開過'));
  assert.ok(latestHtml.includes('擂台 0 票'));
  assert.equal(latestHtml.includes('KM 與擂台撞號'), false);
  assert.equal(latestHtml.includes('KM 尚未報號'), false);

  const h24 = hist.find(h => h.date === '2026-12-24');
  assert.ok(h24?.kill.kmReady);
  const histHtml = killHistBlockHtml(h24);
  assert.ok(histHtml.includes('KM 與擂台撞號'));
  assert.ok(histHtml.includes(`（${h24.kill.kmOverlap.length} 顆）`));
  assert.equal(histHtml.includes('KM 尚未報號'), false);
}

{
  const src = fs.readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.equal(src.includes('KM 尚未報號'), false);
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("const VERSION = 'v29'"));
  assert.ok(sw.includes('js/kill-view.js'));
}

console.log('kill view ok');
