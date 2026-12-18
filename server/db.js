import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_DIR = path.resolve(__dirname, '..', 'database');
const DB_PATH = path.join(DB_DIR, 'quiz.db');
const SCHEMA_PATH = path.join(DB_DIR, 'schema.sql');

if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize schema
const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
db.exec(schemaSql);

// Safe column migrations for existing local quiz.db
const sessionCols = db.prepare('PRAGMA table_info(game_sessions)').all().map((c) => c.name);
if (!sessionCols.includes('started_at_ms')) {
  db.exec('ALTER TABLE game_sessions ADD COLUMN started_at_ms INTEGER');
}
if (!sessionCols.includes('ended_at_ms')) {
  db.exec('ALTER TABLE game_sessions ADD COLUMN ended_at_ms INTEGER');
}

// Reset transient connection states if the server restarted
db.prepare('UPDATE game_players SET connected = 0').run();

// Seed a sample quiz if no quizzes exist yet
function seedSampleQuiz() {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM quizzes').get();
  if (countRow.count > 0) {
    // Ensure seeded demo quiz uses the 15s default timer
    const demo = db
      .prepare("SELECT id FROM quizzes WHERE title = 'Tech & Speed Trivia Showdown'")
      .get();
    if (demo) {
      db.prepare('UPDATE questions SET duration_seconds = 15 WHERE quiz_id = ? AND duration_seconds = 10').run(demo.id);
    }
    return;
  }

  const insertQuiz = db.prepare(
    'INSERT INTO quizzes (title, description) VALUES (?, ?)'
  );
  const insertQuestion = db.prepare(`
    INSERT INTO questions (
      quiz_id, question_text, option_a, option_b, option_c, option_d,
      correct_option, duration_seconds, order_index
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedTx = db.transaction(() => {
    const info = insertQuiz.run(
      'Tech & Speed Trivia Showdown',
      'A fast-paced demo quiz covering web tech, science, and general knowledge. Answer fast for up to 200 points per question!'
    );
    const quizId = info.lastInsertRowid;

    const sampleQuestions = [
      {
        text: 'Which protocol powers real-time bidirectional communication between browsers and servers in modern web apps?',
        options: ['FTP', 'WebSockets', 'SMTP', 'SNMP'],
        correct: 1,
        duration: 15,
      },
      {
        text: 'What is the maximum score a player can earn on a single question in this Live Quiz Game?',
        options: ['100 points', '150 points', '200 points', '250 points'],
        correct: 2,
        duration: 15,
      },
      {
        text: 'Which planet in our solar system has the most confirmed moons?',
        options: ['Jupiter', 'Saturn', 'Uranus', 'Neptune'],
        correct: 1,
        duration: 15,
      },
      {
        text: 'In SQLite, which clause guarantees that two rows cannot share the same combination of column values?',
        options: ['INDEX', 'FOREIGN KEY', 'UNIQUE', 'DEFAULT'],
        correct: 2,
        duration: 15,
      },
      {
        text: 'Which HTTP status code indicates that a request succeeded and a new resource was created?',
        options: ['200 OK', '201 Created', '204 No Content', '302 Found'],
        correct: 1,
        duration: 15,
      },
    ];

    sampleQuestions.forEach((q, idx) => {
      insertQuestion.run(
        quizId,
        q.text,
        q.options[0],
        q.options[1],
        q.options[2],
        q.options[3],
        q.correct,
        q.duration,
        idx
      );
    });
  });

  seedTx();
  console.log('[DB] Seeded sample demo quiz.');
}

seedSampleQuiz();

function seedDefaultHost() {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM hosts').get();
  if (countRow.count > 0) return;

  const username = (process.env.HOST_USERNAME || 'admin').trim();
  const password = process.env.HOST_PASSWORD || 'admin123';
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');

  db.prepare('INSERT INTO hosts (username, password_hash) VALUES (?, ?)').run(
    username,
    `${salt}:${derived}`
  );
  console.log(`[DB] Seeded default host account (username: "${username}").`);
}

seedDefaultHost();

export default db;
