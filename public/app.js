// The player side: join, list of questions, answering.

const app = document.getElementById('app');
const tabs = document.getElementById('tabs');
const TOKEN_KEY = 'trivia-token';
const PLAYER_KEY = 'trivia-player';
const PIN_NOTE_KEY = 'trivia-pin-note'; // shown once after joining, then forgotten

let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch (e) {}

let state = null;      // last /api/state answer
let clockOffset = 0;   // server time minus phone time
let tick = null;
let refreshTimer = null;

const now = () => Date.now() + clockOffset;

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    signOut();
    throw Object.assign(new Error(data.error || 'Please join again.'), { handled: true });
  }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { data, status: res.status });
  return data;
}

function signOut() {
  token = null;
  try { [TOKEN_KEY, PLAYER_KEY, PIN_NOTE_KEY].forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  route();
}

// ---------- join ----------

async function showJoin() {
  tabs.hidden = true;
  stopTimers();
  let config = null;
  try { config = await fetch('/api/config').then((r) => r.json()); } catch (e) {}
  if (config) clockOffset = config.serverNow - Date.now();
  if (config && now() < config.start) return showCountdown(config);

  const testNote = config && config.test
    ? '<p class="fine">This is a test run. Scores and players from it get wiped before the real game.</p>'
    : '';
  let schedule = 'Two new questions drop every hour, and the most right answers takes the top spot.';
  if (config) {
    const lastDrop = config.lastDrop;
    schedule = `Two new questions drop ${formatEvery(config.every)} from <strong>${formatTime(config.start)}</strong> to ${formatTime(lastDrop)}. ` +
      `You have until <strong>${formatTime(config.end)} ${formatDay(config.end)}</strong> to answer them all. Most right answers takes the top spot.`;
  }

  app.innerHTML = `
    <section class="join">
      <h2>Holiday trivia, staff edition</h2>
      <p class="lede">${schedule}</p>
      <form id="join-form" novalidate>
        <div class="field" id="f-name">
          <label for="realName">Your full name</label>
          <input id="realName" name="realName" autocomplete="name" autocapitalize="words" maxlength="50" required>
          <p class="help">Only the organizers see this, so we know who won. It never shows on the leaderboard.</p>
        </div>
        <div class="field" id="f-nick">
          <label for="nickname">Nickname</label>
          <input id="nickname" name="nickname" autocomplete="nickname" maxlength="18" required>
          <p class="help">This is what shows on the leaderboard.</p>
        </div>
        <div class="field" id="f-pin">
          <label for="pin">4 digit PIN</label>
          <input id="pin" name="pin" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="4" required>
          <p class="help">Make one up, like a locker code, and remember it. You'll need it with your name if you play on another phone or browser.</p>
        </div>
        <button class="btn" type="submit">Join the game</button>
      </form>
      ${testNote}
      <p class="fine">Switching phones? Enter the same name and PIN to pick up where you left off.</p>
    </section>`;

  const form = document.getElementById('join-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();
    const realName = form.realName.value.trim();
    const nickname = form.nickname.value.trim();
    const pin = form.pin.value.trim();
    if (realName.split(/\s+/).length < 2) return fieldError('f-name', 'Enter your first and last name.');
    if (!/^\d{4}$/.test(pin)) return fieldError('f-pin', 'Your PIN needs to be exactly 4 digits.');

    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Joining…';
    try {
      const data = await api('/api/join', { method: 'POST', body: JSON.stringify({ realName, nickname, pin }) });
      token = data.token;
      try {
        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(PLAYER_KEY, JSON.stringify(data.player));
      } catch (err) {}
      if (data.returning) toast(`Welcome back, ${data.player.nickname}.`);
      else { try { localStorage.setItem(PIN_NOTE_KEY, pin); } catch (err) {} }
      location.hash = '';
      route();
    } catch (err) {
      const fields = { realName: 'f-name', nickname: 'f-nick', pin: 'f-pin' };
      fieldError((err.data && fields[err.data.field]) || 'f-name', err.message);
      btn.disabled = false;
      btn.textContent = 'Join the game';
    }
  });
}

