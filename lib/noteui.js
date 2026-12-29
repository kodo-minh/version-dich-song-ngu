// Mảnh giao diện dùng chung của trang Sổ tay (notes.js) và trang ôn từ trên điện thoại (on-tu/app.js), v14.5.1.
// Mỗi trang tự gắn thêm read (đọc sổ), watch (báo khi sổ đổi), set (sửa một từ) cho notes-review.js dùng.
(() => {
  'use strict';
  let timer;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function toast(text, undo) {
    const t = document.getElementById('toast');
    t.firstElementChild.textContent = text;
    t.lastElementChild.hidden = !undo;
    t.lastElementChild.onclick = () => { t.hidden = true; undo(); };
    t.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => { t.hidden = true; }, 6000);
  }
  // Tô từ trong câu gốc
  function marked(cls, text, word) {
    const d = el('div', cls), low = text.toLowerCase(), w = word.toLowerCase();
    let at = 0;
    for (let i = low.length === text.length ? low.indexOf(w) : -1; i >= 0; i = low.indexOf(w, at)) {
      d.append(text.slice(at, i), el('mark', '', text.slice(i, i + w.length)));
      at = i + w.length;
    }
    d.append(text.slice(at));
    return d;
  }
  window.YTX_NOTEUI = { el, toast, marked };
})();
