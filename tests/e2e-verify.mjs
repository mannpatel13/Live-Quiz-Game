import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { io } = require('../client/node_modules/socket.io-client/build/cjs/index.js');

const SERVER_URL = 'http://localhost:5000';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), 6000);
    socket.emit(event, payload, (resp) => {
      clearTimeout(timer);
      resolve(resp);
    });
  });
}

function waitForEvent(socket, event, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for event ${event}`)), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

async function run() {
  console.log('1. Checking backend health & host auth protection...');
  const healthRes = await fetch(`${SERVER_URL}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  // Unauthenticated access to host routes must be blocked
  const unauthRes = await fetch(`${SERVER_URL}/api/quizzes`);
  assert.equal(unauthRes.status, 401);

  const badLoginRes = await fetch(`${SERVER_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'wrongpassword' }),
  });
  assert.equal(badLoginRes.status, 401);

  const loginRes = await fetch(`${SERVER_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: process.env.HOST_PASSWORD || 'admin123' }),
  });
  assert.equal(loginRes.status, 200);
  const { token: authToken } = await loginRes.json();
  assert.ok(authToken);
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${authToken}`,
  };
  console.log('   PASS: Backend health OK & host auth enforced');

  console.log('2. Checking seeded demo quiz...');
  const quizzesRes = await fetch(`${SERVER_URL}/api/quizzes`, { headers: authHeaders });
  assert.equal(quizzesRes.status, 200);
  const quizzesData = await quizzesRes.json();
  assert.ok(quizzesData.quizzes.length >= 1, 'Expected at least 1 seeded quiz');
  console.log(`   PASS: Found ${quizzesData.quizzes.length} quiz(zes)`);

  console.log('3. Creating a test quiz + adding/editing/deleting questions...');
  const createQuizRes = await fetch(`${SERVER_URL}/api/quizzes`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      title: 'E2E Automated Test Quiz',
      description: 'Automated QA verification',
    }),
  });
  assert.equal(createQuizRes.status, 201);
  const { quiz } = await createQuizRes.json();

  const q1Res = await fetch(`${SERVER_URL}/api/quizzes/${quiz.id}/questions`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      questionText: 'What is 2 + 2?',
      options: ['3', '4', '5', '6'],
      correctOption: 1,
      durationSeconds: 5,
    }),
  });
  assert.equal(q1Res.status, 201);
  const { question: q1 } = await q1Res.json();

  const q2Res = await fetch(`${SERVER_URL}/api/quizzes/${quiz.id}/questions`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      questionText: 'Capital of France?',
      options: ['Berlin', 'Madrid', 'Paris', 'Rome'],
      correctOption: 2,
      durationSeconds: 5,
    }),
  });
  assert.equal(q2Res.status, 201);
  const { question: q2 } = await q2Res.json();

  // Create & delete a 3rd dummy question (without durationSeconds) to verify 15s default + edit/delete
  const q3Res = await fetch(`${SERVER_URL}/api/quizzes/${quiz.id}/questions`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      questionText: 'Dummy question',
      options: ['A', 'B', 'C', 'D'],
      correctOption: 0,
    }),
  });
  const { question: q3 } = await q3Res.json();
  assert.equal(q3.duration_seconds, 15, 'Default question duration must be 15 seconds');
  const editRes = await fetch(`${SERVER_URL}/api/questions/${q3.id}`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      questionText: 'Edited dummy question',
      options: ['A', 'B', 'C', 'D'],
      correctOption: 1,
      durationSeconds: 10,
    }),
  });
  assert.equal(editRes.status, 200);
  const delRes = await fetch(`${SERVER_URL}/api/questions/${q3.id}`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  assert.equal(delRes.status, 200);
  console.log('   PASS: Quiz and question CRUD verified');

  console.log('4. Creating live session & validating PIN...');
  const sessionRes = await fetch(`${SERVER_URL}/api/sessions`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ quizId: quiz.id }),
  });
  assert.equal(sessionRes.status, 201);
  const { session } = await sessionRes.json();
  assert.ok(session.pin && session.hostToken);

  const badPinRes = await fetch(`${SERVER_URL}/api/sessions/000000`);
  assert.equal(badPinRes.status, 404);
  console.log(`   PASS: Session created with PIN ${session.pin}, invalid PIN rejected`);

  // Connect Host + 2 Players
  const hostSocket = io(SERVER_URL);
  const aliceSocket = io(SERVER_URL);
  const bobSocket = io(SERVER_URL);

  await Promise.all([
    waitForEvent(hostSocket, 'connect'),
    waitForEvent(aliceSocket, 'connect'),
    waitForEvent(bobSocket, 'connect'),
  ]);

  const hostJoin = await emitAck(hostSocket, 'host_join_session', {
    pin: session.pin,
    hostToken: session.hostToken,
    authToken,
  });
  assert.equal(hostJoin.ok, true);

  console.log('5. Joining multiple players & checking duplicate name rejection...');
  const aliceUid = `alice-${Date.now()}`;
  const bobUid = `bob-${Date.now()}`;

  const aliceJoin = await emitAck(aliceSocket, 'player_join', {
    pin: session.pin,
    displayName: 'Alice',
    playerUid: aliceUid,
  });
  assert.equal(aliceJoin.ok, true);

  const dupNameJoin = await emitAck(bobSocket, 'player_join', {
    pin: session.pin,
    displayName: 'alice',
    playerUid: bobUid,
  });
  assert.equal(dupNameJoin.ok, false);

  const bobJoin = await emitAck(bobSocket, 'player_join', {
    pin: session.pin,
    displayName: 'Bob',
    playerUid: bobUid,
  });
  assert.equal(bobJoin.ok, true);
  console.log('   PASS: Alice & Bob joined; case-insensitive duplicate name rejected');

  console.log('6. Starting quiz & verifying Q1 broadcast without leaking correctOption...');
  const aliceQ1Promise = waitForEvent(aliceSocket, 'question_started');
  const bobQ1Promise = waitForEvent(bobSocket, 'question_started');
  const startResp = await emitAck(hostSocket, 'host_start_quiz', {
    pin: session.pin,
    hostToken: session.hostToken,
  });
  assert.equal(startResp.ok, true);

  const [aliceQ1, bobQ1] = await Promise.all([aliceQ1Promise, bobQ1Promise]);
  assert.equal(aliceQ1.id, q1.id);
  assert.equal('correctOption' in aliceQ1, false, 'Must NOT leak correctOption before closure');
  assert.equal('correctOption' in bobQ1, false);
  console.log('   PASS: Q1 received in real time with no answer leak');

  console.log('7. Testing speed-based scoring & duplicate answer rejection...');
  // Alice answers quickly (200ms)
  await sleep(200);
  const aliceAns1 = await emitAck(aliceSocket, 'submit_answer', {
    pin: session.pin,
    questionId: q1.id,
    selectedOption: 1, // correct
    playerUid: aliceUid,
  });
  assert.equal(aliceAns1.ok, true);
  assert.equal(aliceAns1.accepted, true);

  // Duplicate answer by Alice must be rejected
  const aliceDup = await emitAck(aliceSocket, 'submit_answer', {
    pin: session.pin,
    questionId: q1.id,
    selectedOption: 1,
    playerUid: aliceUid,
  });
  assert.equal(aliceDup.ok, false);
  assert.equal(aliceDup.accepted, false);

  // Bob answers slower (1600ms later)
  await sleep(1600);
  const bobAns1 = await emitAck(bobSocket, 'submit_answer', {
    pin: session.pin,
    questionId: q1.id,
    selectedOption: 1, // correct
    playerUid: bobUid,
  });
  assert.equal(bobAns1.ok, true);

  const q1EndPromise = waitForEvent(aliceSocket, 'question_ended');
  await emitAck(hostSocket, 'host_close_question', {
    pin: session.pin,
    hostToken: session.hostToken,
  });
  const q1End = await q1EndPromise;
  assert.equal(q1End.correctOption, 1);

  const aliceAfterQ1 = q1End.leaderboard.find((p) => p.playerUid === aliceUid);
  const bobAfterQ1 = q1End.leaderboard.find((p) => p.playerUid === bobUid);
  assert.ok(aliceAfterQ1.score > 100 && aliceAfterQ1.score <= 200);
  assert.ok(bobAfterQ1.score >= 100 && bobAfterQ1.score <= 200);
  assert.ok(
    aliceAfterQ1.score > bobAfterQ1.score,
    `Expected faster Alice (${aliceAfterQ1.score}) > slower Bob (${bobAfterQ1.score})`
  );
  console.log(
    `   PASS: Speed scoring & duplicate rejection verified (Alice: ${aliceAfterQ1.score}, Bob: ${bobAfterQ1.score})`
  );

  console.log('8. Verifying automatic Q1->Q2 progression, QuizShield reconnection, wrong answer, & late answer...');
  const aliceQ2 = await waitForEvent(aliceSocket, 'question_started', 6000);
  assert.equal(aliceQ2.id, q2.id);
  console.log('   PASS: Q2 started automatically in sequence without host clicking Next');

  // Disconnect Alice and reconnect with a brand new socket using QuizShield
  aliceSocket.disconnect();
  await sleep(300);

  const aliceReconnectedSocket = io(SERVER_URL);
  await waitForEvent(aliceReconnectedSocket, 'connect');
  const reconnectResp = await emitAck(aliceReconnectedSocket, 'player_reconnect', {
    pin: session.pin,
    playerUid: aliceUid,
  });
  assert.equal(reconnectResp.ok, true);
  assert.equal(reconnectResp.state.player.score, aliceAfterQ1.score);
  assert.equal(reconnectResp.state.currentQuestion.id, q2.id);
  assert.ok(reconnectResp.state.currentQuestion.deadline > Date.now());
  console.log('   PASS: QuizShield retained score & restored active question + server deadline');

  // Bob submits wrong answer
  const bobWrong = await emitAck(bobSocket, 'submit_answer', {
    pin: session.pin,
    questionId: q2.id,
    selectedOption: 0, // wrong (correct is 2)
    playerUid: bobUid,
  });
  assert.equal(bobWrong.ok, true);

  // Wait for Q2 server deadline to expire naturally (5s)
  const q2End = await waitForEvent(aliceReconnectedSocket, 'question_ended', 8000);
  assert.equal(q2End.correctOption, 2);
  const bobAfterQ2 = q2End.leaderboard.find((p) => p.playerUid === bobUid);
  assert.equal(bobAfterQ2.score, bobAfterQ1.score, 'Wrong answer must award 0 points');

  // Late answer after expiration must be rejected
  const lateResp = await emitAck(aliceReconnectedSocket, 'submit_answer', {
    pin: session.pin,
    questionId: q2.id,
    selectedOption: 2,
    playerUid: aliceUid,
  });
  assert.equal(lateResp.ok, false);
  assert.equal(lateResp.accepted, false);
  console.log('   PASS: Natural timer expiration, wrong=0 pts, and late answer rejection verified');

  console.log('9. Verifying automatic quiz completion & total quiz duration timer...');
  const finished = await waitForEvent(aliceReconnectedSocket, 'quiz_finished', 6000);
  assert.equal(finished.status, 'finished');
  assert.equal(finished.leaderboard[0].playerUid, aliceUid);
  assert.ok(finished.totalDurationMs > 0, 'Expected totalDurationMs > 0');
  console.log(`   PASS: Auto-completion & total quiz duration verified (${finished.totalDurationMs}ms)`);

  // Clean up sockets and test quiz
  hostSocket.disconnect();
  bobSocket.disconnect();
  aliceReconnectedSocket.disconnect();
  await fetch(`${SERVER_URL}/api/quizzes/${quiz.id}`, {
    method: 'DELETE',
    headers: authHeaders,
  });

  console.log('\nALL E2E TESTS PASSED SUCCESSFULLY!');
}

run().catch((err) => {
  console.error('\nE2E TEST FAILED:', err);
  process.exit(1);
});
