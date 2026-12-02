/*
 * chat-brain.js – chatbot "Hỏi đáp về Quy tắc 4C" học nội dung của web và trả lời trực tiếp.
 *
 * - Đọc toàn bộ nội dung từ cơ sở dữ liệu của trang (cẩm nang, thẻ, bài viết, trò chơi, video,
 *   thử thách 7 ngày) và nội dung có sẵn trên trang (Quy tắc 4C, góc hỗ trợ, về chúng tôi...).
 * - Trả lời bằng CHÍNH NỘI DUNG liên quan tới câu hỏi, không còn nút/link "Xem mục ... ›".
 * - Ghi đè bộ trả lời cũ trong index.html (không cần sửa index.html).
 * - Tùy chọn: đặt AI_ENDPOINT = '/api/chat' để bot diễn đạt tự nhiên bằng AI (xem api/chat.js).
 *
 * Gắn vào: <script src="chat-brain.js" defer></script> ĐẶT TRƯỚC voice-chat.js, cuối <body>.
 */
(function () {
  'use strict';

  var SB_URL = 'https://fjmrrjlldvqupyjeaboh.supabase.co';
  var SB_KEY = 'sb_publishable_nuuhz_a-hB5Fx5xyJmvU7w_45sV4isu'; // khóa công khai, giống trong index.html
  var AI_ENDPOINT = '';      // ví dụ '/api/chat' để bật trả lời bằng AI; để trống = chạy hoàn toàn trên trình duyệt
  var TTL = 5 * 60 * 1000;   // làm mới nội dung sau 5 phút
  var THINK = 'Đang trả lời…';

  /* =====================================================================
   * PHẦN 1 – ĐỘNG CƠ TÌM VÀ TRẢ LỜI (không phụ thuộc giao diện)
   * ===================================================================== */
  function nz(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9\s]/g, ' ');
  }
  function tk(s) { return nz(s).split(/\s+/).filter(Boolean); }
  var SW = ' la gi co nao the nhu cho cua va khi thi minh ban em anh chi may bao nhieu nhung mot cac duoc khong de voi o trong tren ve toi hay giup xin nhe oi nay do ma cung se da dang ra sao lam muon biet hoi tra loi vay a bi phai can nen ';
  function isSW(w) { return SW.indexOf(' ' + w + ' ') > -1 || (w.length < 2 && !/\d/.test(w)); }
  var LISTW = ' video tro choi game chuong cam nang the flashcard ghi nho bai viet tin tuc meo thu thach ngay nhiem vu bao nhieu may danh sach liet ke hien co nhung cac nao e book muc luc so luong gom trang web kho hoc lieu ';

  var SYN = [
    ['bat nat', 'cong kich', 'beu xau', 'bao luc mang', 'de doa', 'quay roi', 'nhao bang'],
    ['lua dao', 'trung thuong', 'chuyen tien', 'gia mao', 'link la', 'nhan qua'],
    ['deepfake', 'video gia', 'ai gia', 'khuon mat', 'cuoc goi video', 'gia giong'],
    ['mat khau', 'tai khoan', 'bao mat', 'xac thuc', 'bi hack', 'chiem'],
    ['thong tin ca nhan', 'cccd', 'rieng tu', 'otp', 'so dien thoai', 'du lieu ca nhan'],
    ['tin gia', 'kiem chung', 'check nguon', 'nguon tin', 'bao chinh thong'],
    ['ho tro', 'nho ai', 'tong dai', 'tu van', '111', 'giup do'],
    ['minh chung', 'nop bai', 'tai len', 'anh chup'],
    ['huy hieu', 'su gia', 'chung nhan']
  ];

  var S = { docs: [], P: [], df: {}, N: 0, avg: 1, F: { chapters: [], videos: [], games: [], cards: [], posts: [], days: [] } };
  var K1 = 1.4, B = 0.75;
  var WGT = { 'Giới thiệu': 0.6, 'Về chúng tôi': 0.55, 'Video': 0.3, 'Trò chơi': 0.8 };

  function index(docs, F) {
    S.docs = docs; S.F = F; S.P = []; S.df = {};
    var total = 0;
    docs.forEach(function (d) {
      d.tw = tk(d.title).filter(function (w) { return !isSW(w); });
      d.ts = {}; d.tw.forEach(function (w) { d.ts[w] = 1; });
      d.tj = ' ' + d.tw.join(' ') + ' ';
      d.w = WGT[d.sec] || 1;
      d.p = d.ps.map(function (t, i) {
        var words = tk(t).filter(function (w) { return !isSW(w); }), tf = {};
        words.forEach(function (w) { tf[w] = (tf[w] || 0) + 1; });
        var o = { d: d, i: i, t: t, tf: tf, len: words.length || 1, n: ' ' + words.join(' ') + ' ' };
        Object.keys(tf).forEach(function (w) { S.df[w] = (S.df[w] || 0) + 1; });
        total += o.len; S.P.push(o);
        return o;
      });
    });
    S.N = S.P.length || 1; S.avg = total / S.N || 1;
  }
  function idf(w) { var df = S.df[w] || 0; return Math.log(1 + (S.N - df + 0.5) / (df + 0.5)); }

  function analyze(q) {
    var all = tk(q), raw = tk(nz(q).replace(/\b(tai sao|vi sao)\b/g, ' ')), Q = [], seen = {}, X = [], bg = [], i;
    raw.forEach(function (w) { if (!isSW(w) && !seen[w]) { seen[w] = 1; Q.push(w); } });
    var n = ' ' + raw.join(' ') + ' ', ex = {};
    SYN.forEach(function (g) {
      if (g.some(function (p) { return n.indexOf(' ' + p + ' ') > -1; })) {
        g.forEach(function (p) { p.split(' ').forEach(function (w) { if (!seen[w] && !isSW(w)) ex[w] = 1; }); });
      }
    });
    X = Object.keys(ex);
    for (i = 0; i + 1 < raw.length; i++) if (!isSW(raw[i]) && !isSW(raw[i + 1])) bg.push(raw[i] + ' ' + raw[i + 1]);
    return { Q: Q, X: X, bg: bg, raw: raw, n: all.join(' ') };
  }

  function bm(tf, len) { return (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * len / S.avg)); }
  function score(p, A) {
    var s = 0, m = 0, tot = 0, bh = 0;
    A.Q.forEach(function (w) {
      var wi = idf(w), tf = p.tf[w]; tot += wi;
      if (tf) { m += wi; s += wi * bm(tf, p.len); }
      if (p.d.ts[w]) { s += wi * 1.2; if (!tf) m += wi * 0.6; }
    });
    A.X.forEach(function (w) {
      var wi = idf(w), tf = p.tf[w];
      if (tf) { s += 0.4 * wi * bm(tf, p.len); m += 0.4 * wi; }
      if (p.d.ts[w]) s += 0.3 * wi;
    });
    A.bg.forEach(function (b) {
      if (p.n.indexOf(' ' + b + ' ') > -1) bh++; else if (p.d.tj.indexOf(' ' + b + ' ') > -1) bh += 0.7;
    });
    s += 3 * bh;
    var tcm = 0;
    A.Q.forEach(function (w) { if (p.d.ts[w]) tcm += idf(w); });
    var tc = tot ? tcm / tot : 0;
    s += 6 * tc * tc;
    if (A.Q.length && p.d.tw.length === A.Q.length && A.Q.every(function (w) { return p.d.ts[w]; })) s += 12;
    return { p: p, s: s * p.d.w, cov: tot ? Math.min(1, m / tot) : 0, bh: bh };
  }
  function retrieve(q, only) {
    var A = analyze(q), res = [];
    if (!A.Q.length) return { A: A, res: res };
    S.P.forEach(function (p) { if (only && p.d !== only) return; var r = score(p, A); if (r.s > 0) res.push(r); });
    res.sort(function (a, b) { return b.s - a.s; });
    return { A: A, res: res };
  }
  function confident(r) { return r && (r.cov >= 0.4 || (r.bh > 0 && r.cov >= 0.25)); }

  function cut(t, max) {
    if (t.length <= max) return t;
    var s = t.slice(0, max), k = Math.max(s.lastIndexOf('. '), s.lastIndexOf('\n'), s.lastIndexOf('; '));
    if (k > max * 0.5) s = s.slice(0, k + 1);
    return s.trim() + ' …';
  }
  function srcLine(d) {
    if (d.short) return '\n(Nguồn: ' + d.sec + ')';
    var t = d.title.length > 60 ? d.title.slice(0, 57) + '…' : d.title;
    return '\n(Nguồn: ' + d.sec + (nz(t) !== nz(d.sec) ? ' – ' + t : '') + ')';
  }
  function expand(top, wide) {
    var d = top.p.d, i = top.p.i;
    if (wide && d.ps.length > 1 && d.ps.join('\n').length <= 900) return d.ps.join('\n');
    var out = [d.ps[i]], len = out[0].length, lim = wide ? 720 : 520, max = wide ? 4 : 3, j = i + 1;
    while (j < d.ps.length && len < lim && out.length < max) { out.push(d.ps[j]); len += d.ps[j].length; j++; }
    return out.join('\n');
  }
  function topics(res, k) {
    var out = [], seen = {};
    res.forEach(function (r) {
      var t = r.p.d.title.replace(/^(Tình huống|Câu hỏi):\s*/, '');
      if (out.length < k && !seen[r.p.d.title]) { seen[r.p.d.title] = 1; out.push(t.length > 70 ? t.slice(0, 67) + '…' : t); }
    });
    return out;
  }

  function ord(t) { var m = nz(t).match(/chuong\s*(\d+)/); return m ? +m[1] : 999; }
  function sortedChapters() {
    return S.F.chapters.map(function (c, i) { return { c: c, i: i }; })
      .sort(function (a, b) { return ord(a.c.t) - ord(b.c.t) || a.i - b.i; }).map(function (o) { return o.c; });
  }
  function numbered(a) { return a.map(function (x, i) { return (i + 1) + '. ' + x; }).join('\n'); }
  function bullets(a) { return a.map(function (x) { return '• ' + x; }).join('\n'); }

  function listing(n, raw) {
    var rest = raw.filter(function (w) { return !isSW(w) && LISTW.indexOf(' ' + w + ' ') < 0; });
    var F = S.F, has = function (re) { return re.test(n); };
    if (has(/thu thach|7 ngay|nhiem vu/) && has(/\bgom\b|liet ke|nhung viec|cac viec|cac ngay|nhung nhiem vu|cac nhiem vu|danh sach/) && !/ngay\s*\d/.test(n)) {
      return F.days.length ? 'Thử thách ' + F.days.length + ' ngày gồm các nhiệm vụ:\n' + F.days.map(function (d) { return 'Ngày ' + d.n + ': ' + d.t; }).join('\n') : 'Nhiệm vụ 7 ngày đang được cập nhật trên web.';
    }
    if (rest.length) return null;
    if (has(/chuong|cam nang|e book|ebook|muc luc/)) {
      var c = sortedChapters();
      return c.length ? 'Cẩm nang 4.0 E-Book hiện có ' + c.length + ' chương:\n' + numbered(c.map(function (x) { return x.t; })) : 'Cẩm nang hiện chưa có chương nào.';
    }
    if (has(/video/)) return F.videos.length ? 'Hiện có ' + F.videos.length + ' video tình huống:\n' + bullets(F.videos) : 'Video đang được cập nhật.';
    if (has(/tro choi|game/)) return F.games.length ? 'Hiện có ' + F.games.length + ' trò chơi:\n' + bullets(F.games) : 'Chưa có trò chơi nào.';
    if (has(/flashcard|the ghi nho|bo the|the hoc|(may|bao nhieu|cac|nhung|danh sach) the( |$)/)) return F.cards.length ? 'Bộ thẻ ghi nhớ hiện có ' + F.cards.length + ' thẻ tình huống:\n' + bullets(F.cards) : 'Chưa có thẻ nào.';
    if (has(/bai viet|tin tuc|meo/)) return F.posts.length ? 'Hiện có ' + F.posts.length + ' bài viết:\n' + bullets(F.posts) : 'Chưa có bài viết nào.';
    if (has(/kho hoc lieu/)) return 'Kho học liệu số gồm: ' + F.videos.length + ' video tình huống, ' + F.games.length + ' trò chơi, ' + F.chapters.length + ' chương cẩm nang, ' + F.cards.length + ' thẻ ghi nhớ và ' + F.posts.length + ' bài viết tin tức, mẹo an toàn mạng.';
    return null;
  }

  var CRISIS = /(nghi den|muon|dinh) (tu tu|tu sat|chet)|tu sat|tu hai|muon chet|xam hai|doa giet|bi danh dap|bi danh hoi dong/;
  var CRISIS_TXT = 'Mình rất tiếc khi bạn đang gặp chuyện khó khăn. Bạn không phải đối mặt một mình: hãy nói ngay với người lớn tin cậy (giáo viên chủ nhiệm, phụ huynh) hoặc gọi 111 (Tổng đài Quốc gia Bảo vệ Trẻ em, miễn phí, 24/7). Nếu đang gặp nguy hiểm trực tiếp, hãy gọi 113 hoặc 115 ngay.';
  var INTRO = 'Chào bạn! Bạn cứ hỏi về Quy tắc 4C, các chương cẩm nang, tình huống trong thẻ ghi nhớ, trò chơi, video, thử thách 7 ngày hay nơi nhờ giúp đỡ. Mình sẽ trả lời ngay bằng nội dung trên web.';

  var lastQ = '', lastDoc = null;

  /* Trả về { text, ctx } – ctx là các đoạn liên quan nhất (dùng khi bật AI) */
  function reply(q) {
    var A0 = analyze(q), n = A0.n, raw = A0.raw, i, m;
    var out = { text: '', ctx: '', local: true };

    if (CRISIS.test(n)) { out.text = CRISIS_TXT; out.crisis = true; return out; }
    if (!n || /^(xin )?chao|^hello|^hi$|^alo|^ban (la ai|lam duoc gi)/.test(n)) { out.text = INTRO; return out; }
    if (/^(cam on|thanks|thank you)/.test(n)) { out.text = 'Không có gì! Bạn cần biết thêm điều gì về an toàn mạng thì cứ hỏi mình nhé.'; return out; }

    var only = null;
    m = n.match(/chuong\s*(\d+)/);
    if (m) {
      var want = +m[1], doc = null;
      S.docs.forEach(function (d) { if (d.sec === 'Cẩm nang' && ord(d.title) === want && !doc) doc = d; });
      if (!doc) { out.text = 'Cẩm nang hiện chưa có chương ' + want + '. Hiện có:\n' + numbered(sortedChapters().map(function (x) { return x.t; })); return out; }
      var rest = raw.filter(function (w) { return !isSW(w) && !/^(chuong|noi|dung|tom|tat|gioi|thieu|cam|nang|phan|e|book|\d+)$/.test(w); });
      if (!rest.length) {
        out.text = cut(doc.ps.join('\n'), 900) + (doc.ps.join('\n').length > 900 ? '\nBạn hỏi cụ thể hơn về chương này để mình trả lời chi tiết nhé.' : '') + srcLine(doc);
        out.ctx = doc.title + ': ' + doc.ps.join(' ');
        return out;
      }
      only = doc;
    } else {
      var l = listing(n, raw);
      if (l) { out.text = l; return out; }
    }

    var r = retrieve(q, only);
    if (!only && !confident(r.res[0]) && lastQ && raw.length <= 6) {
      var known = r.A.Q.filter(function (w) { return S.df[w]; }).length;
      var follow = /^(con|vay|nua|them|tiep|ngoai ra|tai sao|vi sao|nhu vay|va )/.test(n) || (known >= 1 && r.A.Q.length <= 2);
      if (follow) {
        var r2 = retrieve(lastQ + ' ' + q);
        if (/khac|ngoai ra|them|nua|tiep/.test(n)) r2.res = r2.res.filter(function (x) { return x.p.d !== lastDoc; });
        if (confident(r2.res[0])) r = r2;
      }
    }
    out.ctx = r.res.slice(0, 6).map(function (x) { return '[' + x.p.d.sec + ' – ' + x.p.d.title + '] ' + x.p.t; }).join('\n');
    var top = r.res[0];

    if (!confident(top)) {
      var sug = top && top.cov >= 0.2 ? topics(r.res, 3) : [];
      out.text = (only ? 'Mình chưa thấy nội dung bạn hỏi trong chương này.' : 'Nội dung này chưa có trên web nên mình chưa trả lời chắc chắn được.') +
        (sug.length ? '\nCó thể bạn muốn hỏi về:\n' + bullets(sug) : '\nBạn thử hỏi về Quy tắc 4C, cẩm nang, thẻ ghi nhớ, trò chơi, video hoặc thử thách 7 ngày nhé.') +
        '\nNếu cần giúp đỡ gấp, hãy nói với người lớn tin cậy hoặc gọi 111.';
      out.miss = true;
      return out;
    }

    lastQ = q; lastDoc = top.p.d;
    var wide = /lam sao|lam gi|the nao|cach|huong dan|buoc|xu ly|gom|nhung gi|la gi|nen|can/.test(n);
    var body = cut(expand(top, wide), 820);
    var parts = [body];
    for (i = 1; body.length < 140 && i < r.res.length && parts.length < 2; i++) {
      var o = r.res[i];
      if (o.p.d === top.p.d || o.p.d.sec === top.p.d.sec || o.s < top.s * 0.85 || o.cov < 0.5 || body.indexOf(o.p.t) > -1) continue;
      parts.push('Ngoài ra: ' + cut(o.p.t, 260));
    }
    out.text = parts.join('\n\n') + srcLine(top.p.d);
    return out;
  }

  /* =====================================================================
   * PHẦN 2 – XÂY KHO NỘI DUNG TỪ DỮ LIỆU CỦA WEB
   * ===================================================================== */
  function norm(t) { return String(t == null ? '' : t).replace(/[\s\u00a0]+/g, ' ').trim(); }
  function plain(html) { return norm(String(html || '').replace(/<[^>]+>/g, ' ')); }
  function blocks(html) {
    try {
      var d = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html').body, out = [], doc = d.ownerDocument;
      [].forEach.call(d.querySelectorAll('script,style'), function (x) { x.remove(); });
      [].forEach.call(d.querySelectorAll('br'), function (x) { x.replaceWith(' '); });
      /* bảng: mỗi hàng thành một dòng "Tên cột: giá trị; Tên cột: giá trị" */
      [].forEach.call(d.querySelectorAll('table'), function (tb) {
        var rows = [].map.call(tb.querySelectorAll('tr'), function (tr) {
          return [].map.call(tr.children, function (c) { return norm(c.textContent); });
        }).filter(function (r) { return r.some(Boolean); });
        var lines = [];
        if (rows.length > 1) {
          var head = rows[0];
          rows.slice(1).forEach(function (r) {
            lines.push(r.map(function (c, j) { return c ? (head[j] ? head[j] + ': ' : '') + c : ''; }).filter(Boolean).join('; '));
          });
        } else rows.forEach(function (r) { lines.push(r.filter(Boolean).join(' – ')); });
        var wrap = doc.createElement('div');
        lines.forEach(function (t) { var p = doc.createElement('p'); p.textContent = t; wrap.appendChild(p); });
        tb.replaceWith(wrap);
      });
      var sel = 'h1,h2,h3,h4,p,li,div';
      [].forEach.call(d.querySelectorAll(sel), function (e) {
        if (e.querySelector(sel)) return;
        var t = norm(e.textContent);
        if (t) out.push(e.tagName === 'LI' ? '• ' + t : t);
      });
      if (!out.length) { var t0 = norm(d.textContent); if (t0) out.push(t0); }
      return out;
    } catch (err) {
      var t1 = plain(html);
      return t1 ? [t1] : [];
    }
  }
  function passages(bl) {
    var out = [], i = 0, res = [];
    while (i < bl.length) {
      var b = bl[i];
      if (b.length < 60 && !/[.!?…:]$/.test(b) && !/^• /.test(b) && i + 1 < bl.length) { out.push(b + '\n' + bl[i + 1]); i += 2; }
      else { out.push(b); i++; }
    }
    out.forEach(function (p) {
      if (p.length <= 420) { res.push(p); return; }
      var ss = p.match(/[^.!?…\n]+[.!?…]*/g) || [p], cur = '';
      ss.forEach(function (s) { s = s.trim(); if (cur && (cur + ' ' + s).length > 320) { res.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s; });
      if (cur) res.push(cur);
    });
    return res;
  }
  function tx(e) { return e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function qa(s) { return [].slice.call(document.querySelectorAll(s)); }

  function readDom() {
    var d = { hero: tx(document.querySelector('.hero .sub')), slides: [], c4: [], sup: [], about: [], aboutLead: tx(document.querySelector('#v-about .lead')),
      note: tx(document.querySelector('#v-about .note')), chalLead: tx(document.querySelector('#thu-thach-7-ngay .lead')) };
    qa('#sls .slide').forEach(function (s) { d.slides.push({ t: tx(s.querySelector('b')), x: tx(s.querySelector('span')) }); });
    qa('#quy-tac-4c .card').forEach(function (c) { d.c4.push({ t: tx(c.querySelector('h3')), x: tx(c.querySelector('p')) }); });
    qa('#ho-tro .card').forEach(function (c) { d.sup.push({ t: tx(c.querySelector('h3')), x: tx(c.querySelector('p')) }); });
    qa('#v-about .card').forEach(function (c) { d.about.push({ t: tx(c.querySelector('h3')), x: tx(c.querySelector('p')) }); });
    return d;
  }

  /* Dữ liệu dự phòng khi không tải được từ máy chủ: đọc từ phần đã hiển thị trên trang */
  function rowsFromDom() {
    var rows = [];
    qa('#chl .card').forEach(function (c) { var h = c.querySelector('h3'), b = c.querySelector('div'); rows.push({ kind: 'ebook', data: { t: tx(h), html: b ? b.innerHTML : '' } }); });
    qa('#fcs2 .fc').forEach(function (c) { rows.push({ kind: 'card', data: { f: tx(c.querySelector('.f span:not(.hint)')), b: tx(c.querySelector('.b span:not(.hint)')) } }); });
    qa('#vids2 .card h3').forEach(function (h) { rows.push({ kind: 'video', data: { t: tx(h), link: 'https://x' } }); });
    qa('#gms2 .card').forEach(function (c) { rows.push({ kind: 'game', data: { t: tx(c.querySelector('h3')), d: tx(c.querySelector('p')), type: 'link' } }); });
    qa('#pst2 .card h3').forEach(function (h) { rows.push({ kind: 'post', data: { t: tx(h), html: '' } }); });
    var days = qa('#chd .day').map(function (c, i) { return { n: i + 1, t: tx(c.querySelector('h3')), l: [].map.call(c.querySelectorAll('p'), tx) }; });
    if (days.length) rows.push({ kind: 'chal', data: { days: days } });
    return rows;
  }

  function buildKB(rows, dom) {
    var docs = [], F = { chapters: [], videos: [], games: [], cards: [], posts: [], days: [] };
    function add(sec, title, ps) {
      ps = (ps || []).filter(Boolean);
      if (!ps.length) return null;
      var d = { sec: sec, title: title || sec, ps: ps };
      docs.push(d); return d;
    }

    /* --- nội dung có sẵn trên trang --- */
    if (dom.hero) add('Giới thiệu', 'Giới thiệu dự án An toàn mạng học đường', [dom.hero]);
    add('Giới thiệu', 'Trang web có những mục nào', ['Trang web gồm các mục: Trang Chủ, Quy Tắc 4C, Kho Học Liệu Số (video, trò chơi, cẩm nang, thẻ flashcard, tin tức), Thử Thách 7 Ngày, Góc Hỗ Trợ và Về Chúng Tôi.']);
    dom.slides.forEach(function (s) { add('Giới thiệu', s.t, [s.t + ': ' + s.x]); });
    if (dom.c4.length) {
      add('Quy tắc 4C', 'Quy tắc 4C là gì', ['Quy tắc 4C gồm 4 bước ghi nhớ nhanh mỗi khi gặp tình huống đáng ngờ trên mạng:\n' +
        dom.c4.map(function (c, i) { return (i + 1) + '. ' + c.t + ': ' + c.x; }).join('\n')]);
      dom.c4.forEach(function (c) { add('Quy tắc 4C', 'Quy tắc 4C – ' + c.t, [c.t + ': ' + c.x]); });
    }
    add('Góc hỗ trợ', 'Cần giúp đỡ thì gọi ai, liên hệ ai', ['Khi cần giúp đỡ, bạn có thể gọi tổng đài 111 (Tổng đài Quốc gia Bảo vệ Trẻ em, miễn phí, 24/7), nói với giáo viên chủ nhiệm hoặc phụ huynh, tham gia nhóm Zalo của CLB Tư vấn Học đường hoặc nhắn tin cho Fanpage chính thức của dự án.']);
    add('Góc hỗ trợ', 'Tổng đài 111', ['Tổng đài Quốc gia Bảo vệ Trẻ em: 111. Miễn phí, hoạt động 24/7.']);
    dom.sup.forEach(function (c) { add('Góc hỗ trợ', c.t, [c.t + ': ' + c.x]); });
    if (dom.aboutLead) add('Về chúng tôi', 'Giới thiệu dự án KHKT', [dom.aboutLead]);
    dom.about.forEach(function (c) { add('Về chúng tôi', c.t, [c.t + ': ' + c.x]); });
    if (dom.note) add('Về chúng tôi', 'Cam kết đạo đức và quyền riêng tư', [dom.note]);
    if (dom.chalLead) add('Thử thách 7 ngày', 'Thử thách 7 ngày là gì', [dom.chalLead + ' Mỗi ngày bạn tích “Tôi đã hoàn thành việc này” và có thể tải ảnh minh chứng lên.']);
    add('Thử thách 7 ngày', 'Mã lớp, bảng xếp hạng và huy hiệu', ['Học sinh nhập mã lớp (ví dụ 10A1, không nhập họ tên) rồi bấm Lưu mã lớp. Mỗi ngày hoàn thành được tính điểm cho lớp; bảng xếp hạng lớp xếp theo tổng số ngày hoàn thành của các bạn trong lớp. Hoàn thành đủ các ngày sẽ nhận huy hiệu Sứ giả an toàn mạng; chưa đủ ngày vẫn tải được giấy chứng nhận tham gia sau khi lưu mã lớp.']);
    add('Thử thách 7 ngày', 'Cách nộp minh chứng', ['Mỗi ngày có nút Tải minh chứng lên để nộp ảnh chụp màn hình; nhớ che mật khẩu, số điện thoại, email trong ảnh. Nếu trang có nút Nộp Minh chứng Online thì có thể nộp thêm qua Google Forms.']);
    add('Thử thách 7 ngày', 'Các bộ đếm trên web', ['Bộ đếm gồm lượt truy cập, học sinh thực nghiệm hoàn thành, tương tác Fanpage và lượt hỏi chatbot. Các số này được đếm tự động.']);

    /* --- nội dung quản trị viên nhập (cơ sở dữ liệu) --- */
    rows.forEach(function (r) {
      var o = r.data || {}, k = r.kind;
      if (k === 'ebook' && o.t) {
        var d = add('Cẩm nang', o.t, passages(blocks(o.html))) || add('Cẩm nang', o.t, [o.t]);
        F.chapters.push({ t: o.t, doc: d });
      } else if (k === 'post' && o.t) {
        add('Tin tức và mẹo', o.t, passages(blocks(o.html))) || add('Tin tức và mẹo', o.t, [o.t]);
        F.posts.push(o.t);
      } else if (k === 'card' && o.f) {
        var cd = add('Thẻ ghi nhớ', 'Tình huống: ' + o.f, ['Tình huống: ' + o.f + (o.b ? '\nCách xử lý theo 4C: ' + o.b : '')]);
        if (cd) cd.short = true;
        F.cards.push(o.f.length > 80 ? o.f.slice(0, 77) + '…' : o.f);
      } else if (k === 'video' && o.t && /^https?:\/\//.test(o.link || '')) {
        add('Video', 'Video: ' + o.t, ['Video tình huống «' + o.t + '» có trong Kho học liệu số, mục Video tình huống “Em chọn gì?”.']);
        F.videos.push(o.t);
      } else if (k === 'game' && o.t) {
        add('Trò chơi', o.t, [o.t + (o.d ? ': ' + o.d : '') + (o.type === 'quiz' ? ' Đây là trò chơi trắc nghiệm ' + (o.qs || []).length + ' câu.' : ' Đây là trò chơi mở bằng liên kết ngoài.')]);
        F.games.push(o.t + (o.d ? ' – ' + o.d : ''));
        (o.qs || []).forEach(function (q) {
          if (q && q.q && q.a && q.a[q.c]) { var qd = add('Trò chơi', q.q, ['Tình huống: ' + q.q + '\nCách xử lý đúng: ' + q.a[q.c]]); if (qd) qd.short = true; }
        });
      } else if (k === 'chal') {
        (o.days || []).forEach(function (dd) {
          var dp = passages(dd.l || []);
          add('Thử thách 7 ngày', 'Thử thách ngày ' + dd.n + ': ' + (dd.t || ''), dp.length ? dp : [dd.t || ('Ngày ' + dd.n)]);
          F.days.push({ n: dd.n, t: dd.t || '' });
        });
      }
    });
    return { docs: docs, F: F };
  }

  function ready(kb) { index(kb.docs, kb.F); }

  /* =====================================================================
   * PHẦN 3 – NỐI VÀO GIAO DIỆN CHAT CỦA TRANG
   * ===================================================================== */
  var form = document.getElementById('cf'), input = document.getElementById('ci'), log = document.getElementById('log'), chips = document.getElementById('ch');
  if (!form || !input || !log) { window.__atmBrain = { index: index, reply: reply, buildKB: buildKB }; return; }

  var loaded = 0, loading = null, hist = [], chain = Promise.resolve();

  function load() {
    if (loading) return loading;
    loading = fetch(SB_URL + '/rest/v1/items?select=kind,data&kind=in.(video,game,ebook,card,post,chal)&order=created_at.asc', { headers: { apikey: SB_KEY } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () { return rowsFromDom(); })
      .then(function (rows) { ready(buildKB(rows, readDom())); loaded = Date.now(); loading = null; })
      .catch(function () { loading = null; });
    return loading;
  }
  function warm() { if (!loaded) load(); }

  function add(c, t) { var d = document.createElement('div'); d.className = 'm ' + c; d.textContent = t; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }

  function viaAI(q, ctx) {
    return fetch(AI_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q, context: ctx, history: hist.slice(-6) }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) { if (!j || !j.text) throw new Error('empty'); return String(j.text).trim(); });
  }

  function doAsk(q) {
    if (chips) { chips.hidden = true; chips.style.display = 'none'; }
    add('me', q);
    var b = add('ai', THINK);
    var go = loaded ? Promise.resolve() : load();
    if (loaded && Date.now() - loaded > TTL) load(); // làm mới ngầm
    return go.then(function () {
      var out = reply(q), p = Promise.resolve(out.text);
      if (AI_ENDPOINT && !out.crisis && out.local && out.ctx) {
        p = viaAI(q, out.ctx).catch(function () { return out.text; });
      }
      return p;
    }).then(function (t) {
      b.textContent = t;
      hist.push({ role: 'user', content: q }, { role: 'assistant', content: t });
      var lr = log.getBoundingClientRect(), br = b.getBoundingClientRect();
      if (br.height > lr.height - 16) log.scrollTop += br.top - lr.top - 8;
      else log.scrollTop = log.scrollHeight;
    }).catch(function () {
      b.textContent = 'Xin lỗi, mình chưa trả lời được lúc này. Bạn thử lại sau nhé. Nếu cần giúp đỡ gấp, hãy gọi 111.';
    });
  }
  function ask(q) { chain = chain.then(function () { return doAsk(q); }); return chain; }

  /* ghi đè bộ trả lời cũ trong index.html */
  form.onsubmit = null;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = input.value.trim();
    if (v) { input.value = ''; ask(v); }
  });
  if (chips) [].forEach.call(chips.querySelectorAll('button'), function (btn) {
    var q = btn.textContent; btn.onclick = null;
    btn.addEventListener('click', function () { ask(q); });
  });

  input.addEventListener('focus', warm, { once: true });
  ['fab', 'openchat'].forEach(function (id) { var e = document.getElementById(id); if (e) e.addEventListener('click', warm); });
  window.__atmBrain = { index: index, reply: reply, buildKB: buildKB };
})();
