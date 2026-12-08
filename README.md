# Rock Around the Tree

Holiday trivia for the Hard Rock Ottawa crew. 24 questions, two drop every hour, answers stay open for 24 hours after the last drop, live leaderboard.

## What's in here

| File | What it does |
| --- | --- |
| `server.js` | The whole backend. Players, drop schedule, answers, timing, live leaderboard, admin |
| `questions.json` | The 24 questions. `answer` is the position of the right option, counting from 0. `art` (optional) is a picture from `public/art/` shown on the question |
| `nickname.js` | Nickname rules and the profanity filter (English, French, plus your own words) |
| `public/` | The pages people see: `index.html` (play), `leaderboard.html`, `admin.html` |

No outside services. Data is one SQLite file. Fonts and music are built in.

## Run it on your computer

You need Node 22.13 or newer.

```bash
npm install
ADMIN_KEY=pick-something npm start
```

Open http://localhost:3000. Without `EVENT_START` it runs in test mode: the first six questions are open and a new pair drops every 10 minutes.

## Settings

| Variable | What it does | Example |
| --- | --- | --- |
| `EVENT_START` | When the first pair drops. Leave it out for test mode | `2026-12-19T12:00:00-05:00` |
| `DROP_EVERY_MINUTES` | Gap between drops in the real game (default 60) | `60` |
| `CLOSE_AFTER_LAST_MINUTES` | How long answers stay open after the last pair drops (default 1440, so 24 hours) | `1440` |
| `DEMO_BOTS` | Set to `1` to add 14 made-up players who answer as questions drop. Demos only | `1` |
| `TEST_DROP_MINUTES` | Gap between drops in test mode (default 10) | `2` |
| `ADMIN_KEY` | Password for `/admin`. Without it the admin page is off | a long random phrase |
| `DATA_DIR` | Where the database file lives (default `./data`) | `/data` |
| `PORT` | Set by the host automatically | |

The `-05:00` at the end of `EVENT_START` is Ottawa time in winter. Keep it.

## Put it online (Railway)

Railway runs Node apps from a GitHub repo and gives you a persistent disk, which this app needs for its database. The Hobby plan is $5 a month and that includes $5 of usage, which covers this app easily. Cancel it after the holidays.

1. Put this folder in a new **private** GitHub repo.
2. In Railway, choose New Project, then Deploy from GitHub repo, and pick the repo.
3. Right click the service, choose Attach Volume, and set the mount path to `/data`.
4. In the service Variables tab add `DATA_DIR=/data` and `ADMIN_KEY=...`. Leave `EVENT_START` out while testing.
5. In Settings, under Networking, click Generate Domain. That's your link.
6. Test it with a few coworkers.
7. Before the real day, change `DATA_DIR` to `/data/live` (a fresh, empty database) and add `EVENT_START` with the real date. Railway redeploys on its own.

Any host that runs Node with a persistent disk works the same way (Render with a disk, Fly.io with a volume, a small VPS). Hosts without a disk will lose the leaderboard every time the app restarts.

### Custom domain

If you'd rather have something like `trivia.yourdomain.ca`, add it under Settings, Networking, Custom Domain, and create the CNAME record Railway shows you at your domain registrar.

## Wiping test data

Point `DATA_DIR` at a new folder on the volume, like `/data/live`. The app starts with an empty database there. You can also remove players one by one from `/admin`.

## Before it starts

Until `EVENT_START`, the site shows a countdown and nobody can sign up. It switches to the sign up form on its own when the countdown ends, so you can post the QR codes early.

## On the day

- Put the link in a QR code on the break room screens and the schedule board.
- Open `/leaderboard` on a TV. It updates live and scales up on big screens.
- Players join with their real name (only you see it, in `/admin`), a nickname for the leaderboard, and a 4 digit PIN. Switching phones, they enter the same name and PIN.
- Someone forgot their PIN? Press Reset PIN next to them in `/admin`. The next PIN they enter with their name becomes the new one.
- Two people with the same name? The second one gets asked to add their department, like "Alex Smith, Slots".
- If a bad nickname slips through, remove that player in `/admin`.
- The game closes 24 hours after the last pair drops. Then `/admin` has the full ranking with times and a CSV of every answer.

## How ranking works

Most right answers wins. Ties go to the lower total time on right answers, where each answer's time runs from when the player opened that question to when they locked it in. The public leaderboard only shows right answers. Times live in `/admin` and in the CSV.

Players can't see right answers until the game closes, so nobody can pass them around during the day.
