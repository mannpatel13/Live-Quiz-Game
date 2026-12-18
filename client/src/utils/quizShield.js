// QuizShield: Persistent player identity, active session storage, and server-clock sync

const PLAYER_UID_KEY = 'quizshield_player_uid';
const SESSION_KEY = 'quizshield_active_session';
const HOST_SESSION_KEY = 'quizshield_host_session';

function createUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `qs-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export function getOrCreatePlayerUid() {
  let uid = localStorage.getItem(PLAYER_UID_KEY);
  if (!uid) {
    uid = createUuid();
    localStorage.setItem(PLAYER_UID_KEY, uid);
  }
  return uid;
}

export function rotatePlayerUid() {
  const uid = createUuid();
  localStorage.setItem(PLAYER_UID_KEY, uid);
  return uid;
}

export function savePlayerSession({ pin, displayName, playerUid, quizTitle }) {
  localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      pin: String(pin),
      displayName,
      playerUid,
      quizTitle: quizTitle || '',
      savedAt: Date.now(),
    })
  );
}

export function getSavedPlayerSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.pin || !parsed?.playerUid) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedPlayerSession() {
  localStorage.removeItem(SESSION_KEY);
}

const HOST_AUTH_KEY = 'quizpulse_host_auth';

export function saveHostAuth({ token, username }) {
  localStorage.setItem(
    HOST_AUTH_KEY,
    JSON.stringify({ token, username, savedAt: Date.now() })
  );
}

export function getHostAuth() {
  try {
    const raw = localStorage.getItem(HOST_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token || !parsed?.username) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearHostAuth() {
  localStorage.removeItem(HOST_AUTH_KEY);
}

export function hostFetch(url, options = {}) {
  const auth = getHostAuth();
  const headers = new Headers(options.headers || {});
  if (auth?.token) {
    headers.set('Authorization', `Bearer ${auth.token}`);
  }
  return fetch(url, { ...options, headers });
}

export function saveHostSession({ pin, hostToken, quizId, quizTitle }) {
  localStorage.setItem(
    HOST_SESSION_KEY,
    JSON.stringify({
      pin: String(pin),
      hostToken,
      quizId,
      quizTitle,
      savedAt: Date.now(),
    })
  );
}

export function getSavedHostSession() {
  try {
    const raw = localStorage.getItem(HOST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.pin || !parsed?.hostToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedHostSession() {
  localStorage.removeItem(HOST_SESSION_KEY);
}

/**
 * Compute clock offset = serverTime - clientNow
 * Synchronized remaining ms = deadline - (Date.now() + offset)
 */
export function computeClockOffset(serverTime) {
  if (!serverTime) return 0;
  return serverTime - Date.now();
}

export function formatQuizDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '0s';
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}
