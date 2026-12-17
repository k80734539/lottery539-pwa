// 今日：伺服器每日自動選號的採用規則
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';
import { mergeDocs, toDoc, stamp } from '../js/sync.js';
const srv = (d, lockedAt = d + 'T02:00:00.000Z') => ({ drawDate: d, lockedAt, fp: 'abc', source: 'server', sets: [
  { strategy: 'random', numbers: [1, 2, 3, 4, 5], bought: false }, { strategy: 'hotcold', numbers: [6, 7, 8, 9, 10], bought: false }, { strategy: 'coverage', numbers: [11, 12, 13, 14, 15], bought: false }] });
const next = '2026-12-17';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

t('下一期沒有本機批次：採用伺服器，鎖定、全部沒買', () => {
  const out = L.adoptServerToday([], [srv(next)], next);
  assert.equal(out.length, 1); const b = out[0];
  assert.equal(b.lockedAt, srv(next).lockedAt); assert.equal(b.source, 'server');
  assert.ok(b.sets.every(s => s.bought === false)); assert.equal(b.sets.length, 3);
});
t('下一期是沒動過的草稿：改用伺服器', () => {
  const draft = { drawDate: next, lockedAt: null, sets: [{ strategy: 'random', numbers: [20, 21, 22, 23, 24], bought: true }] };
  const out = L.adoptServerToday([draft], [srv(next)], next);
  assert.equal(out[0].source, 'server'); assert.ok(out[0].lockedAt);
});
t('空草稿也採用', () => {
  const out = L.adoptServerToday([{ drawDate: next, lockedAt: null, sets: [] }], [srv(next)], next);
  assert.equal(out[0].source, 'server');
});
t('使用者自己鎖定的不覆寫', () => {
  const mine = { drawDate: next, lockedAt: next + 'T03:00:00Z', sets: [{ strategy: 'random', numbers: [20, 21, 22, 23, 24], bought: true }] };
  assert.deepEqual(L.adoptServerToday([mine], [srv(next)], next)[0].sets[0], mine.sets[0]);
});
t('有手動組的草稿不覆寫', () => {
  const m = { drawDate: next, lockedAt: null, sets: [{ strategy: 'manual', numbers: [20, 21, 22, 23, 24], bought: false }] };
  assert.deepEqual(L.adoptServerToday([m], [srv(next)], next), [m]);
});
t('動過的草稿（重抽／勾選）不覆寫', () => {
  const e = { drawDate: next, lockedAt: null, userEdited: true, sets: [{ strategy: 'random', numbers: [20, 21, 22, 23, 24], bought: true }] };
  assert.deepEqual(L.adoptServerToday([e], [srv(next)], next), [e]);
});
t('已採用的伺服器批次不重複改動', () => {
  const once = L.adoptServerToday([], [srv(next)], next);
  assert.equal(JSON.stringify(L.adoptServerToday(once, [srv(next)], next)), JSON.stringify(once));
});
t('過去日期：本機沒有才補，已鎖定的不覆寫', () => {
  const mine = { drawDate: '2026-12-15', lockedAt: '2026-12-15T01:00:00.000Z', sets: [{ strategy: 'random', numbers: [20, 21, 22, 23, 24] }] };
  const out = L.adoptServerToday([mine], [srv('2026-12-15'), srv('2026-12-16')], next);
  assert.equal(out.length, 2); assert.deepEqual(out[0].sets.slice(0, 1), mine.sets); assert.equal(out[0].sets.length, 4);
  assert.ok(out[0].sets.slice(1).every(s => s.auto && s.bought === false));
  const b = out.find(x => x.drawDate === '2026-12-16'); assert.ok(b.lockedAt && b.sets.every(s => s.bought === false));
});
t('未來日期不採用；20:30 後才產生的無效', () => {
  assert.equal(L.adoptServerToday([], [srv('2026-12-18')], next).length, 0);
  assert.equal(L.adoptServerToday([], [srv(next, next + 'T13:00:00Z')], next).length, 0);
});
t('同步：使用者自己鎖定的版本勝過較新的伺服器版本', () => {
  const A = { batches: [{ drawDate: next, lockedAt: next + 'T01:00:00Z', sets: [{ strategy: 'random', numbers: [20, 21, 22, 23, 24], bought: true }] }] };
  const B = { batches: L.adoptServerToday([], [srv(next)], next) };
  stamp(A, 100); stamp(B, 100); B.batches[0].tag = 'newer'; stamp(B, 500);
  assert.equal(mergeDocs(toDoc(A), toDoc(B)).records['b:' + next].lockedAt, next + 'T01:00:00Z');
  assert.equal(mergeDocs(toDoc(B), toDoc(A)).records['b:' + next].lockedAt, next + 'T01:00:00Z');
});
t('同步：使用者把伺服器選號改成有買，保留使用者版本', () => {
  const srvB = L.adoptServerToday([], [srv(next)], next);
  const edited = JSON.parse(JSON.stringify(srvB)); edited[0].sets[0].bought = true; L.markUserEdit(edited[0]);
  const A = { batches: edited }, B = { batches: srvB };
  stamp(A, 100); stamp(B, 100); B.batches[0].tag = 'newer'; stamp(B, 500);
  assert.equal(mergeDocs(toDoc(B), toDoc(A)).records['b:' + next].sets[0].bought, true);
});
t('同步：兩邊都是使用者自己的批次，仍以較新者為準', () => {
  const mk = n => ({ drawDate: next, lockedAt: next + 'T01:00:00Z', sets: [{ strategy: 'random', numbers: [20, 21, 22, 23, 24], bought: true }], tag: n });
  const A = { batches: [mk('old')] }, B = { batches: [mk('new')] };
  stamp(A, 100); stamp(B, 100); B.batches[0].tag = 'newer'; stamp(B, 500);
  assert.equal(mergeDocs(toDoc(A), toDoc(B)).records['b:' + next].tag, 'newer');
  assert.equal(mergeDocs(toDoc(B), toDoc(A)).records['b:' + next].tag, 'newer');
});
console.log(n + ' tests passed');

t('過去日期的未鎖定草稿也換成伺服器版', () => {
  const draft = { drawDate: '2026-12-16', lockedAt: null, sets: [{ strategy: 'random', numbers: [1,2,3,4,5], bought: false }] };
  const out = L.adoptServerToday([draft], [srv('2026-12-16')], next);
  assert.equal(out[0].source, 'server');
});
t('自己鎖定的：保留自己的，再附加伺服器 3 組（只加一次）', () => {
  const mine = { drawDate: next, lockedAt: next + 'T01:00:00.000Z', sets: [{ strategy: 'hotcold', numbers: [20, 21, 22, 23, 24], bought: true }] };
  const once = L.adoptServerToday([mine], [srv(next)], next);
  assert.equal(once[0].sets.length, 4); assert.equal(once[0].sets[0].bought, true);
  assert.equal(L.adoptServerToday(once, [srv(next)], next)[0].sets.length, 4);
});
