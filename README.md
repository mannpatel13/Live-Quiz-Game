# QuizPulse — Real-Time Live Quiz Game with QuizShield

QuizPulse is a full-stack, real-time multiplayer live quiz application built with React, Vite, Tailwind CSS, Node.js, Express, Socket.IO, and SQLite (`better-sqlite3`). It features a crisp light-theme SaaS interface, authoritative server-side timers, fair speed-based scoring, Web Audio API sound effects, and **QuizShield** smart reconnection.

---

## Features

- **Host Studio & Live Console**
  - Protected by Host Login (`hosts` SQLite table with salted `scrypt` password hashing and HMAC tokens).
  - Create, edit, and delete quizzes with custom titles and descriptions.
  - Add, edit, and delete 4-option multiple-choice questions with configurable duration (default `15s`).
  - Pre-seeded sample demo quiz (*Tech & Speed Trivia Showdown*) ready to host immediately.
  - Unique 6-digit Game PIN generation and shareable join link.
  - Automatic sequential question progression, live lobby roster, connected/disconnected player monitor, synchronized countdown timer, live answer counter, real-time leaderboard, Total Quiz Time, and final rankings podium.
- **Mobile-First Player Experience**
  - Join via 6-digit Game PIN + unique display name.
  - Waiting room, large responsive question cards, and colorful tap-friendly answer options (A, B, C, D).
  - Server-synchronized circular countdown timer.
  - Instant answer accepted/rejected confirmation without leaking the correct answer early.
  - Post-question answer feedback, animated score & rank updates, live leaderboard, and confetti celebration on completion.
- **QuizShield Smart Reconnection**
  - Persistent unique player ID (`player_uid`) and active session metadata stored in `localStorage`.
  - Automatic identity, score, rank, active question, remaining deadline, and answer-status restoration on refresh or network drop.
  - Prevents duplicate player creation and duplicate/late answer submissions using SQLite `UNIQUE` constraints and server-side timestamps.
  - Displays live `Connected`, `Reconnecting`, and `Disconnected` badges on both player and host screens.
- **Web Audio Sound Effects & Animations**
  - Zero-dependency Web Audio API synthesized tones for player join, new question, 3-2-1 countdown ticks, correct/wrong feedback, timer expiration, leaderboard updates, and quiz completion.
  - Sound ON/OFF toggle, volume slider, autoplay unlock, and overlap cooldown protection.
  - Respects `prefers-reduced-motion`.

---

## Technology Stack

- **Frontend:** React 19, Vite, Tailwind CSS v4, Lucide React, Socket.IO Client, `canvas-confetti`
- **Backend:** Node.js, Express, Socket.IO
- **Database:** SQLite via `better-sqlite3` (zero external database server required)

---

## Installation

1. Ensure **Node.js** (v18+ recommended) is installed.
2. From the project root folder, install all dependencies:

```bash
npm run install:all
```

*(Note on Windows PowerShell: if `npm` scripts are restricted by execution policy, use `npm.cmd run install:all` or run inside Command Prompt / Git Bash.)*

---

## Local Running Instructions

Start both the backend server and frontend dev server with one command:

```bash
npm run dev
```

*(Or `npm.cmd run dev` in PowerShell.)*

