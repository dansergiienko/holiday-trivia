// Holiday trivia server.
// One Node process serves the pages, the API and the live leaderboard.
// Data lives in a single SQLite file (DATA_DIR/trivia.db).

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const { checkNickname, cleanNickname, nicknameKey } = require('./nickname');

// ---------- settings ----------

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const QUESTIONS = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));
const PER_DROP = 2;
const DROPS = Math.ceil(QUESTIONS.length / PER_DROP);

// EVENT_START, e.g. 2026-12-19T12:00:00-05:00 (noon in Ottawa).
// Without it the site runs in test mode: the first three pairs are open
// right away and a new pair drops every TEST_DROP_MINUTES.
let schedule;
if (process.env.EVENT_START) {
  const start = Date.parse(process.env.EVENT_START);
  if (Number.isNaN(start)) throw new Error('EVENT_START is not a valid date');
  const every = (Number(process.env.DROP_EVERY_MINUTES) || 60) * 60000;
  schedule = { start, every, test: false };
} else {
  const every = (Number(process.env.TEST_DROP_MINUTES) || 10) * 60000;
  schedule = { start: Date.now() - 2 * every, every, test: true };
}
// Answers stay open for a while after the last pair drops (24 hours by default).
const CLOSE_AFTER_LAST_MINUTES = Number(process.env.CLOSE_AFTER_LAST_MINUTES) || 24 * 60;
schedule.lastDrop = schedule.start + (DROPS - 1) * schedule.every;
schedule.end = schedule.lastDrop + CLOSE_AFTER_LAST_MINUTES * 60000;

function unlockAt(q) {
  const index = QUESTIONS.findIndex((x) => x.id === q.id);
  return schedule.start + Math.floor(index / PER_DROP) * schedule.every;
}
function isUnlocked(q, now = Date.now()) {
  return now >= unlockAt(q);
}
function isClosed(now = Date.now()) {
  return now >= schedule.end;
}
function nextDropAt(now = Date.now()) {
  for (let i = 0; i < DROPS; i++) {
    const t = schedule.start + i * schedule.every;
    if (t > now) return t;
  }
  return null;
}

// ---------- database ----------

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'trivia.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS players (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_no   TEXT NOT NULL UNIQUE,
    nickname      TEXT NOT NULL,
    nickname_key  TEXT NOT NULL UNIQUE,
    token_hash    TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS opens (
    player_id    INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    question_id  INTEGER NOT NULL,
    opened_at    INTEGER NOT NULL,
    PRIMARY KEY (player_id, question_id)
  );
  CREATE TABLE IF NOT EXISTS answers (
    player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    question_id    INTEGER NOT NULL,
    choice         INTEGER NOT NULL,
    is_correct     INTEGER NOT NULL,
    opened_at      INTEGER NOT NULL,
    answered_at    INTEGER NOT NULL,
    answer_ms      INTEGER NOT NULL,  -- from opening the question to answering
    since_drop_ms  INTEGER NOT NULL,  -- from the question dropping to answering
    PRIMARY KEY (player_id, question_id)
  );
`);

const sql = {
  playerByToken: db.prepare('SELECT * FROM players WHERE token_hash = ?'),
  playerByEmployee: db.prepare('SELECT * FROM players WHERE employee_no = ?'),
  playerByNickKey: db.prepare('SELECT * FROM players WHERE nickname_key = ?'),
  insertPlayer: db.prepare(
    'INSERT INTO players (employee_no, nickname, nickname_key, token_hash, created_at) VALUES (?, ?, ?, ?, ?)'
  ),
  setToken: db.prepare('UPDATE players SET token_hash = ? WHERE id = ?'),
  deletePlayer: db.prepare('DELETE FROM players WHERE id = ?'),
  open: db.prepare('INSERT OR IGNORE INTO opens (player_id, question_id, opened_at) VALUES (?, ?, ?)'),
  getOpen: db.prepare('SELECT opened_at FROM opens WHERE player_id = ? AND question_id = ?'),
  opensFor: db.prepare('SELECT question_id FROM opens WHERE player_id = ?'),
  answersFor: db.prepare('SELECT question_id, choice, is_correct FROM answers WHERE player_id = ?'),
  getAnswer: db.prepare('SELECT * FROM answers WHERE player_id = ? AND question_id = ?'),
  insertAnswer: db.prepare(`
    INSERT INTO answers (player_id, question_id, choice, is_correct, opened_at, answered_at, answer_ms, since_drop_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
  standings: db.prepare(`
    SELECT p.id, p.nickname, p.employee_no, p.created_at,
           COUNT(a.question_id)                                   AS answered,
           COALESCE(SUM(a.is_correct), 0)                         AS correct,
           COALESCE(SUM(CASE WHEN a.is_correct THEN a.answer_ms END), 0) AS correct_ms,
           COALESCE(SUM(a.answer_ms), 0)                          AS total_ms
    FROM players p
    LEFT JOIN answers a ON a.player_id = p.id
    GROUP BY p.id
    ORDER BY correct DESC, correct_ms ASC, total_ms ASC, p.created_at ASC
  `),
};

