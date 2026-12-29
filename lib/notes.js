// Sổ tay thuật ngữ (v14.2): phần xử lý dữ liệu, không gọi mạng. Chỉ background.js ghi kho `ytxNotes`; trang Sổ tay và nơi khác gửi tin để sửa.
(function (root) {
  'use strict';
  const KEY = 'ytxNotes';
  const MAX_WORD = 80, MAX_VI = 200;
  const UNDO_MS = 10 * 60000; // lưu lại từ vừa bỏ trong 10 phút thì trả nguyên mục cũ
  const TRASH_MS = 30 * 86400000; // mục đã xóa giữ lại 30 ngày để đồng bộ biết là đã xóa
  const HAN = /[㐀-䶿一-鿿]/, KANA = /[぀-ヿ]/;
  const LIMIT = { w: MAX_WORD, vi: MAX_VI, pron: 200, hv: 200, s: 600, st: 900, url: 2000, title: 200 };

  const clean = (v, max) => String(v == null ? '' : v).normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
  // Tiền tố "w:" để từ như "constructor" không trùng thuộc tính có sẵn của object
  const keyOf = (w) => 'w:' + clean(w, MAX_WORD).toLowerCase();

  function sentences(text) {
    const t = String(text || '').trim();
    if (!t) return [];
    if (typeof Intl === 'undefined' || !Intl.Segmenter) return [t];
    return [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(t)].map((x) => x.segment.trim()).filter(Boolean);
  }
  // Câu chứa từ và câu dịch tương ứng. Hai bên khác số câu thì không ghép từng câu được: giữ cả đoạn dịch.
  function pair(para, trans, word) {
    const a = sentences(para), b = sentences(trans), w = String(word || '').toLowerCase();
    const i = a.findIndex((x) => x.toLowerCase().includes(w));
    if (i < 0) return { s: clean(para, LIMIT.s), st: clean(trans, LIMIT.st) };
    if (a.length === b.length) return { s: clean(a[i], LIMIT.s), st: clean(b[i], LIMIT.st) };
    const whole = clean(para, 1e6);
    return { s: whole.length <= LIMIT.s ? whole : clean(a[i], LIMIT.s), st: clean(trans, LIMIT.st) };
  }
  // Từ chỉ có chữ Hán: chỉ phiên âm kiểu Nhật khi câu hoặc tên bài có kana (hoặc trang ghi là tiếng Nhật)
  const canPron = (it, lang) => !HAN.test(it.w) || KANA.test(it.w + it.s + it.title) || /^ja/i.test(lang || '');

  function build(raw, now) {
    const o = raw || {}, it = {};
    for (const k of Object.keys(LIMIT)) it[k] = clean(o[k], LIMIT[k]);
    if (!it.w || !it.vi) return null;
    if (o.para) Object.assign(it, pair(o.para, o.trans, it.w));
    if (!/^https?:\/\//i.test(it.url)) it.url = '';
    if (it.pron && !canPron(it, o.lang)) it.pron = '';
    it.use = false; it.at = it.upd = now;
    return it;
  }
  // ----- Ôn từ bằng thẻ lật (v14.4) -----
  // lv: mức nhớ 0–7; miss: số lần quên; due: ôn lại từ lúc nào; rv: lần ôn gần nhất. Từ chưa ôn thì không có bốn trường này.
  const REV = ['lv', 'miss', 'due', 'rv'];
  const DAYS = [0, 1, 3, 7, 14, 30, 60, 120]; // nhớ tới mức n thì ôn lại sau DAYS[n] ngày
  const TOP = DAYS.length - 1, SESSION = 20;
  // Lịch ôn tách riêng với nghĩa: khi trộn, bên nào ôn sau thì lấy lịch bên đó
  function takeRev(it, from) {
    if (!it || !from || !((from.rv || 0) > (it.rv || 0))) return false;
    for (const k of REV) it[k] = +from[k] || 0;
    it.lv = Math.max(0, Math.min(TOP, Math.round(it.lv)));
    return true;
  }
  const isDue = (it, now) => !it.due || it.due <= now;
  function review(it, ok, now) {
    if (ok && !isDue(it, now)) return; // ôn sớm mà nhớ: giữ lịch cũ
    if (!ok) { takeRev(it, { lv: 0, miss: (it.miss || 0) + 1, due: now, rv: now }); return; }
    const lv = Math.min(TOP, (it.lv || 0) + 1), miss = it.miss || 0;
    const d = new Date(now); d.setHours(0, 0, 0, 0); // đến hạn từ đầu ngày, không phụ thuộc giờ ôn
    d.setDate(d.getDate() + (miss >= 3 ? Math.ceil(DAYS[lv] / 2) : DAYS[lv])); // từ hay quên: nửa thời gian
    takeRev(it, { lv, miss, due: d.getTime(), rv: now });
  }
  // Khóa các từ đến lượt: từ đã học trước (hay quên nhất lên đầu), rồi từ mới theo thứ tự lưu. early: lấy cả từ chưa tới hạn, gần hạn nhất trước.
  function dueList(items, now, early) {
    const all = live(items).filter(([, it]) => early || isDue(it, now));
    return all.sort(([, a], [, b]) => (early ? (a.due || 0) - (b.due || 0) : !a.due - !b.due || (b.miss || 0) - (a.miss || 0) || (a.due || 0) - (b.due || 0)) || a.at - b.at).map(([k]) => k);
  }
  // Mục đọc từ tệp sao lưu: chỉ nhận trường đã biết, đúng kiểu
  function sane(raw) {
    const it = build(Object.assign({}, raw, { para: '', lang: 'ja' }), 0);
    if (!it) return null;
    it.use = raw.use === true; it.at = +raw.at || Date.now(); it.upd = +raw.upd || it.at;
    if (raw.del === true) it.del = true;
    takeRev(it, raw);
    return it;
  }
  const live = (items) => Object.entries(items || {}).filter(([, it]) => it && !it.del);
  function prune(items, now) {
    for (const [k, it] of Object.entries(items)) if (!it || (it.del && now - it.upd > TRASH_MS)) delete items[k];
    return items;
  }
  function save(items, raw, now) {
    const it = build(raw, now);
    if (!it) return null;
    const k = keyOf(it.w), old = items[k];
    if (old && !old.del) return { key: k, item: old, had: true };
    if (old && now - old.upd < UNDO_MS) { delete old.del; old.upd = now; return { key: k, item: old, had: true }; }
    items[k] = it;
    return { key: k, item: it, had: false };
  }
  function patch(items, k, p, now) {
    const it = items[k];
    if (!it) return null;
    if (typeof p.know === 'boolean') { if (it.del) return null; review(it, p.know, now); return it; } // chỉ đổi lịch ôn, không tính là sửa từ
    if (p.rev) { takeRev(it, Object.assign({ lv: 0, miss: 0, due: 0 }, p.rev, { rv: Math.max(now, (it.rv || 0) + 1) })); return it; } // hoàn tác lượt vừa chấm
    const vi = clean(p.vi, MAX_VI);
    if (vi) it.vi = vi;
    if (typeof p.use === 'boolean') it.use = p.use;
    if (p.del === true) it.del = true; else if (p.del === false) delete it.del;
    it.upd = now;
    return it;
  }
  // Trộn hai sổ: cùng một từ thì lấy bản sửa sau cùng
  function merge(items, more) {
    let n = 0;
    for (const raw of Object.values(more || {})) {
      const it = raw && typeof raw === 'object' ? sane(raw) : null;
      if (!it) continue;
      const k = keyOf(it.w);
      const old = items[k];
      if (old && old.upd >= it.upd) { if (takeRev(old, it)) n++; continue; }
      takeRev(it, old);
      items[k] = it; n++;
    }
    return n;
  }
  // Từ bật "Dùng khi dịch" đứng trước và thay nghĩa của cùng từ đó trong bảng thuật ngữ AI tự lập
  function withNotes(items, glossary) {
    const mine = live(items).filter(([, it]) => it.use).map(([, it]) => ({ src: it.w, vi: it.vi }));
    if (!mine.length) return { mine, rest: glossary || [] };
    const has = new Set(mine.map((g) => g.src.toLowerCase()));
    return { mine, rest: (glossary || []).filter((g) => g && !has.has(String(g.src || '').toLowerCase())) };
  }

  const api = { KEY, HAN, MAX_WORD, clean, keyOf, pair, canPron, sane, live, prune, save, patch, merge, withNotes, TOP, SESSION, takeRev, isDue, dueList };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YTX_NOTES = api;
})(typeof self !== 'undefined' ? self : this);
