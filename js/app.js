import * as L from './logic.js';
import * as S from './store.js';
import * as A from './arena.js';
import * as H from './lehe.js';
import { suggest } from './suggest.js';
import * as G from './chart.js';
import * as Y from './sync.js';
import * as T from './track.js';
import * as TH from './three.js';
import { todayKillHtml, killHistBlockHtml, strategyBallsHtml, ballClassName, killBallsHtml, keepBallsHtml, killLegendHtml, keepLegendLinesHtml, keepLevelOf } from './kill-view.js';

const $ = s => document.querySelector(s);
const view = $('#view');
let tab = 'today';
let drawMap = new Map();
let drawChrono = [];
let rng;
try { rng = L.cryptoRng(); } catch { rng = Math.random; }
let btResult = null; // 歷史回測（僅記憶體）
let drawsShown = 40;
let drawsQuery = '';
let syncState = { status: 'idle', msg: '' };
let arenaTab = 'today';
let serverArena = []; // 伺服器鎖定的擂台紀錄（近 7 期冠軍用，手機與電腦一致）
let arenaBt = null; // 擂台歷史回測（僅記憶體）

const NOTICE = `<div class="card notice"><b>請先讀這段：</b>開獎是彼此獨立的隨機事件，<b>沒有任何選號方法能提高中獎機率</b>。本 App 只負責<b>紀錄、對獎與花費管理</b>，不是預測工具，也不含任何「AI 預測」。長期買彩券的期望值是負的，請只用玩樂預算。</div>`;

// ---------- 資料 ----------
let historyRows = [];
async function loadHistory() {
  try {
    const r = await fetch('data/history.json');
    historyRows = (await r.json()).draws;
  } catch (e) { historyRows = []; }
}
function rebuild() {
  drawMap = L.buildDrawMap(historyRows, S.state.remote.draws, S.state.manualResults);
  drawChrono = L.drawsChrono(drawMap);
}
function batchOf(date) { return S.state.batches.find(b => b.drawDate === date); }
function sortedBatches() { return [...S.state.batches].sort((a, b) => (a.drawDate < b.drawDate ? 1 : -1)); }
function summary() { return L.summarize(S.state.batches, drawMap); }
function monthCommitted(month) { return summary().byMonth[month]?.spend || 0; }