// ---------- before the game starts ----------

function showCountdown(config) {
  tabs.hidden = true;
  stopTimers();
  const start = new Date(config.start);
  const startDay = start.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
  const unit = (n, word) => `<div class="unit"><span class="n" data-u="${word}">${n}</span><span class="w">${word}</span></div>`;

  app.innerHTML = `
    <section class="prelaunch">
      <h2>Trivia starts ${startDay} at ${formatTime(config.start)}</h2>
      <div class="countdown" role="timer" aria-live="off">
        ${unit('0', 'days')}${unit('00', 'hours')}${unit('00', 'minutes')}${unit('00', 'seconds')}
      </div>
      <p class="lede">Two new questions drop ${formatEvery(config.every)} from ${formatTime(config.start)} to ${formatTime(config.lastDrop)},
        and you have until <strong>${formatTime(config.end)} ${formatDay(config.end)}</strong> to answer them all.
        Most right answers takes the top spot.</p>
      <p class="fine">Keep this page handy. Sign up opens the moment the countdown ends.</p>
    </section>`;

  const set = (u, v) => { const el = app.querySelector(`[data-u="${u}"]`); if (el) el.textContent = v; };
  const update = () => {
    const left = config.start - now();
    if (left <= 0) {
      stopTimers();
      location.reload();
      return;
    }
    const s = Math.floor(left / 1000);
    set('days', String(Math.floor(s / 86400)));
    set('hours', String(Math.floor((s % 86400) / 3600)).padStart(2, '0'));
    set('minutes', String(Math.floor((s % 3600) / 60)).padStart(2, '0'));
    set('seconds', String(s % 60).padStart(2, '0'));
    const d = Math.floor(s / 86400);
    const dw = app.querySelector('[data-u="days"] + .w');
    if (dw) dw.textContent = d === 1 ? 'day' : 'days';
  };
  update();
  tick = setInterval(update, 1000);
}

function fieldError(id, msg) {
  const field = document.getElementById(id);
  field.classList.add('has-error');
  let p = field.querySelector('.error');
  if (!p) {
    p = document.createElement('p');
    p.className = 'error';
    field.appendChild(p);
  }
  p.textContent = msg;
  field.querySelector('input').focus();
}
function clearErrors() {
  document.querySelectorAll('.field').forEach((f) => {
    f.classList.remove('has-error');
    const p = f.querySelector('.error');
    if (p) p.remove();
  });
}

// ---------- question list ----------

async function loadState() {
  state = await api('/api/state');
  clockOffset = state.serverNow - Date.now();
  try { localStorage.setItem(PLAYER_KEY, JSON.stringify(state.player)); } catch (e) {}
  return state;
}

async function showList() {
  tabs.hidden = false;
  try { await loadState(); } catch (e) { if (!e.handled) app.innerHTML = `<p class="empty">${escapeHtml(e.message)}</p>`; return; }
  renderList();
  startTimers();
}

