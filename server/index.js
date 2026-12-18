import express from 'express';
import http from 'node:http';
import cors from 'cors';
import { Server } from 'socket.io';
import db from './db.js';
import { verifyHostToken } from './auth.js';
import apiRoutes from './routes.js';
import {
  advanceAfterQuestion,
  calculateScore,
  finishQuizSession,
  getLeaderboard,
  getQuestionAnswerStats,
  getQuizQuestions,
  getSessionByPin,
  recoverActiveSessionTimers,
  sanitizeQuestionForPlayer,
  startQuestionAtIndex,
} from './quizEngine.js';

const PORT = Number(process.env.PORT) || 5000;

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '1mb' }));

app.use('/api', apiRoutes);

// Friendly JSON error handler
app.use((err, _req, res, _next) => {
  console.error('[HTTP Error]', err?.message || err);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  pingInterval: 5000,
  pingTimeout: 8000,
});

function buildPlayerState(session, player) {
  const questions = getQuizQuestions(session.quiz_id);
  const leaderboard = getLeaderboard(session.id);
  const myEntry = leaderboard.find((p) => p.id === player.id);

  let currentQuestion = null;
  let myAnswer = null;
  let closedStats = null;

  if (
    session.current_question_index >= 0 &&
    session.current_question_index < questions.length
  ) {
    const q = questions[session.current_question_index];
    currentQuestion = sanitizeQuestionForPlayer(
      q,
      session.current_question_index,
      questions.length,
      session.question_started_at,
      session.question_deadline
    );

    const ansRow = db
      .prepare(
        'SELECT * FROM answers WHERE session_id = ? AND question_id = ? AND player_id = ?'
      )
      .get(session.id, q.id, player.id);

    if (session.status === 'question_closed' || session.status === 'finished') {
      const stats = getQuestionAnswerStats(session.id, q.id);
      closedStats = {
        correctOption: q.correct_option,
        optionCounts: stats.optionCounts,
        totalAnswered: stats.totalAnswered,
      };
      if (ansRow) {
        myAnswer = {
          accepted: true,
          selectedOption: ansRow.selected_option,
          isCorrect: Boolean(ansRow.is_correct),
          pointsAwarded: ansRow.points_awarded,
          responseTimeMs: ansRow.response_time_ms,
        };
      }
    } else if (ansRow) {
      // Never reveal correctness before question closes
      myAnswer = {
        accepted: true,
        selectedOption: ansRow.selected_option,
      };
    }
  }

  return {
    player: {
      id: player.id,
      playerUid: player.player_uid,
      displayName: player.display_name,
      score: myEntry ? myEntry.score : player.score,
      rank: myEntry ? myEntry.rank : null,
    },
    session: {
      id: session.id,
      pin: session.pin,
      quizTitle: session.quiz_title,
      quizDescription: session.quiz_description,
      status: session.status,
      currentQuestionIndex: session.current_question_index,
      totalQuestions: questions.length,
      startedAtMs: session.started_at_ms || null,
      endedAtMs: session.ended_at_ms || null,
      totalDurationMs:
        session.started_at_ms && session.ended_at_ms
          ? Math.max(0, session.ended_at_ms - session.started_at_ms)
          : null,
    },
    currentQuestion,
    closedStats,
    myAnswer,
    leaderboard,
    serverTime: Date.now(),
  };
}