async function sync(manual = false) {
  syncState = { status: 'loading', msg: '同步中…' };
  if (tab === 'draws') render();
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('data/results.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(to);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (r.headers.get('x-from-cache')) throw new Error('offline');
    const j = await r.json();
    if (!Array.isArray(j.draws)) throw new Error('格式錯誤');
    const draws = j.draws.filter(d => L.validNumbers(d.numbers) && /^\d{4}-\d{2}-\d{2}$/.test(d.date));
    S.state.remote = { draws: mergeDraws(S.state.remote.draws, draws), updated: j.updated || null, fetchedAt: new Date().toISOString() };
    S.save(); rebuild();
    syncState = { status: 'ok', msg: '已同步' };
    if (manual) toast('已同步開獎資料');
  } catch (e) {
    syncState = { status: 'fail', msg: '無法取得最新開獎（離線或來源異常），改用手機內已存的資料；也可手動輸入開獎號碼。' };
    if (manual) toast('同步失敗，使用已存資料');
  }
  // 直接向台灣彩券官網抓最新開獎（不必等 GitHub Actions）；失敗不影響其他資料
  try {
    const off = await fetchOfficial();
    if (off.length) {
      const before = S.state.remote.draws.length;
      S.state.remote.draws = mergeDraws(S.state.remote.draws, off);
      S.state.remote.fetchedAt = new Date().toISOString();
      S.save(); rebuild();
      if (syncState.status !== 'ok') syncState = { status: 'ok', msg: '已從官網同步' };
      if (manual && S.state.remote.draws.length > before) toast('已從官網取得最新開獎');
    }
  } catch (e) { /* 官網失敗：保留 results.json／已存資料 */ }
  await mergeServerArena();
  await mergeServerLehe();
  await mergeServerToday();
  await mergeServerThree();
  await ensureArena();
  render();
}
const OFFICIAL = 'https://api.taiwanlottery.com/TLCAPIWeB/Lottery/Daily539Result';
function monthKeys(n = 2) {
  const tw = new Date(Date.now() + 8 * 3600e3); let y = tw.getUTCFullYear(), m = tw.getUTCMonth() + 1; const out = [];
  for (let i = 0; i < n; i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (--m === 0) { m = 12; y--; } }
  return out;
}
function compactIssue(p) { const t = String(p ?? '').trim(); return /^\d{9}$/.test(t) ? t.slice(0, 3) + t.slice(-3) : t; }
async function fetchOfficial() {
  const out = [];
  for (const month of monthKeys(2)) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(`${OFFICIAL}?month=${month}&pageSize=100`, { cache: 'no-store', signal: ctl.signal });
      if (!r.ok) continue;
      const j = await r.json();
      if (Number(j.rtCode) !== 0) continue;
      const rows = j.content?.daily539Res;
      if (!Array.isArray(rows)) continue;
      for (const it of rows) {
        const nums = (it.drawNumberSize || it.drawNumberAppear || []).map(Number).sort((a, b) => a - b);
        const date = String(it.lotteryDate || '').slice(0, 10);
        if (L.validNumbers(nums) && /^\d{4}-\d{2}-\d{2}$/.test(date)) out.push({ issue: compactIssue(it.period), date, numbers: nums });
      }
    } catch {} finally { clearTimeout(to); }
  }
  return out;
}
function mergeDraws(oldList = [], add = []) {
  const m = new Map();
  for (const d of oldList) if (d && L.validNumbers(d.numbers) && /^\d{4}-\d{2}-\d{2}$/.test(d.date)) m.set(d.date, d);
  for (const d of add) m.set(d.date, d);
  return [...m.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}
/** 合併伺服器（GitHub Actions）每天自動鎖定的擂台選號：本機沒有就補上；兩邊都有且不同，保留較早鎖定者。 */
async function mergeServerArena() {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('data/arena_picks.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(to);
    if (!r.ok) return;
    const j = await r.json();
    if (!Array.isArray(j.entries)) return;
    serverArena = j.entries.filter(se => se && /^\d{4}-\d{2}-\d{2}$/.test(se.drawDate) && A.entryCounts(se));
    let changed = false;
    for (const se of j.entries) {
      if (!se || !/^\d{4}-\d{2}-\d{2}$/.test(se.drawDate) || !A.entryCounts(se)) continue;
      const entry = { ...se, source: 'server' };
      const i = S.state.arena.entries.findIndex(e => e.drawDate === se.drawDate);
      if (i < 0) { S.state.arena.entries.push(entry); changed = true; continue; }
      const le = S.state.arena.entries[i];
      const same = A.ARENA_IDS.every(id => (le.picks?.[id] || []).join() === (se.picks[id] || []).join());
      const sameBase = A.BASE_IDS.every(id => (le.picks?.[id] || []).join() === se.picks[id].join());
      if (!same && (!A.entryCounts(le) || Date.parse(se.lockedAt) < Date.parse(le.lockedAt))) { S.state.arena.entries[i] = entry; changed = true; }
      // 伺服器替同一筆紀錄補上了「你的策略」或兩個衍生策略：本機還沒有就一起採用
      else if (sameBase) {
        let next = le;
        if (A.origCounts(se) && !A.origCounts(le)) next = { ...next, picks: { ...next.picks, ...se.picks }, origLockedAt: se.origLockedAt, origFp: se.origFp, origHistCount: se.origHistCount };
        if (A.extraCounts(se) && !A.extraCounts(next)) next = { ...next, picks: { ...next.picks, ...Object.fromEntries(A.EXTRA_IDS.map(id => [id, se.picks[id]])) } };
        const addKill = Object.fromEntries(A.KILL_IDS.filter(id => A.validNumbers4(se.picks?.[id]) && !A.validNumbers4(next.picks?.[id])).map(id => [id, se.picks[id]]));
        if (Object.keys(addKill).length) next = { ...next, picks: { ...next.picks, ...addKill } };
        if (next !== le) { S.state.arena.entries[i] = next; changed = true; }
      }
    }
    if (changed) S.save();
  } catch {}
}

let serverToday = []; // 伺服器每日自動產生的「今日」3 組
/** 採用伺服器每日自動產生的「今日」選號：下一期沒有或只是沒動過的草稿就採用（鎖定、全部沒買）；過去日期只補本機沒有的。 */
async function mergeServerToday() {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('data/today_picks.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(to);
    if (!r.ok) return;
    const j = await r.json();
    if (!Array.isArray(j.entries)) return;
    serverToday = j.entries.filter(L.serverTodayValid);
    applyServerToday();
  } catch {}
}
let serverThree = []; // 伺服器每日自動產生的「三顆選號」3 組（每組 3 顆）
async function mergeServerThree() {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('data/three_picks.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(to);
    if (!r.ok) return;
    const j = await r.json();
    if (Array.isArray(j.entries)) serverThree = j.entries.filter(TH.serverThreeValid);
  } catch {}
}
function threeBought(date, strategy) { return S.state.threeBought?.[date]?.[strategy] === true; }
function toggleThreeBought(date, strategy) {
  S.state.threeBought = S.state.threeBought || {};
  const m = { ...(S.state.threeBought[date] || {}) };
  m[strategy] = m[strategy] !== true;
  S.state.threeBought[date] = m; S.save();
  return m[strategy];
}
function threeRows(e) {
  const draw = drawMap.get(e.drawDate);
  const kill = killAllOf(e.drawDate);
  const keep = keepShadesOfDate(e.drawDate);
  return e.sets.map(s => {
    const r = draw ? TH.settleThree(s, draw.numbers) : null;
    const bought = threeBought(e.drawDate, s.strategy);
    return `<div class="setrow">
      <div class="row between"><span class="tag">🤖 ${TH.THREE_STRATEGIES[s.strategy]}</span>
        ${r ? `<span class="tag ${r.triple ? 'ok' : ''}">中 ${r.matches} 顆${r.triple ? ' 🎉三合！' + (bought ? ' ・' + L.money(TH.THREE_PRIZE) : '') : ''}</span>` : `<span class="small-print">${bought ? '有買' : '沒買'}</span>`}</div>
      <div class="row between" style="margin-top:6px">${balls(s.numbers, { hit: r?.hitNumbers, kill, keep })}
        <button class="small" data-act="threebuy" data-d="${e.drawDate}" data-s="${s.strategy}">${bought ? '✅ 有買' : '⬜ 沒買'}</button></div>
      ${r ? `<div class="small-print" style="margin-top:4px">${bought ? '有買' + (r.triple ? '' : '・沒中獎') : '沒買（不計花費）'}</div>` : ''}</div>`;
  }).join('');
}
function threeCard() {
  const date = L.nextDrawDate();
  const cur = serverThree.find(e => e.drawDate === date);
  const past = serverThree.filter(e => e.drawDate < date && drawMap.get(e.drawDate)).sort((a, b) => (a.drawDate < b.drawDate ? 1 : -1))[0];
  let html = `<div class="card" id="threecard"><div class="row between"><h2 style="margin:0">🎯 三顆選號</h2>${cur ? '<span class="tag ok">已鎖定</span>' : ''}</div>
    <div class="small-print">每天自動選 3 組、每組 3 顆，預設沒買（不計花費）。3 顆全中就是三合。</div>`;
  if (cur) {
    html += `<div class="muted" style="margin-top:6px">${fmtDate(date)}</div>` + threeRows(cur)
      + killLegendFor(date, !!drawMap.get(date))
      + `<div class="small-print">伺服器鎖定於 ${new Date(cur.lockedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}（台灣時間）・指紋 <code>${cur.fp || '-'}</code>。真的有買，按該組的「沒買」改成「有買」。</div>`;
  } else html += `<p class="muted">${fmtDate(date)} 的三顆選號還沒產生，當晚開獎後會自動選好。</p>`;
  if (past) {
    const d = drawMap.get(past.drawDate);
    html += `<hr><div class="row between"><b>上一期 ${fmtDate(past.drawDate)} 結果</b></div>
      <div class="row" style="margin:6px 0"><span class="small-print">開獎${d.issue ? ' 第' + d.issue + '期' : ''}</span>${balls(d.numbers, { small: true, draw: true })}</div>` + threeRows(past)
      + killLegendFor(past.drawDate, true);
  }
  return html + '</div>';
}
function threeRecordsHtml() {
  const list = [...serverThree].sort((a, b) => (a.drawDate < b.drawDate ? 1 : -1));
  if (!list.length) return '';
  let spent = 0, won = 0;
  const cards = list.map(e => {
    const d = drawMap.get(e.drawDate);
    const bs = e.sets.filter(s => threeBought(e.drawDate, s.strategy));
    if (d) { spent += bs.length * TH.THREE_PRICE; won += bs.filter(s => TH.settleThree(s, d.numbers).triple).length * TH.THREE_PRIZE; }
    return `<div class="card"><div class="row between"><b>${fmtDate(e.drawDate)}</b>${d ? '<span class="tag ok">已對獎</span>' : '<span class="tag warn">已鎖定・等開獎</span>'}</div>
      ${d ? `<div class="row" style="margin:6px 0"><span class="small-print">開獎${d.issue ? ' 第' + d.issue + '期' : ''}</span>${balls(d.numbers, { small: true, draw: true })}</div>` : ''}
      ${threeRows(e)}${killLegendFor(e.drawDate, !!d)}</div>`;
  }).join('');
  return `<h2 style="margin:18px 4px 8px">🎯 三顆選號紀錄</h2>
  <div class="card"><div class="tiles"><div class="tile">三顆・有買花費（已開獎）<b>${L.money(spent)}</b></div><div class="tile">三顆・獎金<b>${L.money(won)}</b></div></div>
  <div class="small-print">每組 NT$${TH.THREE_PRICE}（三合），只算標成「有買」的；沒買不計花費。三顆全中＝三合。</div></div>` + cards;
}
function applyServerToday() {
  if (!serverToday.length) return;
  const before = JSON.stringify(S.state.batches);
  const next = L.adoptServerToday(S.state.batches, serverToday, L.nextDrawDate());
  if (JSON.stringify(next) !== before) { S.state.batches = next; S.save(); }
}

/** 合併伺服器每日鎖定的樂合建議②：本機尚無同 id 就補上；不覆寫已有紀錄；bought 固定 false（可之後手動勾有買）。 */
async function mergeServerLehe() {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('data/lehe_picks.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(to);
    if (!r.ok) return;
    const j = await r.json();
    if (!Array.isArray(j.entries)) return;
    let changed = false;
    const have = new Set(S.state.lehe.entries.map(e => e.id));
    for (const pack of j.entries) {
      if (!pack || !/^\d{4}-\d{2}-\d{2}$/.test(pack.drawDate) || !Array.isArray(pack.sets) || !pack.sets.length) continue;
      for (const s of pack.sets) {
        if (!s?.id || have.has(s.id)) continue;
        if (!Array.isArray(s.numbers) || s.numbers.length < 2) continue;
        S.state.lehe.entries.push({
          id: s.id,
          drawDate: pack.drawDate,
          numbers: s.numbers.slice().sort((a, b) => a - b),
          plays: (s.plays || [2]).slice(),
          mult: s.mult || 1,
          bought: false,
          source: 'sug_b',
          server: true,
          createdAt: pack.lockedAt || new Date().toISOString(),
          lockedAt: pack.lockedAt || null,
          late: false,
          histLast: pack.histLast || null,
          histCount: pack.histCount || null,
          fp: pack.fp || null,
        });
        have.add(s.id);
        changed = true;
      }
    }
    if (changed) S.save();
  } catch {}
}

// ---------- 小工具 ----------
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2200);
}
function fmtDate(d) { const [y, m, day] = d.split('-'); return `${+m}/${+day}（週${L.WEEKDAYS[L.dow(d)]}）`; }
function balls(nums, opts = {}) {
  const hit = new Set(opts.hit || []), near = new Set(opts.near || []);
  const kill = opts.draw ? new Set() : new Set(opts.kill || []);
  const keep = opts.draw ? null : (opts.keep || null);
  return `<div class="balls">${nums.map(n => {
    const mark = T.ballMark(n, hit, near); // hit 優先於 near
    const cls = ballClassName({
      hit: mark === 'hit',
      near: mark === 'near',
      kill: kill.has(n),
      keepLevel: keepLevelOf(keep, n),
      small: !!opts.small,
      big: !!opts.big,
      draw: !!opts.draw,
    });
    return `<span class="${cls}">${String(n).padStart(2, '0')}</span>`;
  }).join('')}</div>`;
}
function fmtHitPct(row) {
  const p = row ? A.hitRatePct(row.mean, row.n) : null;
  return p === null ? '—' : p.toFixed(1) + '%';
}
function rateById() {
  const { dist } = arenaSettled();
  const ev = A.evaluateAll(A.coreDist(dist), 0);
  return Object.fromEntries(ev.rows.map(r => [r.id, r]));
}
function strategiesByRate(ids, rates = null) {
  rates = rates || rateById();
  const rows = [...new Set(ids)].filter(id => !A.KILL_IDS.includes(id)).map(id => rates[id] || { id, mean: -1, n: -1 });
  return A.rankByHitRate(rows).map(r => A.CORE.find(s => s.id === r.id)).filter(Boolean);
}
function kmPickMap() { return (trackData && trackData.picks) || {}; }
function killOf(date, picks) {
  if (!trackData && !trackLoading) loadTrack();
  const prev = A.prevDrawBefore(date, drawMap);
  const issue = (drawMap.get(date)?.issue) || A.issueOnDate(date, drawMap);
  const km = A.kmPicksOf(issue, kmPickMap());
  return A.killPicks(picks, prev?.numbers || [], km);
}
function arenaEntriesForKill() {
  const srv = serverArena || [];
  const seen = new Set(srv.map(e => e.drawDate));
  const local = (S.state.arena?.entries || []).filter(e => e && !seen.has(e.drawDate));
  return [...srv, ...local];
}
function arenaEntryForDate(date) {
  return (serverArena || []).find(x => x.drawDate === date) || (S.state.arena?.entries || []).find(x => x.drawDate === date);
}
function killAllOf(date) {
  if (!date) return [];
  if (!trackData && !trackLoading) loadTrack();
  try { return A.killAllOnDate(date, arenaEntriesForKill(), drawMap, kmPickMap()); }
  catch { return []; }
}
function keepAllOf(date) {
  if (!date) return [];
  try { return A.keepAllOnDate(date, arenaEntriesForKill()); }
  catch { return []; }
}
function keepRatesOf(date) {
  if (!date) return {};
  try { return A.keepPartnerRates(date, arenaEntriesForKill(), drawMap); }
  catch { return {}; }
}
function keepShadesOfDate(date) {
  if (!date) return {};
  try { return A.keepShadesOnDate(date, arenaEntriesForKill(), drawMap); }
  catch { return {}; }
}
function killLegendFor(date, settled) {
  return (killAllOf(date).length || keepAllOf(date).length) ? killLegendHtml(!!settled, keepRatesOf(date)) : '';
}
function todayKill(date, picks, drawNums) {
  const rates = keepRatesOf(date);
  return todayKillHtml(killOf(date, picks), drawNums, A.keepPicks(picks), { shades: A.keepShadesOf(picks, rates), rates });
}
function todayFocus(picks, drawNums) {
  const f = A.focusCard(picks, drawNums || null);
  if (!f.top.length) return '';
  const drawn = !!drawNums;
  const title = drawn ? `今天重點中 ${f.hits} 顆` : '今日重點';
  const tops = f.top.map(r => `<div class="focus-item"><span class="ball big${r.hit ? ' hit' : ''}">${String(r.n).padStart(2, '0')}</span><span class="rep-n">${r.count} 個策略</span></div>`).join('');
  const combo = (label, nums, ok) => {
    if (nums.length < (label === '二合' ? 2 : 3)) return '';
    const status = drawn ? (ok ? '<span class="tag ok">中</span>' : '<span class="tag">沒中</span>') : '';
    return `<div class="focus-combo"><span class="sname">${label}</span>${balls(nums, { hit: drawn ? nums.filter(n => drawNums.includes(n)) : [] })}${status}</div>`;
  };
  return `<div class="card focus-card"><h2 style="margin:0 0 10px">${title}</h2>
    <div class="focus-top">${tops}</div>
    ${combo('二合', f.pair, f.pairHit)}
    ${combo('三合', f.trip, f.tripHit)}</div>`;
}
function repeatBox(picks, drawNums) {
  const reps = A.repeatHighlights(picks, drawNums || null);
  if (!reps.length) return '';
  const items = reps.map(r => `<div class="rep-item"><span class="ball${r.hit ? ' hit' : ''}">${String(r.n).padStart(2, '0')}</span><span class="rep-n">×${r.count}</span></div>`).join('');
  return `<div class="repeat-box"><div class="repeat-box-title">重複號</div><div class="repeat-balls">${items}</div><div class="small-print">3 個以上策略都選的號碼，黃色＝有開出</div></div>`;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = 0;
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch {} ta.remove();
  }
  toast('已複製：' + text.split('\n').length + ' 組');
}
function showSheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${html}</div>`; s.hidden = false; return s; }
function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; }
function confirmSheet(html, okText = '確定', cancelText = '取消') {
  return new Promise(res => {
    const s = showSheet(`<div>${html}</div><div class="row" style="margin-top:14px"><button class="grow" id="cs-no">${cancelText}</button><button class="grow danger" id="cs-ok">${okText}</button></div>`);
    s.querySelector('#cs-no').onclick = () => { closeSheet(); res(false); };
    s.querySelector('#cs-ok').onclick = () => { closeSheet(); res(true); };
  });
}
/** 號碼選擇器 */
function pickerSheet({ title, initial = [], extraHtml = '', dateField = null, onSave }) {
  const sel = new Set(initial);
  const s = showSheet(`<h2>${title}</h2>${dateField ? `<label class="field">開獎日期<input type="date" id="pk-date" value="${dateField}"></label>` : ''}
    <div class="muted">請選 5 個號碼（1–39），已選 <b id="pk-n">0</b>/5</div>
    <div class="picker">${Array.from({ length: 39 }, (_, i) => `<button type="button" data-n="${i + 1}" aria-pressed="false">${i + 1}</button>`).join('')}</div>
    ${extraHtml}
    <div class="row"><button class="grow" id="pk-cancel">取消</button><button class="grow primary" id="pk-save" disabled>儲存</button></div>`);
  const upd = () => {
    s.querySelectorAll('.picker button').forEach(b => b.setAttribute('aria-pressed', sel.has(+b.dataset.n)));
    s.querySelector('#pk-n').textContent = sel.size; s.querySelector('#pk-save').disabled = sel.size !== 5;
  };
  s.querySelector('.picker').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; const n = +b.dataset.n;
    if (sel.has(n)) sel.delete(n); else if (sel.size < 5) sel.add(n); upd();
  };
  s.querySelector('#pk-cancel').onclick = closeSheet;
  s.querySelector('#pk-save').onclick = () => {
    const nums = [...sel].sort((a, b) => a - b);
    const date = dateField ? s.querySelector('#pk-date').value : null;
    if (onSave(nums, date) !== false) closeSheet();
  };
  upd();
  return s;
}

// ---------- 今日／選號 ----------
function label(batch, i, st) {
  const set = batch.sets[i];
  if (set.strategy === 'manual') return '手動輸入';
  if (set.auto) return '🤖 自動選・' + L.STRATEGIES[set.strategy];
  if (S.state.settings.blind && st !== 'settled') return `第 ${i + 1} 組（盲測，結算後揭曉策略）`;
  return L.STRATEGIES[set.strategy];
}
function budgetBlock(month, extraSpend = 0) {
  const cap = S.state.settings.cap;
  const committed = monthCommitted(month) + extraSpend;
  const b = L.budgetState(committed, cap);
  const pct = cap > 0 ? Math.min(100, Math.round(b.ratio * 100)) : 0;
  let alert = '';
  if (b.level === 'over') alert = `<div class="alert bad">⛔ 停損警示：${month} 已承諾花費 ${L.money(committed)}，超過每月上限 ${L.money(cap)}。建議這個月到此為止。</div>`;
  else if (b.level === 'warn') alert = `<div class="alert warn">⚠️ ${month} 已用掉預算的 ${pct}%（${L.money(committed)} / ${L.money(cap)}），快到上限了。</div>`;
  return `<div><div class="row between"><span>${month} 本月花費</span><b>${L.money(committed)}${cap > 0 ? ` / ${L.money(cap)}` : '（未設上限）'}</b></div>
    ${cap > 0 ? `<div class="meter ${b.level}"><i style="width:${pct}%"></i></div>` : ''}${alert}</div>`;
}
function renderToday() {
  const date = L.nextDrawDate();
  const batch = batchOf(date);
  const st = batch ? L.batchStatus(batch, drawMap) : 'none';
  const locked = !!batch?.lockedAt;
  const kill = killAllOf(date);
  const keep = keepShadesOfDate(date);
  let body = '';
  if (!batch || batch.sets.length === 0) {
    body = `<p class="muted">還沒有選號。按下面的按鈕一次產生 3 組（純隨機／冷熱混合／覆蓋最大化各 1 組，順序打亂），也可以自己輸入。</p>
      <div class="row"><button class="primary grow" data-act="gen">🎲 一鍵產生 3 組</button><button class="grow" data-act="manual-new">✍️ 手動輸入</button></div>`;
  } else {
    body = batch.sets.map((s, i) => `<div class="setrow">
      <div class="row between"><span><span class="tag">${label(batch, i, st)}</span></span>
      ${locked ? '' : `<label class="small-print"><input type="checkbox" data-act="bought" data-i="${i}" ${s.bought !== false ? 'checked' : ''}> 我有買（NT$${L.PRICE}）</label>`}</div>
      <div class="row between" style="margin-top:6px">${balls(s.numbers, { kill, keep })}</div>
      <div class="row" style="margin-top:8px"><button class="small" data-act="copy" data-i="${i}">📋 複製</button>
      ${locked ? `<span class="small-print">${s.bought === false ? '（沒買，只記錄）' : ''}</span>` : `<button class="small" data-act="reroll" data-i="${i}">${s.strategy === 'manual' ? '✏️ 修改' : '🔁 重抽'}</button><button class="small" data-act="del" data-i="${i}">移除</button>`}</div></div>`).join('');
    if (!locked) {
      body += `<div class="row" style="margin-top:10px">
        ${batch.sets.length < 3 ? `<button class="grow" data-act="manual-new">✍️ 新增手動組</button>` : ''}
        <button class="grow" data-act="gen">🎲 全部重新產生</button></div>`;
    }
    body += `<div class="row" style="margin-top:8px"><button class="grow" data-act="copyall">📋 複製全部</button>
      ${locked ? '' : `<button class="grow primary" data-act="lock">🔒 鎖定這 ${batch.sets.length} 組</button>`}</div>`;
    if (locked) body += `<div class="alert info" style="margin-top:10px">🔒 已於 ${new Date(batch.lockedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}（台灣時間）鎖定，不可再修改。指紋 <code>${batch.fp || '-'}</code></div>`;
    body += killLegendFor(date, st === 'settled');
  }
  const bought = batch ? batch.sets.filter(s => s.bought !== false).length * L.PRICE : 0;
  view.innerHTML = `${NOTICE}
  <div class="card"><div class="row between"><h2 style="margin:0">下一期：${fmtDate(date)}</h2>${locked ? '<span class="tag ok">已鎖定</span>' : '<span class="tag">草稿</span>'}</div>
    <div class="muted">鎖定截止 20:30（台灣時間）· <b id="cd"></b></div>
    <div class="muted">本期預計花費 ${L.money(bought)}（每組 NT$${L.PRICE}）</div>
    <div class="small-print">🤖 每天自動選號，預設沒買${batch?.source === 'server' && !batch.userEdited ? '（本期由伺服器自動選號）' : ''}</div></div>
  <div class="card">${body}</div>
  ${threeCard()}
  ${selfLeheCard()}
  <div class="card">${budgetBlock(L.monthOf(date), locked ? 0 : bought)}</div>
  <p class="small-print">冷熱混合與覆蓋最大化只是不同的「選號風格」，用來做對照實驗；它們跟純隨機的中獎機率相同。實際投注截止時間請以彩券行／台灣彩券公告為準。</p>`;
  tickCountdown();
}
function tickCountdown() {
  const el = $('#cd'); if (!el) return;
  const date = L.nextDrawDate();
  const ms = L.cutoffInstant(date) - Date.now();
  if (ms <= 0) { el.textContent = '已截止'; return; }
  const m = Math.floor(ms / 60000); const d = Math.floor(m / 1440); const h = Math.floor((m % 1440) / 60);
  el.textContent = `還有 ${d ? d + ' 天 ' : ''}${h} 小時 ${m % 60} 分`;
}
function ensureDraft(date) {
  let b = batchOf(date);
  if (!b) { b = { drawDate: date, createdAt: new Date().toISOString(), lockedAt: null, fp: null, sets: [] }; S.state.batches.push(b); }
  return b;
}
async function doLock(date) {
  const b = batchOf(date);
  if (!b || b.lockedAt || b.sets.length === 0) return;
  if (L.cutoffPassed(date)) { toast('已超過 20:30，無法鎖定'); render(); return; }
  const bought = b.sets.filter(s => s.bought !== false).length * L.PRICE;
  const month = L.monthOf(date);
  const cap = S.state.settings.cap;
  const after = monthCommitted(month) + bought;
  if (cap > 0 && after > cap) {
    const ok = await confirmSheet(`<h2>⛔ 超過每月預算</h2><p>鎖定後 ${month} 預計花費 ${L.money(after)}，已超過上限 ${L.money(cap)}。</p><p>建議取消。若這幾組你其實不打算買，可以取消勾選「我有買」，只做紀錄。</p>`, '我了解，仍然鎖定', '取消（建議）');
    if (!ok) return;
  } else if (cap > 0 && after >= cap * 0.8) {
    toast('⚠️ 已超過本月預算 80%');
  }
  b.lockedAt = new Date().toISOString();
  L.markUserEdit(b);
  b.fp = await L.fingerprint(b.drawDate, b.sets, b.lockedAt);
  S.save(); toast('已鎖定'); render();
}
function onTodayClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  if (t.dataset.act === 'threebuy') { const b = toggleThreeBought(t.dataset.d, t.dataset.s); render(); toast(b ? '三顆選號：改為「有買」' : '三顆選號：改為「沒買」（不計花費）'); return; }
  if (String(t.dataset.act || '').startsWith('sl-')) { onSelfLeheClick(t); return; }
  const date = L.nextDrawDate();
  const act = t.dataset.act; const i = +t.dataset.i;
  const cur = batchOf(date);
  if (cur?.lockedAt && !['copy', 'copyall'].includes(act)) return;
  const hist = drawChrono.map(d => d.numbers);
  if (act === 'gen') {
    const b = ensureDraft(date);
    b.sets = L.generateBatch(hist, rng).map(s => ({ ...s, bought: false }));
    L.markUserEdit(b);
    S.save(); render();
  } else if (act === 'manual-new') {
    pickerSheet({ title: '手動輸入號碼', onSave: nums => { const b = ensureDraft(date); b.sets.push({ numbers: nums, strategy: 'manual', bought: false }); L.markUserEdit(b); S.save(); render(); } });
  } else if (act === 'reroll') {
    const b = batchOf(date); const s = b.sets[i];
    if (s.strategy === 'manual') {
      pickerSheet({ title: `修改第 ${i + 1} 組`, initial: s.numbers, onSave: nums => { s.numbers = nums; L.markUserEdit(b); S.save(); render(); } });
    } else {
      const others = b.sets.filter((_, k) => k !== i).map(x => x.numbers);
      s.numbers = L.regenerateSet(s.strategy, hist, rng, others); L.markUserEdit(b); S.save(); render();
    }
  } else if (act === 'del') {
    L.markUserEdit(batchOf(date)).sets.splice(i, 1); S.save(); render();
  } else if (act === 'copy') {
    copyText(L.fmtNums(batchOf(date).sets[i].numbers));
  } else if (act === 'copyall') {
    copyText(batchOf(date).sets.map(s => L.fmtNums(s.numbers)).join('\n'));
  } else if (act === 'lock') {
    doLock(date);
  }
}
function onTodayChange(e) {
  const t = e.target.closest('[data-act=bought]'); if (!t) return;
  const b = batchOf(L.nextDrawDate()); if (!b || b.lockedAt) return;
  b.sets[+t.dataset.i].bought = t.checked; L.markUserEdit(b); S.save(); render();
}

// ---------- 紀錄 ----------
function renderRecords() {
  const list = sortedBatches().filter(b => b.sets.length);
  const sm = summary();
  const items = list.map(b => {
    const st = L.batchStatus(b, drawMap);
    const r = st === 'settled' ? L.settleBatch(b, drawMap) : null;
    const tag = { draft: '<span class="tag">草稿</span>', locked: '<span class="tag warn">已鎖定・等開獎</span>', settled: '<span class="tag ok">已對獎</span>', expired: '<span class="tag bad">逾時未鎖定・不計入</span>', void: '<span class="tag bad">該日無開獎・不計入</span>' }[st];
    const kill = killAllOf(b.drawDate);
    const keep = keepShadesOfDate(b.drawDate);
    const keepNums = keepAllOf(b.drawDate);
    const sets = b.sets.map((s, i) => {
      const rs = r?.sets[i];
      const strat = s.auto ? '🤖 自動選・' + L.STRATEGIES[s.strategy] : (S.state.settings.blind && st !== 'settled' && s.strategy !== 'manual') ? `第 ${i + 1} 組` : L.STRATEGIES[s.strategy];
      return `<div class="setrow"><div class="row between"><span class="small-print">${strat}${s.bought === false ? '・沒買' : ''}</span>
        ${rs ? `<span class="tag ${rs.matches >= 2 ? 'ok' : ''}">中 ${rs.matches} 顆${rs.prize === 'jackpot' ? ' 🎉頭獎！' : rs.amount ? ' ・' + L.money(rs.amount) : ''}</span>` : ''}</div>
        ${balls(s.numbers, { small: true, hit: rs?.hitNumbers, kill, keep })}</div>`;
    }).join('');
    const draw = r?.draw;
    return `<div class="card"><div class="row between"><b>${fmtDate(b.drawDate)}</b>${tag}</div>
      ${draw ? `<div class="row" style="margin:6px 0"><span class="small-print">開獎${draw.issue ? ' 第' + draw.issue + '期' : ''}</span>${balls(draw.numbers, { small: true, draw: true })}</div>` : ''}
      ${sets}
      ${(kill.length || keepNums.length) ? killLegendHtml(st === 'settled', keepRatesOf(b.drawDate)) : ''}
      ${r ? `<div class="row between" style="margin-top:6px"><span>投入 ${L.money(r.spend)}</span><b class="${r.win - r.spend >= 0 ? 'pos' : 'neg'}">獎金 ${L.money(r.win)}（${L.money(r.win - r.spend)}）</b></div>` : ''}
      ${b.lockedAt ? `<div class="small-print">鎖定於 ${new Date(b.lockedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}・指紋 ${b.fp || '-'}${st === 'locked' ? ' ・<a href="#" data-act="togglebuy" data-d="' + b.drawDate + '">切換「有買／沒買」</a>' : ''}</div>` : ''}
      ${!b.lockedAt ? `<div class="row" style="margin-top:6px"><button class="small danger" data-act="delbatch" data-d="${b.drawDate}">刪除這筆草稿</button></div>` : ''}</div>`;
  }).join('');
  view.innerHTML = `${NOTICE}
  <div class="card"><div class="tiles"><div class="tile">累計投入（已開獎）<b>${L.money(sm.spendSettled)}</b></div><div class="tile">累計獎金<b>${L.money(sm.win)}</b></div></div></div>
  ${items || '<div class="card muted">還沒有紀錄。到「選號」建立並鎖定第一批吧。</div>'}${threeRecordsHtml()}`;
}
async function onRecordsClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  e.preventDefault();
  const b = batchOf(t.dataset.d); if (!b) return;
  if (t.dataset.act === 'threebuy') { const x = toggleThreeBought(t.dataset.d, t.dataset.s); render(); toast(x ? '三顆選號：改為「有買」' : '三顆選號：改為「沒買」（不計花費）'); return; }
  if (t.dataset.act === 'delbatch' && !b.lockedAt) { if (await confirmSheet('<p>確定刪除這筆草稿？</p>', '刪除')) { S.state.batches = S.state.batches.filter(x => x !== b); S.save(); render(); } }
  if (t.dataset.act === 'togglebuy') {
    const mine = b.sets.filter(s => !s.auto); const tg = mine.length ? mine : b.sets;
    const allBought = tg.every(s => s.bought !== false);
    tg.forEach(s => (s.bought = !allBought)); L.markUserEdit(b); S.save(); render(); toast(allBought ? '改為「沒買」（不計花費）' : '改為「有買」');
  }
}

// ---------- 統計 ----------
function compareTable(data) {
  const rows = L.BASE_STRATEGIES.map(k => ({ k, st: L.compareStats(data[k] || []) }));
  const expected = L.HYPER_MEAN;
  const html = `<table><thead><tr><th>策略</th><th>組數</th><th>平均命中</th><th>≥2顆比例</th><th>z</th></tr></thead><tbody>
    ${rows.map(({ k, st }) => `<tr><td>${L.STRATEGIES[k]}</td><td>${st.n}</td><td>${st.n ? st.mean.toFixed(3) : '-'}</td><td>${st.n ? (st.ge2 / st.n * 100).toFixed(1) + '%' : '-'}</td><td>${st.n ? st.z.toFixed(2) : '-'}</td></tr>`).join('')}
    <tr><td><b>理論隨機基準</b></td><td>-</td><td>${expected.toFixed(3)}</td><td>${(L.P_GE2 * 100).toFixed(1)}%</td><td>0</td></tr></tbody></table>`;
  const verdicts = rows.map(({ k, st }) => ({ k, v: L.verdict(st) }));
  const kinds = new Set(verdicts.map(x => x.v.kind));
  let statement;
  if (kinds.has('diff')) statement = `<div class="alert warn">${verdicts.filter(x => x.v.kind === 'diff').map(x => L.STRATEGIES[x.k]).join('、')}：${L.verdict({ n: 99, z: 9, zGe2: 9 }).text}</div>`;
  else if (kinds.size === 1 && kinds.has('small')) statement = `<div class="alert info">${verdicts[0].v.text}</div>`;
  else statement = `<div class="alert info">✅ <b>結論：沒有發現任何策略與純隨機有顯著差異。</b>${kinds.has('small') ? '（部分策略樣本仍偏少）' : ''}這符合預期：每期開獎彼此獨立，任何選號方法的中獎機率都一樣。</div>`;
  return html + statement + `<div class="small-print">z 為相對理論隨機基準（每組期望命中 25/39 ≈ 0.641 顆）的標準分數；已對 3 策略 × 2 指標做多重比較校正，|z|&lt;2.64 視為無顯著差異。每組命中 ≥2 顆的理論機率為 ${(L.P_GE2 * 100).toFixed(1)}%。</div>`;
}
function realCompareData() {
  const data = { random: [], hotcold: [], coverage: [] };
  for (const b of S.state.batches) {
    if (L.batchStatus(b, drawMap) !== 'settled') continue;
    const r = L.settleBatch(b, drawMap);
    for (const s of r.sets) if (data[s.strategy]) data[s.strategy].push(s.matches);
  }
  return data;
}
function renderStats() {
  const sm = summary();
  const month = L.monthOf(L.twNow().date);
  const m = sm.byMonth[month] || { spend: 0, win: 0 };
  const roi = sm.roi === null ? '-' : (sm.roi * 100).toFixed(1) + '%';
  const real = realCompareData();
  view.innerHTML = `${NOTICE}
  <div class="card"><h2>累計成績（只計已開獎、有買的組）</h2><div class="tiles">
    <div class="tile">累計投入<b>${L.money(sm.spendSettled)}</b></div>
    <div class="tile">累計獎金<b>${L.money(sm.win)}</b></div>
    <div class="tile">淨損益<b class="${sm.net >= 0 ? 'pos' : 'neg'}">${L.money(sm.net)}</b></div>
    <div class="tile">報酬率 ROI<b class="${sm.roi !== null && sm.roi < 0 ? 'neg' : ''}">${roi}</b></div></div>
    ${sm.spendPending ? `<div class="small-print" style="margin-top:6px">另有 ${L.money(sm.spendPending)} 已鎖定、等待開獎。</div>` : ''}
    <div class="small-print">命中分布：中2顆 ${sm.prizeCounts[2]} 組、中3顆 ${sm.prizeCounts[3]} 組、中4顆 ${sm.prizeCounts[4]} 組、頭獎 ${sm.jackpots} 組。</div></div>
  <div class="card"><h2>每月預算與停損</h2>${budgetBlock(month)}
    <div class="small-print">預算包含已鎖定、等待開獎的花費。上限在「設定」調整。</div></div>
  <div class="card"><h2>策略盲測：和純隨機比</h2>
    <div class="small-print" style="margin-bottom:6px">用你「已鎖定、已開獎」的紀錄比較三種基準策略。盲測模式下，策略名稱在結算前不會顯示。</div>
    ${compareTable(real)}</div>
  <div class="card"><h2>歷史回測（約 ${Math.max(0, drawChrono.length - 100).toLocaleString()} 期）</h2>
    <div class="small-print">用當時以前的資料各策略出 1 組，對照該期實際開獎。看看過去有沒有策略贏過隨機。</div>
    <div class="row" style="margin:8px 0"><button data-act="bt" class="grow">▶ 執行回測</button></div>
    ${btResult ? compareTable(btResult) : ''}</div>`;
}
function onStatsClick(e) {
  if (!e.target.closest('[data-act=bt]')) return;
  const btn = e.target.closest('button'); btn.disabled = true; btn.textContent = '計算中…';
  setTimeout(() => { btResult = L.backtest(drawChrono, rng); render(); }, 30);
}


// ---------- 策略擂台 ----------
let arenaBusy = false;
/** 為「下一期」自動建立（並鎖定）每個策略的 4 碼選號；已有就不動。 */
async function ensureArena() {
  if (arenaBusy) return; arenaBusy = true;
  try {
    await kmReady();
    const date = L.nextDrawDate();
    if (!S.state.arena.entries.some(e => e.drawDate === date)) {
      const e = await A.makeEntry(date, drawChrono, new Date(), kmPickMap());
      // 以 nextDrawDate 產生者必然早於 20:30；再檢查一次避免時鐘邊界
      if (A.entryCounts(e)) { S.state.arena.entries.push(e); S.save(); }
    } else {
      const e = S.state.arena.entries.find(x => x.drawDate === date);
      if (e && await A.appendOriginal(e, drawChrono)) S.save(); // 舊版建立的紀錄：20:30 前補上「你的策略」
      if (e && await A.appendKill(e, drawChrono, kmPickMap())) S.save(); // 尚未開獎的鎖定紀錄補上刪去＋隨機
    }
    let extraChanged = false;
    for (const e of S.state.arena.entries) if (await A.appendExtra(e, drawChrono)) extraChanged = true;
    if (extraChanged) S.save();
  } finally { arenaBusy = false; }
}
function arenaSettled() { return A.settleEntries(S.state.arena.entries, drawMap); }
function fmtP(p) { return p === null || p === undefined ? '—' : p < 0.001 ? '<0.001' : p.toFixed(3); }
function arenaDistTable(ev, { showTheory = null, forward = false } = {}) {
  const rows = A.rankByHitRate(ev.rows);
  const body = rows.map(r => `<tr class="${r.id === 'random' ? 'base' : ''}${r.sig ? ' sig' : ''}"><td class="sname">${A.nameOf(r.id)}${r.better ? ' ⭐' : ''} <span class="small-print">${fmtHitPct(r)}</span></td><td>${r.mean.toFixed(3)}</td><td>${r.lo.toFixed(3)}~${r.hi.toFixed(3)}</td>${forward ? `<td>${r.n}</td>` : r.dist.map(c => `<td>${c}</td>`).join('')}<td>${r.adjMin === null ? '—' : r.z.toFixed(2)}</td><td>${fmtP(r.adjMin)}</td></tr>`).join('');
  const head = `<tr><th>策略</th><th>平均命中</th><th>95%區間</th>${forward ? '<th>期數</th>' : '<th>0顆</th><th>1顆</th><th>2顆</th><th>3顆</th><th>4顆</th>'}<th>z</th><th>校正p</th></tr>`;
  const theory = showTheory ? `<tr class="base"><td><b>理論隨機</b></td><td>${A.MEAN4.toFixed(3)}</td><td>—</td>${forward ? '<td>—</td>' : A.P4.map(p => `<td>${(p * showTheory).toFixed(1)}</td>`).join('')}<td>0</td><td>—</td></tr>` : `<tr class="base"><td><b>理論隨機</b></td><td>${A.MEAN4.toFixed(3)}</td><td>—</td><td>—</td><td>0</td><td>—</td></tr>`;
  return `<div class="tablewrap"><table><thead>${head}</thead><tbody>${body}${theory}</tbody></table></div>`;
}
const hiddenLive = new Set(), hiddenBt = new Set(), hiddenLh = new Set();
const colorOf = id => G.COLORS[A.ARENA_IDS.indexOf(id) % G.COLORS.length];
const shortDate = d => d ? d.slice(2).replace(/-/g, '/') : '';
function arenaChart(dates, byId, hidden, act, note) {
  const series = A.CORE.filter(s => !hidden.has(s.id)).map(s => ({ id: s.id, name: s.name, color: colorOf(s.id), values: byId[s.id] || [], bold: s.id === 'random', dash: s.kind === 'original' }));
  return `<div class="card"><h2>📈 累計平均命中走勢</h2><div class="small-print">${note}虛線為理論隨機 ${A.MEAN4.toFixed(4)} 顆／期。點下面的策略可以顯示或隱藏。</div>
    ${G.lineChart({ series, labels: dates.map(shortDate), baseline: A.MEAN4, baselineLabel: '理論 0.5128', digits: 2 })}
    ${G.legend(A.CORE.map(s => ({ id: s.id, name: s.name, color: colorOf(s.id) })), hidden, act)}</div>`;
}
function liveCurve(settled) {
  const chrono = [...settled].sort((a, b) => (a.date < b.date ? -1 : 1));
  const byId = Object.fromEntries(A.CORE_IDS.map(id => [id, []])); const cum = Object.fromEntries(A.CORE_IDS.map(id => [id, 0]));
  const cnt = Object.fromEntries(A.CORE_IDS.map(id => [id, 0]));
  chrono.forEach(st => A.CORE_IDS.forEach(id => { // 舊紀錄沒有「你的策略」：該策略從第一筆有的紀錄開始算
    if (st.hits[id] === undefined) { byId[id].push(cnt[id] ? cum[id] / cnt[id] : null); return; }
    cum[id] += st.hits[id]; cnt[id]++; byId[id].push(cum[id] / cnt[id]);
  }));
  return { dates: chrono.map(s => s.date), byId };
}
function championCard(date, localEntry) {
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const ch = A.weekChampion(src, drawMap);
  if (!ch) return '';
  const se = serverArena.find(x => x.drawDate === date);
  const e = se || localEntry;
  const killAll = e?.picks ? killOf(date, e.picks).all : [];
  const keepRates = keepRatesOf(date);
  const keepAll = e?.picks ? A.keepShadesOf(e.picks, keepRates) : {};
  const dateRange = `${shortDate(ch.dates[0])} ～ ${shortDate(ch.dates[ch.dates.length - 1])}`;
  const topIds = ch.rows.slice(0, 5).map(r => r.id);
  const sig = e?.picks ? A.keepSignalOf(e.picks, killAll) : { active: false, cleanKeep: [] };
  const isStrong = sig.cleanKeep.length >= 2;
  const sigTag = !e?.picks ? '' : isStrong
    ? `<span class="tag ok">🔥🔥 強訊號（${sig.cleanKeep.length} 顆保牌）</span>`
    : sig.active ? '<span class="tag ok">🔥 建議出手</span>' : '<span class="tag">⏸️ 今日觀望</span>';
  const sigNote = !e?.picks ? '' : isStrong
    ? `<div class="alert info" id="champ-signal" style="margin:6px 0">🔥🔥 <b>今日強訊號</b>：有 ${sig.cleanKeep.length} 顆「保牌扣殺牌」<b>${sig.cleanKeep.map(pad2).join('、')}</b>。</div>`
    : sig.active
      ? `<div class="alert info" id="champ-signal" style="margin:6px 0">🔥 <b>今日建議出手</b>：有「保牌扣殺牌」<b>${sig.cleanKeep.map(pad2).join('、')}</b>。</div>`
      : `<div class="small-print" id="champ-signal" style="margin:4px 0 6px">⏸️ 今日觀望：今天沒有「保牌扣殺牌」，想省本金可先略過。</div>`;
  const one = id => {
    const row = ch.rows.find(r => r.id === id);
    const picks = e?.picks?.[id];
    const combos = picks ? A.pairCombos(picks) : [];
    const nk = picks ? A.championNoKillPicks(e.picks, id, topIds, killAll) : null;
    const nkHtml = !nk ? '' : nk.removed.length
      ? `<div class="small-print" style="margin-top:8px"><b>🛡️ 冠軍避殺牌（優先補保牌）</b>：換掉 ${nk.removed.map(pad2).join('、')} → 補 ${nk.added.map(pad2).join('、')}</div>
        <div class="row between" style="margin-top:4px">${strategyBallsHtml(nk.picks, { small: true, kill: killAll, keep: keepAll })}<button class="small" data-act="copynums" data-nums="${L.fmtNums(nk.picks)}">📋 複製</button></div>
        <div class="row" style="flex-wrap:wrap;gap:6px 4px;margin-top:4px">${A.pairCombos(nk.picks).map(c => `<span class="tag" style="font-size:15px;padding:4px 10px">${A.fmtCombo(c)}</span>`).join('')}</div>`
      : `<div class="small-print" style="margin-top:8px">🛡️ 冠軍避殺牌：這 4 碼都沒撞到今日殺牌（維持原 4 碼）</div>`;
    return `<div class="focus-combo" style="display:block"><div class="row between"><span class="sname">${A.nameOf(id)}</span><span class="tag ok">近${ch.dates.length}期中 ${row.total} 顆・二合 ${row.pairDays} 天</span></div>
      ${picks ? `<div class="small-print" style="margin-top:6px">今天選的 4 碼</div>${strategyBallsHtml(picks, { small: true, kill: killAll, keep: keepAll })}${killLegendHtml(false, keepRates)}
      <div class="small-print" style="margin-top:6px">6 組二合（每組 25 元）</div>
      <div class="row" style="flex-wrap:wrap;gap:6px 4px;margin-top:4px">${combos.map(c => `<span class="tag" style="font-size:15px;padding:4px 10px">${A.fmtCombo(c)}</span>`).join('')}</div>
      ${nkHtml}` : '<div class="small-print">今天的選號還沒鎖定</div>'}</div>`;
  };
  return `<div class="card focus-card"><div class="row between" style="margin:0 0 6px"><h2 style="margin:0">🏆 近 ${ch.dates.length} 期冠軍${ch.ids.length > 1 ? `（${ch.ids.length} 個同分）` : ''}</h2>${sigTag}</div>
    ${sigNote}
    <div class="small-print">統計 ${dateRange} 共 ${ch.dates.length} 個開獎日（只算伺服器鎖定的選號），命中顆數加總最多者；同分先比二合天數，再比全部紀錄的總命中。</div>
    ${ch.ids.map(one).join('')}
    <div class="alert info" style="margin-top:8px">一天 150 元（6 組二合）${se || !e ? '' : '・這是這台裝置自己選的號，伺服器還沒鎖定'}</div></div>`;
}
function comboPicksCard(date, localEntry) {
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const ch = A.weekChampion(src, drawMap);
  if (!ch) return '';
  const se = serverArena.find(x => x.drawDate === date);
  const e = se || localEntry;
  if (!e?.picks) return '';
  const killAll = killOf(date, e.picks).all;
  const keepRates = keepRatesOf(date);
  const keepAll = A.keepShadesOf(e.picks, keepRates);
  const top3Ids = ch.rows.slice(0, 3).map(r => r.id);
  const top5Ids = ch.rows.slice(0, 5).map(r => r.id);
  const pastDraws = drawChrono.filter(d => d.date < date);
  const p3 = A.top3ConsensusPicks(e.picks, top3Ids, killAll, pastDraws);
  const p3Combos = A.pairCombos(p3);
  const sig = A.keepSignalOf(e.picks, killAll);
  const isStrong = sig.cleanKeep.length >= 2;
  const p3Badge = isStrong
    ? `<span class="tag ok">🔥🔥 強訊號（${sig.cleanKeep.length} 顆保牌）</span>`
    : sig.active ? '<span class="tag ok">🔥 今日建議出手</span>' : '<span class="tag">⏸️ 今日觀望</span>';
  const p3Tip = isStrong
    ? `今天有 ${sig.cleanKeep.length} 顆保牌扣殺牌（${sig.cleanKeep.map(pad2).join('、')}），空位採「前 3 強投票＋近 300 期共現」混合補滿。`
    : sig.active
      ? `今天有保牌扣殺牌（${sig.cleanKeep.map(pad2).join('、')}），空位採「前 3 強投票＋近 300 期共現」混合補滿。`
      : '今天沒有「保牌扣殺牌」，若只挑出手日可先跳過。';
  const wheel = A.keepAnchorWheelPicks(e.picks, top5Ids, killAll, keepAll, pastDraws);
  const wheelHtml = wheel
    ? `<div class="small-print">取最強藍底保牌當「膽」，拖近 300 期最常一起開出的非殺牌前 3 碼（共 3 注二合・NT$75）。</div>
      <div class="row between" style="margin-top:6px"><span class="row" style="gap:6px"><span class="small-print">膽</span>${strategyBallsHtml([wheel.anchor], { small: true, kill: killAll, keep: keepAll })}<span class="small-print">拖</span>${strategyBallsHtml(wheel.drag, { small: true, kill: killAll, keep: keepAll })}</span>
        <button class="small" data-act="copynums" data-nums="${wheel.pairs.map(A.fmtCombo).join('\n')}">📋 複製</button></div>
      <div class="row" style="flex-wrap:wrap;gap:6px 4px;margin-top:6px">${wheel.pairs.map(c => `<span class="tag" style="font-size:15px;padding:4px 10px">${A.fmtCombo(c)}</span>`).join('')}</div>`
    : `<div class="small-print">今天沒有「保牌扣殺牌」，暫不組膽拖。</div>`;
  return `<div class="card focus-card" id="combo-picks-card">
    <div class="row between" style="margin-bottom:4px"><h2 style="margin:0">🤝 前 3 強共識＋保牌＋避殺牌</h2>${p3Badge}</div>
    <div class="small-print">近 ${ch.dates.length} 期前 3 強：${top3Ids.map(A.nameOf).join('、')}。${p3Tip}</div>
    <div class="row between" style="margin-top:6px">${strategyBallsHtml(p3, { small: true, kill: killAll, keep: keepAll })}<button class="small" data-act="copynums" data-nums="${L.fmtNums(p3)}">📋 複製</button></div>
    <div class="row" style="flex-wrap:wrap;gap:6px 4px;margin-top:6px">${p3Combos.map(c => `<span class="tag" style="font-size:15px;padding:4px 10px">${A.fmtCombo(c)}</span>`).join('')}</div>
    <hr style="border:0;border-top:1px solid var(--line);margin:12px 0">
    <h2 style="margin:0 0 4px">🎯 保牌一膽拖三（省錢版・NT$75）</h2>
    ${wheelHtml}
  </div>`;
}
function killSummaryRowsHtml(rows) {
  return rows.map(r => `<tr><td class="sname">${r.name}</td><td>${r.n ? r.mean.toFixed(2) : '—'}</td><td>${r.dist[0]}</td><td>${r.dist[1]}</td><td>${r.dist[2]}</td><td>${r.dist[3]}</td><td>${r.dist[4]}</td><td>${r.pairHits}注</td><td>${r.tripHits}注</td></tr>`).join('');
}
function renderKillTab() {
  if (!trackData && !trackLoading) loadTrack();
  const date = L.nextDrawDate();
  const e = arenaEntryForDate(date);
  const todayDraw = e && drawMap.get(date);
  const kill = e?.picks ? killOf(date, e.picks) : null;
  const killAll = kill?.all || [];
  const keepRates = e?.picks ? keepRatesOf(date) : {};
  const keepNums = e?.picks ? A.keepPicks(e.picks) : [];
  const keepAll = e?.picks ? A.keepShadesOf(e.picks, keepRates) : {};
  const todayKillList = e ? A.KILL.filter(s => A.validNumbers4(e.picks?.[s.id])) : [];
  const todayCard = todayKillList.length ? `<div class="card" id="kill-today-card">
      <div class="row between"><span class="sname">${fmtDate(date)}（${todayKillList.length} 種刪去法）</span><span class="tag ok">已自動鎖定</span></div>
      <div class="small-print">先拿掉當天合併殺牌（共 ${killAll.length} 顆），再各自用不同規則從剩下號碼挑 4 碼。</div>
      ${todayKillList.map(s => {
        const p = e.picks[s.id];
        const hit = todayDraw ? p.filter(n => todayDraw.numbers.includes(n)) : [];
        return `<div class="pickcard"><div class="row between"><span class="sname">${s.name}</span><button class="small" data-act="acopy" data-id="${s.id}">📋 複製</button></div>
          <div class="small-print">${s.desc}</div>
          ${strategyBallsHtml(p, { small: true, hit, kill: killAll, keep: keepAll })}</div>`;
      }).join('')}
      ${killLegendHtml(!!todayDraw, keepRates)}
      <div class="kill-row"><div class="kill-label">今天拿掉的殺牌（${killAll.length} 顆）</div>${killBallsHtml(killAll, todayDraw ? todayDraw.numbers : null)}</div>
      <div class="kill-row"><div class="kill-label">今天的保牌（${keepNums.length} 顆）</div>${keepBallsHtml(keepNums, todayDraw ? todayDraw.numbers : null, keepAll)}
        ${keepLegendLinesHtml(keepRates)}</div>
    </div>` : '<div class="card muted">正在建立今天的刪去法選號…</div>';

  const { settled } = arenaSettled();
  const liveSum = A.hitSummary(settled, A.KILL_IDS);
  const hasLive = A.KILL_IDS.some(id => liveSum[id]?.n > 0);
  const liveTable = hasLive ? `<div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>期數</th><th>平均命中</th><th>中2顆</th><th>中3顆+</th></tr></thead><tbody>
      ${A.KILL.map(s => { const o = liveSum[s.id]; return `<tr><td class="sname">${s.name}</td><td>${o.n}</td><td>${o.n ? (o.total / o.n).toFixed(2) : '—'}</td><td>${o.d2}</td><td>${o.d3}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="small-print">開獎之後，這裡會自動累積每天鎖定的刪去法實戰戰績。</div>';

  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const replay = A.killReplayStats(src, drawMap, drawChrono, kmPickMap());
  const replayCard = replay.days ? `<div class="card" id="kill-replay-card"><h2>✂️ 刪去法 ${A.KILL.length} 策略比較（近 ${replay.days} 期）</h2>
      <div class="small-print">用伺服器過去 ${replay.days} 期已鎖定的殺牌規則回推 ${A.KILL.length} 種刪去法表現，依平均命中由高到低排。</div>
      <div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>平均命中</th><th>0顆</th><th>1顆</th><th>2顆</th><th>3顆</th><th>4顆</th><th>二合</th><th>三合</th></tr></thead><tbody>${killSummaryRowsHtml(replay.rows)}</tbody></table></div>
    </div>` : '';

  const histRows = settled.filter(st => A.KILL_IDS.some(id => st.hits[id] !== undefined));
  const hist = histRows.length ? histRows.map((st, i) => {
    const dayKill = killOf(st.date, st.picks).all;
    const dayKeepNums = A.keepPicks(st.picks);
    const dayKeepRates = keepRatesOf(st.date);
    const dayKeep = A.keepShadesOf(st.picks, dayKeepRates);
    const ids = A.KILL.filter(s => st.hits[s.id] !== undefined);
    const best = Math.max(...ids.map(s => st.hits[s.id]));
    return `<details class="card"${i === 0 ? ' open' : ''}><summary><b>${fmtDate(st.date)}</b>${i === 0 ? '（最近一期）' : ''} <span class="tag ${best >= 2 ? 'ok' : ''}">最佳中 ${best} 顆</span></summary>
      <div class="row" style="margin:6px 0"><span class="small-print">開獎</span>${balls(st.draw.numbers, { small: true, draw: true })}</div>
      ${ids.map(s => `<div class="pickcard"><div class="row between"><span class="sname">${s.name}</span><span class="tag ${st.hits[s.id] >= 2 ? 'ok' : ''}">中 ${st.hits[s.id]} 顆</span></div>
        ${strategyBallsHtml(st.picks[s.id], { small: true, hit: st.picks[s.id].filter(n => st.draw.numbers.includes(n)), kill: dayKill, keep: dayKeep })}</div>`).join('')}
      ${killLegendHtml(true, dayKeepRates)}
      <div class="kill-row"><div class="kill-label">這期拿掉的殺牌（${dayKill.length} 顆）</div>${killBallsHtml(dayKill, st.draw.numbers)}</div>
      <div class="kill-row"><div class="kill-label">這期的保牌（${dayKeepNums.length} 顆）</div>${keepBallsHtml(dayKeepNums, st.draw.numbers, dayKeep)}
        ${keepLegendLinesHtml(dayKeepRates)}</div>
    </details>`;
  }).join('') : '';

  return `${todayCard}
    <div class="card" id="kill-live-card"><h2>刪去法實戰戰績</h2>${liveTable}</div>
    ${replayCard}
    ${hist}`;
}
function renderArena() {
  const seg = `<div class="seg" role="tablist">${[['today', '今日選號'], ['live', '即時排行'], ['bt', '歷史回測'], ['kill', '刪去法']].map(([k, n]) => `<button data-aseg="${k}" aria-pressed="${arenaTab === k}">${n}</button>`).join('')}</div>`;
  const intro = `<div class="card"><h2>🏟️ 策略擂台</h2><div class="small-print" style="font-size:13px">每期每個策略自動選 <b>4 碼</b>（模擬、不花錢），開獎後自動算命中顆數（4 碼中了幾顆開獎號碼），看誰命中最多。<b>純隨機 4 碼的理論平均命中是 20/39 ≈ ${A.MEAN4.toFixed(4)} 顆</b>；任何策略要算「真的比較好」，必須在多重比較校正後顯著高於它。</div></div>`;
  let body = '';
  if (arenaTab === 'today') {
    const date = L.nextDrawDate();
    const e = arenaEntryForDate(date);
    const todayDraw = e && drawMap.get(date);
    const rates = e ? rateById() : {};
    const todayList = e ? strategiesByRate(Object.keys(e.picks)) : [];
    const killAll = e ? killOf(date, e.picks).all : [];
    const keepRates = e ? keepRatesOf(date) : {};
    const keepAll = e ? A.keepShadesOf(e.picks, keepRates) : {};
    const todayHits = id => todayDraw ? e.picks[id].filter(n => todayDraw.numbers.includes(n)) : [];
    const stratCards = todayList.map(s => `<div class="pickcard"><div class="row between"><span><span class="sname">${s.name}</span> <span class="tag">${fmtHitPct(rates[s.id])}</span> <span class="tag ${s.kind === 'baseline' ? '' : 'ok'}">${s.kind === 'baseline' ? '基準' : s.kind === 'original' ? '原版' : '新'}</span></span><button class="small" data-act="acopy" data-id="${s.id}">📋 複製</button></div>
        <div class="small-print">${s.desc}</div>${strategyBallsHtml(e.picks[s.id], { small: true, hit: todayHits(s.id), kill: killAll, keep: keepAll })}</div>`).join('');
    body = e ? `${championCard(date, e)}${comboPicksCard(date, e)}${todayFocus(e.picks, todayDraw && todayDraw.numbers)}${todayKill(date, e.picks, todayDraw && todayDraw.numbers)}
      <div class="row between" style="margin:8px 0 4px"><span class="sname">${fmtDate(date)}</span><span class="tag ok">已自動鎖定</span></div>
      ${killLegendHtml(!!todayDraw, keepRates)}
      <details class="card" id="arena-all-strats"><summary>展開看全部策略</summary>
      <div class="small-print">鎖定於 ${new Date(e.lockedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}（台灣時間）・指紋 <code>${e.fp}</code>・使用到 ${e.histLast || '—'} 為止的 ${e.histCount} 期資料（只看過去）・命中率＝平均命中 ÷ 4</div>
      ${e.origLockedAt ? `<div class="small-print">「你的策略」補上於 ${new Date(e.origLockedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}（台灣時間，仍在 20:30 前）・指紋 <code>${e.origFp}</code></div>` : ''}
      ${!A.origCounts(e) ? '<div class="small-print">這期紀錄建立時還沒有「你的策略」，且已過 20:30 無法補上，下一期開始才有。</div>' : ''}
      ${stratCards}</details>` : '<div class="card muted">正在建立今天的選號…</div>';
    body += `<p class="small-print">每個策略的選號由「開獎日＋策略名」決定亂數種子，同一份歷史資料一定產生同一組，並在開獎日 20:30（台灣時間）前記錄鎖定。若某天沒打開 App，就沒有那天的即時紀錄（不會事後補，以免作弊）；歷史則由回測涵蓋。</p>`;
  } else if (arenaTab === 'live') {
    const { dist, settled } = arenaSettled();
    const core = A.coreDist(dist);
    const ev = A.evaluateAll(core, 30);
    const rates = Object.fromEntries(A.evaluateAll(core, 0).rows.map(r => [r.id, r]));
    const verdict = A.verdictText(ev);
    const pending = S.state.arena.entries.filter(e => A.entryCounts(e) && !drawMap.get(e.drawDate)).length;
    body = `<div class="card"><h2>即時排行（前向追蹤）</h2>
      <div class="small-print">已累積 <b>${settled.length}</b> 期已開獎的紀錄${pending ? `，另有 ${pending} 期等待開獎` : ''}。排名依平均命中（命中率＝平均命中 ÷ 4）由高到低，但樣本小時名次幾乎全是運氣；每個策略累積滿 30 期之前不做顯著性檢定。</div>
      ${settled.length ? arenaDistTable(ev, { forward: true }) : '<div class="alert info">還沒有已開獎的即時紀錄。App 會自動在每個開獎日前記錄選號，開獎後自動結算，也可以到「開獎」頁手動輸入結果。</div>'}
      ${settled.length ? `<div class="alert ${verdict.kind === 'diff' ? 'warn' : 'info'}">${verdict.text}</div>` : ''}
      <div class="small-print">95% 區間為平均命中的信賴區間；校正 p 為 Holm 多重比較校正後的最小 p 值（z 檢定與卡方）。理論隨機基準 ${A.MEAN4.toFixed(4)} 若落在區間內，就看不出差異。</div></div>
      ${settled.length ? (() => { const c = liveCurve(settled); return arenaChart(c.dates, c.byId, hiddenLive, 'chart-live', `共 ${settled.length} 期即時紀錄。期數少時線會劇烈跳動，這是正常的運氣波動。`); })() : ''}
      ${settled.slice(0, 60).map((st, i) => {
        const killAll = killOf(st.date, st.picks).all;
        const keepRates = keepRatesOf(st.date);
        const keepAll = A.keepShadesOf(st.picks, keepRates);
        const coreHits = A.CORE_IDS.map(id => st.hits[id]).filter(h => h !== undefined);
        return `<details class="card"${i === 0 ? ' open' : ''}><summary><b>${fmtDate(st.date)}</b>${i === 0 ? '（最近一期）' : ''} <span class="small-print">最佳 ${Math.max(...coreHits)} 顆</span></summary><div class="row" style="margin:6px 0"><span class="small-print">開獎</span>${balls(st.draw.numbers, { small: true, draw: true })}</div>
      ${repeatBox(st.picks, st.draw.numbers)}
      ${killLegendHtml(true, keepRates)}
      ${strategiesByRate(Object.keys(st.hits), rates).map(s => `<div class="pickcard"><div class="row between"><span><span class="sname">${s.name}</span> <span class="tag">${fmtHitPct(rates[s.id])}</span></span><span class="tag ${st.hits[s.id] >= 2 ? 'ok' : ''}">中 ${st.hits[s.id]} 顆</span></div>${strategyBallsHtml(st.picks[s.id], { small: true, hit: st.picks[s.id].filter(n => st.draw.numbers.includes(n)), kill: killAll, keep: keepAll })}</div>`).join('')}</details>`;
      }).join('')}`;
  } else if (arenaTab === 'kill') {
    body = renderKillTab();
  } else {
    if (!arenaBt) {
      body = `<div class="card"><h2>歷史回測（walk-forward）</h2><div class="small-print">對全部 ${drawChrono.length.toLocaleString()} 期歷史逐期往前走：每一期都只用「該期以前」的資料讓每個策略選 4 碼，再和該期實際開獎比。前 ${A.WARMUP} 期當暖身不計分。</div>
        <div class="row" style="margin-top:8px"><button class="primary grow" data-act="abt">▶ 執行回測</button></div></div>`;
    } else {
      const ev = A.evaluateAll(A.coreDist(arenaBt.dist));
      const verdict = A.verdictText(ev);
      body = `<div class="card"><h2>歷史回測結果</h2>
        <div class="small-print">${arenaBt.from} ～ ${arenaBt.to}，共評估 <b>${arenaBt.evaluated.toLocaleString()}</b> 期（總 ${arenaBt.total.toLocaleString()} 期，前 ${arenaBt.warm} 期暖身）。每期每策略 4 碼。</div>
        ${arenaDistTable(ev, { showTheory: arenaBt.evaluated })}
        ${arenaChart(arenaBt.curve.dates, arenaBt.curve.byId, hiddenBt, 'chart-bt', `回測 ${arenaBt.evaluated.toLocaleString()} 期，每點是到該期為止的平均命中。`).replace(/^<div class="card">/, '<div>')}
        <div class="alert ${verdict.kind === 'diff' ? 'warn' : 'info'}">${verdict.text}</div>
        <div class="small-print">表中 0–4 顆為該策略各命中顆數的期數；「理論隨機」列為期望次數。z 為平均命中相對 ${A.MEAN4.toFixed(4)} 的標準分數；校正 p 為對 ${ev.m} 項檢定（${ev.rows.length} 策略 × z 檢定＋卡方）做 Holm 校正後的最小 p 值，&lt;0.05 才算顯著。在這個樣本數與校正下，只有平均命中差距超過約 ±${ev.detect.toFixed(3)} 顆（約 ${(ev.detect / A.MEAN4 * 100).toFixed(0)}%）才有 80% 機會被偵測到。${ev.rows.some(r => r.pZ < 0.05 || (r.pChi !== null && r.pChi < 0.05)) ? '<br>⚠️ 有策略的「未校正」p 值低於 0.05，但這是同時測很多個策略時預期會出現的偶然（假陽性），校正後就不顯著了。' : ''}</div></div>
        ${btLeaderCard(arenaBt)}
        ${btVoteTierCard(arenaBt)}
        ${btKillCard(arenaBt)}
        <div class="card"><div class="row"><button class="grow" data-act="abt">🔄 重新計算（結果相同，可重現）</button></div></div>`;
    }
  }
  view.innerHTML = `${NOTICE}${intro}${seg}${body}`;
  const all = view.querySelector('#arena-all-strats');
  if (all) {
    try { all.open = localStorage.getItem('lottery539pwa:arenaAllOpen') === '1'; } catch {}
    all.addEventListener('toggle', () => { try { localStorage.setItem('lottery539pwa:arenaAllOpen', all.open ? '1' : '0'); } catch {} });
  }
}
function onArenaClick(e) {
  const seg = e.target.closest('[data-aseg]');
  if (seg) { arenaTab = seg.dataset.aseg; render(); return; }
  const t = e.target.closest('[data-act]'); if (!t) return;
  if (t.dataset.act === 'chart-live' || t.dataset.act === 'chart-bt') { G.toggle(t.dataset.act === 'chart-live' ? hiddenLive : hiddenBt, t.dataset.id, A.CORE_IDS); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  if (t.dataset.act === 'abt') {
    t.disabled = true; t.textContent = '計算中…（22 個策略，約 10–20 秒）';
    setTimeout(() => { arenaBt = A.backtestArena(drawChrono, A.WARMUP, kmPickMap()); render(); }, 30);
  } else if (t.dataset.act === 'acopy') {
    const en = arenaEntryForDate(L.nextDrawDate());
    if (en) copyText(L.fmtNums(en.picks[t.dataset.id]));
  } else if (t.dataset.act === 'copynums' && t.dataset.nums) {
    copyText(t.dataset.nums);
  }
}

// ---------- 擂台戰績 ----------
function nextHitTable(title, rows, key) {
  const body = rows.map(({ s, nx }) => {
    const b = nx[key];
    return `<tr class="${s.id === 'random' ? 'base' : ''}"><td class="sname">${s.name}</td><td>${b.n}</td><td>${b.n ? b.h0 : '—'}</td><td>${b.n ? b.h1 : '—'}</td><td>${b.n ? b.ge2 : '—'}</td></tr>`;
  }).join('');
  return `<h2 style="margin:12px 0 6px">${title}</h2>
    <div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>次數</th><th>下期0</th><th>下期1</th><th>下期2+</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function signedMoney(n) { return (n > 0 ? '+' : '') + L.money(n); }
function btLeaderCard(bt) {
  const ch = bt?.champion, cnk = bt?.championNoKill, csig = bt?.championSignal, t3 = bt?.top3Consensus, t3s = bt?.top3ConsensusSignal, kw = bt?.keepWheel, fc = bt?.focus;
  if (!ch && !cnk && !csig && !t3 && !t3s && !kw && !fc) return '';
  const coreBt = A.coreDist(bt.dist || {});
  const chSt = ch ? A.evalExtraDist(coreBt, ch.dist, 30) : null;
  const nkSt = cnk ? A.evalExtraDist(coreBt, cnk.dist, 30) : null;
  const sigSt = csig ? A.evalExtraDist(coreBt, csig.dist, 30) : null;
  const t3St = t3 ? A.evalExtraDist(coreBt, t3.dist, 30) : null;
  const t3sSt = t3s ? A.evalExtraDist(coreBt, t3s.dist, 30) : null;
  const fmtZ = s => (s && s.adjMin !== null ? (s.z > 0 ? '+' : '') + s.z.toFixed(2) : '—');
  const chRow = ch ? `<tr class="${chSt?.sig ? 'sig' : ''}"><td class="sname">🏆 近${A.CHAMP_DAYS}期冠軍（4碼）</td><td>${ch.days}期${ch.sets !== ch.days ? `/${ch.sets}組` : ''}</td><td>${ch.mean.toFixed(3)}</td><td>${fmtZ(chSt)}</td><td>${fmtP(chSt?.adjMin)}</td><td>${ch.dist[0]}</td><td>${ch.dist[1]}</td><td>${ch.dist[2]}</td><td>${ch.dist[3]}</td><td>${ch.dist[4]}</td><td>${ch.pairHits}注</td><td>${ch.tripHits}注</td></tr>` : '';
  const nkRow = cnk ? `<tr class="${nkSt?.sig ? 'sig' : ''}"><td class="sname">🛡️ 冠軍避殺牌（4碼）</td><td>${cnk.days}期${cnk.sets !== cnk.days ? `/${cnk.sets}組` : ''}</td><td>${cnk.mean.toFixed(3)}</td><td>${fmtZ(nkSt)}</td><td>${fmtP(nkSt?.adjMin)}</td><td>${cnk.dist[0]}</td><td>${cnk.dist[1]}</td><td>${cnk.dist[2]}</td><td>${cnk.dist[3]}</td><td>${cnk.dist[4]}</td><td>${cnk.pairHits}注</td><td>${cnk.tripHits}注</td></tr>` : '';
  const sigRow = csig ? `<tr class="${sigSt?.sig ? 'sig' : ''}"><td class="sname">🔥 建議出手日（4碼）</td><td>${csig.days}期${csig.sets !== csig.days ? `/${csig.sets}組` : ''}</td><td>${csig.mean.toFixed(3)}</td><td>${fmtZ(sigSt)}</td><td>${fmtP(sigSt?.adjMin)}</td><td>${csig.dist[0]}</td><td>${csig.dist[1]}</td><td>${csig.dist[2]}</td><td>${csig.dist[3]}</td><td>${csig.dist[4]}</td><td>${csig.pairHits}注</td><td>${csig.tripHits}注</td></tr>` : '';
  const t3Row = t3 ? `<tr class="${t3St?.sig ? 'sig' : ''}"><td class="sname">🤝 前3強共識（4碼）</td><td>${t3.days}期</td><td>${t3.mean.toFixed(3)}</td><td>${fmtZ(t3St)}</td><td>${fmtP(t3St?.adjMin)}</td><td>${t3.dist[0]}</td><td>${t3.dist[1]}</td><td>${t3.dist[2]}</td><td>${t3.dist[3]}</td><td>${t3.dist[4]}</td><td>${t3.pairHits}注</td><td>${t3.tripHits}注</td></tr>` : '';
  const t3sRow = t3s ? `<tr class="${t3sSt?.sig ? 'sig' : ''}"><td class="sname">🤝🔥 前3強出手日（4碼）</td><td>${t3s.days}期</td><td>${t3s.mean.toFixed(3)}</td><td>${fmtZ(t3sSt)}</td><td>${fmtP(t3sSt?.adjMin)}</td><td>${t3s.dist[0]}</td><td>${t3s.dist[1]}</td><td>${t3s.dist[2]}</td><td>${t3s.dist[3]}</td><td>${t3s.dist[4]}</td><td>${t3s.pairHits}注</td><td>${t3s.tripHits}注</td></tr>` : '';
  const fcRow = fc ? `<tr><td class="sname">🎯 今日重點（前3碼）</td><td>${fc.days}期</td><td>${fc.mean.toFixed(3)}</td><td>—</td><td>—</td><td>${fc.dist[0]}</td><td>${fc.dist[1]}</td><td>${fc.dist[2]}</td><td>${fc.dist[3]}</td><td>—</td><td>${fc.pairHits}次</td><td>${fc.tripHits}次</td></tr>` : '';
  return `<div class="card" id="bt-leader-card"><h2>🏆 近 ${A.CHAMP_DAYS} 期冠軍 &amp; 今日重點（歷史回測）</h2>
    <div class="small-print">每一期只用開獎前已知的成績挑出近 ${A.CHAMP_DAYS} 期冠軍、冠軍避殺牌（優先補保牌）、建議出手日、前 3 強共識與今日重點，對照實際開獎。</div>
    <div class="tablewrap"><table class="astats-table"><thead><tr><th>項目</th><th>期數</th><th>平均命中</th><th>z</th><th>校正p</th><th>0顆</th><th>1顆</th><th>2顆</th><th>3顆</th><th>4顆</th><th>二合</th><th>三合</th></tr></thead><tbody>${chRow}${nkRow}${sigRow}${t3Row}${t3sRow}${fcRow}</tbody></table></div>
    ${ch && ch.sets ? `<div class="small-print astats-note">🏆 近 ${A.CHAMP_DAYS} 期冠軍模擬 6 注二合（NT$150／組）：投入 ${L.money(ch.pairCost)}、獎金 ${L.money(ch.pairWin)}、淨損益 <b class="${ch.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(ch.pairNet)}</b>。</div>` : ''}
    ${cnk && cnk.sets ? `<div class="small-print astats-note">🛡️ 冠軍避殺牌模擬 6 注二合（NT$150／組）：投入 ${L.money(cnk.pairCost)}、獎金 ${L.money(cnk.pairWin)}、淨損益 <b class="${cnk.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(cnk.pairNet)}</b>。</div>` : ''}
    ${csig && csig.sets ? `<div class="small-print astats-note">🔥 只買建議出手日模擬 6 注二合（NT$150／組）：投入 ${L.money(csig.pairCost)}、獎金 ${L.money(csig.pairWin)}、淨損益 <b class="${csig.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(csig.pairNet)}</b>。</div>` : ''}
    ${t3 && t3.sets ? `<div class="small-print astats-note">🤝 前 3 強共識模擬 6 注二合（NT$150／組）：投入 ${L.money(t3.pairCost)}、獎金 ${L.money(t3.pairWin)}、淨損益 <b class="${t3.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(t3.pairNet)}</b>。</div>` : ''}
    ${t3s && t3s.sets ? `<div class="small-print astats-note">🤝🔥 前 3 強共識（僅出手日）模擬 6 注二合（NT$150／組）：投入 ${L.money(t3s.pairCost)}、獎金 ${L.money(t3s.pairWin)}、淨損益 <b class="${t3s.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(t3s.pairNet)}</b>。</div>` : ''}
    ${kw && kw.days ? `<div class="small-print astats-note">🎯 保牌一膽拖三（近300期共現・NT$75／期）：出手 ${kw.days} 期、膽碼中 ${kw.anchorHits} 次、二合中 ${kw.pairHits} 注，投入 ${L.money(kw.cost)}、獎金 ${L.money(kw.win)}（<b class="${kw.net >= 0 ? 'pos' : 'neg'}">${signedMoney(kw.net)}</b>）。</div>` : ''}
    ${fc && fc.days ? `<div class="small-print astats-note">🎯 今日重點模擬二合 1 注（NT$25／期）：投入 ${L.money(fc.pairCost)}、獎金 ${L.money(fc.pairWin)}（<b class="${fc.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(fc.pairNet)}</b>）；三合 1 注（NT$25／期）：投入 ${L.money(fc.tripCost)}、獎金 ${L.money(fc.tripWin)}（<b class="${fc.tripNet >= 0 ? 'pos' : 'neg'}">${signedMoney(fc.tripNet)}</b>）。</div>` : ''}
  </div>`;
}
function championStatsCard() {
  if (!trackData && !trackLoading) loadTrack();
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const ch = A.championHistory(src, drawMap, { settings: H.DEFAULT_SETTINGS });
  if (!ch.days) {
    return `<div class="card" id="champ-stats"><h2>🏆 近 ${A.CHAMP_DAYS} 期冠軍戰績</h2>
      <div class="small-print">只算伺服器鎖定、已開獎的紀錄。累積滿 ${A.CHAMP_DAYS} 期暖身後就會開始追蹤（目前已累積 ${ch.totalSettled} 期）。</div></div>`;
  }
  const cnk = A.championNoKillHistory(src, drawMap, kmPickMap(), { settings: H.DEFAULT_SETTINGS });
  const t3 = A.top3ConsensusHistory(src, drawMap, kmPickMap(), { settings: H.DEFAULT_SETTINGS });
  const sig = cnk.signal;
  const t3Sig = t3.signal;
  const srvCore = A.coreDist(A.settleEntries(src, drawMap).dist);
  const chSt = A.evalExtraDist(srvCore, ch.dist, 30);
  const nkSt = A.evalExtraDist(srvCore, cnk.dist, 30);
  const sigSt = A.evalExtraDist(srvCore, sig.dist, 30);
  const t3St = A.evalExtraDist(srvCore, t3.dist, 30);
  const t3SigSt = A.evalExtraDist(srvCore, t3Sig.dist, 30);
  const fmtZ = s => (s && s.adjMin !== null ? (s.z > 0 ? '+' : '') + s.z.toFixed(2) : '—');
  const nkByDate = new Map(cnk.rows.map(r => [r.date, r]));
  const recent = ch.rows.slice(0, 15);
  const histHtml = recent.map(row => {
    const dayKill = killOf(row.date, row.picks).all;
    const dayKeep = A.keepShadesOf(row.picks, keepRatesOf(row.date));
    const nkRow = nkByDate.get(row.date);
    const sigBadge = nkRow?.cleanKeep?.length >= 2
      ? ' <span class="tag ok">🔥🔥 強訊號</span>'
      : nkRow?.signal ? ' <span class="tag ok">🔥 建議出手</span>' : '';
    const itemHtml = row.items.map((it, idx) => {
      const nkIt = nkRow?.items?.[idx];
      const nkBlock = nkIt && nkIt.removed.length
        ? `<div class="small-print" style="margin-top:4px">🛡️ 避殺牌（換 ${nkIt.removed.map(pad2).join('、')} → ${nkIt.added.map(pad2).join('、')}）<span class="tag ${nkIt.hits >= 2 ? 'ok' : ''}">中 ${nkIt.hits} 顆${nkIt.pairHits ? `・二合×${nkIt.pairHits}` : ''}</span></div>
          ${strategyBallsHtml(nkIt.picks, { small: true, hit: nkIt.hitNumbers, kill: dayKill, keep: dayKeep })}`
        : '';
      return `<div class="pickcard">
        <div class="row between"><span class="sname">${A.nameOf(it.id)}</span>
          <span class="tag ${it.hits >= 2 ? 'ok' : ''}">中 ${it.hits} 顆${it.pairHits ? `・二合×${it.pairHits}` : ''}${it.tripHits ? `・三合×${it.tripHits}` : ''}</span></div>
        ${strategyBallsHtml(it.picks, { small: true, hit: it.hitNumbers, kill: dayKill, keep: dayKeep })}${nkBlock}</div>`;
    }).join('');
    return `<div class="kill-hist-item">
      <div class="kill-hist-title">${fmtDate(row.date)}${row.issue ? ' 第 ' + row.issue + ' 期' : ''}${sigBadge}</div>
      <div class="row" style="margin:4px 0"><span class="small-print">開獎</span>${balls(row.draw, { small: true, draw: true })}</div>
      ${itemHtml}</div>`;
  }).join('');
  const cmpRow = (name, o, st) => `<tr class="${st?.sig ? 'sig' : ''}"><td class="sname">${name}${st?.better ? ' ⭐' : ''}</td><td>${o.sets}組</td><td>${o.sets ? o.mean.toFixed(2) : '—'}</td><td>${fmtZ(st)}</td><td>${fmtP(st?.adjMin)}</td><td>${o.pairHits}注</td><td>${o.tripHits}注</td><td class="${o.pairNet >= 0 ? 'pos' : 'neg'}"><b>${signedMoney(o.pairNet)}</b></td></tr>`;
  return `<div class="card" id="champ-stats"><h2>🏆 近 ${A.CHAMP_DAYS} 期冠軍 &amp; 避殺牌戰績</h2>
    <div class="small-print">每天照當下「近 ${A.CHAMP_DAYS} 期冠軍」4 碼對獎；「冠軍避殺牌」會把撞殺牌的號碼換掉，<b>優先補藍底保牌</b>，不夠再補近 7 期前 5 強非殺牌最高票；另並排對照「前 3 強共識」與「僅出手日」。</div>
    <div class="tiles" style="margin-top:8px">
      <div class="tile">避殺牌平均（${cnk.sets}組）<b>${cnk.mean.toFixed(2)} 顆</b></div>
      <div class="tile">避殺牌 z／校正p<b>${fmtZ(nkSt)}／${fmtP(nkSt.adjMin)}</b></div>
      <div class="tile">🔥 建議出手日（${sig.sets}組）<b>${sig.sets ? sig.mean.toFixed(2) + ' 顆' : '—'}</b></div>
      <div class="tile">出手日二合淨損益<b class="${sig.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(sig.pairNet)}</b></div>
    </div>
    <div class="tablewrap" style="margin-top:8px"><table class="astats-table"><thead><tr><th>版本</th><th>組數</th><th>平均</th><th>z</th><th>校正p</th><th>二合</th><th>三合</th><th>二合淨損益</th></tr></thead><tbody>
      ${cmpRow('🏆 原本冠軍', ch, chSt)}
      ${cmpRow('🛡️ 冠軍避殺牌', cnk, nkSt)}
      ${cmpRow('🔥 建議出手日', sig, sigSt)}
      ${cmpRow('🤝 前3強共識', t3, t3St)}
      ${cmpRow('🤝🔥 前3強出手日', t3Sig, t3SigSt)}
    </tbody></table></div>
    <div class="small-print astats-note">模擬每組買 6 注二合（NT$150）：原本投入 ${L.money(ch.pairCost)}、獎金 ${L.money(ch.pairWin)}；避殺牌獎金 ${L.money(cnk.pairWin)}；前 3 強共識投入 ${L.money(t3.pairCost)}、獎金 ${L.money(t3.pairWin)}（僅出手日 ${t3Sig.days} 期投入 ${L.money(t3Sig.pairCost)}、獎金 ${L.money(t3Sig.pairWin)}）；冠軍建議出手日（${sig.days} 期）投入 ${L.money(sig.pairCost)}、獎金 ${L.money(sig.pairWin)}。</div>
    <div class="small-print astats-note">「🔥 建議出手日／前3強出手日」＝當天有「保牌扣殺牌」的日子才出手。z 與校正 p 與即時排行同公式（滿 30 組後才計算）。</div>
    <details class="kill-hist-more"><summary>看每期冠軍對獎紀錄（最近 ${recent.length} 期）</summary>${killLegendHtml(true, keepRatesOf(recent[0]?.date))}${histHtml}</details>
  </div>`;
}
function wheelStatsCard() {
  if (!trackData && !trackLoading) loadTrack();
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const kw = A.keepAnchorWheelHistory(src, drawMap, kmPickMap(), { settings: H.DEFAULT_SETTINGS });
  if (!kw.days) {
    return `<div class="card" id="wheel-stats"><h2>🎯 保牌一膽拖三戰績（省錢版）</h2>
      <div class="small-print">只在有「保牌扣殺牌」的日子出手，取最強藍底保牌當膽、拖近 300 期最常一起開出的非殺牌 3 碼（一天 3 注二合・NT$75）。還沒有已開獎紀錄。</div></div>`;
  }
  const recent = kw.rows.slice(0, 15);
  const histHtml = recent.map(row => `<div class="kill-hist-item">
    <div class="row between"><span class="kill-hist-title" style="margin:0">${fmtDate(row.date)}${row.issue ? ' 第 ' + row.issue + ' 期' : ''}</span>
      <span class="tag ${row.pairHits ? 'ok' : ''}">${row.pairHits ? `二合中 ${row.pairHits} 注` : row.anchorHit ? '膽中・拖未中' : '未中'}</span></div>
    <div class="row" style="margin:6px 0 4px"><span class="small-print">開獎</span>${balls(row.draw, { small: true, draw: true })}</div>
    <div class="row" style="gap:6px"><span class="small-print">膽</span>${balls([row.anchor], { small: true, hit: row.anchorHit ? [row.anchor] : [] })}<span class="small-print">拖</span>${balls(row.drag, { small: true, hit: row.hitDrags })}</div>
  </div>`).join('');
  return `<div class="card" id="wheel-stats"><h2>🎯 保牌一膽拖三戰績（近300期共現・NT$75）</h2>
    <div class="small-print">只在有「保牌扣殺牌」的日子出手，取最強 1 顆保牌當膽，拖近 300 期最常一起開出的非殺牌前 3 碼。</div>
    <div class="tiles" style="margin-top:8px">
      <div class="tile">出手期數<b>${kw.days} 期</b></div>
      <div class="tile">膽碼命中<b>${kw.anchorHits}/${kw.days}（${Math.round(kw.anchorHits / kw.days * 100)}%）</b></div>
      <div class="tile">二合中獎<b>${kw.pairHits} 注</b></div>
      <div class="tile">模擬淨損益<b class="${kw.net >= 0 ? 'pos' : 'neg'}">${signedMoney(kw.net)}</b></div>
    </div>
    <div class="small-print astats-note">共 ${kw.pairs} 注（NT$25／注）：投入 ${L.money(kw.cost)}、獎金 ${L.money(kw.win)}；有中獎天數 ${kw.hitDays} 天。</div>
    <details class="kill-hist-more"><summary>看每期膽拖對獎紀錄（最近 ${recent.length} 期）</summary>${histHtml}</details>
  </div>`;
}
function focusStatsCard() {
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const fc = A.focusHistory(src, drawMap, { settings: H.DEFAULT_SETTINGS });
  if (!fc.days) {
    return `<div class="card" id="focus-stats"><h2>🎯 今日重點戰績</h2>
      <div class="small-print">還沒有已開獎的伺服器鎖定紀錄。</div></div>`;
  }
  const recent = fc.rows.slice(0, 15);
  const histHtml = recent.map(row => {
    const tagCls = row.pairHit || row.tripHit ? 'ok' : '';
    const extra = row.tripHit ? '・🎉三合' : row.pairHit ? '・二合中' : '';
    return `<div class="kill-hist-item">
      <div class="row between"><span class="kill-hist-title" style="margin:0">${fmtDate(row.date)}${row.issue ? ' 第 ' + row.issue + ' 期' : ''}</span>
        <span class="tag ${tagCls}">中 ${row.hits} 顆${extra}</span></div>
      <div class="row" style="margin:6px 0 4px"><span class="small-print">開獎</span>${balls(row.draw, { small: true, draw: true })}</div>
      <div class="row"><span class="small-print">前3高票</span>${balls(row.top.map(x => x.n), { small: true, hit: row.top.filter(x => x.hit).map(x => x.n) })}</div>
    </div>`;
  }).join('');
  return `<div class="card" id="focus-stats"><h2>🎯 今日重點戰績</h2>
    <div class="small-print">每天照「今日重點」得票最高前 3 碼對獎（前 2 碼＝二合、前 3 碼＝三合，只算伺服器鎖定紀錄）。</div>
    <div class="tiles" style="margin-top:8px">
      <div class="tile">統計期數<b>${fc.days} 期</b></div>
      <div class="tile">平均中幾顆<b>${fc.mean.toFixed(2)} 顆</b></div>
      <div class="tile">二合中<b>${fc.pairHits} 次</b></div>
      <div class="tile">三合中<b>${fc.tripHits} 次</b></div>
    </div>
    <div class="small-print astats-note">共中 ${fc.totalHits} 顆（0顆 ${fc.dist[0]}、1顆 ${fc.dist[1]}、2顆 ${fc.dist[2]}、3顆 ${fc.dist[3]} 期）。</div>
    <div class="small-print astats-note">模擬二合 1 注（NT$25／期）：投入 ${L.money(fc.pairCost)}、獎金 ${L.money(fc.pairWin)}（<b class="${fc.pairNet >= 0 ? 'pos' : 'neg'}">${signedMoney(fc.pairNet)}</b>）。</div>
    <div class="small-print astats-note">模擬三合 1 注（NT$25／期）：投入 ${L.money(fc.tripCost)}、獎金 ${L.money(fc.tripWin)}（<b class="${fc.tripNet >= 0 ? 'pos' : 'neg'}">${signedMoney(fc.tripNet)}</b>）。</div>
    <details class="kill-hist-more"><summary>看每期今日重點對獎紀錄（最近 ${recent.length} 期）</summary>${histHtml}</details>
  </div>`;
}
function voteTierTableHtml(vt) {
  if (!vt || !vt.days) return '<div class="small-print">還沒有已開獎的紀錄。</div>';
  const pct = v => (v === null || v === undefined ? '—' : v.toFixed(1) + '%');
  const valid = vt.rows.filter(r => r.total > 0);
  const bestHit = valid.length ? valid.reduce((a, b) => (b.hitPct > a.hitPct ? b : a)) : null;
  const bestMiss = valid.length ? valid.reduce((a, b) => (b.missPct > a.missPct ? b : a)) : null;
  const body = vt.rows.map(r => `<tr><td class="sname">${r.label}</td><td>${r.avg.toFixed(1)}</td><td>${r.hit}/${r.total}</td><td><b>${pct(r.hitPct)}</b></td><td>${pct(r.missPct)}</td></tr>`).join('');
  const note = bestHit && bestMiss
    ? `<div class="small-print astats-note">開出率最高：<b>${bestHit.label}（${pct(bestHit.hitPct)}）</b>；沒開率最高：<b>${bestMiss.label}（${pct(bestMiss.missPct)}）</b>。</div>`
    : '';
  return `<div class="tablewrap"><table class="astats-table"><thead><tr><th>得票</th><th>平均顆數</th><th>開出／總數</th><th>開出率</th><th>沒開率</th></tr></thead><tbody>${body}</tbody></table></div>${note}`;
}
function killStatsTableHtml(st) {
  const rows = [
    ['上期開過', st.prev],
    ['擂台 0 票', st.zero],
    ['短期趨勢撞號', st.trendOverlap],
    ['KM 與擂台撞號', st.kmOverlap],
    ['全部合併', st.all],
  ];
  const pct = v => (v === null || v === undefined ? '—' : v.toFixed(1) + '%');
  const body = rows.map(([name, r]) => `<tr><td class="sname">${name}</td><td>${r.n}</td><td>${r.n ? r.avg.toFixed(1) : '—'}</td><td>${pct(r.missPct)}</td><td>${r.n ? `${r.cleanN}（${r.cleanPct.toFixed(0)}%）` : '—'}</td></tr>`).join('');
  return `<div class="tablewrap"><table class="astats-table"><thead><tr><th>規則</th><th>期數</th><th>平均顆數</th><th>沒開率</th><th>全殺中</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function keepStatsTableHtml(st) {
  if (!st) return '';
  const rows = [
    ['冷熱(原版)＋鄰號', st.neighbor],
    ['冷熱(原版)＋區間均衡', st.balance],
    ['冷熱(原版)＋共現(原版)', st.o_cooc],
    ['冷熱(原版)＋扣上期擂台高票', st.dropprev],
    ['合併保牌', st.all],
    ['保牌扣殺牌', st.clean],
  ];
  const pct = v => (v === null || v === undefined ? '—' : v.toFixed(1) + '%');
  const body = rows.map(([name, r]) => `<tr><td class="sname">${name}</td><td>${r.days}</td><td>${r.hit}/${r.total}</td><td><b>${pct(r.hitPct)}</b></td><td>${r.days ? `${r.hitDays}（${r.hitDayPct.toFixed(0)}%）` : '—'}</td></tr>`).join('');
  return `<div class="tablewrap"><table class="astats-table"><thead><tr><th>保牌規則</th><th>出現期數</th><th>中／總顆</th><th>開出率</th><th>至少中1</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function btVoteTierCard(bt) {
  const vt = bt?.voteTiers;
  if (!vt || !vt.days) return '';
  return `<div class="card" id="bt-vote-tiers"><h2>📊 擂台票數 vs 開出率（歷史回測）</h2>
    <div class="small-print">統計全部 ${vt.days.toLocaleString()} 期，各得票層級的開出率與沒開率。</div>
    ${voteTierTableHtml(vt)}</div>`;
}
function btKillCard(bt) {
  if (!bt?.killStats) return '';
  const rows = A.KILL.map(s => {
    const d = bt.dist?.[s.id] || [0, 0, 0, 0, 0];
    const n = d.reduce((a, b) => a + b, 0);
    const total = d.reduce((a, c, k) => a + c * k, 0);
    return {
      id: s.id, name: s.name, n, total, mean: n ? total / n : 0, dist: d,
      ge2: d[2] + d[3] + d[4],
      pairHits: d[2] * 1 + d[3] * 3 + d[4] * 6,
      tripHits: d[3] * 1 + d[4] * 4,
    };
  }).sort((a, b) => (b.mean - a.mean) || (b.ge2 - a.ge2) || (A.KILL_IDS.indexOf(a.id) - A.KILL_IDS.indexOf(b.id)));
  return `<div class="card" id="bt-kill-stats"><h2>🚫 殺牌準度統計（歷史回測）</h2>
    <div class="small-print">統計全部 ${bt.evaluated.toLocaleString()} 期的殺牌沒開率與全殺中次數。</div>
    ${killStatsTableHtml(bt.killStats)}
    ${bt.keepStats ? `<h2 style="margin:14px 0 6px">🛡️ 保牌準度統計（歷史回測）</h2>
    <div class="small-print">統計全部 ${bt.evaluated.toLocaleString()} 期裡有出現保牌的日子，各搭配與保牌扣殺牌的開出率。</div>
    ${keepStatsTableHtml(bt.keepStats)}` : ''}
    <h2 style="margin:14px 0 6px">✂️ 刪去法 ${A.KILL.length} 策略（歷史回測）</h2>
    <div class="small-print">先拿掉當期合併殺牌，再各自用不同規則挑 4 碼（共 ${bt.evaluated.toLocaleString()} 期）。</div>
    <div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>平均命中</th><th>0顆</th><th>1顆</th><th>2顆</th><th>3顆</th><th>4顆</th><th>二合</th><th>三合</th></tr></thead><tbody>${killSummaryRowsHtml(rows)}</tbody></table></div>
  </div>`;
}
function voteTierCard() {
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const vt = A.voteTierStats(src, drawMap);
  return `<div class="card" id="vote-tier-stats"><h2>📊 擂台票數 vs 開出率</h2>
    <div class="small-print">統計伺服器鎖定、已開獎共 ${vt.days} 期，看號碼被幾個策略選到時最容易開、或最不容易開。</div>
    ${voteTierTableHtml(vt)}</div>`;
}
function killStatsCard() {
  if (!trackData && !trackLoading) loadTrack();
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const st = A.killStats(src, drawMap, kmPickMap());
  return `<div class="card"><h2>殺牌準度統計</h2>
    ${killStatsTableHtml(st)}
    <div class="small-print astats-note">沒開率是這些殺牌號碼裡，開獎沒開出來的比例。全殺中是整期殺的號碼一顆都沒開出來。</div></div>`;
}
function keepStatsCard() {
  if (!trackData && !trackLoading) loadTrack();
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const st = A.keepStats(src, drawMap, kmPickMap());
  return `<div class="card" id="keep-stats"><h2>🛡️ 保牌準度統計</h2>
    ${keepStatsTableHtml(st)}
    <div class="small-print astats-note">出現期數是有產生保牌的天數；開出率是保牌號碼實際開出來的比例；「保牌扣殺牌」只看沒有同時撞到殺牌的保牌。</div></div>`;
}
function killHistoryCard() {
  if (!trackData && !trackLoading) loadTrack();
  const src = serverArena.length ? serverArena : S.state.arena.entries.filter(x => x.source === 'server');
  const hist = A.killHistory(src, drawMap, kmPickMap(), 10);
  if (!hist.length) return '';
  const latest = hist[0];
  const older = hist.slice(1);
  const more = older.length
    ? `<details class="kill-hist-more"><summary>看更早的殺牌紀錄（共 ${older.length} 期）</summary>${older.map(item => `<div class="kill-hist-item">${killHistBlockHtml(item)}</div>`).join('')}</details>`
    : '';
  return `<div class="card kill-card">${killHistBlockHtml(latest, { latest: true })}${more}</div>`;
}
function renderArenaStats() {
  const { settled } = arenaSettled();
  const sum = A.hitSummary(settled, A.CORE_IDS);
  const nxt = A.nextHitAfter(settled, A.CORE_IDS);
  const ranked = A.CORE.filter(s => sum[s.id]?.n).sort((a, b) => (sum[b.id].total - sum[a.id].total) || (sum[b.id].ge2 - sum[a.id].ge2) || A.CORE_IDS.indexOf(a.id) - A.CORE_IDS.indexOf(b.id));
  const intro = `<div class="card"><h2>📈 擂台戰績</h2>
    <div class="small-print" style="font-size:13px">這裡整理「擂台」已經開獎的選號。數字跟擂台頁的即時排行用同一批紀錄。每期每個策略選 4 碼，看中了幾顆開獎號碼。</div>
    <div class="tiles" style="margin-top:8px"><div class="tile">已開獎期數<b>${settled.length}</b></div><div class="tile">策略數<b>${ranked.length || A.CORE.length}</b></div></div></div>`;
  if (!settled.length) {
    view.innerHTML = `${NOTICE}${intro}${championStatsCard()}${wheelStatsCard()}${focusStatsCard()}${voteTierCard()}${killStatsCard()}${keepStatsCard()}${killHistoryCard()}<div class="card muted">還沒有已開獎的擂台紀錄。開獎之後，這裡會自動出現統計。</div>`;
    return;
  }
  const al = H.arenaLehe(settled, A.CORE_IDS);
  const leheRows = ranked.map(s => {
    const o = al[s.id];
    return `<tr class="${s.id === 'random' ? 'base' : ''}"><td class="sname">${s.name}</td><td>${o.draws}</td><td>${o[2]}</td><td>${o[3]}</td><td>${o[4]}</td></tr>`;
  }).join('');
  const nextRows = ranked.map(s => ({ s, nx: nxt[s.id] }));
  const ap = H.arenaPLSeries(settled, A.CORE_IDS, H.DEFAULT_SETTINGS);
  const series = A.CORE.filter(s => !hiddenLh.has(s.id)).map(s => ({ id: s.id, name: s.name, color: colorOf(s.id), values: ap.byId[s.id], bold: s.id === 'random', dash: s.kind === 'original' }));
  view.innerHTML = `${NOTICE}${intro}
  ${championStatsCard()}
  ${wheelStatsCard()}
  ${focusStatsCard()}
  ${voteTierCard()}
  ${killStatsCard()}
  ${keepStatsCard()}
  ${killHistoryCard()}
  <div class="card"><h2>每個策略中了幾顆</h2>
    <div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>期數</th><th>總命中</th><th>至少2顆</th></tr></thead><tbody>
    ${ranked.map(s => { const o = sum[s.id]; return `<tr class="${s.id === 'random' ? 'base' : ''}"><td class="sname">${s.name}</td><td>${o.n}</td><td>${o.total}</td><td>${o.ge2}</td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="small-print astats-note">期數是已經開獎的天數；總命中是這些天中到的顆數加總；至少2顆是中 2 顆或更多的天數。</div>
    <h2 style="margin:14px 0 6px">各中幾顆的天數</h2>
    <div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>0顆</th><th>1顆</th><th>2顆</th><th>3顆以上</th></tr></thead><tbody>
    ${ranked.map(s => { const o = sum[s.id]; return `<tr class="${s.id === 'random' ? 'base' : ''}"><td class="sname">${s.name}</td><td>${o.d0}</td><td>${o.d1}</td><td>${o.d2}</td><td>${o.d3}</td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="small-print astats-note">每一列是一個策略，數字是中 0 顆、1 顆、2 顆、或 3 顆以上的天數。</div></div>
  <div class="card"><h2>換成樂合彩會中幾注</h2>
    <div class="tablewrap"><table class="astats-table"><thead><tr><th>策略</th><th>期數</th><th>二合中</th><th>三合中</th><th>四合中</th></tr></thead><tbody>${leheRows}
    <tr class="base"><td><b>理論期望</b></td><td>${settled.length}</td><td>${(H.EXPECT4[2] * settled.length).toFixed(2)}</td><td>${(H.EXPECT4[3] * settled.length).toFixed(3)}</td><td>${(H.EXPECT4[4] * settled.length).toFixed(4)}</td></tr></tbody></table></div>
    <div class="small-print astats-note">把每個策略當天的 4 碼，當成二合、三合、四合來算，看會中幾注。這只是模擬，沒有真的買。</div></div>
  <div class="card"><h2>模擬損益</h2>
    <div class="small-print">假設每天把每個策略的 4 碼都買二合、三合、四合（一天 ${L.money(ap.costPerDraw)}），看累計是賺還是賠。點下面的策略可以顯示或隱藏。</div>
    ${G.lineChart({ series, labels: ap.dates.map(shortDate), zeroLine: true, digits: 0 })}
    ${G.legend(A.CORE.map(s => ({ id: s.id, name: s.name, color: colorOf(s.id) })), hiddenLh, 'chart-lh')}
    <div class="small-print astats-note">這張圖只是模擬每天都買的話會怎樣，不是你真的花的錢。</div></div>
  <div class="card"><h2>中了 0、1、或 2 顆之後，下一期怎樣</h2>
    ${nextHitTable('這期中 0 顆之後', nextRows, 'after0')}
    ${nextHitTable('這期中 1 顆之後', nextRows, 'after1')}
    ${nextHitTable('這期中 2 顆之後', nextRows, 'after2')}
    <div class="small-print astats-note">看某個策略這期剛好中 0 顆、剛好中 1 顆、或剛好中 2 顆之後，下一個開獎日又中 0 顆、1 顆、或 2 顆以上的次數。中間缺一天就不算。</div></div>`;
}
function onArenaStatsClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  if (t.dataset.act === 'chart-lh') { G.toggle(hiddenLh, t.dataset.id, A.CORE_IDS); const y = window.scrollY; render(); window.scrollTo(0, y); }
}

// ---------- 自己選號碼買樂合（選號頁） ----------
let selfLeheSel = new Set();
let selfLehePlays = new Set([2]);
function LS() { return S.state.lehe.settings; }
function selfLeheEntries() {
  return (S.state.lehe.entries || []).filter(H.isSelfPick);
}
function selfLeheCheckedPlays() {
  return [...selfLehePlays].filter(k => H.PLAYS.includes(k)).sort((a, b) => a - b);
}
function selfLeheCanSave() {
  const n = selfLeheSel.size;
  const checked = selfLeheCheckedPlays();
  return n >= 2 && n <= H.MAX_NUMS && checked.length > 0 && checked.every(k => k <= n);
}
function selfLeheCostText() {
  const n = selfLeheSel.size;
  if (n < 2) return '請先選至少 2 個號碼';
  const checked = selfLeheCheckedPlays();
  if (!checked.length) return '請勾選二合、三合或四合';
  const short = checked.filter(k => k > n);
  if (short.length) return short.map(k => `${H.PLAY_NAME[k]}需要至少 ${k} 個號碼`).join('、');
  const b = H.playBreakdown([...selfLeheSel], checked, LS());
  return checked.map(k => `${H.PLAY_NAME[k]} ${b.byPlay[k]} 注`).join('、') + `，共 ${b.tickets} 注，${L.money(b.cost)}`;
}
function refreshSelfLeheDraft() {
  const card = document.querySelector('#selflehe'); if (!card) return;
  card.querySelectorAll('[data-act=sl-num]').forEach(b => b.setAttribute('aria-pressed', selfLeheSel.has(+b.dataset.sln)));
  card.querySelectorAll('[data-act=sl-play]').forEach(b => {
    const k = +b.dataset.k;
    b.setAttribute('aria-pressed', selfLehePlays.has(k) ? 'true' : 'false');
  });
  const nEl = card.querySelector('#sl-n'); if (nEl) nEl.textContent = String(selfLeheSel.size);
  const ballsEl = card.querySelector('#sl-balls');
  const date = L.nextDrawDate();
  if (ballsEl) ballsEl.innerHTML = selfLeheSel.size ? balls([...selfLeheSel].sort((a, b) => a - b), { kill: killAllOf(date), keep: keepShadesOfDate(date) }) : '<span class="muted">還沒選號碼</span>';
  const legendEl = card.querySelector('#sl-kill-legend');
  if (legendEl) legendEl.innerHTML = selfLeheSel.size ? killLegendFor(date, false) : '';
  const costEl = card.querySelector('#sl-cost'); if (costEl) costEl.textContent = selfLeheCostText();
  const saveBtn = card.querySelector('[data-act=sl-save]');
  if (saveBtn) saveBtn.disabled = !selfLeheCanSave();
}
function selfLehePickHtml(e) {
  const d = drawMap.get(e.drawDate); const r = H.settle(e, d, LS());
  const bought = e.bought !== false;
  const tag = r
    ? (r.win > 0 ? `<span class="tag ok">中獎 ${L.money(r.win)}</span>` : (bought ? '<span class="tag">已對獎</span>' : (Object.values(r.byPlay).some(p => p.hits) ? '<span class="tag ok">有對中（沒買）</span>' : '<span class="tag">已對獎・沒買</span>')))
    : '<span class="tag warn">等開獎</span>';
  const plays = e.plays.map(k => {
    const tickets = H.C(e.numbers.length, k) * (e.mult || 1);
    const p = r?.byPlay[k];
    if (!p) return `<div class="small-print">${H.PLAY_NAME[k]} ${tickets} 注</div>`;
    return `<div class="small-print">${H.PLAY_NAME[k]} ${tickets} 注：<b>中 ${p.hits} 注</b>${p.hits ? '（' + p.hitCombos.map(c => L.fmtNums(c)).join('、') + '）' : ''}${p.win ? ' ・' + L.money(p.win) : (bought ? ' ・沒中' : '')}</div>`;
  }).join('');
  return `<div class="selfpick" data-id="${e.id}">
    <div class="row between"><b>${fmtDate(e.drawDate)}</b>${tag}</div>
    <div class="small-print">${bought ? `有買・花費 ${L.money(H.entryCost(e, LS()))}` : '沒買（不計花費）'}${e.late ? '・截止後補登' : ''}</div>
    ${r ? `<div class="row" style="margin:6px 0"><span class="small-print">開獎${r.draw.issue ? ' 第' + r.draw.issue + '期' : ''}</span>${balls(r.draw.numbers, { small: true, draw: true })}</div>` : ''}
    ${balls(e.numbers, { hit: r?.hitNumbers, kill: killAllOf(e.drawDate), keep: keepShadesOfDate(e.drawDate) })}
    ${killLegendFor(e.drawDate, !!r)}
    ${plays}
    ${r ? `<div class="row between" style="margin-top:6px"><span>花費 ${L.money(r.cost)}</span><b class="${r.win - r.cost >= 0 ? 'pos' : 'neg'}">獎金 ${L.money(r.win)}</b></div>` : ''}
    <div class="row" style="margin-top:8px">
      <button class="buytoggle${bought ? ' on' : ''}" data-act="sl-toggle" data-id="${e.id}">${bought ? '✅ 有買' : '⬜ 沒買'}</button>
      <button class="small" data-act="sl-copy" data-id="${e.id}">📋 複製</button>
      <button class="small danger" data-act="sl-del" data-id="${e.id}">刪除</button>
    </div></div>`;
}
function selfLeheCard() {
  const date = L.nextDrawDate();
  const mine = selfLeheEntries();
  const today = mine.filter(e => e.drawDate === date).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const past = mine.filter(e => e.drawDate !== date).sort((a, b) => (a.drawDate < b.drawDate ? 1 : a.drawDate > b.drawDate ? -1 : (a.createdAt < b.createdAt ? 1 : -1)));
  const picker = Array.from({ length: 39 }, (_, i) => {
    const n = i + 1;
    return `<button type="button" data-act="sl-num" data-sln="${n}" aria-pressed="${selfLeheSel.has(n)}">${String(n).padStart(2, '0')}</button>`;
  }).join('');
  const plays = H.PLAYS.map(k => `<button type="button" data-act="sl-play" data-k="${k}" aria-pressed="${selfLehePlays.has(k)}">${H.PLAY_NAME[k]}</button>`).join('');
  return `<div class="card selflehe" id="selflehe">
    <h2>✍️ 自己選號碼買樂合</h2>
    <div class="small-print">點 01–39 選自己的號碼（2–${H.MAX_NUMS} 個），再勾要買的二合、三合、四合。每注 NT$${LS().price}。存檔後預設「有買」。</div>
    <div class="muted" style="margin-top:8px">下一期：${fmtDate(date)}</div>
    <div style="margin-top:10px"><b>這期已存</b>${today.length ? today.map(selfLehePickHtml).join('') : '<div class="muted" style="margin-top:6px">這期還沒存自己選的號碼。</div>'}</div>
    <div class="muted" style="margin-top:12px">已選 <b id="sl-n">${selfLeheSel.size}</b> 個</div>
    <div class="picker">${picker}</div>
    <div id="sl-balls" class="row" style="margin:6px 0">${selfLeheSel.size ? balls([...selfLeheSel].sort((a, b) => a - b), { kill: killAllOf(date), keep: keepShadesOfDate(date) }) : '<span class="muted">還沒選號碼</span>'}</div>
    <div id="sl-kill-legend">${selfLeheSel.size ? killLegendFor(date, false) : ''}</div>
    <div class="playtoggles">${plays}</div>
    <div class="selfcost" id="sl-cost">${selfLeheCostText()}</div>
    <div class="row"><button class="grow" data-act="sl-clear">清除</button><button class="grow primary" data-act="sl-save" ${selfLeheCanSave() ? '' : 'disabled'}>儲存這組</button></div>
    ${past.length ? `<div class="selfpast"><b>過去自己選的</b>${past.map(selfLehePickHtml).join('')}</div>` : ''}
  </div>`;
}
async function onSelfLeheClick(t) {
  const act = t.dataset.act;
  if (act === 'sl-num') {
    const n = +t.dataset.sln;
    if (selfLeheSel.has(n)) selfLeheSel.delete(n);
    else if (selfLeheSel.size < H.MAX_NUMS) selfLeheSel.add(n);
    else { toast(`最多選 ${H.MAX_NUMS} 個號碼`); return; }
    refreshSelfLeheDraft();
    return;
  }
  if (act === 'sl-play') {
    const k = +t.dataset.k;
    if (selfLehePlays.has(k)) selfLehePlays.delete(k); else selfLehePlays.add(k);
    refreshSelfLeheDraft();
    return;
  }
  if (act === 'sl-clear') { selfLeheSel = new Set(); selfLehePlays = new Set([2]); refreshSelfLeheDraft(); return; }
  if (act === 'sl-save') {
    const nums = [...selfLeheSel].sort((a, b) => a - b);
    const ps = selfLeheCheckedPlays();
    if (!selfLeheCanSave() || !H.validEntryNums(nums) || !H.validPlays(ps, nums.length)) { toast('請選 2–10 個號碼，並勾選可買的玩法'); return; }
    const date = L.nextDrawDate(); const now = new Date();
    S.state.lehe.entries.push({
      id: now.getTime().toString(36) + Math.random().toString(36).slice(2, 6),
      drawDate: date, numbers: nums, plays: ps, bought: true, source: H.SELF_SOURCE,
      createdAt: now.toISOString(), late: now >= L.cutoffInstant(date),
    });
    selfLeheSel = new Set(); selfLehePlays = new Set([2]);
    S.save(); render(); toast('已儲存，預設有買');
    document.querySelector('#selflehe .selfpick')?.scrollIntoView({ block: 'center' });
    return;
  }
  const en = S.state.lehe.entries.find(x => x.id === t.dataset.id);
  if (!en || !H.isSelfPick(en)) return;
  if (act === 'sl-toggle') {
    en.bought = en.bought === false; S.save(); render();
    toast(en.bought !== false ? '改為「有買」' : '改為「沒買」（不計花費）');
  } else if (act === 'sl-copy') copyText(L.fmtNums(en.numbers));
  else if (act === 'sl-del') {
    if (await confirmSheet('<p>確定刪除這組自己選的號碼？</p>', '刪除')) {
      S.state.lehe.entries = S.state.lehe.entries.filter(x => x !== en); S.save(); render(); toast('已刪除');
    }
  }
}

// ---------- 39樂合彩 ----------
let leheDate = null;
function leheSheet({ date, initial = [], plays = [2], bought = true, source = 'manual', title = '新增 39樂合彩' }) {
  const sel = new Set(initial); const pl = new Set(plays);
  const s = showSheet(`<h2>${title}</h2>
    <label class="field">開獎日期<input type="date" id="lh-date" value="${date}"></label>
    <div class="muted">選 2–${H.MAX_NUMS} 個號碼，已選 <b id="lh-n">0</b> 個</div>
    <div class="picker">${Array.from({ length: 39 }, (_, i) => `<button type="button" data-n="${i + 1}" aria-pressed="false">${i + 1}</button>`).join('')}</div>
    <div class="row">${H.PLAYS.map(k => `<label class="small-print"><input type="checkbox" data-play="${k}" ${pl.has(k) ? 'checked' : ''}> ${H.PLAY_NAME[k]}</label>`).join('')}
      <label class="small-print"><input type="checkbox" id="lh-bought" ${bought ? 'checked' : ''}> 我有買</label></div>
    <div class="small-print" id="lh-cost"></div>
    <div class="row"><button class="grow" id="lh-cancel">取消</button><button class="grow primary" id="lh-save" disabled>🔒 儲存並鎖定</button></div>`);
  const upd = () => {
    s.querySelectorAll('.picker button').forEach(b => b.setAttribute('aria-pressed', sel.has(+b.dataset.n)));
    const n = sel.size; s.querySelector('#lh-n').textContent = n;
    const ps = [...pl].filter(k => k <= n).sort();
    const tc = H.ticketCount([...sel], ps); const tot = Object.values(tc).reduce((a, b) => a + b, 0);
    s.querySelector('#lh-cost').textContent = ps.length ? ps.map(k => `${H.PLAY_NAME[k]} ${tc[k]} 注`).join('、') + `，共 ${tot} 注 × NT$${LS().price} = ${L.money(tot * LS().price)}` : '請勾選至少一種玩法（號碼數要 ≥ 玩法碼數）';
    s.querySelector('#lh-save').disabled = !(n >= 2 && ps.length);
  };
  s.querySelector('.picker').onclick = e => { const b = e.target.closest('button'); if (!b) return; const n = +b.dataset.n; if (sel.has(n)) sel.delete(n); else if (sel.size < H.MAX_NUMS) sel.add(n); upd(); };
  s.querySelectorAll('[data-play]').forEach(c => (c.onchange = () => { const k = +c.dataset.play; c.checked ? pl.add(k) : pl.delete(k); upd(); }));
  s.querySelector('#lh-cancel').onclick = closeSheet;
  s.querySelector('#lh-save').onclick = () => {
    const d = s.querySelector('#lh-date').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return toast('請選日期');
    if (!L.isDrawDay(d)) return toast('週日沒有開獎');
    const nums = [...sel].sort((a, b) => a - b); const ps = [...pl].filter(k => k <= nums.length).sort();
    const now = new Date();
    S.state.lehe.entries.push({ id: now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), drawDate: d, numbers: nums, plays: ps, bought: s.querySelector('#lh-bought').checked, source, createdAt: now.toISOString(), late: now >= L.cutoffInstant(d) });
    S.save(); closeSheet(); toast('已儲存'); render();
  };
  upd();
}
function leheEntryCard(e) {
  const d = drawMap.get(e.drawDate); const r = H.settle(e, d, LS());
  const name = e.source === 'manual' ? '自選' : e.source === 'sug_a' ? '建議①最少虧' : e.source === 'sug_b' ? (e.server ? '建議②比較常中（自動鎖定）' : '建議②比較常中') : e.source === 'k3km' ? '追蹤：K3km8000 隔天可盯' : '擂台：' + A.nameOf(e.source);
  const tag = r ? (r.win > 0 ? `<span class="tag ok">中獎 ${L.money(r.win)}</span>` : (e.bought === false && Object.values(r.byPlay).some(p => p.hits) ? '<span class="tag ok">有對中（沒買）</span>' : '<span class="tag">已對獎</span>')) : '<span class="tag warn">等開獎</span>';
  const plays = e.plays.map(k => {
    const p = r?.byPlay[k];
    return `<div class="small-print">${H.PLAY_NAME[k]} ${H.C(e.numbers.length, k) * (e.mult || 1)} 注${(e.mult || 1) > 1 ? `（同組×${e.mult}）` : ''}${p ? `：<b>中 ${p.hits} 注</b>${p.hits ? '（' + p.hitCombos.map(c => L.fmtNums(c)).join('、') + '）' : ''}${p.win ? ' ・' + L.money(p.win) : ''}` : ''}</div>`;
  }).join('');
  return `<div class="card"><div class="row between"><b>${fmtDate(e.drawDate)}</b>${tag}</div>
    <div class="small-print">${name}${e.bought === false ? '・沒買（不計花費）' : `・花費 ${L.money(H.entryCost(e, LS()))}`}${e.late ? '・開獎截止後補登' : ''}</div>
    ${r ? `<div class="row" style="margin:6px 0"><span class="small-print">開獎</span>${balls(r.draw.numbers, { small: true, draw: true })}</div>` : ''}
    ${balls(e.numbers, { small: true, hit: r?.hitNumbers })}${plays}
    ${e.server && e.lockedAt ? `<div class="small-print">自動鎖定於 ${new Date(e.lockedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}（台灣時間）${e.fp ? '・指紋 ' + e.fp : ''}${e.histLast ? '・用到 ' + e.histLast + ' 為止' : ''}</div>` : ''}
    <div class="row" style="margin-top:6px"><button class="small" data-act="lh-toggle" data-id="${e.id}">切換「有買／沒買」</button><button class="small" data-act="lh-copy" data-id="${e.id}">📋 複製</button>${r || e.server ? '' : `<button class="small danger" data-act="lh-del" data-id="${e.id}">刪除</button>`}</div></div>`;
}
function renderLehe() {
  const ent = S.state.lehe.entries; const st = LS();
  const next = L.nextDrawDate(); leheDate = leheDate || next;
  const sm = H.summarize(ent, drawMap, st);
  const arenaEn = S.state.arena.entries.find(x => x.drawDate === next);
  const { settled } = arenaSettled();
  const al = H.arenaLehe(settled, A.CORE_IDS);
  const rate = (h, t) => (t ? (h / t * 100).toFixed(2) + '%' : '—');
  const list = [...ent].sort((a, b) => (a.drawDate < b.drawDate ? 1 : a.drawDate > b.drawDate ? -1 : (a.createdAt < b.createdAt ? 1 : -1)));
  view.innerHTML = `${NOTICE}
  <div class="card"><h2>🎱 39樂合彩</h2><div class="small-print" style="font-size:13px">用同期<b>今彩539</b>開出的 5 個號碼對獎。二合／三合／四合要「所選碼全中」才中獎。選 4 碼包牌：二合 6 注、三合 4 注、四合 1 注。這頁的資料和其他分頁分開存，不影響原本的紀錄與擂台。</div></div>
  <div class="card"><h2>下一期：${fmtDate(next)}</h2>
    <div class="row"><button class="primary grow" data-act="lh-new">✍️ 自選號碼</button></div>
    <div class="small-print" style="margin-top:8px">或從擂台策略帶入這期的 4 碼：</div>
    ${arenaEn ? `<div class="row" style="margin-top:4px">${A.CORE.map(s => `<button class="small" data-act="lh-arena" data-id="${s.id}">${s.name}</button>`).join('')}</div>` : '<div class="small-print">擂台這期的選號還沒建立。</div>'}</div>
  ${(() => {
    const auto = ent.filter(e => e.drawDate === next && e.source === 'sug_b' && e.server);
    if (!auto.length) return '';
    const lockAt = auto[0].lockedAt;
    return `<div class="card"><h2>🔒 今日自動鎖定：建議②比較常中（${fmtDate(next)}）</h2>
      <div class="small-print">伺服器已於 ${lockAt ? new Date(lockAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—'}（台灣時間）鎖定・預設「沒買」（不計花費；有買可在紀錄裡勾選）${auto[0].fp ? '・指紋 <code>' + auto[0].fp + '</code>' : ''}</div>
      ${auto.map(e => `<div class="pickcard"><div class="row between"><span class="sname">${H.PLAY_NAME[e.plays[0]]} ×${e.mult || 1}</span><span class="tag ok">已鎖定</span></div>${balls(e.numbers)}</div>`).join('')}
    </div>`;
  })()}
  <div class="card"><h2>⭐ 建議買法（${fmtDate(next)}）</h2>${(() => { const g = suggest(drawChrono.map(d => d.numbers), next); if (!g) return '<div class="muted">資料不足。</div>';
    const hasAutoB = ent.some(e => e.drawDate === next && e.source === 'sug_b' && e.server);
    return `
    <div class="pickcard"><div class="row between"><span class="sname">① 最少虧：二合 ×4（NT$${4 * st.price}）</span><button class="small primary" data-act="lh-sug" data-k="a">＋加入紀錄</button></div>
    ${balls(g.pair)}<div class="small-print">上期 5 碼裡，近 30 期最常開的 2 個（${g.pair.map(x => `${String(x).padStart(2, "0")}開${g.counts[x]}次`).join('、')}），同一組買 4 注。回測最少虧。</div></div>
    <div class="pickcard"><div class="row between"><span class="sname">② 比較常中：二合 ×2 ＋ 三合 2 組（NT$${4 * st.price}）</span>${hasAutoB ? '<span class="tag ok">已自動鎖定</span>' : '<button class="small primary" data-act="lh-sug" data-k="b">＋加入紀錄</button>'}</div>
    <div class="row">二合 ×2 ${balls(g.pair, { small: true })}</div>${g.tris.map(t => `<div class="row">三合 ${balls(t, { small: true })}</div>`).join('')}
    <div class="small-print">同一對買 2 注，再從多模型加權（原版）的 4 碼 ${L.fmtNums(g.weighted)} 挑最熱的 2 組三合。槓龜期較短，但平均虧比①多。${hasAutoB ? '伺服器每天早上會自動鎖定這一組（預設沒買）。' : ''}</div></div>`; })()}</div>
  <div class="card"><h2>累計成績</h2><div class="tiles">
    <div class="tile">累計花費（已開獎）<b>${L.money(sm.spent)}</b></div><div class="tile">累計獎金<b>${L.money(sm.won)}</b></div>
    <div class="tile">淨損益<b class="${sm.won - sm.spent >= 0 ? 'pos' : 'neg'}">${L.money(sm.won - sm.spent)}</b></div><div class="tile">已對獎筆數<b>${sm.settled}</b></div></div>
    ${sm.pending ? `<div class="small-print">另有 ${L.money(sm.pending)} 等待開獎。</div>` : ''}
    <div class="tablewrap"><table><thead><tr><th>玩法</th><th>注數</th><th>中獎注</th><th>你的命中率</th><th>理論機率</th></tr></thead><tbody>
    ${H.PLAYS.map(k => `<tr><td>${H.PLAY_NAME[k]}</td><td>${sm.byPlay[k].tickets}</td><td>${sm.byPlay[k].hits}</td><td>${rate(sm.byPlay[k].hits, sm.byPlay[k].tickets)}</td><td>${(H.P_HIT[k] * 100).toFixed(k === 4 ? 4 : 2)}%（1/${Math.round(1 / H.P_HIT[k]).toLocaleString()}）</td></tr>`).join('')}</tbody></table></div>
    <div class="small-print">命中率包含有買與沒買的已開獎紀錄；花費與獎金只算有買的。理論機率：二合 10/741、三合 10/9139、四合 5/82251。期望值：每注 25 元平均只拿回約 ${(H.P_HIT[2] * st.prizes[2] / st.price * 100).toFixed(0)}%（二合）／${(H.P_HIT[3] * st.prizes[3] / st.price * 100).toFixed(0)}%（三合）／${(H.P_HIT[4] * st.prizes[4] / st.price * 100).toFixed(0)}%（四合）。</div></div>
  <div class="card"><h2>📈 你的樂合彩累計損益</h2>${(() => { const pl = H.plSeries(ent, drawMap, st); return pl.dates.length ? `<div class="small-print">只算「有買」且已開獎的紀錄，共 ${pl.dates.length} 期。</div>` + G.lineChart({ series: [{ id: 'me', name: '我', color: '#4363d8', values: pl.values, bold: true }], labels: pl.dates.map(shortDate), zeroLine: true, digits: 0 }) : '<div class="small-print">還沒有「有買」且已開獎的樂合彩紀錄。</div>'; })()}</div>
  ${settled.length ? (() => { const ap = H.arenaPLSeries(settled, A.CORE_IDS, st); const series = A.CORE.filter(s => !hiddenLh.has(s.id)).map(s => ({ id: s.id, name: s.name, color: colorOf(s.id), values: ap.byId[s.id], bold: s.id === 'random', dash: s.kind === 'original' }));
    return `<div class="card"><h2>📈 擂台策略模擬樂合損益</h2><div class="small-print">假設每期把每個策略的 4 碼包二合＋三合＋四合（11 注，每期 ${L.money(ap.costPerDraw)}），累計淨損益。純模擬。</div>${G.lineChart({ series, labels: ap.dates.map(shortDate), zeroLine: true, digits: 0 })}${G.legend(A.CORE.map(s => ({ id: s.id, name: s.name, color: colorOf(s.id) })), hiddenLh, 'chart-lh')}</div>`; })() : ''}
  <div class="card"><h2>擂台策略換成樂合彩會怎樣</h2>
    <div class="small-print">用擂台已開獎的即時紀錄（共 ${settled.length} 期），把每個策略的 4 碼當成二合 6 注／三合 4 注／四合 1 注，算各會中幾注。純屬模擬，不花錢。</div>
    <div class="tablewrap"><table><thead><tr><th>策略</th><th>期數</th><th>二合中</th><th>三合中</th><th>四合中</th></tr></thead><tbody>
    ${A.CORE.map(s => ({ s, o: al[s.id] })).sort((a, b) => b.o[2] - a.o[2]).map(({ s, o }) => `<tr class="${s.id === 'random' ? 'base' : ''}"><td class="sname">${s.name}</td><td>${o.draws}</td><td>${o[2]}</td><td>${o[3]}</td><td>${o[4]}</td></tr>`).join('')}
    <tr class="base"><td><b>理論期望</b></td><td>${settled.length}</td><td>${(H.EXPECT4[2] * settled.length).toFixed(2)}</td><td>${(H.EXPECT4[3] * settled.length).toFixed(3)}</td><td>${(H.EXPECT4[4] * settled.length).toFixed(4)}</td></tr></tbody></table></div>
    <div class="small-print">期數少時差異幾乎全是運氣；開獎彼此獨立，沒有策略能提高中獎機率。</div></div>
  <div class="card"><h2>紀錄</h2>${list.length ? '' : '<div class="muted">還沒有樂合彩紀錄。</div>'}</div>
  ${list.slice(0, 100).map(leheEntryCard).join('')}
  <div class="card"><h2>價格與獎金設定</h2>
    <div class="alert warn">以下為依台灣彩券公告整理的預設值：每注 NT$25；二合 NT$1,125、三合 NT$11,250、四合 NT$212,500（固定獎金；中獎注數過多超過單期上限時改均分）。<b>請以台灣彩券官網公告為準</b>，若有變動可在這裡修改。</div>
    <label class="field">每注價格（NT$）<input type="number" inputmode="numeric" min="1" id="lh-price" value="${st.price}"></label>
    ${H.PLAYS.map(k => `<label class="field">${H.PLAY_NAME[k]} 單注獎金（NT$）<input type="number" inputmode="numeric" min="0" data-prize="${k}" value="${st.prizes[k]}"></label>`).join('')}
    <div class="row"><button class="small" data-act="lh-reset">恢復預設值</button></div>
    <div class="small-print">來源：<a href="https://www.taiwanlottery.com/" target="_blank" rel="noopener">台灣彩券</a>。兌獎期限為開獎日次日起三個月內。</div></div>`;
  $('#lh-price').onchange = e => { st.price = Math.max(1, Math.round(+e.target.value || 25)); S.save(); toast('已儲存'); render(); };
  view.querySelectorAll('[data-prize]').forEach(i => (i.onchange = e => { st.prizes[i.dataset.prize] = Math.max(0, Math.round(+e.target.value || 0)); S.save(); toast('已儲存'); render(); }));
}
async function onLeheClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const act = t.dataset.act; const next = L.nextDrawDate();
  const en = S.state.lehe.entries.find(x => x.id === t.dataset.id);
  if (act === 'chart-lh') { G.toggle(hiddenLh, t.dataset.id, A.CORE_IDS); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  if (act === 'lh-sug') {
    const g = suggest(drawChrono.map(d => d.numbers), next); if (!g) return;
    if (t.dataset.k === 'b' && S.state.lehe.entries.some(e => e.drawDate === next && e.source === 'sug_b' && e.server)) { toast('建議②已由伺服器自動鎖定'); return; }
    const now = new Date(), mk = (numbers, plays, mult, source) => ({ id: now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), drawDate: next, numbers, plays, mult, bought: true, source, createdAt: now.toISOString(), late: now >= L.cutoffInstant(next) });
    const add = t.dataset.k === 'a' ? [mk(g.pair, [2], 4, 'sug_a')] : [mk(g.pair, [2], 2, 'sug_b'), ...g.tris.map(x => mk(x, [3], 1, 'sug_b'))];
    S.state.lehe.entries.push(...add); S.save(); render(); toast(`已加入 ${add.length} 筆紀錄`); return;
  }
  if (act === 'lh-new') leheSheet({ date: next });
  else if (act === 'lh-arena') {
    const a = S.state.arena.entries.find(x => x.drawDate === next); if (!a) return;
    leheSheet({ date: next, initial: a.picks[t.dataset.id], plays: [2, 3, 4], source: t.dataset.id, title: `帶入：${A.nameOf(t.dataset.id)}` });
  } else if (act === 'lh-toggle' && en) { en.bought = en.bought === false; S.save(); render(); toast(en.bought ? '改為「有買」' : '改為「沒買」（不計花費）'); }
  else if (act === 'lh-copy' && en) copyText(L.fmtNums(en.numbers));
  else if (act === 'lh-del' && en) { if (en.server) return toast('自動鎖定的建議②不可刪除'); if (await confirmSheet('<p>確定刪除這筆樂合彩紀錄？</p>', '刪除')) { S.state.lehe.entries = S.state.lehe.entries.filter(x => x !== en); S.save(); render(); } }
  else if (act === 'lh-reset') { S.state.lehe.settings = JSON.parse(JSON.stringify(H.DEFAULT_SETTINGS)); S.save(); render(); toast('已恢復預設'); }
}

// ---------- 追蹤分析（K3km8000） ----------
let trackData = null, trackBase = null, trackLoading = false, trackShown = 20;
const tkManual = () => { try { const m = JSON.parse(localStorage.getItem(T.MANUAL_KEY)) || {}; return { picks: m.picks || {}, posts: m.posts || {} }; } catch { return { picks: {}, posts: {} }; } };
const tkSaveManual = m => { localStorage.setItem(T.MANUAL_KEY, JSON.stringify(m)); trackData = T.mergeManual(trackBase, m); };
async function loadTrack(force = false) {
  if ((trackData && !force) || trackLoading) return;
  trackLoading = true;
  try { const r = await fetch('data/k3km8000_picks.json', { cache: 'no-cache' }); trackBase = await r.json(); }
  catch { trackBase = trackBase || { picks: {}, posts: {} }; }
  // 自動抓到的跟自己補的一模一樣 → 自己補的那筆自動收掉
  const { manual, removed } = T.pruneManual(trackBase, tkManual());
  if (removed.length) try { localStorage.setItem(T.MANUAL_KEY, JSON.stringify(manual)); } catch {}
  trackData = T.mergeManual(trackBase, manual);
  trackLoading = false; if (tab === 'track' || tab === 'arena' || tab === 'astats' || tab === 'today' || tab === 'records') render();
  if (removed.length) toast(`自動資料已有第 ${removed.join('、')} 期，自己補的已收掉`);
}
async function kmReady() {
  if (trackData) return;
  if (!trackLoading) await loadTrack();
  for (let i = 0; i < 40 && !trackData; i++) await new Promise(r => setTimeout(r, 50));
}
/** 預設要補的期別：最近一期已開獎的下一期；若已經有了就再往後一期 */
function tkNextIssue() {
  const last = [...drawChrono].reverse().find(d => d.issue); if (!last) return '';
  let k = +T.normIssue(last.issue) + 1; while (trackData?.picks?.[String(k)]) k++;
  return String(k);
}
function tkManualCard() {
  const m = tkManual(), ks = Object.keys(m.picks).sort().reverse();
  const nx = tkNextIssue(), nd = nx ? guessDate(nx) : null;
  return `<div class="card"><h2>✍️ 自己補報號</h2>
    <div class="small-print" style="font-size:13px">每天會自動去論壇抓他的報號，抓不到或抓錯時，可以在這裡自己補。只存在這台手機，會蓋過自動抓的；等自動抓到一樣的號碼，這筆會自己收掉。</div>
    <label class="field">期號${nd ? `（${fmtDate(nd)} 是第 ${nx} 期）` : ''}<input type="text" inputmode="numeric" id="tk-issue" value="${nx}" placeholder="例 115270"></label>
    <div class="small-print">他報的 5 個號碼</div>
    <div class="row" style="flex-wrap:nowrap">${[0, 1, 2, 3, 4].map(i => `<input type="number" inputmode="numeric" min="1" max="39" class="tk-n" aria-label="第${i + 1}個號碼" style="padding:10px 4px;text-align:center">`).join('')}</div>
    <label class="field">發文連結或 id（可不填）<input type="text" id="tk-post" placeholder="http://www.9800.com.tw/bbs/view.asp?id=…"></label>
    <div class="row"><button class="primary grow" data-act="tk-save">儲存</button></div>
    ${ks.length ? `<div style="margin-top:10px">${ks.map(k => `<div class="pickcard"><div class="row between"><b>第 ${k} 期</b><span class="row" style="gap:6px"><button class="small" data-act="tk-edit" data-k="${k}">改</button><button class="small" data-act="tk-del" data-k="${k}">刪除</button></span></div>${balls(m.picks[k], { small: true })}</div>`).join('')}
      <div class="row" style="margin-top:6px"><button class="small" data-act="tk-export">📋 複製自己補的</button><button class="small" data-act="tk-clear">全部清掉</button></div></div>` : ''}</div>`;
}
const pad2 = n => String(n).padStart(2, '0');
const POSN = ['', '第1個', '第2個', '第3個', '第4個', '第5個'];
function dirText(x) { return x.dir === 1 ? `+1→${pad2(x.to[0])}` : x.dir === -1 ? `−1→${pad2(x.to[0])}` : `±1→${x.to.map(pad2).join('、')}`; }
/** 還沒開獎的期別：從最近一期已開獎往後數開獎日推算日期 */
function guessDate(issue) {
  const last = [...drawChrono].reverse().find(d => d.issue && T.normIssue(d.issue).slice(0, 3) === issue.slice(0, 3));
  if (!last) return null;
  let k = +issue - +T.normIssue(last.issue), d = last.date;
  if (k <= 0 || k > 10) return null;
  while (k > 0) { d = L.addDays(d, 1); if (L.isDrawDay(d)) k--; }
  return d;
}
function postLink(issue, text = '他的發文') { const id = trackData?.posts?.[issue]; return id ? `<a href="http://www.9800.com.tw/bbs/view.asp?id=${id}" target="_blank" rel="noopener">${text}</a>` : ''; }
function trackRowCard(r) {
  const date = r.date || guessDate(r.issue);
  const ds = (date ? fmtDate(date) : '') + (trackData?.manual?.includes(r.issue) ? ' <span class="tag">自己補</span>' : '');
  if (!r.draw) return `<div class="pickcard"><div class="row between"><b>${ds} 第 ${r.issue} 期</b><span class="tag warn">等開獎</span></div>
    <div class="row"><span class="small-print">他報</span>${balls(r.picks, { small: true })}</div></div>`;
  return `<div class="pickcard"><div class="row between"><b>${ds} 第 ${r.issue} 期</b>${r.near.length ? `<span class="tag ok">差1 ×${r.near.length}</span>` : '<span class="tag">沒有差1</span>'}</div>
    <div class="row"><span class="small-print">他報</span>${balls(r.picks, { small: true, hit: r.hits.map(x => x.n), near: r.near.map(x => x.n) })}</div>
    <div class="row" style="margin-top:4px"><span class="small-print">開獎</span>${balls(r.draw, { small: true, draw: true })}</div>
    <div class="small-print" style="margin-top:4px">中：${r.hits.length ? r.hits.map(x => `${POSN[x.pos]} ${pad2(x.n)}`).join('、') : '無'}</div>
    <div class="small-print"><b>差1：${r.near.length ? r.near.map(x => `${POSN[x.pos]} ${pad2(x.n)} ${dirText(x)}`).join('、') : '無'}</b></div></div>`;
}
function renderTrack() {
  if (!trackData) { view.innerHTML = '<div class="card"><h2>🔍 追蹤分析</h2><div class="muted">讀取中…</div></div>'; loadTrack(); return; }
  const rows = T.buildRows(trackData.picks || {}, T.issueMap(drawChrono));
  if (!rows.length) { view.innerHTML = '<div class="card"><h2>🔍 追蹤分析</h2><div class="muted">還沒有追蹤資料。</div></div>' + tkManualCard(); return; }
  const st = T.analyze(rows, T.WINDOW);
  const latest = rows.at(-1);
  const lDate = latest.date || guessDate(latest.issue);
  const sg = T.suggestNext(latest.picks, st);
  const pending = !latest.draw;
  const leanTxt = s => s.lean === -1 ? `過去這位置多是 −1（${s.dir.down} 次 vs +1 ${s.dir.up} 次），<b>${pad2(s.n - 1)}</b> 可排前面` : s.lean === 1 ? `過去這位置多是 +1（${s.dir.up} 次 vs −1 ${s.dir.down} 次），<b>${pad2(s.n + 1)}</b> 可排前面` : '+1、−1 差不多';
  const posBar = [1, 2, 3, 4, 5].map(p => `<tr><td>${POSN[p]}</td><td>${st.pos[p]}</td><td>${st.dirByPos[p].up}</td><td>${st.dirByPos[p].down}</td><td>${st.nextPos[p]}</td></tr>`).join('');
  view.innerHTML = `
  <div class="card"><h2>🔍 追蹤分析：K3km8000</h2><div class="small-print" style="font-size:13px">追蹤 9800 論壇 <a href="${trackData.forum || 'http://www.9800.com.tw/bbs/user.asp?uid=116496'}" target="_blank" rel="noopener">K3km8000</a> 每期報的 5 個號碼，重點看<b>沒中但差 1 號</b>。號碼由小到大排，「第1個～第5個」就是位置。這頁只是參考，跟其他分頁的紀錄分開。</div></div>
  <div class="card"><h2>${pending ? '他最新報號' : '他最近一期報號'}：${lDate ? fmtDate(lDate) : ''} 第 ${latest.issue} 期</h2>
    ${balls(latest.picks, pending ? {} : { hit: latest.hits.map(x => x.n), near: latest.near.map(x => x.n) })}
    <div class="small-print" style="margin-top:6px">${trackData.manual?.includes(latest.issue) ? '（自己補的）' : ''}${postLink(latest.issue) || '（沒有記錄發文連結）'}${pending ? '' : '・這期已開獎，下一期他還沒報（或還沒更新進來，可以在下面「自己補報號」補上）'}</div>
    ${pending ? '' : '<div class="small-print">標記：<span class="ball small hit" style="width:22px;height:22px;font-size:11px;vertical-align:middle">中</span> 真的中　<span class="ball small near" style="width:22px;height:22px;font-size:11px;vertical-align:middle">差</span> 差 1（沒中）</div>'}</div>
  ${sg ? `<div class="card"><h2>👀 ${pending ? '隔天可盯' : '照最近一期可盯'}（第 ${latest.issue} 期）</h2>
    <div class="small-print" style="font-size:13px">看最近 ${st.draws} 期：這期有差 1 時，下一期差 1 最常落在 <b>${POSN[sg.spots[0].pos]}</b>、<b>${POSN[sg.spots[1].pos]}</b>。所以盯他這期這兩個位置的 ±1：</div>
    ${sg.spots.map(s => `<div class="pickcard"><div class="row between"><span class="sname">${s.main ? '' : '備選・'}${POSN[s.pos]}（他報 ${pad2(s.n)}）</span><span class="small-print">下期差1落這裡 ${s.nextCount} 次</span></div>
      ${balls(s.nums)}<div class="small-print">${leanTxt(s)}</div></div>`).join('')}
    <div class="pickcard"><div class="row between"><span class="sname">合起來盯這 4 個</span></div>${balls(sg.four)}
      <div class="small-print">只是照過去 ${st.draws} 期整理的參考，不代表會中。</div></div></div>` : ''}
  <div class="card"><h2>📋 差 1 號統整（最近 ${st.draws} 期）</h2>
    <div class="tiles"><div class="tile">差1 次數<b>${st.total}</b></div><div class="tile">有差1的期數<b>${st.withNear} / ${st.draws}</b></div>
      <div class="tile">+1／−1<b>${st.up}／${st.down}</b></div><div class="tile">真的中<b>${st.hitsTotal} 個</b></div></div>
    ${st.both ? `<div class="small-print">另有 ${st.both} 次是 +1、−1 兩邊都開。</div>` : ''}
    <div class="tablewrap"><table><thead><tr><th>位置</th><th>差1</th><th>+1</th><th>−1</th><th>下期差1落這裡</th></tr></thead><tbody>${posBar}</tbody></table></div>
    <div class="small-print">「+1」＝開出的比他報的大 1；「−1」＝開出的比他報的小 1。「下期差1落這裡」只算期號連著的上下期：這期有差1（共 ${st.signals} 次），下一期在這個位置又差1的次數；其中下一期也有差1的有 ${st.again} 次。</div></div>
  <div class="card"><h2>🗂️ 每期對照</h2>
    <div class="small-print" style="margin-bottom:6px">他報號碼：<span class="ball small hit" style="width:22px;height:22px;font-size:11px;vertical-align:middle">中</span> 真的中　<span class="ball small near" style="width:22px;height:22px;font-size:11px;vertical-align:middle">差</span> 差 1（沒中；未開獎不標）</div>
    ${[...rows].reverse().slice(0, trackShown).map(trackRowCard).join('')}
    ${rows.length > trackShown ? `<div class="row" style="margin-top:8px"><button class="grow" data-act="tk-more">再看更早的</button></div>` : ''}
    <div class="small-print" style="margin-top:6px">中間沒列的日期是他沒發文。資料更新：${trackData.updated ? new Date(trackData.updated).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—'}。</div>
    <div class="row" style="margin-top:6px"><button class="small" data-act="tk-reload">🔄 重新讀取</button></div></div>
  ${tkManualCard()}`;
}
async function onTrackClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const act = t.dataset.act, k = t.dataset.k;
  if (act === 'tk-save') {
    const issue = T.parseIssue($('#tk-issue').value);
    if (!issue) return toast('期號要 6 碼，例如 115270');
    const picks = T.parsePicks([...view.querySelectorAll('.tk-n')].map(i => i.value));
    if (!picks) return toast('要填 5 個不同的號碼（1～39）');
    const pv = $('#tk-post').value, post = T.parsePostId(pv);
    if (pv.trim() && !post) return toast('發文連結看不懂，可以留空');
    const m = tkManual(); m.picks[issue] = picks; if (post) m.posts[issue] = post; else delete m.posts[issue];
    tkSaveManual(m); render(); toast(`已補上第 ${issue} 期：${picks.map(pad2).join(' ')}`); return;
  }
  if (act === 'tk-edit') {
    const m = tkManual(); $('#tk-issue').value = k;
    view.querySelectorAll('.tk-n').forEach((i, j) => (i.value = m.picks[k]?.[j] ?? ''));
    $('#tk-post').value = m.posts[k] ? `http://www.9800.com.tw/bbs/view.asp?id=${m.posts[k]}` : '';
    $('#tk-issue').scrollIntoView({ block: 'center' }); return;
  }
  if (act === 'tk-del' && await confirmSheet(`<p>刪除自己補的第 ${k} 期？（自動抓到的資料不受影響）</p>`, '刪除')) {
    const m = tkManual(); delete m.picks[k]; delete m.posts[k]; tkSaveManual(m); render(); return;
  }
  if (act === 'tk-clear' && await confirmSheet('<p>清掉全部自己補的報號？（自動抓到的資料不受影響）</p>', '清掉')) { tkSaveManual({ picks: {}, posts: {} }); render(); return; }
  if (act === 'tk-export') { const m = tkManual(); copyText(Object.keys(m.picks).sort().map(k => `${k}: ${m.picks[k].map(pad2).join(' ')}${m.posts[k] ? ' id=' + m.posts[k] : ''}`).join('\n')); return; }
  if (t.dataset.act === 'tk-more') { const y = window.scrollY; trackShown += 20; render(); window.scrollTo(0, y); }
  else if (t.dataset.act === 'tk-reload') { loadTrack(true).then(() => toast('已重新讀取')); }
}

// ---------- 開獎 ----------
function numberHeat() {
  const recent = drawChrono.slice(-100);
  const f = new Array(40).fill(0); recent.forEach(d => d.numbers.forEach(n => f[n]++));
  const max = Math.max(...f);
  return `<div class="heat">${Array.from({ length: 39 }, (_, i) => `<div style="--h:${(f[i + 1] / max).toFixed(2)}" title="${i + 1} 號出現 ${f[i + 1]} 次">${i + 1}<small>${f[i + 1]}</small></div>`).join('')}</div>`;
}
function renderDraws() {
  const latest = drawChrono[drawChrono.length - 1];
  const q = drawsQuery.trim();
  let list = [...drawChrono].reverse();
  if (q) {
    const nums = q.split(/[\s,，]+/).filter(x => /^\d{1,2}$/.test(x)).map(Number);
    list = list.filter(d => d.date.includes(q) || (d.issue && d.issue.includes(q)) || (nums.length && nums.every(n => d.numbers.includes(n))));
  }
  const shown = list.slice(0, drawsShown);
  const rem = S.state.remote;
  view.innerHTML = `
  <div class="card"><h2>開獎資料</h2>
    <div>最新：${latest ? `${fmtDate(latest.date)} ${latest.issue ? '第' + latest.issue + '期' : '（手動輸入）'}` : '-'}</div>
    ${latest ? balls(latest.numbers, { draw: true }) : ''}
    <div class="small-print" style="margin-top:6px">共 ${drawChrono.length.toLocaleString()} 期・上次同步：${rem.fetchedAt ? new Date(rem.fetchedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '尚未'}${rem.updated ? `（資料更新 ${rem.updated.replace('T', ' ').slice(0, 16)}）` : ''}</div>
    ${syncState.status === 'fail' ? `<div class="alert warn">${syncState.msg}</div>` : ''}
    <div class="row" style="margin-top:8px"><button class="grow" data-act="sync" ${syncState.status === 'loading' ? 'disabled' : ''}>${syncState.status === 'loading' ? '同步中…' : '🔄 立即同步'}</button><button class="grow" data-act="manual-result">✍️ 手動輸入開獎</button></div>
    <div class="small-print">資料由 GitHub Actions 於開獎日晚間自動更新；若沒更新，可手動輸入，之後官方資料到了會自動覆蓋手動輸入。</div></div>
  <div class="card"><h2>歷史開獎</h2>
    <input type="search" id="dq" placeholder="搜尋：日期、期別或號碼（例 05 12）" value="${q.replace(/"/g, '&quot;')}">
    <div class="small-print">找到 ${list.length.toLocaleString()} 期</div>
    ${shown.map(d => `<div class="drawitem"><div><b>${d.date.slice(5)}</b> <span class="small-print">${d.date.slice(0, 4)} 週${L.WEEKDAYS[L.dow(d.date)]} ${d.issue ? '#' + d.issue : '手動'}</span></div>${balls(d.numbers, { small: true, draw: true })}</div>`).join('')}
    ${list.length > shown.length ? '<button class="grow" style="width:100%;margin-top:8px" data-act="more">載入更多</button>' : ''}</div>
  <div class="card"><details><summary>近 100 期各號出現次數（僅描述過去，不代表未來）</summary>${numberHeat()}</details></div>`;
  const dq = $('#dq');
  if (dq) dq.oninput = e => { drawsQuery = e.target.value; drawsShown = 40; const pos = e.target.selectionStart; renderDraws(); const n = $('#dq'); n.focus(); n.setSelectionRange(pos, pos); };
}
function onDrawsClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  if (t.dataset.act === 'sync') sync(true);
  if (t.dataset.act === 'more') { drawsShown += 40; render(); }
  if (t.dataset.act === 'manual-result') {
    const latest = drawChrono[drawChrono.length - 1]?.date || L.twNow().date;
    let d = L.addDays(latest, 1); while (!L.isDrawDay(d)) d = L.addDays(d, 1);
    if (d > L.twNow().date) d = latest;
    pickerSheet({ title: '手動輸入開獎號碼', dateField: d, extraHtml: '<div class="small-print">請照官方公告輸入。官方資料同步後會覆蓋這筆。</div>', onSave: (nums, date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('請選日期'); return false; }
      if (!L.isDrawDay(date)) { toast('週日沒有開獎'); return false; }
      if (date > L.twNow().date) { toast('不能輸入未來的日期'); return false; }
      const ex = drawMap.get(date);
      if (ex && ex.source !== 'manual') { toast('該日已有官方資料'); return false; }
      S.state.manualResults[date] = nums; S.save(); rebuild(); toast('已儲存，並重新對獎'); render();
    } });
  }
}

// ---------- 跨裝置同步（私人 GitHub Gist） ----------
const GKEY = 'lottery539pwa:gist'; // 只存在這台裝置，不會被匯出、也不會上傳
const gcfg = () => { try { return JSON.parse(localStorage.getItem(GKEY)) || {}; } catch { return {}; } };
const gset = patch => { const c = { ...gcfg(), ...patch }; localStorage.setItem(GKEY, JSON.stringify(c)); return c; };
let cloudBusy = false, cloudAgain = false, cloudTimer = null;
async function cloudSync(manual = false) {
  const c = gcfg(); if (!c.token) return;
  if (cloudBusy) { cloudAgain = true; return; }
  cloudBusy = true; if (tab === 'settings') renderSyncCard();
  try {
    const { id, doc: remote } = await Y.gistPull(c.token, c.gistId);
    const local = Y.toDoc(S.state);
    const merged = Y.mergeDocs(local, remote);
    if (!Y.sameDoc(merged, { v: 1, records: local.records, meta: local.meta, tomb: local.tomb })) { Y.applyDoc(S.state, merged); S.save(true); rebuild(); }
    applyServerToday();
    let gid = id;
    if (!remote || !Y.sameDoc(merged, remote)) gid = await Y.gistPush(c.token, id, merged);
    gset({ gistId: gid, last: new Date().toISOString(), err: null });
    if (manual) toast('已同步');
    if (tab !== 'today' || manual) render();
  } catch (e) {
    gset({ err: (e && e.message) || String(e), errAt: new Date().toISOString() });
    if (manual) toast('同步失敗：' + e.message);
  } finally {
    cloudBusy = false; if (tab === 'settings') renderSyncCard();
    if (cloudAgain) { cloudAgain = false; setTimeout(() => cloudSync(false), 500); }
  }
}
S.onSave(() => { if (!gcfg().token) return; clearTimeout(cloudTimer); cloudTimer = setTimeout(() => cloudSync(false), 4000); });
const twTime = iso => new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
function syncCardHtml() {
  const c = gcfg();
  if (!c.token) return `<h2>☁️ 手機／電腦同步</h2>
    <div class="small-print" style="font-size:13px">把紀錄（選號、樂合彩、擂台、設定）同步到你自己 GitHub 帳號裡的<b>私人 Gist</b>，手機和電腦都連上就會自動合併。設定一次就好：</div>
    <ol class="small-print" style="font-size:13px;padding-left:18px;margin:6px 0">
      <li>點 <a href="https://github.com/settings/tokens/new?scopes=gist&description=539app" target="_blank" rel="noopener">建立 GitHub Token</a>（已自動只勾 <b>gist</b>）。</li>
      <li>Expiration 選「No expiration」或較長期限，按最下面綠色「Generate token」。</li>
      <li>複製產生的 <code>ghp_…</code>，貼到下面按「連線」。另一台裝置也貼同一組（或另建一組）。</li></ol>
    <label class="field">GitHub Token<input type="password" id="gtoken" autocomplete="off" placeholder="ghp_…"></label>
    <div class="row"><button class="primary grow" data-act="gconnect">連線</button></div>
    <div class="small-print">Token 只存在這台裝置的瀏覽器裡，不會放進程式碼、匯出檔或雲端資料。它只能讀寫你的 Gist，不能動你的程式碼。</div>`;
  return `<h2>☁️ 手機／電腦同步</h2>
    <div class="small-print">狀態：${cloudBusy ? '同步中…' : c.err ? `<span class="neg">失敗：${c.err}</span>${c.errAt ? `（${twTime(c.errAt)}）` : ''}` : '<span class="pos">已連線</span>'}</div>
    <div class="small-print">上次成功同步：${c.last ? twTime(c.last) + '（台灣時間）' : '尚未'}${c.gistId ? ` ・ <a href="https://gist.github.com/${c.gistId}" target="_blank" rel="noopener">查看 Gist</a>` : ''}</div>
    <div class="small-print">打開 App 時自動下載合併，有變更約 4 秒後自動上傳。同一筆紀錄兩邊都改時，以較晚修改的為準；不會整批刪除。</div>
    <div class="row" style="margin-top:8px"><button class="primary grow" data-act="gsync" ${cloudBusy ? 'disabled' : ''}>🔄 立即同步</button><button class="grow danger" data-act="gdisconnect">中斷連線</button></div>`;
}
function renderSyncCard() { const el = $('#synccard'); if (el) el.innerHTML = syncCardHtml(); }

// ---------- 設定 ----------
function renderSettings() {
  const s = S.state.settings;
  view.innerHTML = `${NOTICE}
  <div class="card"><h2>每月預算上限</h2>
    <label class="field">每月上限（NT$，0＝不設）<input type="number" inputmode="numeric" min="0" step="50" id="cap" value="${s.cap}"></label>
    <div class="small-print">達 80% 會警示；鎖定會讓當月花費超過上限時，會要求你再次確認。</div></div>
  <div class="card"><h2>顯示</h2>
    <label class="row between field"><span>盲測模式（結算前隱藏策略名稱）</span><input type="checkbox" id="blind" ${s.blind ? 'checked' : ''}></label>
    <label class="field">主題<select id="theme"><option value="auto">跟隨系統</option><option value="light">淺色</option><option value="dark">深色</option></select></label></div>
  <div class="card" id="synccard">${syncCardHtml()}</div>
  <div class="card"><h2>資料備份</h2>
    <div class="small-print">沒開同步時，資料只存在這台裝置的瀏覽器裡；清除網站資料或換手機會消失，建議偶爾匯出備份（匯出檔不含同步 Token）。</div>
    <div class="row" style="margin-top:8px"><button class="grow" data-act="export">⬇️ 匯出</button><button class="grow" data-act="import">⬆️ 匯入</button><button class="grow danger" data-act="wipe">清除全部</button></div>
    <input type="file" id="importfile" accept="application/json" hidden></div>
  <div class="card"><h2>規則與假設</h2><div class="small-print" style="font-size:13px">
    <p>• 玩法：今彩539，從 1–39 選 5 個號碼，週一至週六開獎；每注（本 App 的一「組」）NT$${L.PRICE}。</p>
    <p>• 獎金（依台灣彩券公告的固定金額）：中 2 顆 NT$50、中 3 顆 NT$300、中 4 顆 NT$20,000；中 5 顆為頭獎（官方頭獎 NT$8,000,000，本 App 只標示「頭獎」，統計時以此名目金額計入，實際請依官方公告與兌領規定）。中 0–1 顆沒有獎。</p>
    <p>• 鎖定：每個開獎日台灣時間 20:30 為鎖定截止，之後不能再鎖定；逾時未鎖定的草稿不計入統計。鎖定後號碼不可修改，並記錄時間與 SHA-256 指紋。這是你自己的紀律工具，不是官方投注憑證；真正的投注截止請以彩券行為準。</p>
    <p>• 「有買」勾選只用來計算花費，預設有買。該日若沒有開獎（例如休市），已鎖定的組會標示「無開獎」且不計入花費。</p>
    <p>• 開獎資料來自台灣彩券官網使用的內部端點（非正式公開 API），可能變動；一切以台灣彩券公告為準。</p>
    <p>• 若覺得難以控制購買行為，可撥 1925 安心專線（24 小時免費）。未滿 18 歲不得購買彩券。</p></div></div>
  <p class="small-print">今彩539 記帳本 v1 ・ 離線可用 ・ <span id="swstate"></span></p>`;
  $('#theme').value = s.theme;
  $('#cap').onchange = e => { s.cap = Math.max(0, Math.round(+e.target.value || 0)); S.save(); toast('已儲存預算'); };
  $('#blind').onchange = e => { s.blind = e.target.checked; S.save(); };
  $('#theme').onchange = e => { s.theme = e.target.value; S.save(); applyTheme(); };
  $('#importfile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j || !Array.isArray(j.batches)) throw new Error();
      if (await confirmSheet('<p>匯入會<b>取代</b>目前所有資料，確定？</p>', '匯入')) { S.replaceAll(j); rebuild(); applyTheme(); toast('已匯入'); render(); }
    } catch { toast('檔案格式不正確'); }
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(r => { const el = $('#swstate'); if (el) el.textContent = r?.active ? '離線快取：已啟用' : '離線快取：未啟用'; });
}
async function onSettingsClick(e) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  if (t.dataset.act === 'export') {
    const blob = new Blob([JSON.stringify(S.state, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `539-backup-${L.twNow().date}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  if (t.dataset.act === 'import') $('#importfile').click();
  if (t.dataset.act === 'gconnect') {
    const tok = ($('#gtoken')?.value || '').trim();
    if (!/^(ghp_|github_pat_|gho_)[A-Za-z0-9_]{20,}$/.test(tok)) { toast('Token 格式看起來不對'); return; }
    gset({ token: tok, gistId: null, err: null }); renderSyncCard(); await cloudSync(true);
  }
  if (t.dataset.act === 'gsync') cloudSync(true);
  if (t.dataset.act === 'gdisconnect' && await confirmSheet('<p>中斷同步？這台裝置的 Token 會刪除，本機資料和雲端 Gist 都會保留。</p>', '中斷')) { localStorage.removeItem(GKEY); toast('已中斷同步'); render(); }
  if (t.dataset.act === 'wipe' && await confirmSheet('<h2>清除全部資料？</h2><p>這台裝置的所有選號紀錄、預算設定都會刪除，無法復原。</p><p class="small-print">若有開同步，雲端資料不會被刪，下次同步時會再下載回來；要徹底清除請先中斷同步。</p>', '清除')) { S.reset(); rebuild(); applyTheme(); toast('已清除'); render(); }
}

// ---------- 主流程 ----------
function applyTheme() {
  const t = S.state.settings.theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
}
function render() {
  document.querySelectorAll('#tabs button').forEach(b => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  ({ today: renderToday, records: renderRecords, stats: renderStats, arena: renderArena, astats: renderArenaStats, track: renderTrack, draws: renderDraws, settings: renderSettings })[tab]();
  $('#clock').textContent = '台灣時間 ' + new Date().toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
}
function go(t) { tab = t; window.scrollTo(0, 0); render(); }

view.addEventListener('click', e => {
  if (tab === 'today') onTodayClick(e);
  else if (tab === 'records') onRecordsClick(e);
  else if (tab === 'stats') onStatsClick(e);
  else if (tab === 'arena') onArenaClick(e);
  else if (tab === 'astats') onArenaStatsClick(e);
  else if (tab === 'track') onTrackClick(e);
  else if (tab === 'draws') onDrawsClick(e);
  else if (tab === 'settings') onSettingsClick(e);
});
view.addEventListener('change', e => { if (tab === 'today') onTodayChange(e); });
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

let lastNext = null;
setInterval(() => {
  const n = L.nextDrawDate();
  if (lastNext && n !== lastNext) { ensureArena().then(() => { if (tab === 'today' || tab === 'arena') render(); }); } else tickCountdown();
  lastNext = n;
  $('#clock').textContent = '台灣時間 ' + new Date().toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
}, 15000);
window.addEventListener('online', () => sync(false));
let lastVisSync = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (Date.now() - lastVisSync > 60000) { lastVisSync = Date.now(); cloudSync(false); sync(false); return; }
  rebuild(); ensureArena().then(() => { if (tab !== 'draws') render(); });
});

window.addEventListener('error', e => console.error('app error', e.message));
(async function init() {
  S.load(); applyTheme();
  await loadHistory();
  rebuild(); lastNext = L.nextDrawDate();
  render();
  loadTrack();
  try { navigator.storage?.persist?.(); } catch {}
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  cloudSync(false);
  sync(false); // 同步完成後才建立擂台選號（確保用到最新開獎資料）
})();