function renderList() {
  const s = state;
  const unlocked = s.questions.length;
  const name = escapeHtml(s.player.nickname);

  let hello;
  if (s.closed) hello = `That's a wrap, <b>${name}</b>. You got <b>${s.correct}</b> right out of ${s.total}.`;
  else if (s.answered === 0) hello = unlocked ? `Hey <b>${name}</b>, your first questions are ready.` : `Hey <b>${name}</b>, you're in. Questions start soon.`;
  else {
    const left = unlocked - s.answered;
    hello = `<b>${name}</b>, you've got <b>${s.correct}</b> right so far. ` +
      (left ? `${left === 1 ? 'One question is' : `${left} questions are`} waiting for you.` : "You're all caught up.");
  }

  const waiting = s.closed
    ? `<a class="ticket locked" href="/leaderboard"><div class="body">
         <span class="what">Trivia's done for the year</span>
         <span class="when">See who took the top spot</span></div></a>`
    : s.nextDropAt
      ? `<div class="ticket locked"><div class="body">
           <span class="what">Next two drop in</span>
           <span class="clock" data-until="${s.nextDropAt}">${formatClock(s.nextDropAt - now())}</span>
           <span class="when">at ${formatTime(s.nextDropAt)}</span></div></div>`
      : `<div class="ticket locked"><div class="body">
           <span class="what">That's all ${s.total}. Answers lock in</span>
           <span class="clock" data-until="${s.end}">${formatClock(s.end - now())}</span>
           <span class="when">at ${formatTime(s.end)} ${formatDay(s.end)}</span></div></div>`;

  const items = [...s.questions].reverse().map((q) => {
    const answered = q.status === 'right' || q.status === 'wrong';
    const done = answered || s.closed;
    const what = answered ? 'Answered' : s.closed ? 'See the answer' : q.status === 'opened' ? 'Finish this one' : 'Tap to answer';
    const when = q.status === 'opened' && !s.closed ? 'Your timer is running' : `Dropped at ${formatTime(q.droppedAt)}`;
    const stamp = answered ? `<span class="stamp ${q.status}">${q.status === 'right' ? 'Got it' : 'Missed'}</span>` : '';
    const label = `Question ${q.number}. ${answered ? (q.status === 'right' ? 'Answered, right.' : 'Answered, wrong.') : what}`;
    return `<a class="ticket ${done ? 'done' : q.status}" href="#q/${q.id}" aria-label="${label}">
        <div class="stub" aria-hidden="true">${q.number}</div>
        <div class="body" aria-hidden="true"><span class="what">${what}</span><span class="when">${when}</span></div>
        ${stamp}
      </a>`;
  }).join('');

  let pinNote = '';
  try {
    const pin = localStorage.getItem(PIN_NOTE_KEY);
    if (pin && /^\d{4}$/.test(pin)) {
      pinNote = `<div class="pin-note" role="status">
          <p>Your PIN is</p>
          <p class="pin-digits">${pin}</p>
          <p>Remember it. If you switch phones or browsers, your name and this PIN get you back in.</p>
          <button class="btn quiet" type="button" id="pin-ok">Got it</button>
        </div>`;
    }
  } catch (e) {}

  app.innerHTML = `
    ${pinNote}
    <p class="hello">${hello}</p>
    <div class="tickets">${waiting}${items}</div>`;

  const ok = document.getElementById('pin-ok');
  if (ok) ok.addEventListener('click', () => {
    try { localStorage.removeItem(PIN_NOTE_KEY); } catch (e) {}
    ok.closest('.pin-note').remove();
  });
}

function startTimers() {
  stopTimers();
  tick = setInterval(() => {
    document.querySelectorAll('.clock[data-until]').forEach((el) => {
      const left = Number(el.dataset.until) - now();
      el.textContent = formatClock(left);
      if (left <= 0 && !refreshTimer) {
        // new pair just dropped (or the game closed): reload after a beat
        refreshTimer = setTimeout(async () => {
          refreshTimer = null;
          if (!location.hash.startsWith('#q/')) {
            await loadState().catch(() => {});
            renderList();
            if (state.closed) toast('Trivia is closed. Final scores are in.');
            else toast('Two new questions just dropped.');
          }
        }, 1200);
      }
    });
  }, 1000);
}
function stopTimers() {
  clearInterval(tick);
  tick = null;
}

// ---------- one question ----------

async function showQuestion(id) {
  tabs.hidden = false;
  stopTimers();
  window.scrollTo(0, 0);
  let q;
  try {
    q = await api(`/api/questions/${id}`);
  } catch (e) {
    if (e.handled) return;
    app.innerHTML = `${backLink()}<p class="empty">${escapeHtml(e.message)}</p>`;
    return;
  }
  renderQuestion(q, false);
}

