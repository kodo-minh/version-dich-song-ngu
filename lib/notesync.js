// Đồng bộ Sổ tay thuật ngữ với một file Google Sheets (v14.3). Nhận hàm gọi mạng từ background.js; không tự đọc hay ghi kho của extension.
(function (root) {
  'use strict';
  const N = (typeof YTX_NOTES !== 'undefined' && YTX_NOTES) || (typeof module !== 'undefined' ? require('./notes.js') : null);
  const SCOPE = 'https://www.googleapis.com/auth/drive.file'; // chỉ thấy file do chính ứng dụng này tạo
  const DRIVE = 'https://www.googleapis.com/drive/v3/files', SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  const FILE_NAME = 'Sổ tay thuật ngữ', MARK = 'ytxNotes';
  // Cột trong sheet, tìm theo tên ở hàng đầu nên có thể đổi chỗ hoặc thêm cột riêng
  const COLS = [['w', 'Từ', 160], ['vi', 'Nghĩa', 200], ['pron', 'Phiên âm', 130], ['hv', 'Hán Việt', 130], ['s', 'Câu gốc', 320], ['st', 'Câu dịch', 320],
    ['url', 'Link bài', 160], ['title', 'Tên bài', 180], ['at', 'Ngày lưu', 130], ['use', 'Dùng khi dịch', 110], ['upd', 'Sửa lúc', 160]];
  // Lịch ôn (v14.4): file tạo từ bản cũ chưa có các cột này thì tự thêm vào bên phải. "Ôn lúc" quyết định bên nào mới hơn.
  const REV = [['lv', 'Mức nhớ', 90], ['miss', 'Số lần quên', 100], ['due', 'Ôn lại ngày', 110], ['rv', 'Ôn lúc', 160]];
  const ALL = COLS.concat(REV), HIDE = ['upd', 'rv'];
  const SIG = ['w', 'vi', 'pron', 'hv', 's', 'st', 'url', 'title', 'use'];

  const sig = (it) => (it && !it.del ? JSON.stringify(SIG.map((k) => it[k] || '')) : '');
  // Dấu vân tay ngắn của một mục, để nhớ lần đồng bộ trước mà không phải lưu lại cả sổ
  function hash(s) {
    if (!s) return '';
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  const col = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));
  const two = (n) => String(n).padStart(2, '0');
  const day = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  const cell = (it, k) => (k === 'at' ? day(it.at) : k === 'upd' ? new Date(it.upd).toISOString() : k === 'use' ? !!it.use : k === 'lv' || k === 'miss' ? (it.rv ? it[k] || 0 : '') : k === 'due' ? (it.due ? day(it.due).slice(0, 10) : '') : k === 'rv' ? (it.rv ? new Date(it.rv).toISOString() : '') : it[k] || '');
  const truthy = (v) => v === true || /^(true|x|có|1|✓)$/i.test(String(v == null ? '' : v).trim());
  class SyncError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  // Đọc bảng: rows = từ hợp lệ theo khóa; hold = hàng đang viết dở (chưa có nghĩa) thì chưa đụng tới
  function parse(values, now) {
    const head = (values[0] || []).map((x) => String(x).trim().toLowerCase()), at = {};
    ALL.forEach(([k, name]) => { at[k] = head.indexOf(name.toLowerCase()); });
    const miss = COLS.filter(([k]) => at[k] < 0).map((c) => c[1]);
    if (miss.length) throw new SyncError('head', 'Hàng đầu của file Google Sheets thiếu cột: ' + miss.join(', ') + '. Hãy ghi lại đúng tên cột.');
    const rows = new Map(), hold = new Set(), extra = [];
    values.slice(1).forEach((r, i) => {
      const get = (k) => (r[at[k]] == null ? '' : r[at[k]]);
      const w = N.clean(get('w'), N.MAX_WORD);
      if (!w) return;
      const key = N.keyOf(w), upd = Date.parse(String(get('upd'))) || 0;
      const it = N.sane({ w, vi: get('vi'), pron: get('pron'), hv: get('hv'), s: get('s'), st: get('st'), url: get('url'), title: get('title'), use: truthy(get('use')), at: Date.parse(String(get('at')).replace(' ', 'T')) || upd || now, upd: upd || now,
        lv: get('lv'), miss: get('miss'), due: Date.parse(get('due') + 'T00:00') || 0, rv: Date.parse(String(get('rv'))) || 0 });
      if (rows.has(key)) { if (it && sig(it) === sig(rows.get(key).it)) extra.push(i + 2); return; } // hàng lặp y hệt: bỏ; lặp mà khác nghĩa: để nguyên
      if (!it) { hold.add(key); return; }
      rows.set(key, { it, row: i + 2, upd });
    });
    return { at, rows, hold, extra };
  }

  /**
   * So ba bên: base (lần đồng bộ trước), items (trên máy), rows (trên sheet).
   * Chỉ một bên đổi thì theo bên đó; cả hai đổi thì sửa thắng xóa, cùng sửa thì bản mới hơn thắng.
   */
  function plan(base, items, sheet, fileTime) {
    const keys = new Set([...Object.keys(base), ...Object.keys(items), ...sheet.rows.keys()]);
    const out = { pull: {}, rev: {}, set: [], add: [], drop: [], base: {} };
    const inBase = Object.keys(base).filter((k) => !sheet.hold.has(k));
    const gone = inBase.filter((k) => !sheet.rows.has(k) && sig(items[k])).length;
    const wiped = gone > 10 && gone > inBase.length / 2; // sheet mất quá nửa số từ: coi là xóa nhầm, ghi lại từ máy này
    for (const k of keys) {
      const b = base[k], l = items[k], R = sheet.rows.get(k), r = R && R.it;
      if (sheet.hold.has(k)) { if (b) out.base[k] = b; continue; }
      const ls = sig(l), rs = sig(r), bs = b ? b[0] : '';
      const keep = (it, upd) => { out.base[k] = [hash(sig(it)), upd]; };
      // Lịch ôn xét riêng theo lần ôn gần nhất, nên sửa nghĩa ở máy này và ôn ở máy kia không ghi đè nhau
      const newer = ls && rs ? (l.rv || 0) - (r.rv || 0) : 0;
      if (newer < 0) out.rev[k] = r;
      const pushRev = () => { if (newer > 0) { const it = Object.assign({}, r); N.takeRev(it, l); out.set.push({ row: R.row, it, old: r, rev: true }); } };
      if (ls === rs) { if (rs) { keep(r, R.upd); pushRev(); } continue; }
      const lc = b ? hash(ls) !== bs : !!l, rc = hash(rs) !== bs;
      let mine;
      if (lc !== rc) mine = lc || (wiped && !rs);
      else if (!rs) mine = true;
      else if (!ls && b) mine = false;
      else { // sửa tay trên sheet không đổi cột "Sửa lúc": lấy giờ sửa của cả file
        const rt = b && R.upd === b[1] ? Math.max(fileTime, R.upd) : R.upd || fileTime;
        mine = l.upd > rt;
        r.upd = rt;
      }
      if (mine) {
        if (!ls) out.drop.push(R.row);
        else { if (R) { const it = Object.assign({}, l); N.takeRev(it, r); out.set.push({ row: R.row, it, old: r }); } else out.add.push(l); keep(l, l.upd); }
      } else if (rs) {
        if (b && R.upd === b[1]) r.upd = Math.max(fileTime, R.upd);
        out.pull[k] = { it: r, was: ls, fresh: !R.upd }; keep(r, R.upd); pushRev();
      } else out.pull[k] = { it: null, was: ls };
    }
    out.drop = [...new Set(out.drop.concat(sheet.extra))].sort((a, b) => b - a);
    out.wiped = wiped;
    return out;
  }

  // ----- Gọi Google -----
  // o.fetch, o.token(cũ hỏng?) -> chuỗi token
  function client(o) {
    return async function call(method, url, body) {
      for (let again = false; ; again = true) {
        const token = await o.token(again);
        let res;
        try {
          res = await o.fetch(url, { method, headers: Object.assign({ Authorization: 'Bearer ' + token }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
        } catch (e) { throw new SyncError('net', 'Không có mạng. Sẽ tự thử lại.'); }
        if (res.ok) return res.status === 204 ? {} : res.json();
        if (res.status === 401 && !again) continue;
        const err = ((await res.json().catch(() => null)) || {}).error || {}, text = String(err.message || '');
        if (res.status === 401) throw new SyncError('login', 'Phiên đăng nhập Google đã hết. Hãy đăng nhập lại.');
        if (res.status === 404) throw new SyncError('gone', 'Không tìm thấy file Google Sheets của Sổ tay.');
        if (res.status === 403 && /has not been used|is disabled/i.test(text)) {
          throw new SyncError('api', 'Chưa bật ' + (url.startsWith(SHEETS) ? 'Google Sheets API' : 'Google Drive API') + ' trong Google Cloud. Bật xong chờ vài phút rồi bấm "Đồng bộ ngay".');
        }
        if (res.status === 429 || res.status >= 500 || /rate limit|quota/i.test(text)) throw new SyncError('busy', 'Google đang bận. Sẽ tự thử lại.');
        throw new SyncError('other', 'Google báo lỗi ' + res.status + (text ? ': ' + text.slice(0, 200) : ''));
      }
    };
  }
  async function whoami(call) { return ((await call('GET', 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).user || {}).emailAddress || ''; }
  // File đã tạo từ máy khác thì dùng lại
  async function findFile(call) {
    const q = `appProperties has { key='${MARK}' and value='1' } and trashed=false`;
    const r = await call('GET', DRIVE + '?orderBy=createdTime&pageSize=1&fields=files(id)&q=' + encodeURIComponent(q));
    return r.files && r.files[0] ? r.files[0].id : '';
  }
  async function createFile(call) {
    const f = await call('POST', DRIVE + '?fields=id', { name: FILE_NAME, mimeType: 'application/vnd.google-apps.spreadsheet', appProperties: { [MARK]: '1' } });
    return f.id;
  }
  const quote = (t) => "'" + String(t).replace(/'/g, "''") + "'";
  async function setUp(call, id, sh) {
    await call('PUT', `${SHEETS}/${id}/values/${encodeURIComponent(quote(sh.title) + '!A1')}?valueInputOption=RAW`, { values: [ALL.map((c) => c[1])] });
    const range = (a, b) => ({ sheetId: sh.sheetId, dimension: 'COLUMNS', startIndex: a, endIndex: b });
    await call('POST', `${SHEETS}/${id}:batchUpdate`, { requests: [
      { updateSheetProperties: { properties: { sheetId: sh.sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
      { repeatCell: { range: { sheetId: sh.sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
      ...ALL.map((c, i) => ({ updateDimensionProperties: { range: range(i, i + 1), properties: { pixelSize: c[2] }, fields: 'pixelSize' } })),
      ...ALL.flatMap((c, i) => (HIDE.includes(c[0]) ? [{ updateDimensionProperties: { range: range(i, i + 1), properties: { hiddenByUser: true }, fields: 'hiddenByUser' } }] : []))
    ] });
  }

  // File của bản cũ: thêm các cột lịch ôn vào sau cột cuối đang có chữ
  async function addRevCols(call, id, sh, values, at) {
    const miss = REV.filter(([k]) => at[k] < 0);
    if (!miss.length) return;
    const from = values.reduce((n, r) => Math.max(n, r.length), 0), over = from + miss.length - ((sh.gridProperties || {}).columnCount || 26);
    if (over > 0) await call('POST', `${SHEETS}/${id}:batchUpdate`, { requests: [{ appendDimension: { sheetId: sh.sheetId, dimension: 'COLUMNS', length: over } }] });
    await call('PUT', `${SHEETS}/${id}/values/${encodeURIComponent(`${quote(sh.title)}!${col(from)}1`)}?valueInputOption=RAW`, { values: [miss.map((c) => c[1])] });
    miss.forEach(([k], i) => { at[k] = from + i; });
    await call('POST', `${SHEETS}/${id}:batchUpdate`, { requests: [
      { repeatCell: { range: { sheetId: sh.sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
      ...miss.map(([k, , w]) => ({ updateDimensionProperties: { range: { sheetId: sh.sheetId, dimension: 'COLUMNS', startIndex: at[k], endIndex: at[k] + 1 }, properties: { pixelSize: w, hiddenByUser: HIDE.includes(k) }, fields: 'pixelSize,hiddenByUser' } }))
    ] }).catch(() => {}); // chỉ là hình thức
  }

  /**
   * Một lượt đồng bộ. st: { fileId, gid }, base, items (bản chụp sổ trên máy).
   * Trả { fileId, gid, plan }: background áp plan.pull vào kho rồi mới lưu plan.base.
   */
  async function run(call, st, base, items, now) {
    const info = await call('GET', `${DRIVE}/${st.fileId}?fields=modifiedTime,trashed`);
    if (info.trashed) throw new SyncError('gone', 'File Google Sheets của Sổ tay đang nằm trong thùng rác.');
    const meta = await call('GET', `${SHEETS}/${st.fileId}?fields=sheets.properties(sheetId,title,gridProperties.columnCount)`);
    const tabs = meta.sheets.map((x) => x.properties), sh = tabs.find((t) => t.sheetId === st.gid) || tabs[0];
    const T = encodeURIComponent(quote(sh.title)), read = () => call('GET', `${SHEETS}/${st.fileId}/values/${T}?valueRenderOption=UNFORMATTED_VALUE`);
    let values = (await read()).values || [];
    if (!values.length) { await setUp(call, st.fileId, sh); values = [ALL.map((c) => c[1])]; base = {}; } // sheet trống trơn: ghi lại từ máy này, không coi là đã xóa hết
    const sheet = parse(values, now), p = plan(base, items, sheet, Date.parse(info.modifiedTime) || now), at = sheet.at;
    await addRevCols(call, st.fileId, sh, values, at);
    if (p.set.length) {
      const data = [];
      for (const { row, it, old, rev } of p.set) for (const [k] of rev ? REV : ALL) if (k === 'upd' || cell(it, k) !== cell(old, k)) data.push({ range: `${quote(sh.title)}!${col(at[k])}${row}`, values: [[cell(it, k)]] });
      await call('POST', `${SHEETS}/${st.fileId}/values:batchUpdate`, { valueInputOption: 'RAW', data });
    }
    if (p.drop.length) await call('POST', `${SHEETS}/${st.fileId}:batchUpdate`, { requests: p.drop.map((r) => ({ deleteDimension: { range: { sheetId: sh.sheetId, dimension: 'ROWS', startIndex: r - 1, endIndex: r } } })) });
    for (let i = 0; i < p.add.length; i += 500) {
      const width = Math.max(...Object.values(at)) + 1;
      const rows = p.add.slice(i, i + 500).map((it) => { const r = new Array(width).fill(null); for (const [k] of ALL) r[at[k]] = cell(it, k); return r; }); // null: không ghi đè cột riêng của người dùng
      const a = await call('POST', `${SHEETS}/${st.fileId}/values/${T}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: rows });
      const m = /![A-Z]+(\d+)(?::[A-Z]+(\d+))?$/.exec((a.updates && a.updates.updatedRange) || '');
      if (!m) continue;
      const range = { sheetId: sh.sheetId, startRowIndex: m[1] - 1, endRowIndex: +(m[2] || m[1]) };
      await call('POST', `${SHEETS}/${st.fileId}:batchUpdate`, { requests: [ // ô tick cho cột "Dùng khi dịch"; hàng mới không in đậm theo hàng đầu
        { setDataValidation: { range: Object.assign({ startColumnIndex: at.use, endColumnIndex: at.use + 1 }, range), rule: { condition: { type: 'BOOLEAN' } } } },
        { repeatCell: { range, cell: { userEnteredFormat: { textFormat: { bold: false } } }, fields: 'userEnteredFormat.textFormat.bold' } }
      ] }).catch(() => {}); // chỉ là hình thức, lỗi thì bỏ qua
    }
    return { gid: sh.sheetId, plan: p };
  }
  // Áp thay đổi từ sheet vào sổ trên máy. Từ nào vừa được sửa trên máy trong lúc đồng bộ thì để lượt sau xét.
  function apply(items, plan, now) {
    const fresh = [], pull = plan.pull;
    for (const [k, r] of Object.entries(plan.rev)) if (items[k] && !items[k].del) N.takeRev(items[k], r);
    for (const [k, p] of Object.entries(pull)) {
      if (sig(items[k]) !== p.was) continue;
      if (p.it) { N.takeRev(p.it, items[k]); items[k] = p.it; if (p.fresh) fresh.push(k); } else if (items[k]) { items[k].del = true; items[k].upd = now; }
    }
    return fresh; // từ gõ tay trên sheet: background tìm thêm phiên âm, Hán Việt
  }

  const authUrl = (clientId, redirect, state, email, silent) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(Object.assign(
    { client_id: clientId, redirect_uri: redirect, response_type: 'token', scope: SCOPE, state },
    silent ? { prompt: 'none' } : { prompt: 'select_account' }, email ? { login_hint: email } : {}));
  // Địa chỉ Google trả về sau khi đăng nhập: #access_token=…&expires_in=…&scope=…&state=…
  function readAuth(url, state) {
    const u = new URL(url), q = new URLSearchParams(u.hash.slice(1) || u.search);
    if (/^(login|interaction|consent|account_selection)_required$/.test(q.get('error') || '')) throw new SyncError('login', 'Phiên đăng nhập Google đã hết. Hãy đăng nhập lại.');
    if (q.get('error')) throw new SyncError('auth', q.get('error') === 'access_denied' ? 'Bạn đã bấm từ chối ở trang Google.' : 'Google báo: ' + q.get('error'));
    if (q.get('state') !== state || !q.get('access_token')) throw new SyncError('auth', 'Phản hồi đăng nhập không hợp lệ.');
    if (!(q.get('scope') || '').split(' ').includes(SCOPE)) throw new SyncError('auth', 'Chưa cho phép quyền Google Drive. Đăng nhập lại và tick ô cho phép.');
    return { token: q.get('access_token'), secs: +q.get('expires_in') || 3600 };
  }

  const api = { COLS, SyncError, sig, hash, parse, plan, apply, client, whoami, findFile, createFile, run, authUrl, readAuth };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YTX_NOTESYNC = api;
})(typeof self !== 'undefined' ? self : this);
