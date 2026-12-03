// Live leaderboard. Works signed in or not, so it can run on a TV too.

const board = document.getElementById('board');
const live = document.getElementById('live');
const note = document.getElementById('board-note');

let me = null;
try { me = JSON.parse(localStorage.getItem('trivia-player') || 'null'); } catch (e) {}

let lastRanks = new Map();

function render({ rows, closed }) {
  if (closed) note.textContent = 'Final standings. Ties went to whoever answered faster.';

  if (!rows.length) {
    board.innerHTML = '<li class="empty">Nobody has answered yet. First right answer takes the top spot.</li>';
    return;
  }

  board.innerHTML = rows.map((r) => {
    const classes = ['row'];
    if (r.rank <= 3) classes.push('top');
    if (me && r.id === me.id) classes.push('me');
    const before = lastRanks.get(r.id);
    if (before && before > r.rank) classes.push('bump');
    return `<li class="${classes.join(' ')}">
        <span class="rank">${r.rank}</span>
        <span class="name">${escapeHtml(r.nickname)}</span>
        <span class="score">${r.correct}<small>right</small></span>
      </li>`;
  }).join('');

  lastRanks = new Map(rows.map((r) => [r.id, r.rank]));

  const mine = me && board.querySelector('.row.me');
  if (mine && !render.scrolled && mine.getBoundingClientRect().top > window.innerHeight) {
    render.scrolled = true;
    mine.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function setLive(on) {
  live.classList.toggle('off', !on);
  live.querySelector('span').textContent = on ? 'Live' : 'Reconnecting';
}

async function poll() {
  try {
    const data = await fetch('/api/leaderboard').then((r) => r.json());
    render(data);
  } catch (e) {}
}

function connect() {
  if (!('EventSource' in window)) {
    poll();
    setInterval(poll, 15000);
    return;
  }
  const es = new EventSource('/api/leaderboard/stream');
  es.onopen = () => setLive(true);
  es.onmessage = (e) => { setLive(true); render(JSON.parse(e.data)); };
  es.onerror = () => setLive(false); // the browser retries on its own
}

poll();
connect();
