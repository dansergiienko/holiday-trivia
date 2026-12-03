// Bits every page uses: the string of lights, falling snow and the music box.

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildLights() {
  document.querySelectorAll('.lights').forEach((el) => {
    const count = 15;
    let html = '';
    for (let i = 0; i < count; i++) {
      const x = i / (count - 1);
      const sag = Math.sin(x * Math.PI) * 6; // follows the drooping wire
      html += `<i style="left:calc(${(x * 100).toFixed(2)}% - 3px);top:${(3 + sag).toFixed(1)}px"></i>`;
    }
    el.innerHTML = html;
  });
}

function startSnow() {
  if (reduceMotion) return;
  const canvas = document.getElementById('snow');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let w, h, flakes;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(Math.min(70, w / 7));
    flakes = Array.from({ length: n }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.8 + Math.random() * 1.8,
      v: 0.25 + Math.random() * 0.55,
      p: Math.random() * Math.PI * 2,
    }));
  }
  resize();
  window.addEventListener('resize', resize);

  function frame() {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(239, 233, 221, 0.55)';
    for (const f of flakes) {
      f.y += f.v;
      f.p += 0.01;
      f.x += Math.sin(f.p) * 0.3;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// ---------- music box ----------
// Two public domain carols played live in the browser with Web Audio,
// so there are no audio files and nothing to license.

const MusicBox = (() => {
  const F = {
    B3: 246.94, C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, 'F#4': 369.99,
    G4: 392.0, A4: 440.0, B4: 493.88, C5: 523.25,
  };
  const jingle = {
    bpm: 104,
    notes: [
      ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2],
      ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', 0.5], ['E4', 4],
      ['F4', 1], ['F4', 1], ['F4', 1.5], ['F4', 0.5], ['F4', 1], ['E4', 1], ['E4', 1], ['E4', 0.5], ['E4', 0.5],
      ['E4', 1], ['D4', 1], ['D4', 1], ['E4', 1], ['D4', 2], ['G4', 2],
      ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2],
      ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', 0.5], ['E4', 4],
      ['F4', 1], ['F4', 1], ['F4', 1.5], ['F4', 0.5], ['F4', 1], ['E4', 1], ['E4', 1], ['E4', 0.5], ['E4', 0.5],
      ['G4', 1], ['G4', 1], ['F4', 1], ['D4', 1], ['C4', 4],
    ],
  };
  const deckA = [['G4', 1.5], ['F4', 0.5], ['E4', 1], ['D4', 1], ['C4', 1], ['D4', 1], ['E4', 1], ['C4', 1]];
  const deckB = [['D4', 0.5], ['E4', 0.5], ['F4', 0.5], ['D4', 0.5], ['E4', 1.5], ['D4', 0.5], ['C4', 1], ['B3', 1], ['C4', 2]];
  const deck = {
    bpm: 96,
    notes: [
      ...deckA, ...deckB, ...deckA, ...deckB,
      ['D4', 1.5], ['E4', 0.5], ['F4', 1], ['D4', 1], ['E4', 1.5], ['F4', 0.5], ['G4', 1], ['D4', 1],
      ['E4', 0.5], ['F#4', 0.5], ['G4', 1], ['A4', 0.5], ['B4', 0.5], ['C5', 1], ['B4', 1], ['A4', 1], ['G4', 2],
      ...deckA,
      ['A4', 0.5], ['A4', 0.5], ['A4', 0.5], ['A4', 0.5], ['G4', 1.5], ['F4', 0.5], ['E4', 1], ['D4', 1], ['C4', 2],
    ],
  };
  const songs = [jingle, deck];

  let ctx, master, echoIn, noise, timer;
  let songIndex = 0, noteIndex = 0, nextTime = 0, beatClock = 0;

  function setup() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.16;
    master.connect(ctx.destination);

    // a little room echo
    echoIn = ctx.createGain();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.32;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2400;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    echoIn.connect(delay);
    delay.connect(tone);
    tone.connect(fb);
    fb.connect(delay);
    tone.connect(wet);
    wet.connect(master);

    // short noise burst for the sleigh bell shaker
    const len = Math.floor(ctx.sampleRate * 0.12);
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  }

  function pluck(freq, t, dur) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(1, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(1.2, dur * 1.6));
    env.connect(master);
    env.connect(echoIn);
    [[1, 1], [2, 0.32], [3.01, 0.09], [4.2, 0.03]].forEach(([mult, amp]) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * mult;
      const g = ctx.createGain();
      g.gain.value = amp;
      o.connect(g);
      g.connect(env);
      o.start(t);
      o.stop(t + Math.max(1.3, dur * 1.7));
    });
  }

  function shake(t, accent) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6500;
    const g = ctx.createGain();
    g.gain.value = accent ? 0.22 : 0.1;
    src.connect(hp);
    hp.connect(g);
    g.connect(master);
    src.start(t);
  }

  function schedule() {
    while (nextTime < ctx.currentTime + 0.25) {
      const song = songs[songIndex];
      const beat = 60 / song.bpm;
      if (noteIndex >= song.notes.length) {
        // two beats of rest, then the next carol
        nextTime += beat * 2;
        songIndex = (songIndex + 1) % songs.length;
        noteIndex = 0;
        beatClock = 0;
        continue;
      }
      const [name, beats] = song.notes[noteIndex++];
      pluck(F[name], nextTime, beats * beat);
      // shaker on every beat that starts inside this note
      const startBeat = beatClock;
      for (let b = Math.ceil(startBeat - 1e-6); b < startBeat + beats - 1e-6; b++) {
        shake(nextTime + (b - startBeat) * beat, b % 4 === 0);
      }
      beatClock += beats;
      nextTime += beats * beat;
    }
  }

  return {
    playing: false,
    async play() {
      if (!ctx) setup();
      await ctx.resume();
      if (!timer) {
        nextTime = ctx.currentTime + 0.1;
        timer = setInterval(schedule, 60);
      }
      this.playing = true;
    },
    async pause() {
      if (timer) clearInterval(timer);
      timer = null;
      if (ctx) await ctx.suspend();
      this.playing = false;
    },
  };
})();

