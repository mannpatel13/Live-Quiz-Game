import express from 'express';
import db from './db.js';
import {
  hashPassword,
  requireHostAuth,
  signHostToken,
  verifyPassword,
} from './auth.js';
import {
  generateUniquePin,
  generateToken,
  getQuizQuestions,
  getSessionByPin,
  getLeaderboard,
} from './quizEngine.js';

const router = express.Router();

router.get('/health', (_req, res) => {
  res.json({ ok: true, serverTime: Date.now() });
});

// Host Authentication
router.post('/auth/login', (req, res) => {
  try {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');

    if (!username || !password) {
      return res
        .status(400)
        .json({ error: 'Please enter both username and password.' });
    }

    const host = db
      .prepare('SELECT * FROM hosts WHERE username = ? COLLATE NOCASE')
      .get(username);

    if (!host || !verifyPassword(password, host.password_hash)) {
      return res
        .status(401)
        .json({ error: 'Invalid host username or password.' });
    }

    const token = signHostToken({ hostId: host.id, username: host.username });
    res.json({
      ok: true,
      token,
      username: host.username,
    });
  } catch {
    res.status(500).json({ error: 'Failed to authenticate host.' });
  }
});

router.get('/auth/me', requireHostAuth, (req, res) => {
  res.json({
    ok: true,
    username: req.hostUser.username,
  });
});

router.post('/auth/change-password', requireHostAuth, (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({
        error: 'New password must be at least 6 characters long.',
      });
    }

    const host = db
      .prepare('SELECT * FROM hosts WHERE id = ?')
      .get(req.hostUser.hostId);
    if (!host || !verifyPassword(currentPassword, host.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    db.prepare('UPDATE hosts SET password_hash = ? WHERE id = ?').run(
      hashPassword(newPassword),
      host.id
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Could not update password.' });
  }
});

// List all quizzes with question count (Host protected)
router.get('/quizzes', requireHostAuth, (_req, res) => {
  try {
    const quizzes = db
      .prepare(
        `SELECT q.*,
                (SELECT COUNT(*) FROM questions qs WHERE qs.quiz_id = q.id) AS question_count
         FROM quizzes q
         ORDER BY q.created_at DESC, q.id DESC`
      )
      .all();
    res.json({ quizzes });
  } catch {
    res.status(500).json({ error: 'Failed to load quizzes.' });
  }
});

// Get single quiz with its questions (Host protected)
router.get('/quizzes/:id', requireHostAuth, (req, res) => {
  try {
    const quizId = Number(req.params.id);
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
    if (!quiz) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    const questions = getQuizQuestions(quizId);
    res.json({ quiz, questions });
  } catch {
    res.status(500).json({ error: 'Failed to load quiz details.' });
  }
});

// Create a new quiz
router.post('/quizzes', requireHostAuth, (req, res) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    const description = String(req.body?.description ?? '').trim();

    if (!title || title.length < 2) {
      return res.status(400).json({ error: 'Please enter a quiz title (at least 2 characters).' });
    }
    if (title.length > 120) {
      return res.status(400).json({ error: 'Quiz title must be 120 characters or less.' });
    }

    const info = db
      .prepare('INSERT INTO quizzes (title, description) VALUES (?, ?)')
      .run(title, description.slice(0, 500));

    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ quiz: { ...quiz, question_count: 0 } });
  } catch {
    res.status(500).json({ error: 'Could not create quiz.' });
  }
});

// Update quiz metadata
router.put('/quizzes/:id', requireHostAuth, (req, res) => {
  try {
    const quizId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
    if (!existing) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }

    const title = String(req.body?.title ?? existing.title).trim();
    const description = String(req.body?.description ?? existing.description).trim();

    if (!title || title.length < 2) {
      return res.status(400).json({ error: 'Quiz title must be at least 2 characters.' });
    }

    db.prepare(
      "UPDATE quizzes SET title = ?, description = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(title.slice(0, 120), description.slice(0, 500), quizId);

    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
    res.json({ quiz });
  } catch {
    res.status(500).json({ error: 'Could not update quiz.' });
  }
});

// Delete a quiz
router.delete('/quizzes/:id', requireHostAuth, (req, res) => {
  try {
    const quizId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
    if (!existing) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    db.prepare('DELETE FROM quizzes WHERE id = ?').run(quizId);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Could not delete quiz.' });
  }
});

function validateQuestionBody(body) {
  const questionText = String(body?.questionText ?? body?.question_text ?? '').trim();
  const options = Array.isArray(body?.options)
    ? body.options.map((o) => String(o ?? '').trim())
    : [
        String(body?.option_a ?? '').trim(),
        String(body?.option_b ?? '').trim(),
        String(body?.option_c ?? '').trim(),
        String(body?.option_d ?? '').trim(),
      ];

  const correctOption = Number(body?.correctOption ?? body?.correct_option);
  const durationSeconds = Number(body?.durationSeconds ?? body?.duration_seconds ?? 15);

  if (!questionText || questionText.length < 2) {
    return { error: 'Question text is required.' };
  }
  if (options.length !== 4 || options.some((o) => !o)) {
    return { error: 'All four answer options (A, B, C, D) are required.' };
  }
  if (!Number.isInteger(correctOption) || correctOption < 0 || correctOption > 3) {
    return { error: 'Please select a valid correct answer (A, B, C, or D).' };
  }
  if (!Number.isInteger(durationSeconds) || durationSeconds < 5 || durationSeconds > 120) {
    return { error: 'Question duration must be between 5 and 120 seconds.' };
  }

  return {
    questionText: questionText.slice(0, 400),
    options: options.map((o) => o.slice(0, 160)),
    correctOption,
    durationSeconds,
  };
}

