// SoundKit: Judy's shared sound library for math facts and small games. Plain Web Audio, all
// synthesized, original. Instruments and effects are lifted from Figs. 03 to 09.
// What she liked is in SOUND-LESSONS.md (and SoundKit.LIKED); recipes in ../../chiptune-music.md.
//
//   const g = SoundKit.graph(ac)              // buses on any context, live or offline
//   SoundKit.song(g, SONG, 0)                  // schedule a whole loop, returns its length in seconds
//   SoundKit.fx(g, 'pop', t, arg)              // one effect (ducks the music)
//   const buf = await SoundKit.render(sec, tail, g => { ... })   // offline, tail folded onto the start
//   SoundKit.wav(buf)                          // 16-bit WAV Blob, what ExportPage.run(..., { audio }) wants
//   SoundKit.check(buf, loopSec)               // peak, loudness, clipping, loop seam jump
(() => {
  const midi = m => 440 * Math.pow(2, (m - 69) / 12);
  const PENT = [0, 2, 4, 7, 9];
  // scale step i (can be negative) of the major pentatonic on root
  const pent = (root, i) => root + 12 * Math.floor(i / 5) + PENT[((i % 5) + 5) % 5];

  // ---------- the graph ----------
  // master compressor, a music bus that ducks under effects, an effects bus, one shared room
  function graph(ac, o = {}) {
    const g = { ac, musicLevel: o.music ?? 0.5, sfxLevel: o.sfx ?? 0.9, duckTo: o.duck ?? 0.5 };
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 5;
    g.master = ac.createGain(); g.master.gain.value = o.master ?? 0.9;
    g.master.connect(comp); comp.connect(ac.destination);
    g.music = ac.createGain(); g.music.gain.value = g.musicLevel; g.music.connect(g.master);
    g.sfx = ac.createGain(); g.sfx.gain.value = g.sfxLevel; g.sfx.connect(g.master);
    const verb = ac.createConvolver(), wet = ac.createGain();
    const len = Math.floor(ac.sampleRate * (o.roomSeconds ?? 2.2)), ir = ac.createBuffer(2, len, ac.sampleRate);
    let seed = 7;  // a fixed room, so two renders of the same loop match
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    verb.buffer = ir; wet.gain.value = o.room ?? 0.25;
    g.music.connect(verb); g.sfx.connect(verb); verb.connect(wet); wet.connect(g.master);
    g.noise = ac.createBuffer(1, ac.sampleRate * 0.4, ac.sampleRate);
    const n = g.noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = rnd() * 2 - 1;
    g.duck = t => {
      if (g.duckTo >= 1) return;
      const p = g.music.gain;
      p.cancelScheduledValues(t);
      p.setTargetAtTime(g.musicLevel * g.duckTo, t, 0.02);
      p.setTargetAtTime(g.musicLevel, t + 0.15, 0.13);
    };
    return g;
  }

  // ---------- building blocks ----------
  function tone(g, bus, wave, f, t, dur, vol, glide) {
    const o = g.ac.createOscillator(), e = g.ac.createGain();
    o.type = wave;
    o.frequency.setValueAtTime(f, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur * 0.6);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(vol, t + 0.004);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(e); e.connect(bus);
    o.start(t); o.stop(t + dur + 0.02);
  }
  // filtered noise: shakers, splashes, crunch
  function hiss(g, bus, type, freq, t, dur, vol, q = 1) {
    const s = g.ac.createBufferSource(), f = g.ac.createBiquadFilter(), e = g.ac.createGain();
    s.buffer = g.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
    e.gain.setValueAtTime(vol, t);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(e); e.connect(bus);
    s.start(t); s.stop(t + dur + 0.02);
  }

  // ---------- instruments: (g, bus, f, t, dur, vol) ----------
  const INSTR = {
    // Fig. 08: a round note with a brief bright ping on top
    kalimba(g, bus, f, t, dur, vol) {
      tone(g, bus, 'sine', f, t, Math.max(dur, 0.38), vol);
      tone(g, bus, 'sine', f * 5.4, t, 0.05, vol * 0.18);
    },
    // Fig. 06: sine plus a quiet partial four times up that dies first, so every note bounces
    mallet(g, bus, f, t, dur, vol) {
      tone(g, bus, 'sine', f, t, 0.5, vol);
      tone(g, bus, 'sine', f * 4, t, 0.08, vol * 0.18);
      tone(g, bus, 'triangle', f * 2, t, 0.12, vol * 0.12);
    },
    // Fig. 03: a long sine with a tinny partial high up that dies fast
    musicbox(g, bus, f, t, dur, vol) {
      tone(g, bus, 'sine', f * 2, t, 1.4, vol * 0.57);
      tone(g, bus, 'sine', f * 10.2, t, 0.06, vol * 0.12);
    },
    // Fig. 09: a triangle whose brightness closes fast, like a palm on the strings
    pluck(g, bus, f, t, dur, vol) {
      const o = g.ac.createOscillator(), lp = g.ac.createBiquadFilter(), e = g.ac.createGain();
      o.type = 'triangle'; o.frequency.value = f / 2;
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(6000, f * 3), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 0.65), t + 0.14);
      e.gain.setValueAtTime(0.0001, t);
      e.gain.exponentialRampToValueAtTime(vol * 1.25, t + 0.005);
      e.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.35));
      o.connect(lp); lp.connect(e); e.connect(bus);
      o.start(t); o.stop(t + Math.max(dur, 0.35) + 0.02);
    },
    // Fig. 07: sine plus a little triangle, breathy attack, late vibrato, a puff of noise (the "chiff")
    flute(g, bus, f, t, dur, vol) {
      const ac = g.ac, o1 = ac.createOscillator(), o2 = ac.createOscillator(), e = ac.createGain(), m2 = ac.createGain();
      o1.type = 'sine'; o2.type = 'triangle';
      o1.frequency.value = f; o2.frequency.value = f;
      m2.gain.value = 0.25;
      const lfo = ac.createOscillator(), depth = ac.createGain();
      lfo.frequency.value = 5;
      depth.gain.setValueAtTime(0, t);
      depth.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(0.4, dur));
      lfo.connect(depth); depth.connect(o1.frequency); depth.connect(o2.frequency);
      const v = vol * 0.23;  // sustained, so it sits as loud as the plucked ones at a third the gain
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(v, t + 0.08);
      e.gain.setValueAtTime(v, t + dur);
      e.gain.linearRampToValueAtTime(0, t + dur + 0.25);
      o1.connect(e); o2.connect(m2); m2.connect(e); e.connect(bus);
      for (const o of [o1, o2, lfo]) { o.start(t); o.stop(t + dur + 0.3); }
      hiss(g, bus, 'bandpass', f * 2, t, 0.12, v * 0.5, 1.5);
    },
    // a soft 8-bit lead: square, lowpassed so it stays cute
    chip(g, bus, f, t, dur, vol) {
      const o = g.ac.createOscillator(), lp = g.ac.createBiquadFilter(), e = g.ac.createGain();
      o.type = 'square'; o.frequency.value = f;
      lp.type = 'lowpass'; lp.frequency.value = 3200;
      const v = vol * 0.35, end = t + Math.min(dur, 0.3);
      e.gain.setValueAtTime(0.0001, t);
      e.gain.exponentialRampToValueAtTime(v, t + 0.004);
      e.gain.setValueAtTime(v, end - 0.03);
      e.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(lp); lp.connect(e); e.connect(bus);
      o.start(t); o.stop(end + 0.02);
    },
  };
  // oom-pah bass, the off-beat shaker, and a slow pad
  const bass = (g, f, t, dur, vol) => tone(g, g.music, 'triangle', f, t, dur, vol);
  const shaker = (g, t, vol = 0.03) => hiss(g, g.music, 'highpass', 6000, t, 0.03, vol);
  function pad(g, notes, t, dur, vol = 0.018) {
    for (const m of notes) for (const cents of [-5, 5]) {
      const o = g.ac.createOscillator(), e = g.ac.createGain();
      o.type = 'sine'; o.frequency.value = midi(m); o.detune.value = cents;
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(vol, t + 0.6);
      e.gain.setValueAtTime(vol, t + dur);
      e.gain.linearRampToValueAtTime(0, t + dur + 0.8);
      o.connect(e); e.connect(g.music);
      o.start(t); o.stop(t + dur + 0.85);
    }
  }

  // ---------- a whole loop ----------
  // SONG = { bpm, key (midi of step 0), instr, mel: ['0 2 4 - ...' per bar, eighth notes, '-' is a rest],
  //          roots: [midi per bar], swing (0 to 0.33), layers: { bass, shaker, pad }, vol }
  // Notes ring until the next note. Returns the loop length in seconds.
  const stepsOf = s => s.mel.flatMap(b => b.trim().split(/\s+/)).map(x => x === '-' ? null : +x);
  function song(g, s, t0 = 0, from = 0, to = Infinity) {
    const E = 60 / s.bpm / 2, L = s.layers ?? { bass: true, shaker: true };
    const steps = stepsOf(s);
    const play = INSTR[s.instr ?? 'pluck'], vol = s.vol ?? 0.22;
    g.key = s.key;
    steps.forEach((d, i) => {
      if (i < from || i >= to) return;
      const t = t0 + i * E, swung = t + (i % 2 ? E * (s.swing ?? 0) : 0), bar = Math.floor(i / 8);
      if (d !== null) {
        let gap = 1; while (i + gap < steps.length && steps[i + gap] === null) gap++;
        play(g, g.music, midi(pent(s.key, d)), swung, Math.min(gap * E * 0.9, 1.6), i % 2 ? vol * 0.75 : vol);
      }
      const root = midi(s.roots[bar]);
      if (L.bass && i % 4 === 0) bass(g, root, t, 0.2, 0.2);
      if (L.bass && i % 4 === 2) bass(g, root * 2, t, 0.12, 0.11);
      if (L.shaker && i % 2) shaker(g, swung);
      if (L.pad && i % 8 === 0) {
        const r = s.roots[bar] + 24, minor = [2, 4, 9].includes(((s.roots[bar] - s.key) % 12 + 12) % 12);
        pad(g, [r, r + (minor ? 3 : 4), r + 7], t, 8 * E - 0.1);
      }
    });
    return steps.length * E;
  }

  // ---------- effects: (g, t, arg). arg is a scale step for the ones that climb ----------
  // effects sit on the music's scale: song() sets g.key, Bb4 (Fig. 08) until then
  const step = (g, n) => midi(pent(g.key ?? 70, n));
  const FX = {
    tick(g, t) { tone(g, g.sfx, 'triangle', 900, t, 0.06, 0.2, 1500); },          // Fig. 08 sand tick
    tock(g, t) {                                                                   // a little wood block
      tone(g, g.sfx, 'sine', 820, t, 0.07, 0.3, 640);
      hiss(g, g.sfx, 'bandpass', 2400, t, 0.025, 0.08, 3);
    },
    pop(g, t) { tone(g, g.sfx, 'sine', 300, t, 0.13, 0.3, 760); },                 // a bubble, bending up
    blip(g, t) { INSTR.chip(g, g.sfx, 1175, t, 0.05, 0.3); },                       // 8-bit
    plop(g, t) {                                                                   // Fig. 08 bait plop
      tone(g, g.sfx, 'sine', 300, t, 0.16, 0.3, 720);
      hiss(g, g.sfx, 'bandpass', 1500, t + 0.04, 0.16, 0.05);
    },
    // counting: one per item, each a step higher
    countXylo(g, t, n) { const f = step(g, n); tone(g, g.sfx, 'sine', f, t, 0.4, 0.2); tone(g, g.sfx, 'sine', f * 4, t, 0.1, 0.05); },
    countGulp(g, t, n) { const f = step(g, n); tone(g, g.sfx, 'sine', f * 0.75, t, 0.07, 0.2, f); INSTR.kalimba(g, g.sfx, f, t + 0.06, 0.32, 0.3); },
    countBlip(g, t, n) { INSTR.chip(g, g.sfx, step(g, n + 5), t, 0.045, 0.4); },
    countClick(g, t) { tone(g, g.sfx, 'triangle', 1400, t, 0.03, 0.12); },
    // wins
    run(g, t) { [5, 7, 9, 10].forEach((n, i) => INSTR.kalimba(g, g.sfx, step(g, n), t + i * 0.08, 0.34, 0.28)); },
    chime(g, t) { [5, 7, 9].forEach(n => INSTR.musicbox(g, g.sfx, step(g, n) / 2, t, 1.2, 0.22)); hiss(g, g.sfx, 'highpass', 8000, t, 0.4, 0.015); },
    chirp(g, t) {                                                                  // "boop-bee!"
      tone(g, g.sfx, 'triangle', step(g, 5), t, 0.08, 0.22, step(g, 6));
      tone(g, g.sfx, 'triangle', step(g, 7), t + 0.1, 0.16, 0.22, step(g, 9));
    },
    sparkle(g, t) { [10, 12, 14, 15, 17, 19].forEach((n, i) => tone(g, g.sfx, 'sine', step(g, n), t + i * 0.045, 0.5, 0.09)); },
    // misc from past pieces
    boing(g, t) {                                                                  // Fig. 06, simplified: a wobbling note
      const o = g.ac.createOscillator(), e = g.ac.createGain(), lfo = g.ac.createOscillator(), d = g.ac.createGain();
      o.type = 'sine'; o.frequency.value = 330; lfo.frequency.setValueAtTime(14, t); lfo.frequency.exponentialRampToValueAtTime(4, t + 0.5);
      d.gain.setValueAtTime(60, t); d.gain.exponentialRampToValueAtTime(2, t + 0.5);
      lfo.connect(d); d.connect(o.frequency);
      e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.25, t + 0.01); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      o.connect(e); e.connect(g.sfx); o.start(t); lfo.start(t); o.stop(t + 0.6); lfo.stop(t + 0.6);
    },
    huh(g, t) {                                                                    // Fig. 07: a puzzled "hm?"
      tone(g, g.sfx, 'triangle', step(g, 3), t, 0.16, 0.12, step(g, 1));
      tone(g, g.sfx, 'triangle', step(g, 1), t + 0.2, 0.22, 0.12, step(g, 4));
    },
  };
  function fx(g, kind, t, arg) { g.duck(t); FX[kind](g, t, arg); }

  // ---------- offline render, WAV, checks ----------
  // Renders seconds + tail, then folds the tail back onto the start so rings and pads loop cleanly.
  async function render(seconds, tail, schedule, opts = {}) {
    const rate = 48000, ac = new OfflineAudioContext(2, Math.ceil(rate * (seconds + tail)), rate);
    schedule(graph(ac, opts));
    const full = await ac.startRendering(), n = Math.round(rate * seconds);
    const out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: rate });
    for (let ch = 0; ch < 2; ch++) {
      const src = full.getChannelData(ch), dst = out.getChannelData(ch);
      dst.set(src.subarray(0, n));
      if (opts.fold !== false) for (let i = n; i < src.length; i++) dst[i - n] += src[i];
    }
    return out;
  }
  function wav(buf) {
    const ch = buf.numberOfChannels, n = buf.length, rate = buf.sampleRate;
    const dv = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * ch * 2, true); dv.setUint16(32, ch * 2, true);
    dv.setUint16(34, 16, true); str(36, 'data'); dv.setUint32(40, n * ch * 2, true);
    const data = [...Array(ch)].map((_, c) => buf.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++, o += 2) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    return new Blob([dv], { type: 'audio/wav' });
  }
  // peak and loudness in dBFS, clipped samples, and how big the jump is where the loop wraps
  // (compared with the typical sample-to-sample step, so above ~4 or so is a click)
  function check(buf) {
    const d = buf.getChannelData(0), n = d.length, db = x => +(20 * Math.log10(Math.max(x, 1e-6))).toFixed(1);
    let peak = 0, sum = 0, clipped = 0, steps = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(d[i]); peak = Math.max(peak, a); sum += d[i] * d[i]; if (a >= 0.999) clipped++;
      if (i) steps += Math.abs(d[i] - d[i - 1]);
    }
    const typical = steps / (n - 1) || 1e-9;
    return { peak: db(peak), rms: db(Math.sqrt(sum / n)), clipped, seam: +(Math.abs(d[0] - d[n - 1]) / typical).toFixed(1) };
  }

  // ---------- her picks (SOUND-LESSONS.md), as defaults ----------
  // spread LIKED.song into a piece's own { key, mel, roots }; end mel on step 0 over the home root
  const LIKED = {
    song: { bpm: 96, instr: 'pluck', swing: 0, layers: { bass: true, shaker: true } },
    mix: { music: 0.5, sfx: 0.9, duck: 0.5 },
    tap: 'tick', count: 'countClick', win: 'run',
    tail: 3,
  };

  // ---------- live playback on a page ----------
  // Silent until the first touch. The button reads 'sound: off' until audio starts; its first click
  // only starts the sound, later clicks mute. Music runs on a lookahead scheduler off the audio clock.
  function live(s, { button, opts = LIKED.mix } = {}) {
    let ac = null, g = null, muted = false, startedNow = false;
    const level = opts.master ?? 0.9;
    function start() {
      if (ac) { ac.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ac = new AC(); g = graph(ac, opts); g.key = s.key;
      if (button) button.textContent = 'sound: on';
      const E = 60 / s.bpm / 2, n = stepsOf(s).length;
      let i = 0, next = ac.currentTime + 0.12;
      setInterval(() => {
        while (next < ac.currentTime + 0.12) { song(g, s, next - i * E, i, i + 1); i = (i + 1) % n; next += E; }
      }, 25);
    }
    addEventListener('pointerdown', e => { startedNow = !ac && e.target === button; start(); }, true);
    addEventListener('keydown', start, true);
    if (button) button.addEventListener('click', () => {
      if (startedNow) { startedNow = false; return; }
      if (!ac) { start(); return; }
      muted = !muted;
      g.master.gain.setTargetAtTime(muted ? 0 : level, ac.currentTime, 0.03);
      button.textContent = muted ? 'sound: off' : 'sound: on';
    });
    return { fx(kind, arg) { if (g && !muted) fx(g, kind, ac.currentTime + 0.005, arg); }, get g() { return g; } };
  }

  // the video's sound for tools/export.py: ExportPage.run(canvas, draw, EXPORT, { audio: () => SoundKit.audio(...) })
  // schedule(g) plays the music and any logged [kind, time, arg] effects; tail is folded onto the start
  async function audio(seconds, schedule, opts = LIKED.mix, tail = LIKED.tail) {
    return wav(await render(seconds, tail, schedule, opts));
  }

  window.SoundKit = { midi, pent, graph, tone, hiss, INSTR, bass, shaker, pad, song, FX, fx, render, wav, check, LIKED, live, audio };
})();