// ---------- helpers ----------

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Same player always sees the same (shuffled) option order for a question.
function shuffledOrder(playerId, questionId, n) {
  let seed = parseInt(hash(`${playerId}:${questionId}`).slice(0, 8), 16);
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function publicLeaderboard() {
  const rows = sql.standings.all().filter((r) => r.answered > 0);
  return rows.map((r, i) => ({ rank: i + 1, id: r.id, nickname: r.nickname, correct: r.correct }));
}

// ---------- app ----------

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '10kb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  next();
});

function auth(req, res, next) {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const player = token && sql.playerByToken.get(hash(token));
  if (!player) return res.status(401).json({ error: 'Please join the game first.' });
  req.player = player;
  next();
}

app.get('/api/config', (req, res) => {
  res.json({
    serverNow: Date.now(),
    start: schedule.start,
    end: schedule.end,
    lastDrop: schedule.lastDrop,
    every: schedule.every,
    total: QUESTIONS.length,
    test: schedule.test,
  });
});

app.post('/api/join', (req, res) => {
  const employeeNo = String(req.body.employeeNo || '').replace(/\s+/g, '');
  const nickname = cleanNickname(req.body.nickname);

  if (!/^\d{3,10}$/.test(employeeNo)) {
    return res.status(400).json({ field: 'employeeNo', error: 'Enter your employee number using digits only.' });
  }

  const existing = sql.playerByEmployee.get(employeeNo);
  if (existing) {
    // Same person on a new phone: same number and same nickname lets them back in.
    if (nicknameKey(nickname) === existing.nickname_key) {
      const token = crypto.randomBytes(24).toString('hex');
      sql.setToken.run(hash(token), existing.id);
      return res.json({ token, player: { id: existing.id, nickname: existing.nickname }, returning: true });
    }
    return res.status(409).json({
      field: 'employeeNo',
      error: 'That employee number is already playing. Use the same nickname you picked before to get back in.',
    });
  }

  const problem = checkNickname(nickname);
  if (problem) return res.status(400).json({ field: 'nickname', error: problem });

  const key = nicknameKey(nickname);
  if (sql.playerByNickKey.get(key)) {
    return res.status(409).json({ field: 'nickname', error: 'Someone already has that nickname. Try another one.' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  const info = sql.insertPlayer.run(employeeNo, nickname, key, hash(token), Date.now());
  broadcastSoon();
  res.json({ token, player: { id: Number(info.lastInsertRowid), nickname } });
});

app.get('/api/state', auth, (req, res) => {
  const now = Date.now();
  const opened = new Set(sql.opensFor.all(req.player.id).map((r) => r.question_id));
  const answered = new Map(sql.answersFor.all(req.player.id).map((r) => [r.question_id, r]));

  const questions = QUESTIONS.filter((q) => isUnlocked(q, now)).map((q, i) => {
    const a = answered.get(q.id);
    return {
      id: q.id,
      number: QUESTIONS.indexOf(q) + 1,
      droppedAt: unlockAt(q),
      status: a ? (a.is_correct ? 'right' : 'wrong') : opened.has(q.id) ? 'opened' : 'new',
    };
  });

  const correct = [...answered.values()].filter((a) => a.is_correct).length;
  res.json({
    serverNow: now,
    player: { id: req.player.id, nickname: req.player.nickname },
    questions,
    correct,
    answered: answered.size,
    total: QUESTIONS.length,
    nextDropAt: nextDropAt(now),
    closed: isClosed(now),
    end: schedule.end,
  });
});

app.get('/api/questions/:id', auth, (req, res) => {
  const q = QUESTIONS.find((x) => x.id === Number(req.params.id));
  const now = Date.now();
  if (!q || !isUnlocked(q, now)) return res.status(404).json({ error: "That question hasn't dropped yet." });

  const closed = isClosed(now);
  const answer = sql.getAnswer.get(req.player.id, q.id);
  if (!answer && !closed) sql.open.run(req.player.id, q.id, now);

  const order = shuffledOrder(req.player.id, q.id, q.options.length);
  res.json({
    id: q.id,
    number: QUESTIONS.indexOf(q) + 1,
    text: q.text,
    art: q.art ? `/art/${q.art}` : null,
    alt: q.alt || '',
    options: order.map((i) => ({ id: i, text: q.options[i] })),
    yourChoice: answer ? answer.choice : null,
    result: answer ? (answer.is_correct ? 'right' : 'wrong') : null,
    // The right answer stays hidden until the game closes at the end of the day.
    answer: closed ? q.answer : null,
    closed,
  });
});

app.post('/api/questions/:id/answer', auth, (req, res) => {
  const q = QUESTIONS.find((x) => x.id === Number(req.params.id));
  const now = Date.now();
  if (!q || !isUnlocked(q, now)) return res.status(404).json({ error: "That question hasn't dropped yet." });
  if (isClosed(now)) return res.status(403).json({ error: 'Trivia is closed. Check the final leaderboard.' });

  const choice = Number(req.body.choice);
  if (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length) {
    return res.status(400).json({ error: 'Pick one of the answers.' });
  }
  if (sql.getAnswer.get(req.player.id, q.id)) {
    return res.status(409).json({ error: 'You already answered this one.' });
  }

  // The timer starts when the question is opened, so an answer has to follow an open.
  const open = sql.getOpen.get(req.player.id, q.id);
  if (!open) return res.status(409).json({ error: 'Open the question before answering it.' });
  const openedAt = open.opened_at;
  const isCorrect = choice === q.answer ? 1 : 0;
  try {
    sql.insertAnswer.run(req.player.id, q.id, choice, isCorrect, openedAt, now, now - openedAt, now - unlockAt(q));
  } catch (e) {
    return res.status(409).json({ error: 'You already answered this one.' });
  }
  broadcastSoon();
  res.json({ result: isCorrect ? 'right' : 'wrong' });
});

app.get('/api/leaderboard', (req, res) => {
  res.json({ rows: publicLeaderboard(), closed: isClosed(), end: schedule.end, serverNow: Date.now() });
});

// Live updates with Server-Sent Events.
const listeners = new Set();
app.get('/api/leaderboard/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(`retry: 5000\ndata: ${JSON.stringify({ rows: publicLeaderboard(), closed: isClosed() })}\n\n`);
  listeners.add(res);
  req.on('close', () => listeners.delete(res));
});
setInterval(() => {
  for (const res of listeners) res.write(': ping\n\n');
}, 25000);

let broadcastTimer = null;
function broadcastSoon() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    const payload = `data: ${JSON.stringify({ rows: publicLeaderboard(), closed: isClosed() })}\n\n`;
    for (const res of listeners) res.write(payload);
  }, 400);
}
// Push one update when the game closes so screens show the final state.
const untilEnd = schedule.end - Date.now();
if (untilEnd > 0 && untilEnd < 2 ** 31 - 1) setTimeout(broadcastSoon, untilEnd + 500);

