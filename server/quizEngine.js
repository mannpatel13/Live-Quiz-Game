import db from './db.js';
import crypto from 'node:crypto';

/**
 * In-memory timers for active question deadlines.
 * Authoritative state lives in SQLite; timers trigger question closure at exact server deadline.
 */
const activeTimers = new Map(); // sessionId -> Timeout

export function generateUniquePin() {
  const checkStmt = db.prepare(
    "SELECT id FROM game_sessions WHERE pin = ? AND status != 'finished'"
  );
  for (let attempt = 0; attempt < 50; attempt++) {
    const pin = String(Math.floor(100000 + Math.random() * 900000));
    if (!checkStmt.get(pin)) {
      return pin;
    }
  }
  return String(Date.now()).slice(-6);
}

export function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

export function getQuizQuestions(quizId) {
  return db
    .prepare(
      'SELECT * FROM questions WHERE quiz_id = ? ORDER BY order_index ASC, id ASC'
    )
    .all(quizId);
}

export function getSessionByPin(pin) {
  return db
    .prepare(
      `SELECT gs.*, q.title AS quiz_title, q.description AS quiz_description
       FROM game_sessions gs
       JOIN quizzes q ON q.id = gs.quiz_id
       WHERE gs.pin = ?`
    )
    .get(String(pin).trim());
}

export function getLeaderboard(sessionId) {
  const rows = db
    .prepare(
      `SELECT
         gp.id,
         gp.player_uid,
         gp.display_name,
         gp.score,
         gp.connected,
         gp.last_seen_at,
         gp.joined_at,
         (SELECT COUNT(*) FROM answers a WHERE a.player_id = gp.id AND a.is_correct = 1) AS correct_count,
         (SELECT COUNT(*) FROM answers a WHERE a.player_id = gp.id) AS answered_count
       FROM game_players gp
       WHERE gp.session_id = ?
       ORDER BY gp.score DESC, gp.joined_at ASC, gp.id ASC`
    )
    .all(sessionId);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    id: row.id,
    playerUid: row.player_uid,
    displayName: row.display_name,
    score: row.score,
    connected: Boolean(row.connected),
    lastSeenAt: row.last_seen_at,
    correctCount: row.correct_count,
    answeredCount: row.answered_count,
  }));
}

export function sanitizeQuestionForPlayer(question, index, totalQuestions, startedAt, deadline) {
  return {
    id: question.id,
    index,
    totalQuestions,
    questionText: question.question_text,
    options: [
      question.option_a,
      question.option_b,
      question.option_c,
      question.option_d,
    ],
    durationSeconds: question.duration_seconds,
    startedAt,
    deadline,
    serverTime: Date.now(),
  };
}

export function getQuestionAnswerStats(sessionId, questionId) {
  const answers = db
    .prepare(
      `SELECT a.*, gp.display_name
       FROM answers a
       JOIN game_players gp ON gp.id = a.player_id
       WHERE a.session_id = ? AND a.question_id = ?`
    )
    .all(sessionId, questionId);

  const optionCounts = [0, 0, 0, 0];
  const playerResults = {};
  for (const ans of answers) {
    if (ans.selected_option >= 0 && ans.selected_option <= 3) {
      optionCounts[ans.selected_option] += 1;
    }
    playerResults[ans.player_id] = {
      selectedOption: ans.selected_option,
      isCorrect: Boolean(ans.is_correct),
      pointsAwarded: ans.points_awarded,
      responseTimeMs: ans.response_time_ms,
    };
  }

  return {
    totalAnswered: answers.length,
    optionCounts,
    playerResults,
  };
}

export const AUTO_ADVANCE_DELAY_MS = 3000;
const autoAdvanceTimers = new Map(); // sessionId -> Timeout

export function clearSessionTimer(sessionId) {
  const timer = activeTimers.get(sessionId);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(sessionId);
  }
  const advTimer = autoAdvanceTimers.get(sessionId);
  if (advTimer) {
    clearTimeout(advTimer);
    autoAdvanceTimers.delete(sessionId);
  }
}

export function closeQuestion(io, sessionId, { autoAdvance = true } = {}) {
  clearSessionTimer(sessionId);

  const session = db
    .prepare('SELECT * FROM game_sessions WHERE id = ?')
    .get(sessionId);
  if (!session || session.status !== 'question_open') {
    return null;
  }

  db.prepare(
    "UPDATE game_sessions SET status = 'question_closed' WHERE id = ?"
  ).run(sessionId);

  const questions = getQuizQuestions(session.quiz_id);
  const currentQ = questions[session.current_question_index];
  if (!currentQ) return null;

  const stats = getQuestionAnswerStats(sessionId, currentQ.id);
  const leaderboard = getLeaderboard(sessionId);
  const isLastQuestion = session.current_question_index >= questions.length - 1;
  const now = Date.now();
  const nextQuestionAt = autoAdvance ? now + AUTO_ADVANCE_DELAY_MS : null;

  const payload = {
    pin: session.pin,
    questionId: currentQ.id,
    questionIndex: session.current_question_index,
    totalQuestions: questions.length,
    correctOption: currentQ.correct_option,
    optionCounts: stats.optionCounts,
    totalAnswered: stats.totalAnswered,
    playerResults: stats.playerResults,
    leaderboard,
    isLastQuestion,
    autoAdvanceMs: autoAdvance ? AUTO_ADVANCE_DELAY_MS : 0,
    nextQuestionAt,
    serverTime: now,
  };

  io.to(`session:${session.pin}`).emit('question_ended', payload);
  io.to(`session:${session.pin}`).emit('leaderboard_updated', {
    leaderboard,
    serverTime: now,
  });

  if (autoAdvance) {
    const nextIndex = session.current_question_index + 1;
    const advTimer = setTimeout(() => {
      autoAdvanceTimers.delete(sessionId);
      const latest = db
        .prepare('SELECT * FROM game_sessions WHERE id = ?')
        .get(sessionId);
      if (!latest || latest.status !== 'question_closed') return;
      if (nextIndex >= questions.length) {
        finishQuizSession(io, sessionId);
      } else {
        startQuestionAtIndex(io, sessionId, nextIndex);
      }
    }, AUTO_ADVANCE_DELAY_MS);
    autoAdvanceTimers.set(sessionId, advTimer);
  }

  return payload;
}

