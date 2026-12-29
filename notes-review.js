// Ôn từ bằng thẻ lật (v14.4), dùng cho trang Sổ tay và trang on-tu/ trên điện thoại. Cách tính lịch ôn nằm ở lib/notes.js; ở đây chỉ hiện thẻ, đọc và ghi qua YTX_NOTEUI.
(() => {
  'use strict';
  const N = window.YTX_NOTES, { el, set, toast, marked, read, watch } = window.YTX_NOTEUI;
  const $ = (id) => document.getElementById(id);
  const day = (t) => new Date(t).toLocaleDateString('vi-VN');
  let items = {}, queue = [], total = 0, forgot = new Set(), last = null, flipped = false, busy = false, open = false;

  const load = async () => { items = await read(); };
  const alive = (k) => items[k] && !items[k].del;
  function nextDue() {
    const t = N.live(items).map(([, it]) => it.due || 0).filter((x) => x > Date.now());
    return t.length ? Math.min(...t) : 0;
  }
  function paintStart() {
    const n = N.dueList(items, Date.now()).length, all = N.live(items).length;
    $('go').hidden = !all;
    $('rStart').textContent = n ? `Ôn từ (${n})` : 'Ôn sớm';
    $('rInfo').textContent = n ? '' : 'Hôm nay đã ôn hết. Lượt kế tiếp: ' + day(nextDue()) + '.';
  }
  function start() {
    let list = N.dueList(items, Date.now());
    if (!list.length) list = N.dueList(items, Date.now(), true);
    if (!list.length) { toast('Sổ chưa có từ nào để ôn.'); return; }
    queue = list.slice(0, N.SESSION); total = queue.length; forgot = new Set(); last = null;
    open = true; document.querySelector('main').hidden = true; $('review').hidden = false;
    window.scrollTo(0, 0);
    show();
  }
  function stop() {
    open = false; document.querySelector('main').hidden = false; $('review').hidden = true;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    paintStart();
  }
  function show() {
    queue = queue.filter(alive); // từ vừa bị xóa ở nơi khác thì bỏ qua
    flipped = false;
    const left = new Set(queue).size, it = items[queue[0]], box = $('card');
    $('rCount').textContent = queue.length ? `Còn ${left}/${total} từ` : 'Xong';
    $('rBar').firstElementChild.style.width = 100 * (total - left) / total + '%';
    $('rUndo').disabled = !last; $('rGrade').hidden = true; $('rFlip').hidden = false;
    $('rShow').firstChild.nodeValue = 'Lật thẻ'; $('rShow').lastElementChild.hidden = false;
    if (!it) { finish(box); return; }
    box.className = '';
    box.replaceChildren(el('div', 'cw', it.w));
    if (it.s) box.append(marked('sent', it.s, it.w));
  }
  function flip() {
    const it = items[queue[0]];
    if (!it || flipped) return;
    flipped = true;
    const back = el('div', 'back'), read = el('div', 'read');
    if (it.pron) read.append(el('span', 'pron', it.pron));
    if (it.hv) read.append(el('span', 'hv', it.hv));
    if (read.firstChild) back.append(read);
    back.append(el('div', 'cvi', it.vi));
    if (it.st) back.append(el('div', 'tr', it.st));
    if (it.url) { const a = el('a', '', it.title || it.url); a.href = it.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; back.append(a); }
    $('card').append(back);
    $('rFlip').hidden = true; $('rGrade').hidden = false;
  }
  function finish(box) {
    const more = N.dueList(items, Date.now()).length, nd = nextDue();
    box.className = 'done';
    box.replaceChildren(el('div', 'cw', `Đã ôn ${total} từ`), el('div', 'tr', forgot.size ? `Quên ${forgot.size} từ: ` + [...forgot].filter(alive).map((k) => items[k].w).join(', ') : 'Nhớ hết, không quên từ nào.'));
    if (!more && nd) box.append(el('div', 'tr', 'Lượt ôn kế tiếp: ' + day(nd) + '.'));
    $('rShow').firstChild.nodeValue = more ? `Ôn tiếp (${more})` : 'Về sổ'; $('rShow').lastElementChild.hidden = true;
  }
  async function grade(know) {
    const k = queue[0];
    if (!flipped || busy || !k) return;
    busy = true;
    const it = items[k] || {}, was = { k, know, queue: queue.slice(), had: forgot.has(k), rev: { lv: it.lv || 0, miss: it.miss || 0, due: it.due || 0 } };
    if (await set(k, { know })) {
      await load();
      queue.shift(); last = was;
      if (!know) { forgot.add(k); queue.splice(Math.min(4, queue.length), 0, k); } // quên: hiện lại sau vài thẻ, tới khi nhớ
      show();
    }
    busy = false;
  }
  async function undo() {
    if (!last || busy) return;
    busy = true;
    if (await set(last.k, { rev: last.rev })) {
      await load();
      queue = last.queue; if (!last.had) forgot.delete(last.k);
      last = null;
      show(); flip();
    }
    busy = false;
  }
  const main = () => { if (queue.length) flip(); else if (N.dueList(items, Date.now()).length) start(); else stop(); };
  $('rStart').addEventListener('click', start); $('rExit').addEventListener('click', stop);
  $('rShow').addEventListener('click', main); $('rUndo').addEventListener('click', undo);
  $('rNo').addEventListener('click', () => grade(false)); $('rYes').addEventListener('click', () => grade(true));
  $('card').addEventListener('click', (e) => { if (!e.target.closest('a') && String(getSelection()) === '') flip(); });
  document.addEventListener('keydown', (e) => {
    if (!open || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || (e.key === 'Enter' && e.target.closest('a, button'))) return;
    const f = { ' ': main, Enter: main, 1: () => grade(false), ArrowLeft: () => grade(false), 2: () => grade(true), ArrowRight: () => grade(true), z: undo, Z: undo, Escape: stop }[e.key];
    if (f) { e.preventDefault(); f(); }
  });
  watch((all) => { items = all; if (!open) paintStart(); });
  load().then(() => { paintStart(); if (location.hash === '#on') start(); });
})();