// ---------- demo players ----------
// With DEMO_BOTS=1 the server adds made-up players who answer questions as
// they drop, so the leaderboard moves during a demo. Their employee numbers
// start with "demo" so they can never clash with real ones. Never turn this
// on for the real game.

const BOTS = [
  ['Blackjack Frost', 0.85], ['Slot Claus', 0.8], ['Jingle Jackpot', 0.75],
  ['Mistletoe Max', 0.7], ['Tinsel Tina', 0.7], ['Rockin Robin', 0.65],
  ['Dasher Dee', 0.6], ['Snowday Sam', 0.6], ['Comet Carla', 0.55],
  ['Frosty Fives', 0.55], ['Holly Jolly', 0.5], ['Eggnog Ed', 0.45],
  ['Cocoa Kai', 0.45], ['Gingersnap Gus', 0.4],
];

if (process.env.DEMO_BOTS === '1') {
  const bots = BOTS.map(([nickname, skill], i) => {
    const employeeNo = `demo${String(i + 1).padStart(2, '0')}`;
    let p = sql.playerByEmployee.get(employeeNo);
    if (!p) {
      sql.insertPlayer.run(employeeNo, nickname, nicknameKey(nickname), hash(crypto.randomBytes(16).toString('hex')), Date.now());
      p = sql.playerByEmployee.get(employeeNo);
    }
    return { id: p.id, skill };
  });

  const TICK_MS = (Number(process.env.DEMO_BOT_TICK_SECONDS) || 20) * 1000;
  setInterval(() => {
    const now = Date.now();
    if (isClosed(now)) return;
    const open = QUESTIONS.filter((q) => isUnlocked(q, now));
    if (!open.length) return;
    let changed = false;
    for (const bot of bots) {
      if (Math.random() > 0.12) continue; // most ticks, a bot is busy elsewhere
      const done = new Set(sql.answersFor.all(bot.id).map((a) => a.question_id));
      const left = open.filter((q) => !done.has(q.id));
      if (!left.length) continue;
      const q = left[Math.floor(Math.random() * left.length)];
      const right = Math.random() < bot.skill;
      const wrong = [...q.options.keys()].filter((i) => i !== q.answer);
      const choice = right ? q.answer : wrong[Math.floor(Math.random() * wrong.length)];
      const openedAt = now - (6000 + Math.floor(Math.random() * 45000));
      sql.open.run(bot.id, q.id, openedAt);
      try {
        sql.insertAnswer.run(bot.id, q.id, choice, right ? 1 : 0, openedAt, now, now - openedAt, now - unlockAt(q));
        changed = true;
      } catch (e) {}
    }
    if (changed) broadcastSoon();
  }, TICK_MS);
  console.log(`Demo players on: ${bots.length} made-up players will answer as questions drop`);
}

