// CueTap — slate (ciack) detector: listens to the microphone and reports the exact instant of a clap.
// The detector runs sample-accurately in an AudioWorklet; the onset sample is mapped to wall-clock time.
(function (root) {
  // Sensitivity presets: abs = minimum level (dBFS, after high-pass), snr = jump above background (dB)
  const SENS = { low: { abs: -30, snr: 24 }, med: { abs: -40, snr: 18 }, high: { abs: -50, snr: 13 } };

  /**
   * Pure detector (shared by the AudioWorklet, the ScriptProcessor fallback and the tests).
   * A slate clap is a loud broadband transient: near-instant rise (< 2 ms), then a fast decay.
   * Speech/music rise slowly or keep going, so they fail the rise or the decay test.
   */
  function makeDetector(sr, opts) {
    const HOP = 32, hopMs = 1000 * HOP / sr;
    const nHops = (ms) => Math.max(1, Math.round(ms / hopMs));
    const p = { abs: -40, snr: 18, rise: 10, decay: 14, refractMs: 1000 };
    let cfg; const set = (o) => { Object.assign(p, o || {}); cfg = { abs: Math.pow(10, p.abs / 10), snr: Math.pow(10, p.snr / 10), rise: Math.pow(10, p.rise / 10), decay: Math.pow(10, -p.decay / 10) }; };
    set(opts);
    // 1st-order high-pass ~400 Hz: removes wind, handling noise and most voice energy
    const a = Math.exp(-2 * Math.PI * 400 / sr); let px = 0, py = 0;
    const RING = 4096; const xs = new Float32Array(RING); // recent filtered samples for onset refinement
    const HR = 1024; const hp = new Float64Array(HR); // recent hop powers
    let frame = 0, hopAcc = 0, hopN = 0, hopIdx = 0, bg = 1e-7, refractUntil = -1, cand = null, level = 0;
    const PRE_FROM = nHops(4), PRE_TO = nHops(12), PEAK_H = nHops(15), TAIL_FROM = nHops(70), TAIL_TO = nHops(170), ATT = nHops(2.5), MID_FROM = nHops(20), MID_TO = nHops(50), SM = nHops(4);

    function onsetSample(endFrame, peakAmp) {
      // first sample in the last ~3 hops whose |x| reaches 30% of the trigger hop's peak
      const start = endFrame - 3 * HOP;
      for (let f = start; f < endFrame; f++) if (Math.abs(xs[((f % RING) + RING) % RING]) >= 0.3 * peakAmp) return f;
      return endFrame - HOP;
    }

    function hop(pw, peakAmp, endFrame) {
      hp[hopIdx % HR] = pw; const i = hopIdx++;
      level = pw;
      // 4 ms average: integrates over a pitch period so voiced speech (glottal pulses) isn't seen as transients
      let sm = 0; for (let j = 0; j < SM; j++) sm += hp[((i - j) % HR + HR) % HR]; sm /= SM;
      const trig = endFrame > refractUntil && i > PRE_TO && pw > cfg.abs && pw > bg * cfg.snr && (() => {
        let pre = 0; for (let j = PRE_FROM; j <= PRE_TO; j++) pre += hp[(i - j) % HR];
        return pw > (pre / (PRE_TO - PRE_FROM + 1)) * cfg.rise;
      })();
      if (cand && trig && i - cand.hop > PEAK_H && pw > cand.peak * 2) cand = null; // a louder, sharper hit replaces it
      if (cand) {
        const k = i - cand.hop;
        if (k <= PEAK_H) { if (pw > cand.peak) { cand.peak = pw; cand.ph = i; } if (sm > cand.speak) cand.speak = sm; }
        else if (k >= MID_FROM && k <= MID_TO) { cand.mid += sm; cand.mn++; }
        if (k >= TAIL_FROM && k <= TAIL_TO) { cand.tail += sm; cand.tn++; }
        if (k > TAIL_TO) {
          const c = cand; cand = null;
          // attack: from -10 dB to -3 dB of the peak in under ~2.5 ms (claps ≈ 1 hop, syllables ≥ 10 ms)
          let t10 = -1, t50 = -1;
          for (let j = c.hop - PRE_TO; j <= c.ph; j++) { const v = hp[j % HR]; if (t10 < 0 && v >= c.peak * 0.1) t10 = j; if (v >= c.peak * 0.5) { t50 = j; break; } }
          const sharp = t50 - t10 <= ATT && c.mid / c.mn < c.speak * 0.25; // and already -6 dB 20–50 ms later
          if (sharp && c.tail / c.tn < c.speak * cfg.decay) { refractUntil = c.frame + sr * p.refractMs / 1000; return { frame: c.frame, peakDb: 10 * Math.log10(c.peak), snrDb: 10 * Math.log10(c.peak / c.bg) }; }
        }
        return null;
      }
      if (trig) { cand = { hop: i, ph: i, frame: onsetSample(endFrame, peakAmp), peak: pw, speak: sm, mid: 0, mn: 0, tail: 0, tn: 0, bg }; return null; }
      // background: slow EMA (≈1 s), follows downward faster so it recovers after loud passages
      const k = pw < bg ? 0.02 : 1 - Math.exp(-hopMs / 1000);
      bg = Math.max(1e-9, bg + (pw - bg) * k);
      return null;
    }

    let hopPeak = 0;
    // x: Float32Array of raw samples, returns array of events
    function process(x) {
      const out = [];
      for (let n = 0; n < x.length; n++) {
        const y = a * (py + x[n] - px); px = x[n]; py = y;
        xs[frame % RING] = y; frame++;
        hopAcc += y * y; const ay = Math.abs(y); if (ay > hopPeak) hopPeak = ay;
        if (++hopN === HOP) { const e = hop(hopAcc / HOP, hopPeak, frame); if (e) out.push(e); hopAcc = 0; hopN = 0; hopPeak = 0; }
      }
      return out;
    }
    return { process, set, get frame() { return frame; }, get levelDb() { return 10 * Math.log10(level + 1e-12); }, get bgDb() { return 10 * Math.log10(bg); }, get thrDb() { return Math.max(p.abs, 10 * Math.log10(bg) + p.snr); } };
  }

  const WORKLET = `${makeDetector.toString()}
class ClapProc extends AudioWorkletProcessor {
  constructor(o) { super(); this.d = makeDetector(sampleRate, o.processorOptions); this.n = 0;
    this.port.onmessage = (e) => this.d.set(e.data); }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
    const base = currentFrame; const ev = this.d.process(ch); const end = base + ch.length;
    // detector frames count from its own start; convert to context frames
    const off = end - this.d.frame;
    ev.forEach((e) => this.port.postMessage({ t: 'clap', frame: e.frame + off, peakDb: e.peakDb, snrDb: e.snrDb, end }));
    if (++this.n % 8 === 0) this.port.postMessage({ t: 'hb', end, lv: this.d.levelDb, bg: this.d.bgDb, thr: this.d.thrDb });
    return true;
  }
}
registerProcessor('cuetap-clap', ClapProc);`;

  const MIC_LAT_MS = 6; // typical iPhone mic+ADC+IO buffer latency (estimate; fine-tune with the compensation)

  /**
   * start({sens, onClap(wallMs, info), onLevel({lv,bg,thr}), onState(state)}) → controller {stop, setSens, state}
   * wallMs is epoch milliseconds (same clock as Date.now()) of the clap onset.
   */
  async function start(o) {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !AC) throw new Error('unsupported');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    const ctx = new AC();
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch {} }
    const src = ctx.createMediaStreamSource(stream);
    const sr = ctx.sampleRate; let node, sp;
    // map context frames → performance.now(): the least-delayed heartbeat is the best estimate
    const hb = []; let off = null;
    const toWall = (frame) => performance.timeOrigin + off + frame / sr * 1000 - MIC_LAT_MS;
    const onMsg = (m) => {
      const d = performance.now() - m.end / sr * 1000;
      hb.push(d); if (hb.length > 120) hb.shift();
      off = Math.min(...hb);
      if (m.t === 'hb') { o.onLevel && o.onLevel(m); return; }
      if (m.t === 'clap') o.onClap(toWall(m.frame), m);
    };
    const opts = SENS[o.sens] || SENS.med;
    if (ctx.audioWorklet && root.AudioWorkletNode) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      node = new AudioWorkletNode(ctx, 'cuetap-clap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: opts });
      node.port.onmessage = (e) => onMsg(e.data);
      const mute = ctx.createGain(); mute.gain.value = 0; // keep the graph pulled without making sound
      src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    } else {
      // fallback for old browsers: same detector on the main thread
      const det = makeDetector(sr, opts); let n = 0, total = 0;
      sp = ctx.createScriptProcessor(1024, 1, 1);
      sp.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0); const evs = det.process(x); total += x.length;
        const end = Math.round(e.playbackTime * sr) || total;
        const shift = end - det.frame;
        evs.forEach((ev) => onMsg({ t: 'clap', frame: ev.frame + shift, peakDb: ev.peakDb, snrDb: ev.snrDb, end }));
        if (++n % 2 === 0) onMsg({ t: 'hb', end, lv: det.levelDb, bg: det.bgDb, thr: det.thrDb });
      };
      src.connect(sp); sp.connect(ctx.destination);
      node = { port: { postMessage: (m) => det.set(m) }, disconnect: () => sp.disconnect() };
    }
    let stopped = false;
    const ctl = {
      setSens(s) { node.port.postMessage(SENS[s] || SENS.med); },
      get state() { return stopped ? 'stopped' : ctx.state; },
      async resume() { try { await ctx.resume(); } catch {} return ctx.state; },
      stop() {
        if (stopped) return; stopped = true;
        try { node.disconnect(); } catch {}
        try { src.disconnect(); } catch {}
        stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
      },
    };
    stream.getAudioTracks()[0].addEventListener('ended', () => o.onState && o.onState('ended'));
    ctx.onstatechange = () => o.onState && o.onState(ctx.state);
    return ctl;
  }

  const api = { SENS, makeDetector, start };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CLAP = api;
})(typeof window !== 'undefined' ? window : globalThis);
