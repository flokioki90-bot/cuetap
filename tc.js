// CueTap — timecode engine (SMPTE, incl. drop-frame). Works in browser and node.
(function (root) {
  const RATES = {
    '23.976': { id: '23.976', num: 24000, den: 1001, base: 24, df: false },
    '24':     { id: '24',     num: 24,    den: 1,    base: 24, df: false },
    '25':     { id: '25',     num: 25,    den: 1,    base: 25, df: false },
    '29.97':  { id: '29.97',  num: 30000, den: 1001, base: 30, df: false },
    '29.97DF':{ id: '29.97DF',num: 30000, den: 1001, base: 30, df: true },
    '30':     { id: '30',     num: 30,    den: 1,    base: 30, df: false },
    '50':     { id: '50',     num: 50,    den: 1,    base: 50, df: false },
    '59.94':  { id: '59.94',  num: 60000, den: 1001, base: 60, df: false },
    '59.94DF':{ id: '59.94DF',num: 60000, den: 1001, base: 60, df: true },
    '60':     { id: '60',     num: 60,    den: 1,    base: 60, df: false },
  };
  const rate = (id) => RATES[id] || RATES['25'];
  const pad = (n) => String(n).padStart(2, '0');

  function framesPerDay(r) {
    if (!r.df) return r.base * 86400;
    const drop = r.base === 30 ? 2 : 4;
    return r.base * 86400 - drop * (24 * 60 - 24 * 6);
  }

  function framesToTC(frames, id) {
    const r = rate(id);
    let f = ((Math.round(frames) % framesPerDay(r)) + framesPerDay(r)) % framesPerDay(r);
    if (r.df) {
      const drop = r.base === 30 ? 2 : 4;
      const fpm = r.base * 60 - drop;          // frames per "dropped" minute
      const fp10 = fpm * 10 + drop;            // frames per 10 minutes
      const d = Math.floor(f / fp10), m = f % fp10;
      f += 9 * drop * d + (m > drop ? drop * Math.floor((m - drop) / fpm) : 0);
    }
    const fr = f % r.base, s = Math.floor(f / r.base) % 60;
    const mi = Math.floor(f / (r.base * 60)) % 60, h = Math.floor(f / (r.base * 3600));
    return `${pad(h)}:${pad(mi)}:${pad(s)}${r.df ? ';' : ':'}${pad(fr)}`;
  }

  function tcToFrames(tc, id) {
    const r = rate(id);
    const p = String(tc).trim().split(/[:;.]/).map((x) => parseInt(x, 10));
    if (p.length !== 4 || p.some((x) => isNaN(x))) return null;
    const [h, m, s, fr] = p;
    if (m > 59 || s > 59 || fr >= r.base || h > 23) return null;
    let f = ((h * 3600 + m * 60 + s) * r.base) + fr;
    if (r.df) {
      const drop = r.base === 30 ? 2 : 4;
      const tm = h * 60 + m;
      f -= drop * (tm - Math.floor(tm / 10));
    }
    return f;
  }

  // real elapsed milliseconds -> frame count at true rate
  const msToFrames = (ms, id) => { const r = rate(id); return Math.floor((ms / 1000) * r.num / r.den + 1e-9); };
  const framesToSeconds = (f, id) => { const r = rate(id); return f * r.den / r.num; };

  // Current TC frames for a session clock.
  // clock = { mode:'tod'|'jam'|'recrun', anchorTC, anchorWall, running }
  function nowFrames(clock, id, now = Date.now()) {
    const r = rate(id);
    if (clock.mode === 'tod') {
      const d = new Date(now); const mid = new Date(d); mid.setHours(0, 0, 0, 0);
      const ms = now - mid.getTime();
      // Time-of-day: label matches wall clock (seconds * nominal base) + frame part
      const secs = Math.floor(ms / 1000);
      let f = secs * r.base + Math.floor((ms % 1000) / 1000 * r.base);
      if (r.df) return tcToFrames(labelFromNominal(f, r), id) ?? 0; // nominal label -> real DF count
      return f % framesPerDay(r);
    }
    if (clock.mode === 'recrun' && !clock.running) return clock.anchorTC;
    return (clock.anchorTC + msToFrames(now - clock.anchorWall, id)) % framesPerDay(r);
  }
  function labelFromNominal(f, r) {
    const fr = f % r.base, s = Math.floor(f / r.base) % 60;
    const m = Math.floor(f / (r.base * 60)) % 60, h = Math.floor(f / (r.base * 3600)) % 24;
    // dropped labels (;00 ;01 at non-10th minutes) are snapped forward
    const drop = r.base === 30 ? 2 : 4;
    const ffr = (s === 0 && m % 10 !== 0 && fr < drop) ? drop : fr;
    return `${pad(h)}:${pad(m)}:${pad(s)};${pad(ffr)}`;
  }

  // Rational time string for FCPXML
  const fcpTime = (frames, id) => { const r = rate(id); return frames === 0 ? '0s' : `${frames * r.den}/${r.num}s`; };
  const frameDuration = (id) => { const r = rate(id); return `${r.den}/${r.num}s`; };

  const api = { RATES, rate, framesToTC, tcToFrames, msToFrames, framesToSeconds, nowFrames, framesPerDay, fcpTime, frameDuration };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TC = api;
})(typeof window !== 'undefined' ? window : globalThis);