- **Frontend URL:** [http://localhost:5173](http://localhost:5173)
- **Backend API & Socket.IO:** [http://localhost:5000](http://localhost:5000)
- **SQLite Database:** Automatically created and seeded at `database/quiz.db` on first startup.

---

## Host Instructions

1. Open [http://localhost:5173](http://localhost:5173) and click **Host** in the top navigation bar.
2. Sign in with the host credentials (default seeded account: username `admin`, password `admin123` — you can change this anytime inside Host Studio via **Password**).
3. Select the pre-seeded **Tech & Speed Trivia Showdown** quiz or click **Create New Quiz** to build your own and add questions (default `15s` per question).
4. Click **Host Live Game** to generate a unique 6-digit Game PIN.
5. Share the Game PIN (or copy the `?pin=...` invite link) with players.
6. Watch players appear in the lobby, then click **Start Quiz Now**.
7. Questions advance automatically in sequence after each question's timer expires and results display, ending automatically with final rankings and **Total Quiz Time** after the last question.

---

## Player Instructions

1. Open [http://localhost:5173](http://localhost:5173) (on desktop or mobile).
2. Enter the 6-digit **Game PIN** and your **Display Name**, then click **Join Game**.
3. Wait in the lobby until the host starts the quiz.
4. Tap one of the four answer options (**A, B, C, D**) before the timer reaches `0`.
5. Wait for the question timer to expire to see whether your answer was correct, your speed-bonus points, and the updated leaderboard.
6. If you accidentally refresh the page, **QuizShield** will automatically restore your session and score!

---

## Database Explanation

SQLite (`database/quiz.db`) is initialized automatically from `database/schema.sql` with foreign keys and WAL mode enabled:

- `quizzes` — Quiz metadata (`id`, `title`, `description`, timestamps).
- `questions` — Multiple-choice questions linked to a quiz (`question_text`, `option_a`..`option_d`, `correct_option`, `duration_seconds`, `order_index`).
- `game_sessions` — Live hosted game instances (`quiz_id`, unique `pin`, `host_token`, `status`, `current_question_index`, `question_started_at`, `question_deadline`).
- `game_players` — Players per session (`session_id`, `player_uid`, `display_name`, `score`, `connected`, `last_seen_at`), enforced with `UNIQUE(session_id, player_uid)` and `UNIQUE(session_id, display_name)`.
- `answers` — Submitted answers (`session_id`, `question_id`, `player_id`, `selected_option`, `is_correct`, `points_awarded`, `response_time_ms`, `submitted_at`), enforced with `UNIQUE(session_id, question_id, player_id)` to prevent duplicate submissions at the database layer.

---

## Socket.IO Event Flow

1. **Lobby & Joining:** `player_join` -> server validates PIN, session state, and unique name -> emits `player_joined` and updated `leaderboard` to `session:<pin>`.
2. **Start & Questions:** `host_start_quiz` / `host_next_question` -> server sets authoritative `question_started_at` and `question_deadline` -> broadcasts `question_started` (without `correctOption`).
3. **Answer Submission:** `submit_answer` -> server checks `status === 'question_open'`, `submittedAt <= question_deadline`, and no duplicate answer -> calculates score and emits `answer_progress` to host.
4. **Question Closure:** Server timer expires (or host calls `host_close_question`) -> broadcasts `question_ended` with `correctOption`, `optionCounts`, `playerResults`, and `leaderboard`.
5. **QuizShield Reconnection:** `player_reconnect` -> server verifies `(session_id, player_uid)` -> marks `connected = 1`, notifies room via `player_status_changed`, and returns full active state + remaining deadline.
6. **Completion:** `host_end_quiz` (or advancing past last question) -> broadcasts `quiz_finished` with final rankings.

---

## Scoring Formula

All scores are calculated strictly on the backend using server timestamps:

$$\text{Score} = 100 + \left\lfloor \frac{\text{remainingTime}}{\text{totalQuestionTime}} \times 100 \right\rfloor$$

- **Correct answer:** `100` base points + up to `100` speed bonus points (**maximum 200 points** per question).
- **Incorrect answer:** `0` points.
- **Late answer (after server deadline):** Rejected (`0` points).
- **Duplicate answer:** Rejected at both application and SQLite `UNIQUE` constraint levels.

---

## QuizShield Explanation

QuizShield ensures players never lose their progress during unstable network conditions or accidental browser refreshes:

1. A persistent `playerUid` is generated and stored in `localStorage`, along with the active `{ pin, displayName, playerUid }`.
2. On page reload or socket reconnect, the client emits `player_reconnect` with `{ pin, playerUid }`.
3. The backend verifies the identity in SQLite (`game_players`), marks the player as `connected = 1`, and returns the authoritative state: score, rank, active question, server-synchronized `questionDeadline`, and whether the player already answered the current question.
4. Browser storage is never trusted for scores or authorization — SQLite and server timestamps remain the single source of truth.

---

## Testing Instructions

Run the automated end-to-end verification script (tests REST APIs, Socket.IO host/player lifecycle, speed scoring, duplicate rejection, late rejection, and QuizShield reconnection):

```bash
node tests/e2e-verify.mjs
```

Manual multi-window test:
1. Open Window 1 (`http://localhost:5173`) -> **Host** -> launch the demo quiz.
2. Open Window 2 (`http://localhost:5173`, normal window) and Window 3 (`http://localhost:5173`, Incognito/Private window) -> **Play** -> join with the Game PIN using two different names.
3. Start the quiz, answer at different speeds, refresh Window 2 mid-game to observe QuizShield restoration, and verify final rankings.

---

## 100,000 Player Scalability Design (Proposed Architecture)

> **Note:** The local MVP runs on a single Node.js process with SQLite for simplicity and zero-setup local use. The bullets below describe a **proposed production architecture** for scaling to 100,000+ concurrent connections — **not** a completed 100,000-player load test.

- **Horizontal Node.js Server Instances:** Run stateless Node.js / Socket.IO worker pods behind an L4/L7 load balancer (e.g., NGINX or Envoy) with WebSocket upgrade support and sticky sessions for initial handshakes.
- **Redis Socket.IO Adapter:** Connect all Node.js instances via `@socket.io/redis-adapter` (backed by clustered Redis Pub/Sub) so room broadcasts (`question_started`, `question_ended`) fan out across every node simultaneously.
- **Shared Authoritative Game State & Deadlines:** Store active session state, question start/deadline timestamps, and per-question answer locks (`SETNX`) in Redis instead of single-process memory, ensuring consistent deadline enforcement regardless of which node receives `submit_answer`.
- **Redis Sorted Sets for Real-Time Leaderboards:** Maintain live session rankings in Redis `ZSET`s (`ZINCRBY` on accepted answers, `ZREVRANGE` for Top-N queries) to deliver $O(\log N)$ leaderboard updates without hammering the relational database.
- **Database Persistence & Write Batching:** Replace SQLite with PostgreSQL (or CockroachDB) and buffer high-volume `answers` writes through an asynchronous queue/worker (e.g., Redis Streams / BullMQ) using batched multi-row `INSERT`s so answer spikes never block the Socket.IO event loop.
- **Load Balancing & Performance Testing:** Configure OS file-descriptor limits (`ulimit -n`), tune keep-alive timeouts, broadcast compact binary/JSON payloads (and Top-10 leaderboard slices rather than 100k-row arrays), and validate capacity progressively using Artillery or k6 WebSocket load tests.

---

## Known Limitations

- Single-node SQLite (`better-sqlite3`) and in-memory `setTimeout` timers are designed for local/classroom-scale sessions rather than multi-server horizontal scaling.
- Designed for a single host organization account (`admin` seeded by default; password changeable inside Host Studio) rather than multi-tenant public host registration.
- Browser tabs sharing the same normal browser profile share `localStorage`; use an Incognito/Private window or a second browser profile when testing multiple simultaneous players on the same computer.

---

## GitHub Publishing Instructions

When you are ready to publish this project to GitHub (do **not** commit `node_modules/` or `database/*.db` — they are already excluded in `.gitignore`):

```bash
git init
git add .
git commit -m "Initial commit: QuizPulse Live Quiz Game with QuizShield"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/live-quiz-game.git
git push -u origin main
```
