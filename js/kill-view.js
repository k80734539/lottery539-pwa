// 殺牌／保牌卡片 HTML（純函式，可在 Node 測試）。沒有 KM 報號時不畫「KM 與擂台撞號」列。
import { killOutcome, killOutcomeText, keepRateLegendText } from './arena.js';

/** 策略選號圖例：綠底＝這顆撞到該期殺牌。 */
export const KILL_OVERLAP_LEGEND = '綠底＝撞到今日殺牌';
export const KILL_OVERLAP_LEGEND_SETTLED = '綠底＝撞到該期殺牌；黃底＝有開出';
export const KEEP_OVERLAP_LEGEND = '藍色：保牌，冷熱混合（原版）跟鄰號／區間均衡／共現模型（原版）／扣上期擂台高票撞號';

export function keepLegendLinesHtml(rates) {
  const rateLine = rates ? `<div class="small-print kill-overlap-legend">${keepRateLegendText(rates)}</div>` : '';
  return `<div class="small-print kill-overlap-legend">${KEEP_OVERLAP_LEGEND}</div>${rateLine}`;
}

export function killLegendHtml(settled = false, rates = null) {
  return `<div class="small-print kill-overlap-legend">${settled ? KILL_OVERLAP_LEGEND_SETTLED : KILL_OVERLAP_LEGEND}</div>
    ${keepLegendLinesHtml(rates)}`;
}

export function keepLevelOf(keep, n) {
  if (!keep) return 0;
  if (keep instanceof Set) return keep.has(n) ? 2 : 0;
  if (Array.isArray(keep)) return keep.includes(n) ? 2 : 0;
  const lv = +keep[n];
  return lv >= 1 && lv <= 4 ? lv : 0;
}

/**
 * 號碼球 class。開獎結果球（draw）不加 hit／kill／keep。
 * 撞到殺牌加 kill；保牌加 keep。已開獎且命中時仍加 hit：黃底優先，框線保留殺牌／保牌記號。
 */
export function ballClassName({ hit = false, kill = false, keep = false, keepLevel = 0, near = false, small = false, big = false, draw = false } = {}) {
  const cls = ['ball'];
  if (big) cls.push('big');
  if (small) cls.push('small');
  if (draw) {
    cls.push('draw');
    return cls.join(' ');
  }
  if (hit) cls.push('hit');
  else if (near) cls.push('near');
  if (kill) cls.push('kill');
  const lv = keepLevel || (keep === true ? 2 : (+keep >= 1 && +keep <= 4 ? +keep : 0));
  if (lv) {
    cls.push('keep');
    cls.push('k' + lv);
  }
  return cls.join(' ');
}

/**
 * 擂台策略 4 碼。號碼在 kill（killPicks(...).all）裡就加 kill；在 keep 裡就加 keep。
 * 已開獎且命中時仍加 hit：黃底優先，框線保留撞到殺牌／保牌的記號。
 */
export function strategyBallsHtml(nums, { hit = [], kill = [], keep = [], small = true } = {}) {
  const hitSet = hit instanceof Set ? hit : new Set(hit);
  const killSet = kill instanceof Set ? kill : new Set(kill);
  return `<div class="balls">${nums.map(n => {
    const cls = ballClassName({ small, hit: hitSet.has(n), kill: killSet.has(n), keepLevel: keepLevelOf(keep, n) });
    return `<span class="${cls}">${String(n).padStart(2, '0')}</span>`;
  }).join('')}</div>`;
}

export function killBallsHtml(nums, drawNums) {
  if (!nums.length) return '<div class="small-print">沒有</div>';
  if (!drawNums) return `<div class="balls wrap">${nums.map(n => `<span class="ball small">${String(n).padStart(2, '0')}</span>`).join('')}</div>`;
  const drawn = new Set(drawNums);
  return `<div class="balls wrap">${nums.map(n => `<span class="ball small ${drawn.has(n) ? 'broke' : 'killed'}">${String(n).padStart(2, '0')}</span>`).join('')}</div>`;
}

export function keepBallsHtml(nums, drawNums, shades = null) {
  if (!nums.length) return '<div class="small-print">沒有</div>';
  const drawn = drawNums ? new Set(drawNums) : null;
  return `<div class="balls wrap">${nums.map(n => {
    const hit = drawn ? drawn.has(n) : false;
    const cls = ballClassName({ small: true, hit, keepLevel: keepLevelOf(shades || nums, n) || 2 });
    return `<span class="${cls}">${String(n).padStart(2, '0')}</span>`;
  }).join('')}</div>`;
}

