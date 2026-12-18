import { useCallback, useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  Plus,
  Play,
  Trash2,
  Edit3,
  CheckCircle2,
  Copy,
  Users,
  Wifi,
  WifiOff,
  ArrowRight,
  Flag,
  Clock,
  Sparkles,
  BookOpen,
  ChevronLeft,
  Save,
  X,
  StopCircle,
  Trophy,
  Link2,
  Lock,
  LogOut,
  KeyRound,
  Eye,
  EyeOff,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { socket } from '../utils/socket.js';
import { soundManager } from '../utils/sound.js';
import {
  clearHostAuth,
  clearSavedHostSession,
  computeClockOffset,
  formatQuizDuration,
  getHostAuth,
  getSavedHostSession,
  hostFetch,
  saveHostAuth,
  saveHostSession,
} from '../utils/quizShield.js';
import CircularTimer from './CircularTimer.jsx';
import LeaderboardPanel from './LeaderboardPanel.jsx';

const OPTION_LABELS = ['A', 'B', 'C', 'D'];
const OPTION_BADGE_COLORS = [
  'bg-[#7357E8] text-white',
  'bg-[#3985F7] text-white',
  'bg-[#F2A33A] text-white',
  'bg-[#19A879] text-white',
];

const emptyQuestionForm = () => ({
  questionText: '',
  options: ['', '', '', ''],
  correctOption: 0,
  durationSeconds: 15,
});

export default function HostDashboard({ addToast }) {
  // Host Authentication State
  const [hostAuth, setHostAuth] = useState(() => getHostAuth());
  const [authChecking, setAuthChecking] = useState(() => Boolean(getHostAuth()));
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  // Change Password Modal
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
  });

  const [quizzes, setQuizzes] = useState([]);
  const [loadingQuizzes, setLoadingQuizzes] = useState(true);
  const [selectedQuiz, setSelectedQuiz] = useState(null);
  const [questions, setQuestions] = useState([]);

  // Quiz create/edit form
  const [showQuizModal, setShowQuizModal] = useState(false);
  const [editingQuizId, setEditingQuizId] = useState(null);
  const [quizForm, setQuizForm] = useState({ title: '', description: '' });

  // Question create/edit form
  const [editingQuestionId, setEditingQuestionId] = useState(null);
  const [questionForm, setQuestionForm] = useState(emptyQuestionForm());
  const [savingQuestion, setSavingQuestion] = useState(false);

  // Live session state
  const [liveSession, setLiveSession] = useState(null);
  const [hostToken, setHostToken] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [closedStats, setClosedStats] = useState(null);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [leaderboard, setLeaderboard] = useState([]);
  const [clockOffset, setClockOffset] = useState(0);
  const [busyAction, setBusyAction] = useState(false);

  const handleUnauthorized = useCallback(() => {
    clearHostAuth();
    clearSavedHostSession();
    setHostAuth(null);
    setLiveSession(null);
    setHostToken(null);
  }, []);

  const loadQuizzes = useCallback(async () => {
    if (!getHostAuth()?.token) return;
    setLoadingQuizzes(true);
    try {
      const res = await hostFetch('/api/quizzes');
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load quizzes');
      setQuizzes(data.quizzes || []);
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setLoadingQuizzes(false);
    }
  }, [addToast, handleUnauthorized]);

  const loadQuizDetails = useCallback(
    async (quizId) => {
      try {
        const res = await hostFetch(`/api/quizzes/${quizId}`);
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load quiz');
        setSelectedQuiz(data.quiz);
        setQuestions(data.questions || []);
      } catch (err) {
        addToast(err.message, 'error');
      }
    },
    [addToast, handleUnauthorized]
  );

  // Join/restore host socket session
  const connectHostSocket = useCallback(
    (pin, token) => {
      const authToken = getHostAuth()?.token;
      if (!authToken) return;
      socket.emit('host_join_session', { pin, hostToken: token, authToken }, (resp) => {
        if (!resp?.ok) {
          clearSavedHostSession();
          setLiveSession(null);
          setHostToken(null);
          addToast(resp?.error || 'Could not reconnect to live session.', 'error');
          return;
        }
        const st = resp.state;
        setLiveSession(st.session);
        setHostToken(token);
        setCurrentQuestion(st.currentQuestion);
        setAnsweredCount(st.currentStats?.totalAnswered || 0);
        if (st.currentStats?.optionCounts && st.currentQuestion) {
          setClosedStats({
            correctOption: st.currentQuestion.correctOption,
            optionCounts: st.currentStats.optionCounts,
            totalAnswered: st.currentStats.totalAnswered,
          });
        } else {
          setClosedStats(null);
        }
        setLeaderboard(st.leaderboard || []);
        setClockOffset(computeClockOffset(st.serverTime));
      });
    },
    [addToast]
  );

  // Verify existing host auth token on mount
  useEffect(() => {
    const existing = getHostAuth();
    if (!existing?.token) {
      setAuthChecking(false);
      return;
    }

    hostFetch('/api/auth/me')
      .then(async (res) => {
        if (!res.ok) throw new Error('Session expired');
        const data = await res.json();
        const authData = { token: existing.token, username: data.username };
        saveHostAuth(authData);
        setHostAuth(authData);
        setAuthChecking(false);
        loadQuizzes();
        const saved = getSavedHostSession();
        if (saved) {
          connectHostSocket(saved.pin, saved.hostToken);
        }
      })
      .catch(() => {
        handleUnauthorized();
        setAuthChecking(false);
      });
  }, [loadQuizzes, connectHostSocket, handleUnauthorized]);

  // Socket event listeners for live host updates
  useEffect(() => {
    if (!liveSession?.pin) return;

    const onPlayerJoined = (data) => {
      soundManager.playPlayerJoin();
      setLeaderboard(data.leaderboard || []);
      addToast(`${data.player.displayName} joined the quiz!`, 'info');
    };

    const onPlayerStatus = (data) => {
      setLeaderboard(data.leaderboard || []);
      if (data.connected) {
        addToast(`${data.displayName} reconnected via QuizShield.`, 'success');
      } else {
        addToast(`${data.displayName} disconnected.`, 'info');
      }
    };

    const onQuestionStarted = (data) => {
      soundManager.playNewQuestion();
      setClockOffset(computeClockOffset(data.serverTime));
      setLiveSession((prev) =>
        prev
          ? {
              ...prev,
              status: 'question_open',
              currentQuestionIndex: data.index,
              totalQuestions: data.totalQuestions,
            }
          : prev
      );
      setCurrentQuestion((prev) => ({
        ...data,
        correctOption: prev?.id === data.id ? prev.correctOption : undefined,
      }));
      setClosedStats(null);
      setAnsweredCount(0);
    };

    const onHostQuestionMeta = (meta) => {
      setCurrentQuestion((prev) =>
        prev && prev.id === meta.questionId
          ? { ...prev, correctOption: meta.correctOption }
          : prev
      );
    };

    const onAnswerProgress = (data) => {
      setAnsweredCount(data.answeredCount);
    };

    const onQuestionEnded = (data) => {
      soundManager.playTimeUp();
      soundManager.playLeaderboard();
      setClockOffset(computeClockOffset(data.serverTime));
      setLiveSession((prev) =>
        prev
          ? {
              ...prev,
              status: 'question_closed',
              currentQuestionIndex: data.questionIndex ?? prev.currentQuestionIndex,
              totalQuestions: data.totalQuestions ?? prev.totalQuestions,
            }
          : prev
      );
      setClosedStats({
        correctOption: data.correctOption,
        optionCounts: data.optionCounts,
        totalAnswered: data.totalAnswered,
      });
      setLeaderboard(data.leaderboard || []);
    };

    const onQuizFinished = (data) => {
      soundManager.playQuizComplete();
      setLiveSession((prev) =>
        prev
          ? {
              ...prev,
              status: 'finished',
              totalDurationMs: data.totalDurationMs ?? prev.totalDurationMs,
            }
          : prev
      );
      setLeaderboard(data.leaderboard || []);
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
      }
    };

    const onReconnect = () => {
      if (liveSession?.pin && hostToken) {
        connectHostSocket(liveSession.pin, hostToken);
      }
    };

    socket.on('player_joined', onPlayerJoined);
    socket.on('player_status_changed', onPlayerStatus);
    socket.on('question_started', onQuestionStarted);
    socket.on('host_question_meta', onHostQuestionMeta);
    socket.on('answer_progress', onAnswerProgress);
    socket.on('question_ended', onQuestionEnded);
    socket.on('quiz_finished', onQuizFinished);
    socket.on('connect', onReconnect);

    return () => {
      socket.off('player_joined', onPlayerJoined);
      socket.off('player_status_changed', onPlayerStatus);
      socket.off('question_started', onQuestionStarted);
      socket.off('host_question_meta', onHostQuestionMeta);
      socket.off('answer_progress', onAnswerProgress);
      socket.off('question_ended', onQuestionEnded);
      socket.off('quiz_finished', onQuizFinished);
      socket.off('connect', onReconnect);
    };
  }, [liveSession?.pin, hostToken, addToast, connectHostSocket]);

  // Host Auth handlers
  const handleHostLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoggingIn(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginForm),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.error || 'Invalid credentials.');
        return;
      }
      const authData = { token: data.token, username: data.username };
      saveHostAuth(authData);
      setHostAuth(authData);
      setLoginForm({ username: '', password: '' });
      addToast(`Signed in as ${data.username}`, 'success');
      await loadQuizzes();
      const saved = getSavedHostSession();
      if (saved) {
        connectHostSocket(saved.pin, saved.hostToken);
      }
    } catch {
      setLoginError('Unable to reach server. Please try again.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleHostLogout = () => {
    handleUnauthorized();
    setSelectedQuiz(null);
    setQuestions([]);
    addToast('Signed out of Host Studio.', 'info');
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    try {
      const res = await hostFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(passwordForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update password');
      setShowPasswordModal(false);
      setPasswordForm({ currentPassword: '', newPassword: '' });
      addToast('Host password updated!', 'success');
    } catch (err) {
      addToast(err.message, 'error');
    }
  };

  // Quiz CRUD handlers
  const handleSaveQuiz = async (e) => {
    e.preventDefault();
    try {
      const url = editingQuizId ? `/api/quizzes/${editingQuizId}` : '/api/quizzes';
      const method = editingQuizId ? 'PUT' : 'POST';
      const res = await hostFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quizForm),
      });
      if (res.status === 401) return handleUnauthorized();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save quiz');

      setShowQuizModal(false);
      setEditingQuizId(null);
      setQuizForm({ title: '', description: '' });
      await loadQuizzes();
      if (!editingQuizId && data.quiz) {
        await loadQuizDetails(data.quiz.id);
      } else if (selectedQuiz && editingQuizId === selectedQuiz.id) {
        setSelectedQuiz(data.quiz);
      }
      addToast(editingQuizId ? 'Quiz updated!' : 'Quiz created! Now add your questions.', 'success');
    } catch (err) {
      addToast(err.message, 'error');
    }
  };

  const handleDeleteQuiz = async (quizId) => {
    if (!window.confirm('Delete this quiz and all its questions?')) return;
    try {
      const res = await hostFetch(`/api/quizzes/${quizId}`, { method: 'DELETE' });
      if (res.status === 401) return handleUnauthorized();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete quiz');
      if (selectedQuiz?.id === quizId) {
        setSelectedQuiz(null);
        setQuestions([]);
      }
      await loadQuizzes();
      addToast('Quiz deleted.', 'info');
    } catch (err) {
      addToast(err.message, 'error');
    }
  };

  // Question CRUD handlers
  const handleSaveQuestion = async (e) => {
    e.preventDefault();
    if (!selectedQuiz) return;
    setSavingQuestion(true);
    try {
      const url = editingQuestionId
        ? `/api/questions/${editingQuestionId}`
        : `/api/quizzes/${selectedQuiz.id}/questions`;
      const method = editingQuestionId ? 'PUT' : 'POST';
      const res = await hostFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionText: questionForm.questionText,
          options: questionForm.options,
          correctOption: Number(questionForm.correctOption),
          durationSeconds: Number(questionForm.durationSeconds),
        }),
      });
      if (res.status === 401) return handleUnauthorized();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save question');

      setQuestionForm(emptyQuestionForm());
      setEditingQuestionId(null);
      await loadQuizDetails(selectedQuiz.id);
      await loadQuizzes();
      addToast(editingQuestionId ? 'Question updated!' : 'Question added!', 'success');
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleEditQuestion = (q) => {
    setEditingQuestionId(q.id);
    setQuestionForm({
      questionText: q.question_text,
      options: [q.option_a, q.option_b, q.option_c, q.option_d],
      correctOption: q.correct_option,
      durationSeconds: q.duration_seconds,
    });
  };

  const handleDeleteQuestion = async (questionId) => {
    try {
      const res = await hostFetch(`/api/questions/${questionId}`, { method: 'DELETE' });
      if (res.status === 401) return handleUnauthorized();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not delete question');
      await loadQuizDetails(selectedQuiz.id);
      await loadQuizzes();
      addToast('Question deleted.', 'info');
    } catch (err) {
      addToast(err.message, 'error');
    }
  };

  // Start hosting a live game session
  const handleHostGame = async (quizId) => {
    setBusyAction(true);
    try {
      const res = await hostFetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quizId }),
      });
      if (res.status === 401) return handleUnauthorized();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create game session');

      const s = data.session;
      saveHostSession({
        pin: s.pin,
        hostToken: s.hostToken,
        quizId: s.quizId,
        quizTitle: s.quizTitle,
      });
      connectHostSocket(s.pin, s.hostToken);
      addToast(`Live session created! Game PIN: ${s.pin}`, 'success');
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartQuiz = () => {
    if (!liveSession || !hostToken) return;
    setBusyAction(true);
    socket.emit('host_start_quiz', { pin: liveSession.pin, hostToken }, (resp) => {
      setBusyAction(false);
      if (!resp?.ok) addToast(resp?.error || 'Could not start quiz.', 'error');
    });
  };

  const handleCloseQuestion = () => {
    if (!liveSession || !hostToken) return;
    socket.emit('host_close_question', { pin: liveSession.pin, hostToken }, (resp) => {
      if (!resp?.ok) addToast(resp?.error || 'Could not close question.', 'error');
    });
  };

  const handleNextQuestion = () => {
    if (!liveSession || !hostToken) return;
    setBusyAction(true);
    socket.emit('host_next_question', { pin: liveSession.pin, hostToken }, (resp) => {
      setBusyAction(false);
      if (!resp?.ok) addToast(resp?.error || 'Could not advance.', 'error');
    });
  };

  const handleEndQuiz = () => {
    if (!liveSession || !hostToken) return;
    if (
      liveSession.currentQuestionIndex < liveSession.totalQuestions - 1 &&
      !window.confirm('End the entire quiz early and show final rankings?')
    ) {
      return;
    }
    socket.emit('host_end_quiz', { pin: liveSession.pin, hostToken }, (resp) => {
      if (!resp?.ok) addToast(resp?.error || 'Could not end quiz.', 'error');
    });
  };

  const handleExitLiveSession = () => {
    clearSavedHostSession();
    setLiveSession(null);
    setHostToken(null);
    setCurrentQuestion(null);
    setClosedStats(null);
    setLeaderboard([]);
  };

  const copyText = (text, label) => {
    navigator.clipboard?.writeText(text);
    addToast(`${label} copied to clipboard!`, 'success');
  };

  // ==================== HOST AUTHENTICATION GATE ====================
  if (authChecking) {
    return (
      <div className="max-w-md mx-auto py-16 text-center space-y-3">
        <Loader2 className="w-8 h-8 animate-spin text-[#7357E8] mx-auto" />
        <p className="text-sm font-semibold text-slate-500">
          Verifying host session...
        </p>
      </div>
    );
  }

  if (!hostAuth) {
    return (
      <div className="max-w-md mx-auto py-4 sm:py-8 animate-pop">
        <div className="rounded-3xl bg-white border border-slate-200/80 shadow-xl shadow-slate-900/5 overflow-hidden">
          <div className="bg-gradient-to-r from-[#7357E8] to-[#3985F7] px-6 py-7 text-white text-center">
            <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-xs flex items-center justify-center mx-auto mb-3">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-extrabold">Host Login</h1>
            <p className="text-white/85 text-sm mt-1">
              Sign in with your host credentials to manage quizzes and run live games
            </p>
          </div>

          <form onSubmit={handleHostLogin} className="p-6 sm:p-7 space-y-4">
            {loginError && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50/80 p-3.5 text-sm text-red-700">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-500" />
                <span>{loginError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Host Username
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={loginForm.username}
                onChange={(e) =>
                  setLoginForm((f) => ({ ...f, username: e.target.value }))
                }
                placeholder="Enter host username"
                className="w-full rounded-2xl border border-slate-200 bg-[#F7F8FC] px-4 py-3 text-base font-semibold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/35 focus:border-[#7357E8]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={loginForm.password}
                  onChange={(e) =>
                    setLoginForm((f) => ({ ...f, password: e.target.value }))
                  }
                  placeholder="Enter password"
                  className="w-full rounded-2xl border border-slate-200 bg-[#F7F8FC] px-4 py-3 pr-11 text-base font-semibold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/35 focus:border-[#7357E8]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <EyeOff className="w-5 h-5" />
                  ) : (
                    <Eye className="w-5 h-5" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] hover:opacity-95 text-white font-bold py-3.5 text-base shadow-lg shadow-[#7357E8]/25 transition-all cursor-pointer disabled:opacity-50"
            >
              {loggingIn ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" /> Signing In...
                </>
              ) : (
                <>
                  <KeyRound className="w-5 h-5" /> Sign In to Host Studio
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ==================== LIVE SESSION VIEW ====================
  if (liveSession) {
    const connectedCount = leaderboard.filter((p) => p.connected).length;
    const disconnectedCount = leaderboard.length - connectedCount;
    const isLastQuestion =
      liveSession.currentQuestionIndex >= liveSession.totalQuestions - 1;

    return (
      <div className="space-y-6 animate-pop">
        {/* Top Live Session Bar */}
        <div className="rounded-3xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] p-6 text-white shadow-lg shadow-[#7357E8]/20">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur-xs mb-2">
                <span className="w-2 h-2 rounded-full bg-[#19A879] animate-pulse" />
                LIVE HOST CONSOLE
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold">
                {liveSession.quizTitle}
              </h2>
              <p className="text-white/80 text-sm mt-1">
                {liveSession.totalQuestions} questions • {leaderboard.length} joined ({connectedCount} online, {disconnectedCount} offline)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-2xl bg-white text-[#0F172A] px-5 py-3 shadow-md flex items-center gap-4">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    Game PIN
                  </span>
                  <span className="font-display text-3xl font-extrabold tracking-widest text-[#7357E8]">
                    {liveSession.pin}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => copyText(liveSession.pin, 'Game PIN')}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> PIN
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(`${window.location.origin}/?pin=${liveSession.pin}`, 'Join link')
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[#7357E8]/10 hover:bg-[#7357E8]/20 px-2.5 py-1 text-xs font-semibold text-[#7357E8] transition-colors cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" /> Link
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Main Live Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left / Main Stage */}
          <div className="lg:col-span-8 space-y-6">
            {liveSession.status === 'waiting' && (
              <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-8 text-center space-y-6">
                <div className="w-16 h-16 rounded-2xl bg-[#7357E8]/10 text-[#7357E8] flex items-center justify-center mx-auto">
                  <Users className="w-8 h-8" />
                </div>
                <div>
                  <h3 className="font-display text-2xl font-extrabold text-[#0F172A]">
                    Waiting for Players to Join
                  </h3>
                  <p className="text-slate-500 mt-1 max-w-md mx-auto">
                    Ask players to open <span className="font-semibold text-[#0F172A]">{window.location.origin}</span> and enter PIN{' '}
                    <span className="font-bold text-[#7357E8]">{liveSession.pin}</span>.
                  </p>
                </div>

                {/* Joined Players Chips */}
                <div className="rounded-2xl bg-[#F7F8FC] border border-slate-200/70 p-5">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Lobby Roster ({leaderboard.length})
                    </span>
                    <span className="text-xs font-semibold text-[#19A879]">
                      QuizShield Active
                    </span>
                  </div>
                  {leaderboard.length === 0 ? (
                    <p className="text-sm text-slate-400 py-4">
                      Waiting for the first player...
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2 justify-center">
                      {leaderboard.map((p) => (
                        <span
                          key={p.id}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold border shadow-2xs ${
                            p.connected
                              ? 'bg-white border-slate-200 text-[#0F172A]'
                              : 'bg-amber-50 border-amber-200 text-amber-700'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              p.connected ? 'bg-[#19A879]' : 'bg-amber-500'
                            }`}
                          />
                          {p.displayName}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleStartQuiz}
                    disabled={busyAction}
                    className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] hover:opacity-95 text-white font-bold px-8 py-4 text-base shadow-lg shadow-[#7357E8]/25 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-5 h-5 fill-current" />
                    Start Quiz Now
                  </button>
                  <button
                    type="button"
                    onClick={handleExitLiveSession}
                    className="rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 font-semibold px-5 py-4 text-sm transition-colors cursor-pointer"
                  >
                    Cancel Lobby
                  </button>
                </div>
              </div>
            )}

            {(liveSession.status === 'question_open' ||
              liveSession.status === 'question_closed') &&
              currentQuestion && (
                <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 sm:p-8 space-y-6">
                  {/* Question Header + Timer */}
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
                    <div>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#7357E8]/10 text-[#7357E8] px-3 py-1 text-xs font-bold">
                        Question {currentQuestion.index + 1} of {currentQuestion.totalQuestions}
                      </span>
                      <div className="flex items-center gap-3 mt-2 text-sm text-slate-500">
                        <span className="font-semibold text-[#0F172A]">
                          {answeredCount} / {leaderboard.length}
                        </span>{' '}
                        answers submitted
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            liveSession.status === 'question_open'
                              ? 'bg-[#19A879]/10 text-[#19A879]'
                              : 'bg-[#F2A33A]/15 text-[#B45309]'
                          }`}
                        >
                          {liveSession.status === 'question_open' ? 'Accepting Answers' : 'Question Closed'}
                        </span>
                      </div>
                    </div>

                    <CircularTimer
                      deadline={currentQuestion.deadline}
                      durationSeconds={currentQuestion.durationSeconds}
                      clockOffset={clockOffset}
                      active={liveSession.status === 'question_open'}
                      size={88}
                      playTicks={true}
                    />
                  </div>

                  {/* Question Text */}
                  <h3 className="font-display text-xl sm:text-2xl font-extrabold text-[#0F172A] leading-snug">
                    {currentQuestion.questionText}
                  </h3>

                  {/* Answer Options & Closed Stats */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {currentQuestion.options.map((opt, idx) => {
                      const isClosed = liveSession.status === 'question_closed';
                      const isCorrect =
                        (closedStats?.correctOption ?? currentQuestion.correctOption) === idx;
                      const count = closedStats?.optionCounts?.[idx] ?? 0;
                      const pct =
                        closedStats?.totalAnswered > 0
                          ? Math.round((count / closedStats.totalAnswered) * 100)
                          : 0;

                      return (
                        <div
                          key={idx}
                          className={`relative overflow-hidden rounded-2xl border p-4 transition-all ${
                            isClosed
                              ? isCorrect
                                ? 'border-[#19A879] bg-[#19A879]/8 ring-2 ring-[#19A879]/25'
                                : 'border-slate-200 bg-slate-50/70 opacity-75'
                              : isCorrect
                                ? 'border-[#7357E8]/40 bg-[#F7F8FC]'
                                : 'border-slate-200 bg-[#F7F8FC]'
                          }`}
                        >
                          {isClosed && (
                            <div
                              className={`absolute inset-y-0 left-0 transition-all duration-500 ${
                                isCorrect ? 'bg-[#19A879]/15' : 'bg-slate-200/50'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          )}
                          <div className="relative flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${OPTION_BADGE_COLORS[idx]}`}
                              >
                                {OPTION_LABELS[idx]}
                              </span>
                              <span className="font-semibold text-sm sm:text-base text-[#0F172A] break-words">
                                {opt}
                              </span>
                            </div>
                            {isClosed ? (
                              <span className="text-xs font-bold text-slate-700 shrink-0">
                                {count} ({pct}%)
                              </span>
                            ) : (
                              isCorrect && (
                                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#19A879]/15 text-[#19A879] shrink-0">
                                  Key
                                </span>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Host Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={handleEndQuiz}
                      className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-100/70 text-red-600 font-semibold px-4 py-2.5 text-sm transition-colors cursor-pointer"
                    >
                      <Flag className="w-4 h-4" /> End Quiz Early
                    </button>

                    <div className="flex flex-wrap items-center gap-3">
                      {liveSession.status === 'question_open' && (
                        <>
                          <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#7357E8]/10 text-[#7357E8] px-3.5 py-2 text-xs font-bold">
                            <Clock className="w-3.5 h-3.5" /> Auto-advances in sequence
                          </span>
                          <button
                            type="button"
                            onClick={handleCloseQuestion}
                            className="inline-flex items-center gap-2 rounded-xl bg-[#F2A33A] hover:bg-[#e0932b] text-white font-bold px-4 py-2.5 text-sm shadow-sm transition-colors cursor-pointer"
                          >
                            <StopCircle className="w-4 h-4" /> Close Now
                          </button>
                        </>
                      )}
                      {liveSession.status === 'question_closed' && (
                        <div className="inline-flex items-center gap-2 rounded-xl bg-[#7357E8]/10 text-[#7357E8] px-4 py-2.5 text-sm font-bold">
                          <Clock className="w-4 h-4 animate-pulse" />
                          {isLastQuestion
                            ? 'Calculating Final Rankings...'
                            : `Starting Question ${currentQuestion.index + 2} of ${currentQuestion.totalQuestions} automatically...`}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

            {liveSession.status === 'finished' && (
              <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-8 text-center space-y-6">
                <div className="w-16 h-16 rounded-2xl bg-[#F2A33A]/15 text-[#F2A33A] flex items-center justify-center mx-auto">
                  <Trophy className="w-8 h-8" />
                </div>
                <div>
                  <span className="inline-block rounded-full bg-[#19A879]/10 text-[#19A879] text-xs font-bold px-3 py-1 mb-2">
                    QUIZ COMPLETE
                  </span>
                  <h3 className="font-display text-3xl font-extrabold text-[#0F172A]">
                    Final Rankings
                  </h3>
                  <p className="text-slate-500 text-sm mt-1">
                    All {liveSession.totalQuestions} questions completed and saved to SQLite.
                  </p>
                </div>

                {liveSession.totalDurationMs != null && (
                  <div className="inline-flex items-center gap-2.5 rounded-2xl bg-[#7357E8]/10 border border-[#7357E8]/20 px-5 py-3">
                    <Clock className="w-5 h-5 text-[#7357E8]" />
                    <span className="text-sm font-semibold text-slate-600">
                      Total Quiz Time:
                    </span>
                    <span className="font-display text-lg font-extrabold text-[#7357E8]">
                      {formatQuizDuration(liveSession.totalDurationMs)}
                    </span>
                  </div>
                )}

                {/* Top 3 Podium */}
                {leaderboard.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                    {leaderboard.slice(0, 3).map((p) => (
                      <div
                        key={p.id}
                        className={`rounded-2xl p-5 border ${
                          p.rank === 1
                            ? 'bg-gradient-to-b from-[#F2A33A]/15 to-white border-[#F2A33A]/40 shadow-md'
                            : 'bg-[#F7F8FC] border-slate-200'
                        }`}
                      >
                        <div className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                          Rank #{p.rank}
                        </div>
                        <div className="font-display text-lg font-extrabold text-[#0F172A] mt-1 truncate">
                          {p.displayName}
                        </div>
                        <div className="font-display text-2xl font-extrabold text-[#7357E8] mt-1">
                          {p.score.toLocaleString()} pts
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          {p.correctCount} correct
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={handleExitLiveSession}
                    className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] text-white font-bold px-6 py-3.5 text-sm shadow-md cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back to Host Studio
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Panel: Connection Monitor & Live Leaderboard */}
          <div className="lg:col-span-4 space-y-5">
            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#19A879]/10 text-[#19A879] flex items-center justify-center">
                  <Wifi className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Connections
                  </div>
                  <div className="text-sm font-bold text-[#0F172A]">
                    {connectedCount} Connected • {disconnectedCount} Offline
                  </div>
                </div>
              </div>
              {disconnectedCount > 0 && (
                <WifiOff className="w-4 h-4 text-amber-500" />
              )}
            </div>

            <LeaderboardPanel
              leaderboard={leaderboard}
              showConnectionStatus={true}
              title="Live Leaderboard & Status"
            />
          </div>
        </div>
      </div>
    );
  }

  // ==================== QUIZ STUDIO / MANAGEMENT VIEW ====================
  return (
    <div className="space-y-6 animate-pop">
      {/* Hero Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-[#7357E8] via-[#5B6DF0] to-[#3985F7] p-6 sm:p-8 text-white shadow-lg shadow-[#7357E8]/15 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
              <Sparkles className="w-3.5 h-3.5" /> Host Studio
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
              <Lock className="w-3 h-3" /> Signed in as {hostAuth.username}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
            Create & Host Interactive Quizzes
          </h1>
          <p className="text-white/85 text-sm mt-1 max-w-xl">
            Build multiple-choice quizzes, launch a unique Game PIN, monitor live connections, and see speed-based rankings in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPasswordModal(true)}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-semibold px-4 py-3 text-xs sm:text-sm backdrop-blur-xs transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" /> Password
          </button>
          <button
            type="button"
            onClick={handleHostLogout}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-semibold px-4 py-3 text-xs sm:text-sm backdrop-blur-xs transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingQuizId(null);
              setQuizForm({ title: '', description: '' });
              setShowQuizModal(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-white text-[#7357E8] hover:bg-slate-50 font-bold px-5 py-3 text-sm shadow-md transition-all cursor-pointer"
          >
            <Plus className="w-5 h-5" /> Create New Quiz
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Quiz Library Column */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[#7357E8]" />
                <h2 className="font-display font-bold text-lg text-[#0F172A]">
                  Your Quizzes
                </h2>
              </div>
              <span className="text-xs font-semibold text-slate-400">
                {quizzes.length} total
              </span>
            </div>

            {loadingQuizzes ? (
              <div className="space-y-3">
                {[1, 2].map((n) => (
                  <div key={n} className="h-24 rounded-2xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : quizzes.length === 0 ? (
              <div className="rounded-2xl bg-[#F7F8FC] border border-dashed border-slate-200 p-8 text-center space-y-3">
                <p className="text-sm text-slate-500">No quizzes yet. Create your first quiz!</p>
              </div>
            ) : (
              <div className="space-y-3">
                {quizzes.map((q) => {
                  const isSelected = selectedQuiz?.id === q.id;
                  return (
                    <div
                      key={q.id}
                      onClick={() => {
                        setEditingQuestionId(null);
                        setQuestionForm(emptyQuestionForm());
                        loadQuizDetails(q.id);
                      }}
                      className={`rounded-2xl border p-4 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[#7357E8] bg-[#7357E8]/5 ring-2 ring-[#7357E8]/15'
                          : 'border-slate-200/80 bg-[#F7F8FC]/60 hover:bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="font-display font-bold text-base text-[#0F172A] truncate">
                            {q.title}
                          </h3>
                          {q.description && (
                            <p className="text-xs text-slate-500 line-clamp-2 mt-1">
                              {q.description}
                            </p>
                          )}
                          <div className="flex items-center gap-2 mt-2.5">
                            <span className="inline-flex items-center rounded-lg bg-white border border-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                              {q.question_count} {q.question_count === 1 ? 'question' : 'questions'}
                            </span>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setEditingQuizId(q.id);
                              setQuizForm({ title: q.title, description: q.description || '' });
                              setShowQuizModal(true);
                            }}
                            className="p-2 rounded-xl text-slate-400 hover:text-[#3985F7] hover:bg-white transition-colors cursor-pointer"
                            title="Edit quiz title & description"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuiz(q.id)}
                            className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-white transition-colors cursor-pointer"
                            title="Delete quiz"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div
                        className="mt-3 pt-3 border-t border-slate-200/70 flex justify-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleHostGame(q.id)}
                          disabled={busyAction || q.question_count === 0}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] hover:opacity-95 text-white font-bold px-4 py-2 text-xs shadow-sm transition-all cursor-pointer disabled:opacity-40"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" /> Host Live Game
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Question Editor Column */}
        <div className="lg:col-span-7">
          {!selectedQuiz ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#3985F7]/10 text-[#3985F7] flex items-center justify-center mx-auto">
                <Edit3 className="w-6 h-6" />
              </div>
              <h3 className="font-display font-bold text-lg text-[#0F172A]">
                Select a Quiz to Manage Questions
              </h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Click any quiz on the left to add, edit, or delete questions — or click <span className="font-semibold text-[#7357E8]">Host Live Game</span> on the seeded demo quiz to launch immediately!
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Selected Quiz Header */}
              <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#7357E8]">
                    Editing Quiz
                  </span>
                  <h2 className="font-display text-xl font-extrabold text-[#0F172A]">
                    {selectedQuiz.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleHostGame(selectedQuiz.id)}
                  disabled={busyAction || questions.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#19A879] to-[#138f66] hover:opacity-95 text-white font-bold px-5 py-2.5 text-sm shadow-sm cursor-pointer disabled:opacity-40"
                >
                  <Play className="w-4 h-4 fill-current" /> Launch Live Session
                </button>
              </div>

              {/* Add / Edit Question Form */}
              <form
                onSubmit={handleSaveQuestion}
                className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-base text-[#0F172A]">
                    {editingQuestionId ? 'Edit Question' : 'Add Multiple-Choice Question'}
                  </h3>
                  {editingQuestionId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQuestionId(null);
                        setQuestionForm(emptyQuestionForm());
                      }}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Question Text
                  </label>
                  <input
                    type="text"
                    required
                    value={questionForm.questionText}
                    onChange={(e) =>
                      setQuestionForm((f) => ({ ...f, questionText: e.target.value }))
                    }
                    placeholder="e.g., What does HTTP stand for?"
                    className="w-full rounded-xl border border-slate-200 bg-[#F7F8FC] px-4 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/30 focus:border-[#7357E8]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[0, 1, 2, 3].map((idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-600">
                          Option {OPTION_LABELS[idx]}
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                          <input
                            type="radio"
                            name="correctOption"
                            checked={Number(questionForm.correctOption) === idx}
                            onChange={() =>
                              setQuestionForm((f) => ({ ...f, correctOption: idx }))
                            }
                            className="accent-[#19A879]"
                          />
                          <span
                            className={
                              Number(questionForm.correctOption) === idx
                                ? 'text-[#19A879]'
                                : 'text-slate-400'
                            }
                          >
                            Correct
                          </span>
                        </label>
                      </div>
                      <input
                        type="text"
                        required
                        value={questionForm.options[idx]}
                        onChange={(e) => {
                          const next = [...questionForm.options];
                          next[idx] = e.target.value;
                          setQuestionForm((f) => ({ ...f, options: next }));
                        }}
                        placeholder={`Answer option ${OPTION_LABELS[idx]}`}
                        className={`w-full rounded-xl border px-3.5 py-2 text-sm text-[#0F172A] focus:outline-none focus:ring-2 ${
                          Number(questionForm.correctOption) === idx
                            ? 'border-[#19A879]/60 bg-[#19A879]/5 focus:ring-[#19A879]/30'
                            : 'border-slate-200 bg-[#F7F8FC] focus:ring-[#7357E8]/30'
                        }`}
                      />
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-slate-400" />
                    <label className="text-xs font-semibold text-slate-600">
                      Duration (sec):
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={120}
                      value={questionForm.durationSeconds}
                      onChange={(e) =>
                        setQuestionForm((f) => ({
                          ...f,
                          durationSeconds: e.target.value,
                        }))
                      }
                      className="w-20 rounded-xl border border-slate-200 bg-[#F7F8FC] px-3 py-1.5 text-sm font-semibold text-[#0F172A]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={savingQuestion}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#7357E8] hover:bg-[#6246d8] text-white font-bold px-5 py-2.5 text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    {editingQuestionId ? 'Save Changes' : 'Add Question'}
                  </button>
                </div>
              </form>

              {/* Questions List */}
              <div className="space-y-3">
                <h3 className="font-display font-bold text-sm uppercase tracking-wider text-slate-500">
                  Questions ({questions.length})
                </h3>
                {questions.map((q, index) => {
                  const opts = [q.option_a, q.option_b, q.option_c, q.option_d];
                  return (
                    <div
                      key={q.id}
                      className="rounded-2xl bg-white border border-slate-200/80 shadow-2xs p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span className="w-7 h-7 rounded-lg bg-[#7357E8]/10 text-[#7357E8] font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                            {index + 1}
                          </span>
                          <div>
                            <p className="font-semibold text-sm sm:text-base text-[#0F172A]">
                              {q.question_text}
                            </p>
                            <span className="inline-flex items-center gap-1 text-xs text-slate-400 mt-1">
                              <Clock className="w-3 h-3" /> {q.duration_seconds}s
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleEditQuestion(q)}
                            className="p-2 rounded-xl text-slate-400 hover:text-[#3985F7] hover:bg-slate-50 cursor-pointer"
                            title="Edit question"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuestion(q.id)}
                            className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-slate-50 cursor-pointer"
                            title="Delete question"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-10">
                        {opts.map((opt, idx) => (
                          <div
                            key={idx}
                            className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-medium border ${
                              q.correct_option === idx
                                ? 'bg-[#19A879]/10 border-[#19A879]/35 text-[#0F172A]'
                                : 'bg-[#F7F8FC] border-slate-200/70 text-slate-600'
                            }`}
                          >
                            <span className="font-bold">{OPTION_LABELS[idx]}.</span>
                            <span className="truncate flex-1">{opt}</span>
                            {q.correct_option === idx && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#19A879] shrink-0" />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Quiz Modal */}
      {showQuizModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-xl p-6 space-y-5 animate-pop">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-[#0F172A]">
                {editingQuizId ? 'Edit Quiz' : 'Create New Quiz'}
              </h3>
              <button
                type="button"
                onClick={() => setShowQuizModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveQuiz} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Quiz Title
                </label>
                <input
                  type="text"
                  required
                  value={quizForm.title}
                  onChange={(e) => setQuizForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g., Friday Team Trivia"
                  className="w-full rounded-xl border border-slate-200 bg-[#F7F8FC] px-4 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/30 focus:border-[#7357E8]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Description (Optional)
                </label>
                <textarea
                  rows={3}
                  value={quizForm.description}
                  onChange={(e) =>
                    setQuizForm((f) => ({ ...f, description: e.target.value }))
                  }
                  placeholder="Short description for players..."
                  className="w-full rounded-xl border border-slate-200 bg-[#F7F8FC] px-4 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/30 focus:border-[#7357E8]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuizModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] text-white font-bold px-5 py-2.5 text-sm shadow-sm cursor-pointer"
                >
                  {editingQuizId ? 'Update Quiz' : 'Create Quiz'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-xl p-6 space-y-5 animate-pop">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-[#0F172A]">
                Change Host Password
              </h3>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleChangePassword} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={passwordForm.currentPassword}
                  onChange={(e) =>
                    setPasswordForm((f) => ({ ...f, currentPassword: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-200 bg-[#F7F8FC] px-4 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/30 focus:border-[#7357E8]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  New Password (min 6 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={passwordForm.newPassword}
                  onChange={(e) =>
                    setPasswordForm((f) => ({ ...f, newPassword: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-200 bg-[#F7F8FC] px-4 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#7357E8]/30 focus:border-[#7357E8]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] text-white font-bold px-5 py-2.5 text-sm shadow-sm cursor-pointer"
                >
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