function setupMusicButton() {
  const btn = document.getElementById('music');
  if (!btn) return;
  const KEY = 'trivia-music';
  const set = (on) => {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Turn music off' : 'Turn music on');
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) {}
  };
  btn.addEventListener('click', () => {
    if (MusicBox.playing) { MusicBox.pause(); set(false); }
    else { MusicBox.play(); set(true); }
  });

  // If they left music on last time, start it on their first tap
  // (phones won't play sound before someone touches the page).
  let wanted = false;
  try { wanted = localStorage.getItem(KEY) === 'on'; } catch (e) {}
  if (wanted) {
    const start = (e) => {
      if (e.target.closest && e.target.closest('#music')) return;
      MusicBox.play();
      set(true);
    };
    document.addEventListener('pointerdown', start, { once: true });
  }
}

function formatClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, '0')).join(':');
}

function formatTime(t) {
  const d = new Date(t);
  let h = d.getHours();
  const m = d.getMinutes();
  if (h === 0 && m === 0) return 'midnight';
  if (h === 12 && m === 0) return 'noon';
  const suffix = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, '0')} ${suffix}` : `${h} ${suffix}`;
}

// "today", "tomorrow" or a weekday, for telling people when things lock
function formatDay(t) {
  const d = new Date(t);
  const today = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(d) - startOf(today)) / 86400000);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return d.toLocaleDateString('en-CA', { weekday: 'long' });
}

function formatEvery(ms) {
  const m = Math.round(ms / 60000);
  if (m === 1) return 'every minute';
  if (m === 60) return 'every hour';
  if (m % 60 === 0) return `every ${m / 60} hours`;
  return `every ${m} minutes`;
}

function toast(msg) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 3500);
}

buildLights();
startSnow();
setupMusicButton();