function buildHostState(session) {
  const questions = getQuizQuestions(session.quiz_id);
  const leaderboard = getLeaderboard(session.id);

  let currentQuestion = null;
  let currentStats = null;

  if (
    session.current_question_index >= 0 &&
    session.current_question_index < questions.length
  ) {
    const q = questions[session.current_question_index];
    currentQuestion = {
      ...sanitizeQuestionForPlayer(
        q,
        session.current_question_index,
        questions.length,
        session.question_started_at,
        session.question_deadline
      ),
      correctOption: q.correct_option,
    };
    const stats = getQuestionAnswerStats(session.id, q.id);
    currentStats = {
      totalAnswered: stats.totalAnswered,
      optionCounts:
        session.status === 'question_closed' || session.status === 'finished'
          ? stats.optionCounts
          : null,
    };
  }

  return {
    session: {
      id: session.id,
      quizId: session.quiz_id,
      pin: session.pin,
      quizTitle: session.quiz_title,
      quizDescription: session.quiz_description,
      status: session.status,
      currentQuestionIndex: session.current_question_index,
      totalQuestions: questions.length,
      startedAtMs: session.started_at_ms || null,
      endedAtMs: session.ended_at_ms || null,
      totalDurationMs:
        session.started_at_ms && session.ended_at_ms
          ? Math.max(0, session.ended_at_ms - session.started_at_ms)
          : null,
    },
    questions,
    currentQuestion,
    currentStats,
    leaderboard,
    serverTime: Date.now(),
  };
}

