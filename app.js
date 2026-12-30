'use strict';
(() => {
  const L = window.TimerLogic;
  let pip = null;                     // cửa sổ nổi (Document Picture-in-Picture)
  const docs = () => pip ? [document, pip.document] : [document];
  const KEY = 'minitimer.v1';
  const $ = s => document.querySelector(s);
  const listEl = $('#list');
  const panelEl = $('#panel');
  const appEl = $('#app');

  const uid = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SOUNDS_LABEL = { off: 'Tắt', chime: 'Ding-dong', bell: 'Chuông', beep: 'Bíp bíp', soft: 'Nhẹ nhàng' };

  /* ---------------- dữ liệu ---------------- */

  function newTimer(over) {
    return Object.assign({
      id: uid(), name: '', mode: 'down', every: 30, times: '', lead: 1,
      minutes: 5, sound: 'chime', notify: false, discord: false, on: true,
    }, over);
  }

  function normTimer(t) {
    const d = newTimer();
    const o = Object.assign({}, d, t && typeof t === 'object' ? t : {});
    o.id = typeof o.id === 'string' && o.id ? o.id : d.id;
    o.name = String(o.name).slice(0, 24);
    o.mode = o.mode === 'clock' ? 'clock' : 'down';
    o.every = clamp(Math.floor(+o.every || 0), 0, 720);
    o.times = String(o.times).slice(0, 200);
    o.lead = clamp(Math.round(+o.lead || 0), 0, 60);
    o.minutes = clamp(+o.minutes || 5, 0.1, 1440);
    o.sound = SOUNDS_LABEL[o.sound] ? o.sound : 'chime';
    o.notify = !!o.notify;
    o.discord = !!o.discord;
    o.on = o.on !== false;
    return o;
  }

  const DEF_SETTINGS = { volume: 0.7, webhook: '', theme: 'dark' };

  function defaults() {
    return {
      settings: Object.assign({}, DEF_SETTINGS),
      timers: [
        newTimer({ name: 'Mỗi 30 phút', mode: 'clock', every: 30, lead: 1, sound: 'chime' }),
        newTimer({ name: 'Tập trung', mode: 'down', minutes: 25, sound: 'bell', notify: true }),
      ],
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const o = JSON.parse(raw);
        const s = Object.assign({}, DEF_SETTINGS, o.settings);
        s.volume = clamp(Number.isFinite(+s.volume) ? +s.volume : 0.7, 0, 1);
        s.webhook = String(s.webhook || '');
        s.theme = s.theme === 'light' ? 'light' : 'dark';
        return { settings: s, timers: Array.isArray(o.timers) ? o.timers.map(normTimer) : defaults().timers };
      }
    } catch (e) { /* dùng mặc định */ }
    return defaults();
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* bỏ qua */ }
  }

  const state = load();
  const rt = new Map();               // trạng thái chạy của từng timer
  const rowEls = new Map();
  const ui = { settings: false, open: new Set() };
  const byId = id => state.timers.find(t => t.id === id);

  function runtime(t) {
    let r = rt.get(t.id);
    if (!r) {
      r = L.newRuntime();
      rt.set(t.id, r);
      L.arm(t, r, Date.now());
    }
    return r;
  }
  function rearm(t) { L.arm(t, runtime(t), Date.now()); }

  /* ---------------- âm thanh ---------------- */

  let actx = null;
  function audio() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, at, dur, vol, type) {
    const c = audio();
    const o = c.createOscillator();
    const g = c.createGain();
    const t0 = c.currentTime + at;
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  const SOUNDS = {
    chime: v => { tone(880, 0, 0.6, v * 0.5); tone(1318.5, 0.2, 1.1, v * 0.5); },
    bell: v => { [[523.25, 1], [1046.5, 0.5], [1568, 0.25], [2093, 0.12]].forEach(p => tone(p[0], 0, 2.4, v * 0.45 * p[1])); },
    beep: v => { for (let i = 0; i < 3; i++) tone(1000, i * 0.28, 0.16, v * 0.2, 'square'); },
    soft: v => { tone(660, 0, 0.8, v * 0.45, 'triangle'); tone(880, 0.25, 0.8, v * 0.45, 'triangle'); tone(1100, 0.5, 1.2, v * 0.4, 'triangle'); },
  };
  function playSound(name) {
    const f = SOUNDS[name];
    if (!f) return;
    try { f(state.settings.volume); } catch (e) { /* thiết bị âm thanh lỗi */ }
  }

  /* ---------------- báo ---------------- */

  const canNotify = () => 'Notification' in window;
  function notify(title, body, silent) {
    if (!canNotify() || Notification.permission !== 'granted') return;
    try { new Notification(title, { body, silent }); } catch (e) { /* trình duyệt không cho */ }
  }
  async function askNotify() {
    let p = 'unsupported';
    if (canNotify()) {
      try { p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission; }
      catch (e) { p = 'denied'; }
    }
    if (p !== 'granted') say('Trình duyệt ở trang này không cho hiện thông báo. Âm thanh vẫn báo.');
  }
  function say(text) {
    const el = appEl.querySelector('#msg');
    el.textContent = text;
    el.hidden = !text;
    clearTimeout(say.timer);
    say.timer = setTimeout(() => { el.hidden = true; }, 7000);
  }

  async function discord(url, content) {
    try {
      const u = new URL(String(url));
      const valid = u.protocol === 'https:' &&
        /(^|\.)(discord|discordapp)\.com$/.test(u.hostname) &&
        u.pathname.startsWith('/api/webhooks/');
      if (!valid) return { ok: false, error: 'Link webhook không đúng dạng Discord' };
      const res = await fetch(u.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'Mini Timer', content: String(content).slice(0, 1900), allowed_mentions: { parse: [] } }),
      });
      return { ok: res.ok, error: res.ok ? '' : 'Discord trả về mã ' + res.status };
    } catch (e) {
      return { ok: false, error: 'Không gửi được (lỗi mạng hoặc trang đang host chặn kết nối)' };
    }
  }

  function fire(t, ev) {
    const title = t.name || 'Mini Timer';
    const hasSound = t.sound && t.sound !== 'off';
    if (hasSound) playSound(t.sound);
    if (t.notify) notify(title, ev.text, hasSound);
    say(title + ': ' + ev.text);
    if (t.discord && state.settings.webhook) {
      discord(state.settings.webhook, '⏰ **' + title + '** — ' + ev.text).then(res => {
        if (!res.ok) say(res.error);
      });
    }
    const el = rowEls.get(t.id);
    if (el) {
      el.classList.remove('ping');
      void el.offsetWidth;
      el.classList.add('ping');
    }
  }

  function tick() {
    const now = Date.now();
    for (const t of state.timers) {
      const ev = L.evaluate(t, runtime(t), now);
      if (ev) fire(t, ev);
    }
    paintRows(now);
  }

  /* ---------------- danh sách (chế độ thu gọn) ---------------- */

  function renderList() {
    listEl.textContent = '';
    rowEls.clear();
    if (!state.timers.length) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = 'Bấm + để thêm đồng hồ';
      listEl.appendChild(e);
      return;
    }
    for (const t of state.timers) {
      const id = t.id;
      const el = document.createElement('div');
      el.className = 'row';
      el.innerHTML = '<span class="dot"></span><span class="name"></span><span class="time"></span><i class="bar"></i>';
      el.addEventListener('click', () => onRowClick(id));
      el.addEventListener('contextmenu', e => { e.preventDefault(); onRowContext(id); });
      el.addEventListener('wheel', e => onRowWheel(e, id), { passive: false });
      listEl.appendChild(el);
      rowEls.set(id, el);
    }
    paintRows(Date.now());
  }

  function setText(el, s) { if (el.textContent !== s) el.textContent = s; }

  function paintRows(now) {
    for (const t of state.timers) {
      const el = rowEls.get(t.id);
      const r = rt.get(t.id);
      if (!el || !r) continue;
      const nameEl = el.children[1];
      const timeEl = el.children[2];
      const barEl = el.children[3];
      let text;
      let cls = 'row ' + t.mode;
      let tip;
      let pct = 0;
      if (t.mode === 'clock') {
        const tg = L.nextMark(t, now);
        if (!t.on || !tg) {
          text = '--:--';
          cls += ' off';
          tip = !tg ? 'Chưa có mốc giờ nào' : 'Đang tắt. Bấm để bật lại';
        } else {
          const left = tg - now;
          text = L.fmtRemain(left);
          if (left <= L.leadMs(t)) cls += ' soon';
          tip = 'Mốc kế ' + L.fmtClock(tg) + '. Bấm để tắt/bật';
        }
      } else if (r.status === 'run') {
        const left = r.endsAt - now;
        text = L.fmtRemain(left);
        cls += ' run';
        pct = clamp(left / r.total, 0, 1);
        tip = 'Bấm để đếm lại từ đầu. Chuột phải để dừng';
      } else if (r.status === 'done') {
        text = 'XONG';
        cls += ' done';
        tip = 'Bấm để đếm lại. Chuột phải để xóa báo';
      } else {
        text = L.fmtRemain(t.minutes * L.MIN);
        cls += ' idle';
        tip = 'Bấm để bắt đầu. Lăn chuột để đổi số phút';
      }
      if (el.classList.contains('ping')) cls += ' ping';
      if (el.className !== cls) el.className = cls;
      setText(nameEl, t.name || (t.mode === 'clock' ? 'Mốc giờ' : 'Đếm ngược'));
      setText(timeEl, text);
      const sx = 'scaleX(' + pct.toFixed(3) + ')';
      if (barEl.style.transform !== sx) barEl.style.transform = sx;
      if (el.title !== tip) el.title = tip;
    }
  }

  function onRowClick(id) {
    const t = byId(id);
    if (!t) return;
    const r = runtime(t);
    if (t.mode === 'down') {
      L.start(t, r, Date.now());
      audio(); // mở khóa âm thanh sớm
    } else {
      t.on = !t.on;
      if (t.on) rearm(t);
      save();
    }
    paintRows(Date.now());
  }

  function onRowContext(id) {
    const t = byId(id);
    if (!t) return;
    const r = runtime(t);
    if (t.mode === 'down' && r.status !== 'idle') {
      r.status = 'idle';
      paintRows(Date.now());
      return;
    }
    ui.open.add(id);
    toggleSettings(true);
  }

  function onRowWheel(e, id) {
    const t = byId(id);
    if (!t || t.mode !== 'down' || runtime(t).status === 'run') return;
    e.preventDefault();
    t.minutes = clamp(Math.round((+t.minutes + (e.deltaY < 0 ? 1 : -1)) * 10) / 10, 1, 1440);
    const inp = panelEl.querySelector('[data-id="' + id + '"] [data-k="minutes"]');
    if (inp) inp.value = t.minutes;
    save();
    paintRows(Date.now());
  }

  /* ---------------- bảng cài đặt ---------------- */

  function previewText(t) {
    const m = L.nextMark(t, Date.now());
    if (!m) return 'Chưa có mốc nào. Nhập số phút lặp hoặc giờ riêng.';
    const lead = Math.round(L.leadMs(t) / L.MIN);
    return lead > 0
      ? 'Mốc kế <b>' + L.fmtClock(m) + '</b>, báo lúc <b>' + L.fmtClock(m - lead * L.MIN) + '</b>'
      : 'Mốc kế <b>' + L.fmtClock(m) + '</b>';
  }

  function cardHTML(t) {
    const clock = t.mode === 'clock';
    const sounds = Object.keys(SOUNDS_LABEL).map(k =>
      '<option value="' + k + '"' + (t.sound === k ? ' selected' : '') + '>' + SOUNDS_LABEL[k] + '</option>').join('');
    const modeFields = clock
      ? '<label class="f">Lặp mỗi (phút)<input type="number" data-k="every" min="0" max="720" step="1" value="' + t.every + '"></label>' +
        '<label class="f">Giờ riêng<input type="text" data-k="times" placeholder="vd 12:00, 18:30" value="' + esc(t.times) + '"></label>' +
        '<label class="f">Báo trước (phút)<input type="number" data-k="lead" min="0" max="60" step="1" value="' + t.lead + '"></label>' +
        '<p class="hint">30 phút nghĩa là báo ở :00 và :30 mỗi giờ. Đặt 0 để chỉ dùng giờ riêng.</p>' +
        '<p class="hint" data-preview>' + previewText(t) + '</p>'
      : '<label class="f">Đếm ngược (phút)<input type="number" data-k="minutes" min="0.1" max="1440" step="0.5" value="' + t.minutes + '"></label>' +
        '<p class="hint">Bấm vào đồng hồ để bắt đầu hoặc đếm lại từ đầu. Chuột phải để dừng.</p>';
    return '<details class="card" data-id="' + t.id + '"' + (ui.open.has(t.id) ? ' open' : '') + '>' +
      '<summary><span class="sname">' + esc(t.name || 'Chưa đặt tên') + '</span><span class="smode">' + (clock ? 'Mốc giờ' : 'Đếm ngược') + '</span></summary>' +
      '<div class="fields">' +
      '<label class="f">Tên<input type="text" data-k="name" maxlength="24" value="' + esc(t.name) + '"></label>' +
      '<div class="seg"><button type="button" data-act="mode" data-v="clock" class="' + (clock ? 'on' : '') + '">Mốc giờ</button>' +
      '<button type="button" data-act="mode" data-v="down" class="' + (clock ? '' : 'on') + '">Đếm ngược</button></div>' +
      modeFields +
      '<div class="outs">' +
      '<div class="snd">Âm thanh<select data-k="sound">' + sounds + '</select><button type="button" class="btn" data-act="test">Thử</button></div>' +
      '<label class="chk"><input type="checkbox" data-k="notify"' + (t.notify ? ' checked' : '') + '>Hiện thông báo</label>' +
      '<label class="chk"><input type="checkbox" data-k="discord"' + (t.discord ? ' checked' : '') + '>Gửi lên Discord</label>' +
      '</div>' +
      '<button type="button" class="btn danger" data-act="del">Xóa đồng hồ này</button>' +
      '</div></details>';
  }

  function globalHTML() {
    const s = state.settings;
    const pct = v => Math.round(v * 100);
    return '<div class="sec">' +
      '<div class="stitle">Chung</div>' +
      '<label class="rng">Âm lượng<input type="range" min="0" max="100" data-g="volume" value="' + pct(s.volume) + '"><output>' + pct(s.volume) + '%</output></label>' +
      '<label class="f">Giao diện<select data-g="theme"><option value="dark"' + (s.theme === 'dark' ? ' selected' : '') + '>Tối</option><option value="light"' + (s.theme === 'light' ? ' selected' : '') + '>Sáng</option></select></label>' +
      '</div>' +
      '<div class="sec">' +
      '<div class="stitle">Discord webhook</div>' +
      '<div class="hook"><input type="password" data-g="webhook" autocomplete="off" placeholder="https://discord.com/api/webhooks/..." value="' + esc(s.webhook) + '">' +
      '<button type="button" class="btn" data-act="test-discord">Thử</button></div>' +
      '<p class="hint" id="hookStatus">Dán link webhook rồi bật “Gửi lên Discord” ở từng đồng hồ.</p>' +
      '</div>';
  }

  function renderPanel() {
    panelEl.innerHTML = state.timers.map(cardHTML).join('') + globalHTML();
  }

  function toggleSettings(force) {
    ui.settings = typeof force === 'boolean' ? force : !ui.settings;
    document.documentElement.classList.toggle('expanded', ui.settings);
    panelEl.hidden = !ui.settings;
    if (ui.settings) renderPanel();
    if (pip) {
      pip.document.documentElement.classList.toggle('expanded', ui.settings);
      try { pip.resizeTo(ui.settings ? 360 : 240, ui.settings ? 560 : pipHeight() + 40); } catch (e) { /* kéo tay */ }
    }
  }

  function setField(el) {
    const card = el.closest('[data-id]');
    const t = card && byId(card.dataset.id);
    const k = el.dataset.k;
    if (!t) return;
    let v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.type === 'number') {
      v = parseFloat(el.value);
      if (!Number.isFinite(v)) return;
      v = clamp(v, +el.min, +el.max);
      if (k === 'every' || k === 'lead') v = Math.floor(v);
    } else v = el.value;
    t[k] = v;
    if (k === 'notify' && v) askNotify();
    if (k === 'every' || k === 'times' || k === 'lead') {
      rearm(t);
      const p = card.querySelector('[data-preview]');
      if (p) p.innerHTML = previewText(t);
    }
    if (k === 'name') {
      const s = card.querySelector('.sname');
      if (s) s.textContent = v || 'Chưa đặt tên';
    }
    save();
    paintRows(Date.now());
  }

  function setGlobal(el) {
    const k = el.dataset.g;
    const s = state.settings;
    if (k === 'volume') s.volume = clamp(+el.value / 100, 0, 1);
    else if (k === 'webhook') s.webhook = el.value.trim();
    else if (k === 'theme') s.theme = el.value === 'light' ? 'light' : 'dark';
    const out = el.nextElementSibling;
    if (out && out.tagName === 'OUTPUT') out.textContent = Math.round(+el.value) + '%';
    save();
    applySettings();
  }

  panelEl.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.k) setField(el);
    else if (el.dataset.g) setGlobal(el);
  });

  // Chuẩn hóa ô số khi rời ô (người dùng có thể đang gõ dở "0.")
  panelEl.addEventListener('change', e => {
    const el = e.target;
    if (el.type !== 'number' || !el.dataset.k) return;
    const t = byId(el.closest('[data-id]').dataset.id);
    if (t) el.value = t[el.dataset.k];
  });

  panelEl.addEventListener('toggle', e => {
    const d = e.target;
    if (!d.dataset || !d.dataset.id) return;
    if (d.open) ui.open.add(d.dataset.id); else ui.open.delete(d.dataset.id);
  }, true);

  panelEl.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const card = b.closest('[data-id]');
    const t = card && byId(card.dataset.id);
    if (act === 'mode' && t) {
      t.mode = b.dataset.v;
      if (t.mode === 'clock') rearm(t);
      save();
      renderPanel();
      renderList();
    } else if (act === 'del' && t) {
      state.timers = state.timers.filter(x => x !== t);
      rt.delete(t.id);
      ui.open.delete(t.id);
      save();
      renderPanel();
      renderList();
    } else if (act === 'test' && t) {
      if (t.sound !== 'off') playSound(t.sound);
      if (t.notify) askNotify().then(() => notify(t.name || 'Mini Timer', 'Thông báo thử', t.sound !== 'off'));
    } else if (act === 'test-discord') {
      const out = panelEl.querySelector('#hookStatus');
      if (!state.settings.webhook) { out.textContent = 'Chưa dán link webhook.'; return; }
      out.textContent = 'Đang gửi...';
      const res = await discord(state.settings.webhook, '✅ Mini Timer đã kết nối Discord');
      out.textContent = res.ok ? 'Đã gửi. Kiểm tra kênh Discord của bạn.' : (res.error || 'Gửi lỗi');
    }
  });

  /* ---------------- thanh nút + khởi động ---------------- */

  $('#btnAdd').addEventListener('click', () => {
    const t = newTimer({ name: 'Đồng hồ ' + (state.timers.length + 1) });
    state.timers.push(t);
    ui.open.add(t.id);
    save();
    renderList();
    toggleSettings(true);
    renderPanel();
  });
  $('#btnSet').addEventListener('click', () => toggleSettings());
  const onKey = e => { if (e.key === 'Escape' && ui.settings) toggleSettings(false); };
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', () => { try { audio(); } catch (e) { /* không có âm thanh */ } });

  const pipBtn = $('#btnPip');
  const homeEl = $('#home');
  const pipHeight = () => 26 + Math.max(1, state.timers.length) * 25;

  async function togglePip() {
    if (pip) { pip.close(); return; }
    if (!('documentPictureInPicture' in window)) {
      say('Trình duyệt này chưa có panel nổi. Dùng Chrome, Edge hoặc Firefox 151+ trên máy tính.');
      return;
    }
    try {
      const w = await window.documentPictureInPicture.requestWindow({
        width: ui.settings ? 360 : 240, height: ui.settings ? 560 : pipHeight(),
      });
      pip = w;
    } catch (e) {
      say('Trang đang host không cho mở panel nổi. Hãy mở bản đặt trên host riêng.');
      return;
    }
    const css = pip.document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('style.css', location.href).href;
    pip.document.head.appendChild(css);
    pip.document.title = 'Mini Timer';
    pip.document.documentElement.className = 'pip' + (ui.settings ? ' expanded' : '');
    pip.document.body.appendChild(appEl);
    pip.document.addEventListener('keydown', onKey);
    pip.document.addEventListener('pointerdown', () => { try { audio(); } catch (e) { /* bỏ qua */ } });
    pip.addEventListener('pagehide', () => { homeEl.appendChild(appEl); pip = null; paintPip(); });
    applySettings();
    paintPip();
  }
  function paintPip() {
    pipBtn.classList.toggle('on', !!pip);
    document.documentElement.classList.toggle('floating', !!pip);
  }
  pipBtn.addEventListener('click', togglePip);

  function applySettings() {
    for (const d of docs()) d.documentElement.dataset.theme = state.settings.theme;
  }

  applySettings();
  renderList();
  tick();
  // Nhịp chạy trong Web Worker để trình duyệt không làm chậm khi tab bị ẩn
  try {
    const worker = new Worker('tick.js');
    worker.onmessage = tick;
    worker.onerror = () => setInterval(tick, 250);
  } catch (e) { setInterval(tick, 250); }
  window.addEventListener('beforeunload', save);
})();
