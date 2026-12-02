/*
 * voice-chat.js (v2) – giọng nói hai chiều cho chatbot "Hỏi đáp về Quy tắc 4C"
 * Viết theo đúng HTML của index.html: #panel, .ph, #cx, #log, .m.ai, #cf, #ci, #fab.
 *   - Nút 🎤 cạnh nút "Gửi": nói để hỏi (SpeechRecognition, vi-VN)
 *   - Nút "🔊 Nghe" dưới mỗi câu trả lời của bot + công tắc 🔇/🔊 "Tự đọc" ở thanh tiêu đề
 * Gắn vào: <script src="voice-chat.js" defer></script> đặt trước </body>.
 */
(function () {
  'use strict';

  var LANG = 'vi-VN';
  var AUTO_SEND = true;      // nói xong tự gửi câu hỏi
  var SETTLE_MS = 1200;      // chờ câu trả lời "ổn định" (hết streaming) rồi mới gắn nút / tự đọc
  var PLACEHOLDER_BOT = 'Đang trả lời…';

  var $ = function (s) { return document.querySelector(s); };
  var panel = $('#panel'), head = $('#panel .ph'), closeBtn = $('#cx'),
      log = $('#log'), form = $('#cf'), input = $('#ci'), fab = $('#fab');
  if (!panel || !log || !form || !input) return;

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var TTS = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  if (!SR && !TTS) return;

  var autoRead = false;
  try { autoRead = localStorage.getItem('atm_voice_auto') === '1'; } catch (e) {}

  /* ---------- CSS (selector đủ mạnh để thắng "#cf button" và ".ph button" của trang) ---------- */
  var css = document.createElement('style');
  css.textContent =
    '#cf .vc-mic{background:var(--soft);color:var(--blue);border:1px solid var(--line);padding:0 12px;min-width:44px;font-size:18px;line-height:1}' +
    '#cf .vc-mic:disabled{opacity:.45;cursor:not-allowed}' +
    '#cf .vc-mic.vc-on{background:#DC2626;border-color:#DC2626;color:#fff;animation:vc-pulse 1.1s infinite}' +
    '.ph .vc-auto{margin-left:auto;margin-right:6px;padding:3px 8px;border-radius:8px;font-size:16px;line-height:1.4;background:rgba(255,255,255,.15);color:#fff;cursor:pointer}' +
    '.ph .vc-auto[aria-pressed="true"]{background:#fff;color:#1E3A8A}' +
    '.vc-hint{padding:6px 12px 0;font-size:12px;color:var(--mute)}' +
    '.m .vc-bar{display:block;margin-top:6px}' +
    '.m .vc-speak{border:0;background:transparent;color:var(--blue);font-family:inherit;font-size:12px;font-weight:600;padding:4px 8px;border-radius:8px;cursor:pointer}' +
    '.m .vc-speak:hover{background:rgba(37,99,235,.14)}' +
    '.m .vc-speak.vc-on{background:var(--blue);color:#fff}' +
    '#cf .vc-mic:focus-visible,.ph .vc-auto:focus-visible,.m .vc-speak:focus-visible{outline:2px solid var(--cyan);outline-offset:2px}' +
    '@keyframes vc-pulse{0%{box-shadow:0 0 0 0 rgba(220,38,38,.5)}100%{box-shadow:0 0 0 10px rgba(220,38,38,0)}}' +
    '@media (prefers-reduced-motion:reduce){#cf .vc-mic.vc-on{animation:none}}';
  document.head.appendChild(css);

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------- Dòng nhắc / thông báo nhỏ phía trên ô nhập ---------- */
  var hint = el('div', 'vc-hint');
  hint.hidden = true;
  hint.setAttribute('aria-live', 'polite');
  panel.insertBefore(hint, form);
  var hintTimer;
  function setHint(msg, ms) {
    clearTimeout(hintTimer);
    hint.textContent = msg || '';
    hint.hidden = !msg;
    if (msg && ms) hintTimer = setTimeout(function () { hint.hidden = true; }, ms);
  }

  /* =====================================================================
   * 1) NÓI ĐỂ HỎI
   * ===================================================================== */
  var rec = null, listening = false, skipSend = false;
  var sendBtn = form.querySelector('button:not(.vc-mic)');
  var mic = el('button', 'vc-mic', '🎤');
  mic.type = 'button';
  mic.title = 'Nói để hỏi';
  mic.setAttribute('aria-label', 'Nói để hỏi');
  form.insertBefore(mic, sendBtn);

  if (!SR) {
    mic.disabled = true;
    mic.title = 'Trình duyệt này chưa hỗ trợ nhập giọng nói. Hãy dùng Chrome hoặc Edge.';
  }

  function setListening(on) {
    listening = on;
    mic.classList.toggle('vc-on', on);
    mic.textContent = on ? '⏹' : '🎤';
    mic.setAttribute('aria-label', on ? 'Dừng nghe' : 'Nói để hỏi');
  }

  var ERR = {
    'not-allowed': 'Bạn chưa cho phép dùng micro. Bấm biểu tượng ổ khóa trên thanh địa chỉ để cho phép.',
    'service-not-allowed': 'Trình duyệt không cho phép nhận dạng giọng nói.',
    'no-speech': 'Mình chưa nghe thấy gì, bạn thử nói lại nhé.',
    'audio-capture': 'Không tìm thấy micro trên thiết bị.',
    'network': 'Mất kết nối mạng nên chưa nhận dạng được giọng nói.'
  };

  mic.addEventListener('click', function () {
    if (!SR) return;
    if (listening && rec) { rec.stop(); return; }
    cancelSpeech(); // tránh tiếng bot lọt vào micro

    var r = rec = new SR();
    var base = input.value.trim(), finalText = '', errored = false, oldPh = input.placeholder;
    skipSend = false;
    r.lang = LANG;
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;

    r.onstart = function () {
      setListening(true);
      input.placeholder = 'Đang nghe… hãy nói';
      setHint('Đang nghe. Đừng nói tên, số điện thoại, địa chỉ hay mật khẩu của bạn nhé.');
    };
    r.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      input.value = ((base ? base + ' ' : '') + finalText + interim).trim();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    r.onerror = function (e) {
      errored = true;
      setHint(ERR[e.error] || 'Không nhận dạng được giọng nói, bạn thử lại nhé.', 5000);
    };
    r.onend = function () {
      setListening(false);
      input.placeholder = oldPh;
      if (!errored) setHint('');
      if (rec === r) rec = null;
      if (AUTO_SEND && !errored && !skipSend && input.value.trim() && sendBtn) sendBtn.click();
    };
    try { r.start(); } catch (err) { setListening(false); input.placeholder = oldPh; }
  });

  /* =====================================================================
   * 2) BOT ĐỌC CÂU TRẢ LỜI
   * ===================================================================== */
  var sid = 0, activeBtn = null;

  function pickVoice() {
    var vs = speechSynthesis.getVoices().filter(function (v) { return /^vi/i.test(v.lang); });
    var good = vs.filter(function (v) { return /natural|online|google/i.test(v.name); })[0];
    return good || vs[0] || null;
  }

  function clean(t) {
    return String(t || '')
      .replace(/^\(Nguồn:[^\n]*\)\s*$/gm, '')               // bỏ dòng "(Nguồn: ...)"
      .replace(/^(Theo mục|Ngoài ra, ở mục)[^\n]*:\n/gm, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/([^.!?…:;,\n])[ \t]*\n+[ \t]*/g, '$1. ') // hết dòng không có dấu câu thì ngắt như hết câu
      .replace(/\n+/g, ' ')
      .replace(/[«»‹›*_#`~•]/g, ' ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  // Chrome hay ngắt giữa chừng khi đọc đoạn dài, nên chia thành các đoạn ngắn
  function chunk(t) {
    var sentences = t.match(/[^.!?…\n]+[.!?…]*/g) || [t], out = [], cur = '';
    sentences.forEach(function (s) {
      s = s.trim();
      if (!s) return;
      if (cur && (cur + ' ' + s).length > 180) { out.push(cur); cur = s; }
      else cur = cur ? cur + ' ' + s : s;
    });
    if (cur) out.push(cur);
    return out;
  }

  function mark(btn, on) {
    if (!btn) return;
    btn.classList.toggle('vc-on', on);
    btn.textContent = on ? '⏹ Dừng' : '🔊 Nghe';
    btn.setAttribute('aria-label', on ? 'Dừng đọc' : 'Nghe câu trả lời');
    activeBtn = on ? btn : (activeBtn === btn ? null : activeBtn);
  }

  function cancelSpeech() {
    sid++;
    if (activeBtn) mark(activeBtn, false);
    if (TTS) speechSynthesis.cancel();
  }

  function speak(text, btn) {
    if (!TTS) return;
    cancelSpeech();
    var parts = chunk(clean(text));
    if (!parts.length) return;
    var my = ++sid, voice = pickVoice();
    mark(btn, true);
    parts.forEach(function (p, i) {
      var u = new SpeechSynthesisUtterance(p);
      u.lang = LANG;
      if (voice) u.voice = voice;
      u.rate = 0.95;
      if (i === parts.length - 1) {
        u.onend = u.onerror = function () { if (my === sid) mark(btn, false); };
      } else {
        u.onerror = function () {
          if (my !== sid) return;
          sid++; speechSynthesis.cancel(); mark(btn, false);
        };
      }
      speechSynthesis.speak(u);
    });
  }

  /* Văn bản của bong bóng = chỉ các text node trực tiếp (bỏ qua link "Xem mục…" và nút của mình) */
  function ownText(el) {
    var t = '';
    el.childNodes.forEach(function (n) { if (n.nodeType === 3) t += n.nodeValue; });
    return t.trim();
  }

  var handled = new WeakMap(); // bong bóng -> nội dung đã xử lý

  function settle(bubble) {
    var t = ownText(bubble);
    if (!t || t === PLACEHOLDER_BOT) return;
    var bar = bubble.querySelector('.vc-bar');
    if (handled.get(bubble) === t && bar) return;
    var firstTime = !handled.has(bubble);
    handled.set(bubble, t);

    var btn;
    if (bar) btn = bar.firstChild;
    else {
      bar = el('div', 'vc-bar');
      btn = el('button', 'vc-speak', '🔊 Nghe');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Nghe câu trả lời');
      btn.addEventListener('click', function () {
        if (btn.classList.contains('vc-on')) cancelSpeech();
        else speak(ownText(bubble), btn);
      });
      bar.appendChild(btn);
      bubble.appendChild(bar);
    }
    // chỉ tự đọc khi đây là câu trả lời cho một câu hỏi (không đọc lời chào lúc mở khung chat)
    var prev = bubble.previousElementSibling;
    if (firstTime && autoRead && prev && prev.classList.contains('me')) speak(t, btn);
  }

  function schedule(bubble) {
    clearTimeout(bubble._vct);
    bubble._vct = setTimeout(function () { settle(bubble); }, SETTLE_MS);
  }

  if (TTS) {
    new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType === 1 && n.matches && n.matches('.m.ai')) schedule(n);
        });
        var t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        var b = t && t.closest ? t.closest('.m.ai') : null;
        if (b) schedule(b);
      });
    }).observe(log, { childList: true, subtree: true, characterData: true });
    if (speechSynthesis.getVoices) speechSynthesis.getVoices();

    /* Công tắc "Tự đọc" ở thanh tiêu đề (chỉ biểu tượng cho gọn) */
    if (head && closeBtn) {
      var tg = el('button', 'vc-auto');
      tg.type = 'button';
      var paint = function () {
        tg.textContent = autoRead ? '🔊' : '🔇';
        tg.setAttribute('aria-pressed', String(autoRead));
        tg.title = autoRead ? 'Tự đọc câu trả lời: đang bật' : 'Tự đọc câu trả lời: đang tắt';
        tg.setAttribute('aria-label', tg.title);
      };
      tg.addEventListener('click', function () {
        autoRead = !autoRead;
        try { localStorage.setItem('atm_voice_auto', autoRead ? '1' : '0'); } catch (e) {}
        if (!autoRead) cancelSpeech();
        paint();
        setHint(autoRead ? 'Đã bật tự đọc: bot sẽ đọc to mỗi câu trả lời mới.' : 'Đã tắt tự đọc.', 2500);
      });
      paint();
      head.insertBefore(tg, closeBtn);
    }
  }

  /* ---------- Dọn dẹp: đóng khung chat / rời trang thì dừng nghe và dừng đọc ---------- */
  function stopAll() {
    cancelSpeech();
    if (rec && listening) { skipSend = true; try { rec.abort(); } catch (e) {} }
  }
  if (closeBtn) closeBtn.addEventListener('click', stopAll);
  if (fab) fab.addEventListener('click', function () {
    setTimeout(function () { if (!panel.classList.contains('open')) stopAll(); }, 0);
  });
  window.addEventListener('pagehide', stopAll);
})();
