// Trang ôn từ trên điện thoại (v14.5.1). Chạy hoàn toàn trong trình duyệt: đọc và ghi thẳng file Google Sheets của người dùng,
// cùng cách trộn với extension (lib/notesync.js). Bản sao trên máy nằm trong localStorage nên mất mạng vẫn ôn được.
(() => {
  'use strict';
  const N = window.YTX_NOTES, S = window.YTX_NOTESYNC, UI = window.YTX_NOTEUI, { el, toast, marked } = UI;
  const $ = (id) => document.getElementById(id);
  const KEY = 'ontu', TOKEN = 'ontuToken', ASK = 'ontuAsk', PAGE = 100;
  const HOME = location.origin + location.pathname.replace(/index\.html$/, ''); // địa chỉ chuyển hướng đã khai ở Google Cloud
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('Bộ nhớ của trình duyệt đã đầy hoặc bị chặn.'); return false; } };
  const watchers = [];
  let limit = PAGE, busy = false, timer, error = '', code = '';

  // st: { clientId, email, fileId, gid, items, base, last, dirty }. Đọc lại mỗi lần để hai thẻ cùng mở không ghi đè nhau.
  const load = () => Object.assign({ items: {}, base: {} }, read(KEY));
  function save(patch) { const st = Object.assign(load(), patch); return write(KEY, st) ? st : null; }
  const changed = () => { const { items } = load(); watchers.forEach((f) => f(items)); render(); };

  // ----- Đăng nhập: chuyển sang trang Google rồi quay lại với #access_token=… -----
  const validId = (id) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(id || '');
  const token = () => { const t = read(TOKEN); return t.exp > Date.now() ? t.v : ''; };
  function ask(silent) {
    const st = load(), state = crypto.randomUUID();
    if (write(ASK, { state, silent, at: Date.now() })) location.assign(S.authUrl(st.clientId, HOME, state, st.email || '', silent));
  }
  function comeBack() { // true: vừa từ trang Google về
    if (!/[#&](access_token|error)=/.test(location.hash)) return false;
    const url = location.href, a = read(ASK);
    history.replaceState(null, '', HOME); // xóa mã truy cập khỏi thanh địa chỉ ngay
    localStorage.removeItem(ASK);
    try {
      if (!a.state) throw new S.SyncError('auth', 'Phản hồi đăng nhập không hợp lệ.');
      const r = S.readAuth(url, a.state);
      write(TOKEN, { v: r.token, exp: Date.now() + (r.secs - 120) * 1000 });
    } catch (e) { error = e.message; code = e.code === 'login' ? 'login' : 'auth'; }
    return true;
  }

  // ----- Đồng bộ -----
  const call = S.client({
    fetch: (...a) => fetch(...a),
    async token(bad) {
      if (bad) localStorage.removeItem(TOKEN);
      const t = token();
      if (!t) throw new S.SyncError('login', 'Phiên đăng nhập Google đã hết. Bấm "Đăng nhập lại" để ghi kết quả ôn.');
      return t;
    }
  });
  async function pickFile() {
    const email = await S.whoami(call), st = load();
    if (st.fileId && st.email === email) return;
    if (st.email && st.email !== email) save({ items: {}, base: {}, fileId: '', dirty: false }); // tài khoản khác: không trộn hai sổ
    const fileId = await S.findFile(call);
    save({ email, fileId });
    if (!fileId) throw new S.SyncError('gone', 'Tài khoản ' + email + ' chưa có file Sổ tay. Hãy đăng nhập Google trong Sổ tay trên máy tính trước, và dùng cùng tài khoản.');
  }
  async function sync() {
    if (busy) return;
    clearTimeout(timer);
    busy = true; paint();
    try {
      await pickFile();
      const st = load(), had = st.dirty;
      const r = await S.run(call, { fileId: st.fileId, gid: st.gid }, st.base, st.items, Date.now());
      const cur = load();
      if (cur.fileId === st.fileId) {
        const now = Date.now();
        S.apply(cur.items, r.plan, now); N.prune(cur.items, now);
        save({ items: cur.items, base: r.plan.base, gid: r.gid, last: now, dirty: cur.dirty !== had ? cur.dirty : false });
        error = code = '';
      }
    } catch (e) { error = String((e && e.message) || e); code = (e && e.code) || 'other'; }
    busy = false;
    changed();
    if (load().dirty && !code) soon(); // vừa chấm thêm thẻ trong lúc đồng bộ
  }
  function soon() { clearTimeout(timer); timer = setTimeout(sync, 3000); } // gom vài thẻ liền nhau vào một lượt

  // ----- Kho từ cho notes-review.js -----
  UI.read = async () => load().items;
  UI.watch = (f) => watchers.push(f);
  UI.set = async (key, patch) => {
    const { items } = load();
    if (!N.patch(items, key, patch, Date.now()) || !save({ items, dirty: Date.now() })) return false;
    if (navigator.onLine !== false && token()) soon();
    return true;
  };

  // ----- Màn hình -----
  function row(it) {
    const box = el('div', 'item'), w = el('div', 'word');
    w.append(el('b', '', it.w));
    if (it.pron) w.append(el('span', 'pron', it.pron));
    if (it.hv) w.append(el('span', 'hv', it.hv));
    box.append(w, el('div', 'vi2', it.vi));
    if (it.s) box.append(marked('sent', it.s, it.w));
    if (it.st) box.append(el('div', 'tr', it.st));
    if (it.due) box.append(el('div', 'src', `Mức nhớ ${it.lv || 0}/${N.TOP}, ` + (N.isDue(it, Date.now()) ? 'đến lượt ôn' : 'ôn lại ' + new Date(it.due).toLocaleDateString('vi-VN')) + (it.miss ? `, quên ${it.miss} lần` : '')));
    return box;
  }
  function render() {
    const st = load(), all = N.live(st.items).map(([, it]) => it).sort((a, b) => b.at - a.at), q = N.clean($('q').value, 200).toLowerCase();
    const list = q ? all.filter((it) => [it.w, it.vi, it.pron, it.hv, it.s, it.st].some((x) => String(x || '').toLowerCase().includes(q))) : all;
    $('count').textContent = all.length ? `(${list.length === all.length ? '' : list.length + '/'}${all.length} từ)` : '';
    $('book').hidden = !st.fileId;
    $('list').replaceChildren(...list.slice(0, limit).map(row));
    $('more').hidden = list.length <= limit;
    $('empty').hidden = !!list.length || busy;
    $('empty').textContent = all.length ? 'Không có từ nào khớp.' : 'Sổ còn trống. Lưu từ bằng nút ☆ trên máy tính rồi bấm "Đồng bộ ngay".';
    paint();
  }
  function paint() {
    const st = load(), on = !!st.email;
    $('about').hidden = on; $('cBox').hidden = validId(st.clientId); $('tools').hidden = !on;
    $('err').hidden = !error || busy; $('err').textContent = error;
    $('again').hidden = !['login', 'auth', 'gone'].includes(code); $('now').hidden = !$('again').hidden && code !== 'gone';
    $('now').disabled = busy; $('sheet').hidden = !st.fileId;
    if (st.fileId) $('sheet').href = 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(st.fileId) + '/edit';
    $('state').textContent = busy ? 'Đang đồng bộ…' : !on ? '' : st.email + (st.last ? ' · đồng bộ lần cuối ' + new Date(st.last).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '') + (st.dirty ? ' · có kết quả ôn chưa ghi lên Google' : '');
  }
  $('login').addEventListener('click', () => {
    if (!validId(load().clientId)) {
      const id = $('cId').value.trim();
      if (!validId(id)) { error = 'Client ID phải kết thúc bằng .apps.googleusercontent.com'; paint(); return; }
      save({ clientId: id });
    }
    ask(false);
  });
  $('again').addEventListener('click', () => ask(false));
  $('now').addEventListener('click', () => { if (token() || navigator.onLine === false) sync(); else ask(true); });
  $('out').addEventListener('click', () => {
    const st = load();
    if (!confirm(st.dirty ? 'Có kết quả ôn chưa ghi lên Google, đăng xuất sẽ mất phần này. Vẫn đăng xuất?' : 'Đăng xuất và xóa bản sao trên điện thoại này? File Google Sheets giữ nguyên.')) return;
    localStorage.removeItem(TOKEN); localStorage.removeItem(KEY);
    save({ clientId: st.clientId });
    error = code = ''; changed();
  });
  $('q').addEventListener('input', () => { limit = PAGE; render(); });
  $('more').addEventListener('click', () => { limit += PAGE; render(); });
  const wake = () => { const st = load(); if (st.fileId && token() && (st.dirty || Date.now() - (st.last || 0) > 60000)) sync(); };
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake();
    else if (load().dirty && token()) sync(); // rời trang: ghi ngay, không đợi
  });

  const back = comeBack(), given = new URLSearchParams(location.search).get('c');
  if (validId(given) && given !== load().clientId) { // mã QR của Client ID khác: bắt đầu lại từ đầu
    if (!load().dirty) { localStorage.removeItem(TOKEN); localStorage.removeItem(KEY); save({ clientId: given }); }
    else error = 'Link này thuộc Client ID khác, trong khi còn kết quả ôn chưa ghi lên Google. Hãy đồng bộ hoặc đăng xuất rồi mở lại link.';
  }
  const st = load();
  // Giữ ?c= trên thanh địa chỉ: thêm trang vào màn hình chính thì mang theo Client ID
  if (validId(st.clientId)) history.replaceState(null, '', HOME + '?c=' + encodeURIComponent(st.clientId) + location.hash);
  render();
  if (token() && validId(st.clientId)) sync();
  else if (!back && st.fileId && navigator.onLine !== false && Date.now() - (read(ASK).at || 0) > 60000) ask(true); // xin lại ngầm, không hiện màn hình đăng nhập
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