export function startQuestionAtIndex(io, sessionId, questionIndex) {
  clearSessionTimer(sessionId);

  const session = db
    .prepare('SELECT * FROM game_sessions WHERE id = ?')
    .get(sessionId);
  if (!session) return { error: 'Session not found' };
  if (session.status === 'finished') return { error: 'Quiz has already finished' };

  const questions = getQuizQuestions(session.quiz_id);
  if (questions.length === 0) return { error: 'Quiz has no questions' };
  if (questionIndex < 0 || questionIndex >= questions.length) {
    return { error: 'Invalid question index' };
  }

  const question = questions[questionIndex];
  const now = Date.now();
  const durationMs = question.duration_seconds * 1000;
  const deadline = now + durationMs;

  db.prepare(
    `UPDATE game_sessions
     SET status = 'question_open',
         current_question_index = ?,
         question_started_at = ?,
         question_deadline = ?,
         started_at_ms = COALESCE(started_at_ms, ?),
         started_at = COALESCE(started_at, datetime('now'))
     WHERE id = ?`
  ).run(questionIndex, now, deadline, now, sessionId);

  // Schedule authoritative server-side expiration
  const timer = setTimeout(() => {
    closeQuestion(io, sessionId, { autoAdvance: true });
  }, durationMs);
  activeTimers.set(sessionId, timer);

  const questionPayload = sanitizeQuestionForPlayer(
    question,
    questionIndex,
    questions.length,
    now,
    deadline
  );

  // Broadcast to all players and host (no correctOption leaked!)
  io.to(`session:${session.pin}`).emit('question_started', {
    ...questionPayload,
    answeredCount: 0,
    totalPlayers: getLeaderboard(sessionId).length,
  });

  // Also send host-only metadata (so host can see answer count & optionally correct answer preview on host view)
  io.to(`host:${session.pin}`).emit('host_question_meta', {
    questionId: question.id,
    correctOption: question.correct_option,
    answeredCount: 0,
  });

  return { ok: true, questionPayload };
}

export function finishQuizSession(io, sessionId) {
  clearSessionTimer(sessionId);

  const session = db
    .prepare('SELECT * FROM game_sessions WHERE id = ?')
    .get(sessionId);
  if (!session) return { error: 'Session not found' };

  const now = Date.now();
  if (session.status !== 'finished') {
    db.prepare(
      "UPDATE game_sessions SET status = 'finished', ended_at_ms = ?, ended_at = datetime('now') WHERE id = ?"
    ).run(now, sessionId);
  }

  const updated = db
    .prepare('SELECT * FROM game_sessions WHERE id = ?')
    .get(sessionId);
  const startedAtMs = updated?.started_at_ms || now;
  const endedAtMs = updated?.ended_at_ms || now;
  const totalDurationMs = Math.max(0, endedAtMs - startedAtMs);

  const leaderboard = getLeaderboard(sessionId);
  const questions = getQuizQuestions(session.quiz_id);

  const payload = {
    pin: session.pin,
    status: 'finished',
    totalQuestions: questions.length,
    startedAtMs,
    endedAtMs,
    totalDurationMs,
    leaderboard,
    serverTime: now,
  };

  io.to(`session:${session.pin}`).emit('quiz_finished', payload);
  return { ok: true, payload };
}

/**
 * Restore any open question timers if the server restarted mid-question.
 */
export function recoverActiveSessionTimers(io) {
  const openSessions = db
    .prepare("SELECT * FROM game_sessions WHERE status = 'question_open'")
    .all();

  const now = Date.now();
  for (const session of openSessions) {
    if (!session.question_deadline || session.question_deadline <= now) {
      closeQuestion(io, session.id);
    } else {
      const remainingMs = session.question_deadline - now;
      const timer = setTimeout(() => {
        closeQuestion(io, session.id);
      }, remainingMs);
      activeTimers.set(session.id, timer);
    }
  }
}

/**
 * Calculate score strictly on backend using the exact required formula:
 * Score = 100 + floor((remainingTime / totalQuestionTime) * 100)
 * Incorrect = 0, Max = 200.
 */
export function calculateScore({ isCorrect, submittedAt, questionStartedAt, questionDeadline, durationSeconds }) {
  if (!isCorrect) return 0;
  const totalQuestionTime = durationSeconds * 1000;
  if (totalQuestionTime <= 0) return 100;
  const remainingTime = Math.max(0, Math.min(totalQuestionTime, questionDeadline - submittedAt));
  const speedBonus = Math.floor((remainingTime / totalQuestionTime) * 100);
  return Math.min(200, 100 + speedBonus);
}