// Add a question to a quiz
router.post('/quizzes/:id/questions', requireHostAuth, (req, res) => {
  try {
    const quizId = Number(req.params.id);
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
    if (!quiz) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }

    const parsed = validateQuestionBody(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const maxRow = db
      .prepare('SELECT COALESCE(MAX(order_index), -1) AS max_idx FROM questions WHERE quiz_id = ?')
      .get(quizId);
    const nextOrder = (maxRow?.max_idx ?? -1) + 1;

    const info = db
      .prepare(
        `INSERT INTO questions (
           quiz_id, question_text, option_a, option_b, option_c, option_d,
           correct_option, duration_seconds, order_index
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        quizId,
        parsed.questionText,
        parsed.options[0],
        parsed.options[1],
        parsed.options[2],
        parsed.options[3],
        parsed.correctOption,
        parsed.durationSeconds,
        nextOrder
      );

    db.prepare("UPDATE quizzes SET updated_at = datetime('now') WHERE id = ?").run(quizId);

    const question = db
      .prepare('SELECT * FROM questions WHERE id = ?')
      .get(info.lastInsertRowid);
    res.status(201).json({ question });
  } catch {
    res.status(500).json({ error: 'Could not add question.' });
  }
});

// Edit an existing question
router.put('/questions/:id', requireHostAuth, (req, res) => {
  try {
    const questionId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
    if (!existing) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    const activeSession = db
      .prepare(
        "SELECT id FROM game_sessions WHERE quiz_id = ? AND status IN ('active', 'question_open', 'question_closed')"
      )
      .get(existing.quiz_id);
    if (activeSession) {
      return res.status(400).json({ error: 'Cannot edit questions while a live game for this quiz is in progress.' });
    }

    const parsed = validateQuestionBody(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    db.prepare(
      `UPDATE questions
       SET question_text = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?,
           correct_option = ?, duration_seconds = ?
       WHERE id = ?`
    ).run(
      parsed.questionText,
      parsed.options[0],
      parsed.options[1],
      parsed.options[2],
      parsed.options[3],
      parsed.correctOption,
      parsed.durationSeconds,
      questionId
    );

    const question = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
    res.json({ question });
  } catch {
    res.status(500).json({ error: 'Could not update question.' });
  }
});

// Delete a question
router.delete('/questions/:id', requireHostAuth, (req, res) => {
  try {
    const questionId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
    if (!existing) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    const activeSession = db
      .prepare(
        "SELECT id FROM game_sessions WHERE quiz_id = ? AND status IN ('active', 'question_open', 'question_closed')"
      )
      .get(existing.quiz_id);
    if (activeSession) {
      return res.status(400).json({ error: 'Cannot delete questions while a live game for this quiz is in progress.' });
    }

    db.prepare('DELETE FROM questions WHERE id = ?').run(questionId);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Could not delete question.' });
  }
});

// Create a live game session with a unique PIN
router.post('/sessions', requireHostAuth, (req, res) => {
  try {
    const quizId = Number(req.body?.quizId);
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId);
    if (!quiz) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }

    const questions = getQuizQuestions(quizId);
    if (questions.length === 0) {
      return res.status(400).json({ error: 'Add at least one question before hosting a live game.' });
    }

    const pin = generateUniquePin();
    const hostToken = generateToken();

    const info = db
      .prepare(
        'INSERT INTO game_sessions (quiz_id, pin, host_token, status) VALUES (?, ?, ?, ?)'
      )
      .run(quizId, pin, hostToken, 'waiting');

    const session = db
      .prepare('SELECT * FROM game_sessions WHERE id = ?')
      .get(info.lastInsertRowid);

    res.status(201).json({
      session: {
        id: session.id,
        quizId: session.quiz_id,
        quizTitle: quiz.title,
        quizDescription: quiz.description,
        pin: session.pin,
        hostToken: session.host_token,
        status: session.status,
        questionCount: questions.length,
      },
    });
  } catch {
    res.status(500).json({ error: 'Could not create game session.' });
  }
});

// Validate a PIN before joining
router.get('/sessions/:pin', (req, res) => {
  try {
    const session = getSessionByPin(req.params.pin);
    if (!session) {
      return res.status(404).json({ error: 'Invalid Game PIN. Please check the code and try again.' });
    }
    const questions = getQuizQuestions(session.quiz_id);
    const leaderboard = getLeaderboard(session.id);

    res.json({
      session: {
        id: session.id,
        pin: session.pin,
        quizTitle: session.quiz_title,
        quizDescription: session.quiz_description,
        status: session.status,
        currentQuestionIndex: session.current_question_index,
        totalQuestions: questions.length,
        playerCount: leaderboard.length,
      },
    });
  } catch {
    res.status(500).json({ error: 'Could not verify Game PIN.' });
  }
});

export default router;
