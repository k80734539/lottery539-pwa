import { stamp } from './sync.js';
// 本機儲存（localStorage；資料很小）。壞資料時保留備份並重新開始。
const KEY = 'lottery539pwa:v1';
const defaults = () => ({
  v: 1,
  settings: { cap: 1500, blind: true, theme: 'auto' },
  batches: [], // {drawDate, createdAt, lockedAt, fp, sets:[{numbers,strategy,bought}]}
  manualResults: {}, // date -> numbers
  remote: { draws: [], updated: null, fetchedAt: null },
  arena: { entries: [] }, // 策略擂台：每期自動記錄的 4 碼選號
  lehe: { entries: [], settings: { price: 25, prizes: { 2: 1125, 3: 11250, 4: 212500 } } }, // 39樂合彩（獨立資料）
  threeBought: {}, // 三顆選號「有買」標記：drawDate -> {strategy: true}
});
function mergeLehe(x) {
  const d = defaults().lehe; x = x || {};
  const st = x.settings || {};
  return { entries: Array.isArray(x.entries) ? x.entries : [], settings: { price: st.price ?? d.settings.price, prizes: { ...d.settings.prizes, ...(st.prizes || {}) } } };
}
export let state = defaults();
export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      state = { ...defaults(), ...p, settings: { ...defaults().settings, ...(p.settings || {}) }, remote: { ...defaults().remote, ...(p.remote || {}) }, arena: { entries: [], ...(p.arena || {}) }, lehe: mergeLehe(p.lehe), threeBought: { ...(p.threeBought || {}) } };
    }
  } catch (e) {
    try { localStorage.setItem(KEY + ':corrupt-' + Date.now(), localStorage.getItem(KEY) || ''); } catch {}
    state = defaults();
  }
  return state;
}
let saveHook = null;
export function onSave(fn) { saveHook = fn; }
/** quiet=true：同步寫回時使用，不重新蓋時間戳、不觸發上傳 */
export function save(quiet = false) {
  if (!quiet) { try { stamp(state); } catch (e) { console.error('stamp', e); } }
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { return false; }
  if (!quiet && saveHook) try { saveHook(); } catch {}
  return true;
}
export function replaceAll(obj) {
  state = { ...defaults(), ...obj, settings: { ...defaults().settings, ...(obj.settings || {}) }, remote: { ...defaults().remote, ...(obj.remote || {}) }, arena: { entries: [], ...(obj.arena || {}) }, lehe: mergeLehe(obj.lehe), threeBought: { ...(obj.threeBought || {}) } };
  save();
}
export function reset() { state = defaults(); save(); }