function drawBallsHtml(nums) {
  return `<div class="balls">${nums.map(n => `<span class="ball small draw">${String(n).padStart(2, '0')}</span>`).join('')}</div>`;
}

/** 有 KM 報號才回傳該列；否則空字串。 */
export function kmKillRowHtml(k, drawNums, { withOutcome = false } = {}) {
  if (!k?.kmReady) return '';
  const label = `KM 與擂台撞號（${k.kmOverlap.length} 顆）`;
  const balls = killBallsHtml(k.kmOverlap, drawNums);
  const extra = withOutcome && drawNums ? `<div class="small-print">${killOutcomeText(k.kmOverlap, drawNums)}</div>` : '';
  return `<div class="kill-row"><div class="kill-label">${label}</div>${balls}${extra}</div>`;
}

export function keepRowHtml(nums, drawNums, { shades = null, rates = null } = {}) {
  const list = nums || [];
  return `<div class="kill-row"><div class="kill-label">保牌（${list.length} 顆）</div>${keepBallsHtml(list, drawNums, shades)}
    ${keepLegendLinesHtml(rates)}</div>`;
}

export function todayKillHtml(k, drawNums, keepNums = [], keepMeta = {}) {
  const drawn = !!drawNums;
  const shown = drawn ? drawNums : null;
  const row = (label, nums) => `<div class="kill-row"><div class="kill-label">${label}</div>${killBallsHtml(nums, shown)}</div>`;
  return `<div class="card kill-card"><h2 style="margin:0 0 8px">今日殺牌（比較不會開）</h2>
    <div class="small-print">共 ${k.all.length} 顆</div>
    ${killBallsHtml(k.all, shown)}
    ${drawn ? `<div class="alert ${killOutcome(k.all, drawNums).clean ? 'info' : 'warn'}" style="margin-top:8px">${killOutcomeText(k.all, drawNums)}</div>
    <div class="small-print">綠色＝沒開（殺中），紅色＝開出來（破功）</div>` : ''}
    ${row(`上期開過（${k.prev.length} 顆）`, k.prev)}
    ${row(`擂台 0 票（${k.zero.length} 顆）`, k.zero)}
    ${row(`短期趨勢撞號（${(k.trendOverlap || []).length} 顆）`, k.trendOverlap || [])}
    ${kmKillRowHtml(k, shown)}
    ${keepRowHtml(keepNums, shown, keepMeta)}</div>`;
}

function killHistMd(date) {
  const [, m, day] = date.split('-');
  return `${+m}/${+day}`;
}

export function killHistBlockHtml(item, { latest = false } = {}) {
  const k = item.kill;
  const drawNums = item.draw;
  const row = (label, nums) => `<div class="kill-row"><div class="kill-label">${label}</div>${killBallsHtml(nums, drawNums)}<div class="small-print">${killOutcomeText(nums, drawNums)}</div></div>`;
  const all = item.outcomes.all;
  const sum = `全部合併 ${all.n} 顆：躲過 ${all.killed.length} 顆・破功 ${all.broke.length} 顆`;
  const title = latest
    ? `上一期殺牌（${killHistMd(item.date)} 第 ${item.issue} 期）`
    : `${killHistMd(item.date)} 第 ${item.issue} 期`;
  const head = latest
    ? `<div class="kill-hist-head"><h2>${title}</h2></div>`
    : `<div class="kill-hist-title">${title}</div>`;
  return `<div class="kill-hist">${head}
    <div class="kill-hist-draw"><span class="small-print">開獎</span>${drawBallsHtml(drawNums)}</div>
    ${row(`上期開過（${k.prev.length} 顆）`, k.prev)}
    ${row(`擂台 0 票（${k.zero.length} 顆）`, k.zero)}
    ${row(`短期趨勢撞號（${(k.trendOverlap || []).length} 顆）`, k.trendOverlap || [])}
    ${kmKillRowHtml(k, drawNums, { withOutcome: true })}
    ${keepRowHtml(item.keep || [], drawNums, { shades: item.keepShades, rates: item.keepRates })}
    <div class="kill-hist-sum">${sum}</div></div>`;
}
