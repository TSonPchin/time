/* Logic thuần của Mini Timer: tính mốc giờ, báo trước, đếm ngược.
   Dùng được cả trong trình duyệt (window.TimerLogic) lẫn Node (để test). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TimerLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN = 60000;
  const GRACE = 60000; // cửa sổ cho phép báo trễ tối đa 60s (vd máy vừa thức dậy)

  const pad = n => String(n).padStart(2, '0');

  /** "12:00, 18h30 7h" -> [phút trong ngày] đã sắp xếp, bỏ mốc sai. */
  function parseTimes(text) {
    const seen = new Set();
    String(text || '').split(/[\s,;]+/).forEach(tok => {
      const m = tok.match(/^(\d{1,2})[:hH](\d{1,2})?$/);
      if (!m) return;
      const h = +m[1];
      const mi = m[2] === undefined ? 0 : +m[2];
      if (h > 23 || mi > 59) return;
      seen.add(h * 60 + mi);
    });
    return [...seen].sort((a, b) => a - b);
  }

  /** Các mốc trong một ngày (phút từ 0h): bội số của `every` + giờ riêng. */
  function dayMarks(cfg) {
    const set = new Set();
    const n = Math.floor(+cfg.every || 0);
    if (n > 0) for (let m = 0; m < 1440; m += n) set.add(m);
    parseTimes(cfg.times).forEach(m => set.add(m));
    return [...set].sort((a, b) => a - b);
  }

  /** Mốc đầu tiên có thời điểm > nowMs (timestamp), hoặc null nếu không có mốc. */
  function nextMark(cfg, nowMs) {
    const marks = dayMarks(cfg);
    if (!marks.length) return null;
    const d = new Date(nowMs);
    for (let add = 0; add < 3; add++) {
      for (const m of marks) {
        const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + add,
          Math.floor(m / 60), m % 60, 0, 0).getTime();
        if (t > nowMs) return t;
      }
    }
    return null;
  }

  function leadMs(cfg) {
    return Math.max(0, Math.min(60, +cfg.lead || 0)) * MIN;
  }

  /** Mốc có cửa sổ báo [m - lead, m - lead + GRACE) chứa hoặc sắp tới `now`. */
  function alertCandidate(cfg, now) {
    return nextMark(cfg, now + leadMs(cfg) - GRACE);
  }

  function newRuntime() {
    return { firedFor: 0, status: 'idle', endsAt: 0, total: 0 };
  }

  /** Gọi khi tạo/đổi cấu hình: không báo bù cho mốc đã nằm trong cửa sổ báo. */
  function arm(cfg, st, now) {
    st.firedFor = 0;
    if (cfg.mode !== 'clock') return;
    const m = alertCandidate(cfg, now);
    if (m && m - leadMs(cfg) <= now) st.firedFor = m;
  }

  function fmtClock(ts) {
    const d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtRemain(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? h + ':' + pad(m) + ':' + pad(sec) : pad(m) + ':' + pad(sec);
  }

  function fmtDur(ms) {
    return +(ms / MIN).toFixed(2) + ' phút';
  }

  function start(cfg, st, now) {
    const total = Math.max(0.05, +cfg.minutes || 0) * MIN;
    st.status = 'run';
    st.total = total;
    st.endsAt = now + total;
  }

  /** Trả về sự kiện cần báo ({type,text}) hoặc null. Có thay đổi `st`. */
  function evaluate(cfg, st, now) {
    if (cfg.mode === 'clock') {
      if (cfg.on === false) return null;
      const m = alertCandidate(cfg, now);
      const lead = leadMs(cfg);
      if (m && st.firedFor !== m && m - lead <= now) {
        st.firedFor = m;
        const mins = Math.round(lead / MIN);
        return mins > 0
          ? { type: 'warn', target: m, text: 'Còn ' + mins + ' phút nữa tới ' + fmtClock(m) }
          : { type: 'mark', target: m, text: 'Đã tới ' + fmtClock(m) };
      }
      return null;
    }
    if (st.status === 'run' && now >= st.endsAt) {
      st.status = 'done';
      return { type: 'done', text: 'Hết giờ (' + fmtDur(st.total) + ')' };
    }
    return null;
  }

  return {
    MIN, parseTimes, dayMarks, nextMark, leadMs, newRuntime, arm, evaluate,
    start, fmtClock, fmtRemain, fmtDur,
  };
});