function backLink() {
  return `<a class="back" href="#"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>Back to questions</a>`;
}

function renderQuestion(q, fresh) {
  const answered = q.result !== null;
  const locked = answered || q.closed;
  const total = state ? state.total : 24;

  const options = q.options.map((o) => {
    const picked = q.yourChoice === o.id;
    const isAnswer = q.answer !== null && q.answer === o.id;
    const cls = ['option', picked ? `picked ${q.result}` : '', isAnswer ? 'is-answer' : ''].join(' ');
    let note = '';
    if (picked) note = 'Your pick';
    if (isAnswer && !picked) note = 'Right answer';
    return `<li><button type="button" class="${cls}" role="radio" aria-checked="${picked}" data-id="${o.id}" ${locked ? 'disabled' : ''}>
        <span class="dot" aria-hidden="true"></span><span>${escapeHtml(o.text)}</span>${note ? `<span class="note">${note}</span>` : ''}
      </button></li>`;
  }).join('');

  const stamp = answered
    ? `<span class="stamp ${q.result} ${fresh ? 'fresh' : ''}">${q.result === 'right' ? 'Got it' : 'Missed'}</span>`
    : '';

  let footer;
  if (!locked) {
    footer = `<div class="sticky"><button class="btn" id="lock" type="button" disabled>Lock it in</button></div>
      <p class="result-line">Ties on the leaderboard go to whoever answered faster, timed from when you opened the question.</p>`;
  } else {
    const next = state && state.questions.find((x) => (x.status === 'new' || x.status === 'opened') && x.id !== q.id);
    let line = '';
    if (q.closed && q.answer === null) line = '';
    else if (!q.closed && q.result === 'wrong') line = '<p class="result-line">The right answer shows up here after the game closes.</p>';
    footer = `${line}<div class="after">
        ${next && !q.closed ? `<a class="btn" href="#q/${next.id}">Next question</a>` : ''}
        <a class="btn quiet" href="#">Back to questions</a>
      </div>`;
  }

  app.innerHTML = `
    ${backLink()}
    <article class="card${q.art ? ' has-art' : ''}">
      ${q.art ? `<img class="art" src="${q.art}" alt="${escapeHtml(q.alt)}" width="320" height="180">` : ''}
      <div class="count-row"><p class="count">Question ${q.number} of ${total}</p>${stamp}</div>
      <h2 id="qtext">${escapeHtml(q.text)}</h2>
    </article>
    <ul class="options" role="radiogroup" aria-labelledby="qtext">${options}</ul>
    ${footer}`;

  if (locked) return;

  let choice = null;
  const lock = document.getElementById('lock');
  app.querySelectorAll('.option').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.querySelectorAll('.option').forEach((b) => b.setAttribute('aria-checked', 'false'));
      btn.setAttribute('aria-checked', 'true');
      choice = Number(btn.dataset.id);
      lock.disabled = false;
    });
  });

  lock.addEventListener('click', async () => {
    if (choice === null) return;
    lock.disabled = true;
    lock.textContent = 'Locking it in…';
    try {
      const res = await api(`/api/questions/${q.id}/answer`, { method: 'POST', body: JSON.stringify({ choice }) });
      await loadState().catch(() => {});
      renderQuestion({ ...q, yourChoice: choice, result: res.result }, true);
    } catch (e) {
      if (e.handled) return;
      toast(e.message);
      if (e.status === 409 || e.status === 403) showQuestion(q.id);
      else { lock.disabled = false; lock.textContent = 'Lock it in'; }
    }
  });
}

// ---------- routing ----------

function route() {
  if (!token) return showJoin();
  const m = location.hash.match(/^#q\/(\d+)$/);
  if (m) return showQuestion(m[1]);
  return showList();
}

window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => {
  // phones pause pages in the background, so refresh when they come back
  if (document.visibilityState === 'visible' && token && !location.hash.startsWith('#q/')) showList();
});
route();