// ---------- admin ----------

function adminOnly(req, res, next) {
  const key = req.get('x-admin-key') || req.query.key || '';
  if (!ADMIN_KEY) return res.status(503).json({ error: 'Set ADMIN_KEY on the server to use this page.' });
  const a = Buffer.from(hash(key));
  const b = Buffer.from(hash(ADMIN_KEY));
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Wrong admin key.' });
  next();
}

app.get('/api/admin/players', adminOnly, (req, res) => {
  const rows = sql.standings.all().map((r, i) => ({
    position: i + 1,
    id: r.id,
    nickname: r.nickname,
    employeeNo: r.employee_no,
    answered: r.answered,
    correct: r.correct,
    correctSeconds: Math.round(r.correct_ms / 100) / 10,
    totalSeconds: Math.round(r.total_ms / 100) / 10,
    joinedAt: new Date(r.created_at).toISOString(),
  }));
  res.json({ rows, schedule: { start: schedule.start, lastDrop: schedule.lastDrop, end: schedule.end, every: schedule.every, test: schedule.test } });
});

app.get('/api/admin/answers.csv', adminOnly, (req, res) => {
  const rows = db.prepare(`
    SELECT p.employee_no, p.nickname, a.question_id, a.choice, a.is_correct,
           a.opened_at, a.answered_at, a.answer_ms, a.since_drop_ms
    FROM answers a JOIN players p ON p.id = a.player_id
    ORDER BY p.nickname, a.question_id`).all();
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const header = 'employee_no,nickname,question,picked,correct,opened_at,answered_at,answer_seconds,seconds_after_drop';
  const lines = rows.map((r) => {
    const q = QUESTIONS.find((x) => x.id === r.question_id);
    return [
      esc(r.employee_no), esc(r.nickname), r.question_id, esc(q ? q.options[r.choice] : r.choice),
      r.is_correct ? 'yes' : 'no', new Date(r.opened_at).toISOString(), new Date(r.answered_at).toISOString(),
      (r.answer_ms / 1000).toFixed(1), (r.since_drop_ms / 1000).toFixed(1),
    ].join(',');
  });
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', 'attachment; filename="trivia-answers.csv"');
  res.send([header, ...lines].join('\n'));
});

app.delete('/api/admin/players/:id', adminOnly, (req, res) => {
  sql.deletePlayer.run(Number(req.params.id));
  broadcastSoon();
  res.json({ ok: true });
});

// ---------- pages ----------

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.listen(PORT, () => {
  const fmt = (t) => new Date(t).toLocaleString('en-CA', { timeZone: 'America/Toronto' });
  console.log(`Trivia running on port ${PORT}`);
  console.log(schedule.test
    ? `Test mode: a new pair every ${schedule.every / 60000} min, closes ${fmt(schedule.end)}`
    : `First drop ${fmt(schedule.start)}, last drop ${fmt(schedule.lastDrop)}, closes ${fmt(schedule.end)} (Ottawa time)`);
});
