// CueTap — timecode scanner: reads the running TC from the camera's display via the iPhone camera (OCR)
// and estimates the clock offset with sub-frame precision.
(function (root) {
  const T = root.TC || (typeof require !== 'undefined' ? require('./tc.js') : null);
  const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const MIN_SAMPLES = 10, MIN_SPAN_MS = 2000, MAX_SAMPLES = 60, MIN_GAP_MS = 110;

  /**
   * Each sample {F, t}: label F (real frame count) was visible in a frame captured at wall time t (ms).
   * The true TC position is in [F, F+1) frames, so the offset o (TC_ms = t + o) lies in [F*fd - t, (F+1)*fd - t).
   * Intersecting the intervals of many samples (taken at different frame phases) narrows o below one frame.
   */
  function estimate(samples, id) {
    const r = T.rate(id), fd = 1000 * r.den / r.num;
    if (!samples.length) return { ready: false, n: 0 };
    const iv = samples.map((s) => { const lo = s.F * fd - s.t; return { lo, hi: lo + fd, mid: lo + fd / 2, t: s.t }; });
    // Max-overlap sweep: find the offset range covered by the most intervals. Robust to misreads,
    // including ±1-frame ones (motion-blurred frame digit) that a median filter would let through.
    const ev = [];
    iv.forEach((x) => { ev.push([x.lo, 1]); ev.push([x.hi, -1]); });
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // close before open at equal positions (half-open intervals)
    let c = 0, best = 0, L = 0, H = 0;
    for (let i = 0; i < ev.length; i++) {
      c += ev[i][1];
      if (ev[i][1] === 1 && c > best && i + 1 < ev.length) { best = c; L = ev[i][0]; H = ev[i + 1][0]; }
    }
    const inl = iv.filter((x) => x.lo <= L && x.hi >= H);
    const span = inl.length ? Math.max(...inl.map((x) => x.t)) - Math.min(...inl.map((x) => x.t)) : 0;
    const o = (L + H) / 2, width = (H - L) / fd;
    return { ready: inl.length >= MIN_SAMPLES && span >= MIN_SPAN_MS && inl.length >= 0.6 * samples.length, n: inl.length, total: samples.length, outliers: samples.length - inl.length, o, fd, precision: width / 2, span };
  }

  // Anchor exactly on a frame boundary (no rounding loss): anchorWall is when frame anchorTC started.
  function anchorFromOffset(o, id, now = Date.now()) {
    const r = T.rate(id), fd = 1000 * r.den / r.num, day = T.framesPerDay(r);
    const F = Math.floor((now + o) / fd);
    return { anchorTC: ((F % day) + day) % day, anchorWall: F * fd - o };
  }
  // offset currently implied by a session clock (to show camera-vs-app drift)
  function clockOffset(clock, id) {
    const r = T.rate(id), fd = 1000 * r.den / r.num;
    return clock.anchorTC * fd - clock.anchorWall;
  }

  function parseTC(text, id) {
    const d = String(text).replace(/[oO]/g, '0').replace(/[lI|]/g, '1').replace(/\D/g, '');
    if (d.length !== 8) return null;
    const tc = `${d.slice(0, 2)}:${d.slice(2, 4)}:${d.slice(4, 6)}:${d.slice(6, 8)}`;
    const F = T.tcToFrames(tc, id);
    return F == null ? null : { F, tc };
  }

  // ---------- image preprocessing ----------
  function preprocess(src, sx, sy, sw, sh, out) {
    const targetH = 90, k = Math.min(targetH / sh, 900 / sw);
    const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k)), pad = 16;
    out.width = w + pad * 2; out.height = h + pad * 2;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, sx, sy, sw, sh, pad, pad, w, h);
    const img = ctx.getImageData(pad, pad, w, h), px = img.data, n = w * h;
    const g = new Uint8Array(n), hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) { const v = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000 | 0; g[i] = v; hist[v]++; }
    // Otsu threshold
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 128;
    for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; th = i; } }
    let bright = 0; for (let i = 0; i < n; i++) if (g[i] > th) bright++;
    const lightText = bright < n / 2; // text is the minority: if bright is minority, text is light on dark
    for (let i = 0; i < n; i++) { const on = lightText ? g[i] > th : g[i] <= th; const v = on ? 0 : 255; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; }
    ctx.putImageData(img, pad, pad);
  }

  // ---------- OCR engine (lazy, kept warm) ----------
  let workerP = null;
  function loadScript(src) { return new Promise((res, rej) => { if (root.Tesseract) return res(); const s = document.createElement('script'); s.src = src; s.crossOrigin = 'anonymous'; s.onload = res; s.onerror = () => rej(new Error('Impossibile caricare il motore OCR (serve internet la prima volta)')); document.head.appendChild(s); }); }
  function getWorker() {
    if (!workerP) workerP = (async () => {
      await loadScript(TESS);
      const w = await root.Tesseract.createWorker('eng', 1, {});
      await w.setParameters({ tessedit_char_whitelist: '0123456789:;.', tessedit_pageseg_mode: '7' });
      return w;
    })().catch((e) => { workerP = null; throw e; });
    return workerP;
  }

  // ---------- UI ----------
  function open({ session, settings, save, onApply, toast, beep }) {
    const fps = session.fps;
    const ov = document.createElement('div');
    ov.className = 'scan';
    ov.innerHTML = `
      <video playsinline muted autoplay></video>
      <div class="scan-top"><button class="iconbtn" data-x="close" aria-label="Chiudi">✕</button><div style="flex:1;text-align:center;font-weight:700">Scansiona timecode</div><span style="width:38px"></span></div>
      <div class="scan-guide"><span>Inquadra qui il timecode della camera</span></div>
      <div class="scan-panel">
        <div class="row"><div style="flex:1"><div class="tiny muted">LETTURA</div><div class="mono" id="sc-read" style="font-size:26px;font-weight:600">--:--:--:--</div></div>
          <div style="text-align:right"><div class="tiny muted">PRECISIONE</div><div class="mono" id="sc-prec" style="font-size:18px">—</div></div></div>
        <div class="scan-prog"><i id="sc-bar"></i></div>
        <div class="small muted" id="sc-status">Avvio fotocamera…</div>
        <div class="small" id="sc-diff" style="margin-top:4px"></div>
        <div class="row" style="margin-top:10px;gap:8px">
          <span class="small muted" style="flex:1">Compensazione latenza</span>
          <button class="btn sm" data-x="c-">−</button><span class="mono" id="sc-comp" style="min-width:56px;text-align:center"></span><button class="btn sm" data-x="c+">+</button>
        </div>
        <button class="btn primary" data-x="apply" disabled style="margin-top:12px;height:54px">Applica sincronizzazione</button>
        <div class="tiny muted" id="sc-dbg" style="margin-top:8px"></div>
      </div>`;
    document.body.appendChild(ov);
    const $ = (s) => ov.querySelector(s);
    const video = $('video'), guide = $('.scan-guide'), canvas = document.createElement('canvas');
    let stream = null, alive = true, busy = false, samples = [], est = null, tsField = '', ocrMs = 0, lastRead = '', lastGrab = 0;
    const comp = () => settings.scanComp || 0;
    const showComp = () => ($('#sc-comp').textContent = (comp() >= 0 ? '+' : '') + comp().toFixed(1) + ' f');
    showComp();

    function close() {
      alive = false; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null;
      document.removeEventListener('visibilitychange', onVis); ov.remove();
    }
    function onVis() { if (document.visibilityState === 'hidden') close(); }
    document.addEventListener('visibilitychange', onVis);

    ov.addEventListener('click', (e) => {
      const x = e.target.closest('[data-x]'); if (!x) return;
      const k = x.dataset.x;
      if (k === 'close') close();
      if (k === 'c-' || k === 'c+') { settings.scanComp = Math.round((comp() + (k === 'c+' ? 0.5 : -0.5)) * 10) / 10; save(); showComp(); update(); }
      if (k === 'apply' && est && est.ready) {
        const a = anchorFromOffset(est.o + comp() * est.fd, fps);
        onApply(a, est); close();
      }
    });

    function roi() {
      const vr = video.getBoundingClientRect(), gr = guide.getBoundingClientRect();
      const vw = video.videoWidth, vh = video.videoHeight;
      const s = Math.max(vr.width / vw, vr.height / vh); // object-fit: cover
      const ox = (vr.width - vw * s) / 2, oy = (vr.height - vh * s) / 2;
      const sx = (gr.left - vr.left - ox) / s, sy = (gr.top - vr.top - oy) / s;
      return { sx: Math.max(0, sx), sy: Math.max(0, sy), sw: Math.min(vw, gr.width / s), sh: Math.min(vh, gr.height / s) };
    }

    function frameWall(meta) {
      if (meta && meta.captureTime) { tsField = 'captureTime'; return performance.timeOrigin + meta.captureTime; }
      if (meta && meta.presentationTime) { tsField = 'presentationTime'; return performance.timeOrigin + meta.presentationTime; }
      tsField = 'now'; return Date.now();
    }

    async function grab(meta) {
      if (!alive || busy || !video.videoWidth) return;
      const t = frameWall(meta);
      if (t - lastGrab < MIN_GAP_MS) return; // spread samples over time/phase
      busy = true; lastGrab = t;
      const r = roi(); preprocess(video, r.sx, r.sy, r.sw, r.sh, canvas);
      try {
        const w = await getWorker();
        const t0 = performance.now(); const res = await w.recognize(canvas); ocrMs = performance.now() - t0;
        const p = parseTC(res.data.text, fps);
        if (p) { lastRead = p.tc; samples.push({ F: p.F, t }); if (samples.length > MAX_SAMPLES) samples.shift(); }
        else lastRead = '';
        update(res.data.text);
      } catch (e) { $('#sc-status').textContent = '⚠️ ' + e.message; }
      busy = false;
    }

    function update(raw) {
      if (!alive) return;
      est = estimate(samples, fps);
      $('#sc-read').textContent = lastRead || '--:--:--:--';
      $('#sc-bar').style.width = Math.min(100, (est.n || 0) / MIN_SAMPLES * 100) + '%';
      $('#sc-prec').textContent = est.n ? `±${Math.max(est.precision, 0).toFixed(2)} f` : '—';
      $('#sc-status').textContent = !samples.length ? (raw !== undefined ? 'Cerco un timecode nel riquadro…' : 'Carico OCR…')
        : est.ready ? `✓ Pronto: ${est.n} letture coerenti${est.outliers ? `, ${est.outliers} scartate` : ''}. Più aspetti, più è preciso.`
        : `Letture valide ${est.n}/${MIN_SAMPLES}${est.outliers ? ` (${est.outliers} scartate)` : ''}…`;
      if (session.synced && est.n) {
        const d = (est.o + comp() * est.fd - clockOffset(session.clock, fps)) / est.fd;
        const base = T.rate(fps).base, sg = d >= 0 ? '+' : '−', ad = Math.abs(d);
        const txt = ad < base ? `${sg}${ad.toFixed(2)} f` : ad < base * 3600 ? `${sg}${(ad / base).toFixed(1)} s` : `${sg}${(ad / base / 3600).toFixed(2)} h`;
        $('#sc-diff').innerHTML = `Camera − app attuale: <b class="mono" style="color:${ad < 0.5 ? 'var(--ok)' : 'var(--acc)'}">${txt}</b>`;
      }
      $('[data-x="apply"]').disabled = !est.ready;
      $('#sc-dbg').textContent = `timestamp: ${tsField || '—'} · OCR ${ocrMs ? Math.round(ocrMs) + ' ms' : '—'}${raw ? ' · «' + String(raw).trim().slice(0, 20) + '»' : ''}`;
    }

    function loop() {
      if (!alive) return;
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback((now, meta) => { grab(meta); loop(); });
      else requestAnimationFrame(() => { grab(null); loop(); });
    }

    (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Fotocamera non disponibile (serve HTTPS)');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } } });
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream; await video.play();
        update(); getWorker().then(() => update('')).catch((e) => ($('#sc-status').textContent = '⚠️ ' + e.message));
        loop();
      } catch (e) { $('#sc-status').textContent = '⚠️ ' + (e.name === 'NotAllowedError' ? 'Permesso fotocamera negato' : e.message); }
    })();
    return { close };
  }

  const api = { estimate, anchorFromOffset, clockOffset, parseTC, open, preprocess, getWorker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SCAN = api;
})(typeof window !== 'undefined' ? window : globalThis);