io.on('connection', (socket) => {
  // Host connects or reconnects to control a live session
  socket.on('host_join_session', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const hostToken = String(payload?.hostToken ?? '').trim();
      const authToken = String(payload?.authToken ?? '').trim();

      if (!verifyHostToken(authToken)) {
        return callback({ ok: false, error: 'Host authentication required.' });
      }

      const session = getSessionByPin(pin);
      if (!session) {
        return callback({ ok: false, error: 'Game session not found.' });
      }
      if (!hostToken || hostToken !== session.host_token) {
        return callback({ ok: false, error: 'Unauthorized host action.' });
      }

      socket.join(`session:${pin}`);
      socket.join(`host:${pin}`);
      socket.data = { role: 'host', sessionId: session.id, pin };

      return callback({ ok: true, state: buildHostState(session) });
    } catch {
      return callback({ ok: false, error: 'Failed to connect host session.' });
    }
  });

  // Host starts the quiz
  socket.on('host_start_quiz', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const hostToken = String(payload?.hostToken ?? '').trim();

      const session = getSessionByPin(pin);
      if (!session) {
        return callback({ ok: false, error: 'Game session not found.' });
      }
      if (!hostToken || hostToken !== session.host_token) {
        return callback({ ok: false, error: 'Unauthorized host action.' });
      }
      if (session.status !== 'waiting') {
        return callback({ ok: false, error: 'Quiz has already started.' });
      }

      const questions = getQuizQuestions(session.quiz_id);
      if (questions.length === 0) {
        return callback({ ok: false, error: 'Quiz must have at least one question.' });
      }

      io.to(`session:${pin}`).emit('quiz_started', {
        pin,
        totalQuestions: questions.length,
        serverTime: Date.now(),
      });

      const result = startQuestionAtIndex(io, session.id, 0);
      if (result.error) {
        return callback({ ok: false, error: result.error });
      }

      return callback({ ok: true });
    } catch {
      return callback({ ok: false, error: 'Failed to start quiz.' });
    }
  });

  // Host manually closes the active question early
  socket.on('host_close_question', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const hostToken = String(payload?.hostToken ?? '').trim();

      const session = getSessionByPin(pin);
      if (!session || hostToken !== session.host_token) {
        return callback({ ok: false, error: 'Invalid host action.' });
      }
      if (session.status !== 'question_open') {
        return callback({ ok: false, error: 'No active question is currently open.' });
      }

      advanceAfterQuestion(io, session.id);
      return callback({ ok: true });
    } catch {
      return callback({ ok: false, error: 'Could not advance question.' });
    }
  });

  // Host moves to the next question (or finishes if at the end)
  socket.on('host_next_question', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const hostToken = String(payload?.hostToken ?? '').trim();

      const session = getSessionByPin(pin);
      if (!session || hostToken !== session.host_token) {
        return callback({ ok: false, error: 'Invalid host action.' });
      }
      if (session.status === 'finished') {
        return callback({ ok: false, error: 'Quiz is already finished.' });
      }

      const questions = getQuizQuestions(session.quiz_id);
      const nextIndex = session.current_question_index + 1;

      if (nextIndex >= questions.length) {
        finishQuizSession(io, session.id);
        return callback({ ok: true, finished: true });
      }

      const result = startQuestionAtIndex(io, session.id, nextIndex);
      if (result.error) {
        return callback({ ok: false, error: result.error });
      }

      return callback({ ok: true, finished: false });
    } catch {
      return callback({ ok: false, error: 'Could not advance to next question.' });
    }
  });

  // Host ends the quiz
  socket.on('host_end_quiz', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const hostToken = String(payload?.hostToken ?? '').trim();

      const session = getSessionByPin(pin);
      if (!session || hostToken !== session.host_token) {
        return callback({ ok: false, error: 'Invalid host action.' });
      }

      finishQuizSession(io, session.id);
      return callback({ ok: true });
    } catch {
      return callback({ ok: false, error: 'Could not end quiz.' });
    }
  });

  // Player joins or restores identity via QuizShield
  socket.on('player_join', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const displayName = String(payload?.displayName ?? '').trim();
      const playerUid = String(payload?.playerUid ?? '').trim();

      if (!pin) {
        return callback({ ok: false, error: 'Please enter a Game PIN.' });
      }
      if (!playerUid) {
        return callback({ ok: false, error: 'Missing persistent player ID.' });
      }

      const session = getSessionByPin(pin);
      if (!session) {
        return callback({
          ok: false,
          error: 'Invalid Game PIN. Please double-check the code with your host.',
        });
      }

      // Check if this persistent playerUid already exists in this session (QuizShield!)
      const existingByUid = db
        .prepare('SELECT * FROM game_players WHERE session_id = ? AND player_uid = ?')
        .get(session.id, playerUid);

      if (existingByUid) {
        db.prepare(
          "UPDATE game_players SET connected = 1, last_seen_at = datetime('now') WHERE id = ?"
        ).run(existingByUid.id);

        const refreshed = db
          .prepare('SELECT * FROM game_players WHERE id = ?')
          .get(existingByUid.id);

        socket.join(`session:${pin}`);
        socket.data = {
          role: 'player',
          sessionId: session.id,
          pin,
          playerId: refreshed.id,
          playerUid,
        };

        const leaderboard = getLeaderboard(session.id);
        io.to(`session:${pin}`).emit('player_status_changed', {
          playerId: refreshed.id,
          displayName: refreshed.display_name,
          connected: true,
          leaderboard,
        });

        return callback({
          ok: true,
          reconnected: true,
          state: buildPlayerState(session, refreshed),
        });
      }

      // Brand-new player joining
      if (session.status === 'finished') {
        return callback({ ok: false, error: 'This quiz has already completed.' });
      }
      if (session.status !== 'waiting') {
        return callback({
          ok: false,
          error: 'This quiz has already started. New players cannot join mid-game.',
        });
      }

      if (!displayName || displayName.length < 2) {
        return callback({
          ok: false,
          error: 'Display name must be at least 2 characters.',
        });
      }
      if (displayName.length > 24) {
        return callback({
          ok: false,
          error: 'Display name must be 24 characters or less.',
        });
      }

      const duplicateName = db
        .prepare(
          'SELECT id FROM game_players WHERE session_id = ? AND display_name = ? COLLATE NOCASE'
        )
        .get(session.id, displayName);

      if (duplicateName) {
        return callback({
          ok: false,
          error: `The name "${displayName}" is already taken in this session. Please choose another name.`,
        });
      }

      const info = db
        .prepare(
          'INSERT INTO game_players (session_id, player_uid, display_name, score, connected) VALUES (?, ?, ?, 0, 1)'
        )
        .run(session.id, playerUid, displayName);

      const newPlayer = db
        .prepare('SELECT * FROM game_players WHERE id = ?')
        .get(info.lastInsertRowid);

      socket.join(`session:${pin}`);
      socket.data = {
        role: 'player',
        sessionId: session.id,
        pin,
        playerId: newPlayer.id,
        playerUid,
      };

      const leaderboard = getLeaderboard(session.id);
      io.to(`session:${pin}`).emit('player_joined', {
        player: {
          id: newPlayer.id,
          displayName: newPlayer.display_name,
          score: 0,
          connected: true,
        },
        leaderboard,
      });

      return callback({
        ok: true,
        reconnected: false,
        state: buildPlayerState(session, newPlayer),
      });
    } catch (err) {
      if (String(err?.message || '').includes('UNIQUE')) {
        return callback({
          ok: false,
          error: 'Duplicate player identity or display name detected.',
        });
      }
      return callback({ ok: false, error: 'Could not join game session.' });
    }
  });

  // Explicit QuizShield reconnection endpoint
  socket.on('player_reconnect', (payload, callback = () => {}) => {
    try {
      const pin = String(payload?.pin ?? '').trim();
      const playerUid = String(payload?.playerUid ?? '').trim();

      if (!pin || !playerUid) {
        return callback({ ok: false, error: 'Missing reconnection credentials.' });
      }

      const session = getSessionByPin(pin);
      if (!session) {
        return callback({ ok: false, error: 'Saved quiz session no longer exists.' });
      }

      const existingPlayer = db
        .prepare('SELECT * FROM game_players WHERE session_id = ? AND player_uid = ?')
        .get(session.id, playerUid);

      if (!existingPlayer) {
        return callback({
          ok: false,
          error: 'Player identity not found in this game session.',
        });
      }

      db.prepare(
        "UPDATE game_players SET connected = 1, last_seen_at = datetime('now') WHERE id = ?"
      ).run(existingPlayer.id);

      const refreshed = db
        .prepare('SELECT * FROM game_players WHERE id = ?')
        .get(existingPlayer.id);

      socket.join(`session:${pin}`);
      socket.data = {
        role: 'player',
        sessionId: session.id,
        pin,
        playerId: refreshed.id,
        playerUid,
      };

      const leaderboard = getLeaderboard(session.id);
      io.to(`session:${pin}`).emit('player_status_changed', {
        playerId: refreshed.id,
        displayName: refreshed.display_name,
        connected: true,
        leaderboard,
      });

      return callback({
        ok: true,
        reconnected: true,
        state: buildPlayerState(session, refreshed),
      });
    } catch {
      return callback({ ok: false, error: 'Reconnection failed.' });
    }
  });

  // Player submits an answer (strict server-side authority)
  socket.on('submit_answer', (payload, callback = () => {}) => {
    const submittedAt = Date.now();
    try {
      const pin = String(payload?.pin ?? socket.data?.pin ?? '').trim();
      const playerUid = String(payload?.playerUid ?? socket.data?.playerUid ?? '').trim();
      const questionId = Number(payload?.questionId);
      const selectedOption = Number(payload?.selectedOption);

      if (!Number.isInteger(selectedOption) || selectedOption < 0 || selectedOption > 3) {
        return callback({
          ok: false,
          accepted: false,
          error: 'Invalid answer option selected.',
        });
      }

      const session = getSessionByPin(pin);
      if (!session) {
        return callback({ ok: false, accepted: false, error: 'Game session not found.' });
      }

      const player = db
        .prepare('SELECT * FROM game_players WHERE session_id = ? AND player_uid = ?')
        .get(session.id, playerUid);
      if (!player) {
        return callback({
          ok: false,
          accepted: false,
          error: 'Player is not registered in this session.',
        });
      }

      if (session.status !== 'question_open') {
        return callback({
          ok: false,
          accepted: false,
          error: 'Time is up! This question is no longer accepting answers.',
        });
      }

      if (!session.question_deadline || submittedAt > session.question_deadline) {
        advanceAfterQuestion(io, session.id);
        return callback({
          ok: false,
          accepted: false,
          error: 'Late answer rejected: the server deadline has passed.',
        });
      }

      const questions = getQuizQuestions(session.quiz_id);
      const currentQ = questions[session.current_question_index];
      if (!currentQ || currentQ.id !== questionId) {
        return callback({
          ok: false,
          accepted: false,
          error: 'This question is no longer active.',
        });
      }

      const existingAnswer = db
        .prepare(
          'SELECT id FROM answers WHERE session_id = ? AND question_id = ? AND player_id = ?'
        )
        .get(session.id, currentQ.id, player.id);

      if (existingAnswer) {
        return callback({
          ok: false,
          accepted: false,
          error: 'Duplicate answer rejected: you can only submit once per question.',
        });
      }

      const isCorrect = selectedOption === currentQ.correct_option;
      const pointsAwarded = calculateScore({ isCorrect });
      const responseTimeMs = Math.max(0, submittedAt - (session.question_started_at || submittedAt));

      const saveTx = db.transaction(() => {
        db.prepare(
          `INSERT INTO answers (
             session_id, question_id, player_id, selected_option,
             is_correct, points_awarded, response_time_ms, submitted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          session.id,
          currentQ.id,
          player.id,
          selectedOption,
          isCorrect ? 1 : 0,
          pointsAwarded,
          responseTimeMs,
          submittedAt
        );

        if (pointsAwarded > 0) {
          db.prepare('UPDATE game_players SET score = score + ? WHERE id = ?').run(
            pointsAwarded,
            player.id
          );
        }
      });

      saveTx();

      const stats = getQuestionAnswerStats(session.id, currentQ.id);
      const totalPlayers = db
        .prepare('SELECT COUNT(*) AS count FROM game_players WHERE session_id = ?')
        .get(session.id).count;

      io.to(`host:${pin}`).emit('answer_progress', {
        questionId: currentQ.id,
        answeredCount: stats.totalAnswered,
        totalPlayers,
      });

      const connectedCount = db
        .prepare('SELECT COUNT(*) AS count FROM game_players WHERE session_id = ? AND connected = 1')
        .get(session.id).count;
      const answeredConnectedCount = db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM answers a
           JOIN game_players gp ON gp.id = a.player_id
           WHERE a.session_id = ? AND a.question_id = ? AND gp.connected = 1`
        )
        .get(session.id, currentQ.id).count;

      // Acknowledge answer first (never reveal correctness between questions)
      callback({
        ok: true,
        accepted: true,
        selectedOption,
        submittedAt,
        serverTime: Date.now(),
        message: 'Answer submitted! Waiting for other players...',
      });

      // As soon as all connected players have answered, move immediately to the next question or final results
      if (connectedCount > 0 && answeredConnectedCount >= connectedCount) {
        advanceAfterQuestion(io, session.id);
      }
      return;
    } catch (err) {
      if (String(err?.message || '').includes('UNIQUE')) {
        return callback({
          ok: false,
          accepted: false,
          error: 'Duplicate answer rejected.',
        });
      }
      return callback({
        ok: false,
        accepted: false,
        error: 'Failed to submit answer.',
      });
    }
  });

  socket.on('disconnect', () => {
    try {
      const data = socket.data;
      if (!data || data.role !== 'player') return;

      const { sessionId, pin, playerId } = data;
      // Check if another active socket belongs to the same player
      const roomSockets = io.sockets.adapter.rooms.get(`session:${pin}`);
      let stillConnected = false;
      if (roomSockets) {
        for (const sid of roomSockets) {
          const s = io.sockets.sockets.get(sid);
          if (s && s.id !== socket.id && s.data?.playerId === playerId) {
            stillConnected = true;
            break;
          }
        }
      }

      if (!stillConnected) {
        db.prepare(
          "UPDATE game_players SET connected = 0, last_seen_at = datetime('now') WHERE id = ?"
        ).run(playerId);

        const player = db
          .prepare('SELECT id, display_name FROM game_players WHERE id = ?')
          .get(playerId);

        if (player) {
          const leaderboard = getLeaderboard(sessionId);
          io.to(`session:${pin}`).emit('player_status_changed', {
            playerId: player.id,
            displayName: player.display_name,
            connected: false,
            leaderboard,
          });
        }
      }
    } catch {
      // Ignore cleanup errors on disconnect
    }
  });
});

recoverActiveSessionTimers(io);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[Server] Port ${PORT} is already in use. Please free port ${PORT} and restart.`);
    process.exit(1);
  }
  console.error('[Server] Error:', err);
});

server.listen(PORT, () => {
  console.log(`[Server] Live Quiz backend running on http://localhost:${PORT}`);
});
