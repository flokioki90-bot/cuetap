// CueTap — exporters (EDL markers for Resolve, FCPXML, Premiere XML, CSV, YouTube chapters, JSON)
(function (root) {
  const T = root.TC || (typeof require !== 'undefined' ? require('./tc.js') : null);

  // DaVinci Resolve marker palette = master palette. hex is only for UI.
  const COLORS = [
    { id: 'Blue', it: 'Blu', hex: '#2f7bff', fcp: 'Blue' },
    { id: 'Cyan', it: 'Ciano', hex: '#00c2d9', fcp: 'Blue' },
    { id: 'Green', it: 'Verde', hex: '#2fbf5b', fcp: 'Green' },
    { id: 'Yellow', it: 'Giallo', hex: '#f2c230', fcp: 'Yellow' },
    { id: 'Red', it: 'Rosso', hex: '#ea4545', fcp: 'Red' },
    { id: 'Pink', it: 'Rosa', hex: '#ff66b0', fcp: 'Red' },
    { id: 'Purple', it: 'Viola', hex: '#9a55e6', fcp: 'Purple' },
    { id: 'Fuchsia', it: 'Fucsia', hex: '#d63cc9', fcp: 'Purple' },
    { id: 'Rose', it: 'Cipria', hex: '#ff9aa8', fcp: 'Red' },
    { id: 'Lavender', it: 'Lavanda', hex: '#b6a4f6', fcp: 'Purple' },
    { id: 'Sky', it: 'Cielo', hex: '#86cfff', fcp: 'Blue' },
    { id: 'Mint', it: 'Menta', hex: '#7fe8bd', fcp: 'Green' },
    { id: 'Lemon', it: 'Limone', hex: '#f1ec7d', fcp: 'Yellow' },
    { id: 'Sand', it: 'Sabbia', hex: '#d4b483', fcp: 'Yellow' },
    { id: 'Cocoa', it: 'Cacao', hex: '#8a5a3c', fcp: 'Red' },
    { id: 'Cream', it: 'Crema', hex: '#f3ead2', fcp: 'Yellow' },
  ];
  const colorById = (id) => COLORS.find((c) => c.id === id) || COLORS[0];

  const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const oneLine = (s) => String(s ?? '').replace(/[\r\n|]+/g, ' ').trim();

  /**
   * Resolve marker positions.
   * opts.place: 'absolute' | 'gapless' | 'relative'
   * opts.startTC: timeline start (frames) for gapless/relative
   * opts.timelineId: restrict to one timeline (gapless) or null = all clips
   * returns { items:[{m, pos}], skipped, duration }
   */
  function place(session, opts) {
    const fps = session.fps;
    const day = T.framesPerDay(T.rate(fps));
    const ms = [...session.markers].sort((a, b) => a.tc - b.tc);
    const items = []; let skipped = 0;
    if (opts.place === 'absolute') {
      ms.forEach((m) => items.push({ m, pos: m.tc }));
      const last = items.length ? items[items.length - 1].pos : 0;
      const first = items.length ? items[0].pos : 0;
      return { items, skipped, start: first, duration: Math.max(1, last - first + 1) };
    }
    if (opts.place === 'gapless') {
      const clips = session.clips.filter((c) => c.out != null && (!opts.timelineId || c.timelineId === opts.timelineId)).sort((a, b) => a.in - b.in);
      let cum = 0; const offs = clips.map((c) => { const o = cum; cum += (c.out - c.in + day) % day; return o; });
      ms.forEach((m) => {
        const i = clips.findIndex((c) => (m.tc - c.in + day) % day < (c.out - c.in + day) % day);
        if (i < 0) { skipped++; return; }
        items.push({ m, pos: opts.startTC + offs[i] + ((m.tc - clips[i].in + day) % day) });
      });
      return { items, skipped, start: opts.startTC, duration: Math.max(1, cum) };
    }
    // relative to earliest clip-in or marker
    const refs = [...session.clips.map((c) => c.in), ...ms.map((m) => m.tc)];
    const ref = refs.length ? Math.min(...refs) : 0;
    ms.forEach((m) => items.push({ m, pos: opts.startTC + ((m.tc - ref + day) % day) }));
    const lastEnd = Math.max(0, ...session.clips.filter((c) => c.out != null).map((c) => (c.out - ref + day) % day), ...items.map((x) => x.pos - opts.startTC + 1));
    return { items, skipped, start: opts.startTC, duration: Math.max(1, lastEnd) };
  }

  function edl(session, opts) {
    const fps = session.fps; const r = T.rate(fps);
    const { items, skipped } = place(session, opts);
    let out = `TITLE: ${oneLine(session.name)}\nFCM: ${r.df ? 'DROP FRAME' : 'NON-DROP FRAME'}\n\n`;
    items.forEach(({ m, pos }, i) => {
      const a = T.framesToTC(pos, fps), b = T.framesToTC(pos + 1, fps);
      const n = String(i + 1).padStart(3, '0');
      out += `${n}  001      V     C        ${a} ${b} ${a} ${b}  \n |C:ResolveColor${colorById(m.color).id} |M:${oneLine(m.name) || 'Marker'} |D:1\n\n`;
    });
    return { text: out, skipped, count: items.length };
  }

  function fcpFormatName(fps, res) {
    const p = res === '3840x2160' ? '2160p' : res === '1280x720' ? '720p' : '1080p';
    const map = { '23.976': '2398', '24': '24', '25': '25', '29.97': '2997', '29.97DF': '2997', '30': '30', '50': '50', '59.94': '5994', '59.94DF': '5994', '60': '60' };
    return `FFVideoFormat${p}${map[fps]}`;
  }

  function fcpxml(session, opts) {
    const fps = session.fps; const r = T.rate(fps);
    const [w, h] = (session.resolution || '1920x1080').split('x');
    const pl = place(session, opts);
    const start = pl.start, dur = pl.duration;
    const marks = pl.items.map(({ m, pos }) => {
      const c = colorById(m.color);
      const note = [c.it, oneLine(m.note)].filter(Boolean).join(' — ');
      return `              <marker start="${T.fcpTime(pos, fps)}" duration="${T.frameDuration(fps)}" value="${xml(m.name || 'Marker')}" note="${xml(note)}"/>`;
    }).join('\n');
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.9">
  <resources>
    <format id="r1" name="${fcpFormatName(fps, session.resolution)}" frameDuration="${T.frameDuration(fps)}" width="${w}" height="${h}"/>
  </resources>
  <library>
    <event name="${xml(session.name)}">
      <project name="${xml(session.name)} — marker">
        <sequence format="r1" tcStart="${T.fcpTime(start, fps)}" tcFormat="${r.df ? 'DF' : 'NDF'}" duration="${T.fcpTime(dur, fps)}">
          <spine>
            <gap name="Marker" offset="${T.fcpTime(start, fps)}" start="${T.fcpTime(start, fps)}" duration="${T.fcpTime(dur, fps)}">
${marks}
            </gap>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
    return { text, skipped: pl.skipped, count: pl.items.length };
  }

  function premiereXml(session, opts) {
    const fps = session.fps; const r = T.rate(fps);
    const [w, h] = (session.resolution || '1920x1080').split('x');
    const pl = place(session, opts);
    const ntsc = r.den === 1001 ? 'TRUE' : 'FALSE';
    const rateXml = `<rate><timebase>${r.base}</timebase><ntsc>${ntsc}</ntsc></rate>`;
    const marks = pl.items.map(({ m, pos }) => {
      const c = colorById(m.color);
      return `    <marker>
      <comment>${xml([c.it, oneLine(m.note)].filter(Boolean).join(' — '))}</comment>
      <name>${xml(m.name || 'Marker')}</name>
      <in>${pos - pl.start}</in>
      <out>-1</out>
    </marker>`;
    }).join('\n');
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence id="sequence-1">
    <name>${xml(session.name)} — marker</name>
    <duration>${pl.duration}</duration>
    ${rateXml}
    <timecode>
      ${rateXml}
      <string>${T.framesToTC(pl.start, fps)}</string>
      <frame>${pl.start}</frame>
      <displayformat>${r.df ? 'DF' : 'NDF'}</displayformat>
    </timecode>
    <media>
      <video>
        <format><samplecharacteristics>${rateXml}<width>${w}</width><height>${h}</height></samplecharacteristics></format>
        <track/>
      </video>
      <audio><track/></audio>
    </media>
${marks}
  </sequence>
</xmeml>
`;
    return { text, skipped: pl.skipped, count: pl.items.length };
  }

  function csv(session, opts) {
    const fps = session.fps;
    const pl = place(session, opts);
    const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const clipN = (id) => { const c = session.clips.find((x) => x.id === id); return c ? c.n : ''; };
    const tl = (id) => { const c = session.clips.find((x) => x.id === id); const t = c && session.timelines.find((x) => x.id === c.timelineId); return t ? t.name : ''; };
    const rows = [['#', 'Nome', 'Timecode', 'TC camera', 'Colore', 'Nota', 'Clip', 'Timeline'].map(q).join(',')];
    pl.items.forEach(({ m, pos }, i) => rows.push([i + 1, m.name, T.framesToTC(pos, fps), T.framesToTC(m.tc, fps), colorById(m.color).it, m.note, clipN(m.clipId), tl(m.clipId)].map(q).join(',')));
    return { text: '﻿' + rows.join('\r\n') + '\r\n', skipped: pl.skipped, count: pl.items.length };
  }

  function chapters(session, opts) {
    const fps = session.fps;
    const pl = place(session, { ...opts, startTC: 0 });
    const fmt = (sec) => { sec = Math.floor(sec); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s).padStart(2, '0')}`; };
    const lines = pl.items.map(({ m, pos }) => ({ sec: T.framesToSeconds(pos - pl.start, fps), name: oneLine(m.name) || 'Marker' }));
    if (!lines.length || lines[0].sec >= 1) lines.unshift({ sec: 0, name: 'Intro' });
    else lines[0].sec = 0;
    return { text: lines.map((l) => `${fmt(l.sec)} ${l.name}`).join('\n') + '\n', skipped: pl.skipped, count: pl.items.length };
  }

  // Avid Media Composer: Marker window › Import Markers (tab-separated .txt)
  const AVID = { Blue: 'blue', Cyan: 'cyan', Sky: 'cyan', Green: 'green', Mint: 'green', Yellow: 'yellow', Lemon: 'yellow', Sand: 'yellow', Cream: 'yellow',
    Red: 'red', Rose: 'red', Cocoa: 'red', Pink: 'magenta', Purple: 'magenta', Fuchsia: 'magenta', Lavender: 'magenta' };
  function avid(session, opts) {
    const fps = session.fps; const pl = place(session, opts);
    const t = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ').trim();
    const lines = pl.items.map(({ m, pos }) => [t(m.name) || 'Marker', T.framesToTC(pos, fps), 'V1', AVID[m.color] || 'red', t([m.name, m.note].filter(Boolean).join(' — ')), 1].join('\t'));
    return { text: lines.join('\n') + '\n', skipped: pl.skipped, count: pl.items.length };
  }

  // SRT: each marker becomes a subtitle shown for 2 s (or until the next marker)
  function srt(session, opts) {
    const fps = session.fps; const pl = place(session, opts);
    const ts = (sec) => { const ms = Math.max(0, Math.round(sec * 1000)); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
    const secs = pl.items.map(({ pos }) => T.framesToSeconds(pos - pl.start, fps));
    const text = pl.items.map(({ m }, i) => {
      const a = secs[i], b = Math.min(a + 2, i + 1 < secs.length ? Math.max(a + 0.04, secs[i + 1] - 0.04) : a + 2);
      const l = (x) => String(x ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
      return `${i + 1}\n${ts(a)} --> ${ts(b)}\n${l(m.name) || 'Marker'}${m.note ? '\n' + l(m.note) : ''}\n`;
    }).join('\n');
    return { text, skipped: pl.skipped, count: pl.items.length };
  }

  function rows(session, opts) {
    const fps = session.fps; const pl = place(session, opts);
    const clip = (id) => session.clips.find((x) => x.id === id);
    const tl = (id) => { const c = clip(id); const t = c && session.timelines.find((x) => x.id === c.timelineId); return t ? t.name : ''; };
    return { pl, list: pl.items.map(({ m, pos }, i) => ({ n: i + 1, name: m.name, tc: T.framesToTC(pos, fps), cam: T.framesToTC(m.tc, fps), color: colorById(m.color).it, note: m.note || '', clip: clip(m.clipId) ? clip(m.clipId).n : '', tl: tl(m.clipId) })) };
  }
  function tsv(session, opts) {
    const { pl, list } = rows(session, opts);
    const c = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ');
    const text = ['#\tNome\tTimecode\tTC camera\tColore\tNota\tClip\tTimeline', ...list.map((r) => [r.n, r.name, r.tc, r.cam, r.color, r.note, r.clip, r.tl].map(c).join('\t'))].join('\n') + '\n';
    return { text, skipped: pl.skipped, count: pl.items.length };
  }
  function markdown(session, opts) {
    const { pl, list } = rows(session, opts);
    const c = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
    const text = `# ${c(session.name)}\n\n${session.fps} fps · ${list.length} marker\n\n| # | Timecode | Marker | Colore | Nota |\n|---|---|---|---|---|\n` +
      list.map((r) => `| ${r.n} | \`${r.tc}\` | **${c(r.name)}** | ${r.color} | ${c(r.note)} |`).join('\n') + '\n';
    return { text, skipped: pl.skipped, count: pl.items.length };
  }

  const api = { COLORS, colorById, place, edl, fcpxml, premiereXml, csv, chapters, avid, srt, tsv, markdown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.EXP = api;
})(typeof window !== 'undefined' ? window : globalThis);
