import { useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  ShieldCheck,
  Wifi,
  WifiOff,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  Trophy,
  Users,
  LogOut,
  ArrowRight,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { socket } from '../utils/socket.js';
import { soundManager } from '../utils/sound.js';
import {
  clearSavedPlayerSession,
  computeClockOffset,
  formatQuizDuration,
  getOrCreatePlayerUid,
  getSavedPlayerSession,
  rotatePlayerUid,
  savePlayerSession,
} from '../utils/quizShield.js';
import CircularTimer from './CircularTimer.jsx';
import LeaderboardPanel from './LeaderboardPanel.jsx';

const OPTION_THEMES = [
  {
    letter: 'A',
    bg: 'bg-[#7357E8] hover:bg-[#6448da]',
    ring: 'ring-[#7357E8]',
    soft: 'bg-[#7357E8]/10 border-[#7357E8] text-[#7357E8]',
  },
  {
    letter: 'B',
    bg: 'bg-[#3985F7] hover:bg-[#2a76e8]',
    ring: 'ring-[#3985F7]',
    soft: 'bg-[#3985F7]/10 border-[#3985F7] text-[#3985F7]',
  },
  {
    letter: 'C',
    bg: 'bg-[#F2A33A] hover:bg-[#e19329]',
    ring: 'ring-[#F2A33A]',
    soft: 'bg-[#F2A33A]/10 border-[#F2A33A] text-[#B45309]',
  },
  {
    letter: 'D',
    bg: 'bg-[#19A879] hover:bg-[#14946a]',
    ring: 'ring-[#19A879]',
    soft: 'bg-[#19A879]/10 border-[#19A879] text-[#19A879]',
  },
];

export default function PlayerView({ initialPin = '', addToast }) {
  const [pinInput, setPinInput] = useState(initialPin);
  const [nameInput, setNameInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);

  // Socket connection state: 'connected' | 'reconnecting' | 'disconnected'
  const [connStatus, setConnStatus] = useState(
    socket.connected ? 'connected' : 'reconnecting'
  );

  // Active game state
  const [player, setPlayer] = useState(null);
  const [session, setSession] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [closedStats, setClosedStats] = useState(null);
  const [myAnswer, setMyAnswer] = useState(null);
  const [answerFeedbackMsg, setAnswerFeedbackMsg] = useState(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [leaderboard, setLeaderboard] = useState([]);
  const [clockOffset, setClockOffset] = useState(0);
  const [restoringBanner, setRestoringBanner] = useState(false);

  const playerRef = useRef(null);
  const sessionRef = useRef(null);
  playerRef.current = player;
  sessionRef.current = session;

  const applyPlayerState = useCallback((st, wasReconnected = false) => {
    setPlayer(st.player);
    setSession(st.session);
    setCurrentQuestion(st.currentQuestion);
    setClosedStats(st.closedStats || null);
    setMyAnswer(st.myAnswer || null);
    setLeaderboard(st.leaderboard || []);
    setClockOffset(computeClockOffset(st.serverTime));
    setJoinError('');

    savePlayerSession({
      pin: st.session.pin,
      displayName: st.player.displayName,
      playerUid: st.player.playerUid,
      quizTitle: st.session.quizTitle,
    });

    if (wasReconnected) {
      addToast(
        `QuizShield restored your session (${st.player.displayName}, ${st.player.score} pts)!`,
        'success'
      );
    }
  }, [addToast]);

  // Auto-restore QuizShield session on mount if present in localStorage
  useEffect(() => {
    const saved = getSavedPlayerSession();
    if (!saved) return;
    if (initialPin && saved.pin !== initialPin) return;

    setRestoringBanner(true);
    socket.emit(
      'player_reconnect',
      { pin: saved.pin, playerUid: saved.playerUid },
      (resp) => {
        setRestoringBanner(false);
        if (resp?.ok && resp.state) {
          applyPlayerState(resp.state, true);
        } else {
          clearSavedPlayerSession();
        }
      }
    );
  }, [initialPin, applyPlayerState]);

  // Socket connection lifecycle + QuizShield automatic reconnection
  useEffect(() => {
    const onConnect = () => {
      setConnStatus('connected');
      const activeSession = sessionRef.current;
      const activePlayer = playerRef.current;
      if (activeSession?.pin && activePlayer?.playerUid) {
        socket.emit(
          'player_reconnect',
          { pin: activeSession.pin, playerUid: activePlayer.playerUid },
          (resp) => {
            if (resp?.ok && resp.state) {
              applyPlayerState(resp.state, true);
            }
          }
        );
      }
    };

    const onDisconnect = () => {
      setConnStatus('disconnected');
    };

    const onReconnectAttempt = () => {
      setConnStatus('reconnecting');
    };

    const onConnectError = () => {
      setConnStatus('reconnecting');
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.io.on('reconnect_attempt', onReconnectAttempt);
    socket.on('connect_error', onConnectError);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.io.off('reconnect_attempt', onReconnectAttempt);
      socket.off('connect_error', onConnectError);
    };
  }, [applyPlayerState]);

  // Game room Socket.IO event listeners
  useEffect(() => {
    if (!session?.pin) return;

    const onPlayerJoined = (data) => {
      soundManager.playPlayerJoin();
      setLeaderboard(data.leaderboard || []);
    };

    const onPlayerStatusChanged = (data) => {
      setLeaderboard(data.leaderboard || []);
    };

    const onQuestionStarted = (data) => {
      soundManager.playNewQuestion();
      setClockOffset(computeClockOffset(data.serverTime));
      setSession((prev) =>
        prev
          ? {
              ...prev,
              status: 'question_open',
              currentQuestionIndex: data.index,
              totalQuestions: data.totalQuestions,
            }
          : prev
      );
      setCurrentQuestion(data);
      setClosedStats(null);
      setMyAnswer(null);
      setAnswerFeedbackMsg(null);
      setSubmittingAnswer(false);
    };

    const onQuestionEnded = (data) => {
      setClockOffset(computeClockOffset(data.serverTime));
      setSession((prev) =>
        prev ? { ...prev, status: 'question_closed' } : prev
      );
      setClosedStats({
        correctOption: data.correctOption,
        optionCounts: data.optionCounts,
        totalAnswered: data.totalAnswered,
      });

      const list = data.leaderboard || [];
      setLeaderboard(list);

      const meId = playerRef.current?.id;
      const myRes = meId ? data.playerResults?.[meId] : null;
      const updatedMe = list.find((p) => p.id === meId);

      if (updatedMe) {
        setPlayer((prev) =>
          prev ? { ...prev, score: updatedMe.score, rank: updatedMe.rank } : prev
        );
      }

      if (myRes) {
        setMyAnswer({
          accepted: true,
          selectedOption: myRes.selectedOption,
          isCorrect: myRes.isCorrect,
          pointsAwarded: myRes.pointsAwarded,
        });
        if (myRes.isCorrect) {
          soundManager.playCorrect();
        } else {
          soundManager.playWrong();
        }
      } else {
        soundManager.playTimeUp();
      }
      soundManager.playLeaderboard();
    };

    const onLeaderboardUpdated = (data) => {
      const list = data.leaderboard || [];
      setLeaderboard(list);
      const updatedMe = list.find((p) => p.id === playerRef.current?.id);
      if (updatedMe) {
        setPlayer((prev) =>
          prev ? { ...prev, score: updatedMe.score, rank: updatedMe.rank } : prev
        );
      }
    };

    const onQuizFinished = (data) => {
      soundManager.playQuizComplete();
      setSession((prev) =>
        prev
          ? {
              ...prev,
              status: 'finished',
              totalDurationMs: data.totalDurationMs ?? prev.totalDurationMs,
            }
          : prev
      );
      const list = data.leaderboard || [];
      setLeaderboard(list);
      const updatedMe = list.find((p) => p.id === playerRef.current?.id);
      if (updatedMe) {
        setPlayer((prev) =>
          prev ? { ...prev, score: updatedMe.score, rank: updatedMe.rank } : prev
        );
      }
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
      }
    };

    socket.on('player_joined', onPlayerJoined);
    socket.on('player_status_changed', onPlayerStatusChanged);
    socket.on('question_started', onQuestionStarted);
    socket.on('question_ended', onQuestionEnded);
    socket.on('leaderboard_updated', onLeaderboardUpdated);
    socket.on('quiz_finished', onQuizFinished);

    return () => {
      socket.off('player_joined', onPlayerJoined);
      socket.off('player_status_changed', onPlayerStatusChanged);
      socket.off('question_started', onQuestionStarted);
      socket.off('question_ended', onQuestionEnded);
      socket.off('leaderboard_updated', onLeaderboardUpdated);
      socket.off('quiz_finished', onQuizFinished);
    };
  }, [session?.pin]);

  const handleJoinSubmit = async (e) => {
    e.preventDefault();
    setJoinError('');

    const pin = pinInput.trim();
    const displayName = nameInput.trim();

    if (!pin || pin.length < 4) {
      setJoinError('Please enter a valid 6-digit Game PIN.');
      return;
    }
    if (!displayName || displayName.length < 2) {
      setJoinError('Please enter a display name (at least 2 characters).');
      return;
    }

    setJoining(true);
    try {
      // Validate PIN via REST first for crisp validation feedback
      const checkRes = await fetch(`/api/sessions/${encodeURIComponent(pin)}`);
      const checkData = await checkRes.json();
      if (!checkRes.ok) {
        setJoinError(checkData.error || 'Invalid Game PIN.');
        setJoining(false);
        return;
      }

      // If joining a new session different from an old saved one, use a fresh playerUid if needed
      const saved = getSavedPlayerSession();
      let playerUid = getOrCreatePlayerUid();
      if (saved && saved.pin !== pin) {
        playerUid = rotatePlayerUid();
      }

      socket.emit(
        'player_join',
        { pin, displayName, playerUid },
        (resp) => {
          setJoining(false);
          if (!resp?.ok) {
            setJoinError(resp?.error || 'Could not join quiz.');
            return;
          }
          soundManager.unlock();
          soundManager.playPlayerJoin();
          applyPlayerState(resp.state, resp.reconnected);
        }
      );
    } catch {
      setJoining(false);
      setJoinError('Unable to reach quiz server. Please check your connection.');
    }
  };

  const handleSelectAnswer = (optionIdx) => {
    if (!session || !currentQuestion || !player) return;
    if (session.status !== 'question_open') return;
    if (myAnswer?.accepted || submittingAnswer) return;

    setSubmittingAnswer(true);
    setAnswerFeedbackMsg(null);

    socket.emit(
      'submit_answer',
      {
        pin: session.pin,
        questionId: currentQuestion.id,
        selectedOption: optionIdx,
        playerUid: player.playerUid,
      },
      (resp) => {
        setSubmittingAnswer(false);
        if (resp?.ok && resp.accepted) {
          setMyAnswer({
            accepted: true,
            selectedOption: optionIdx,
          });
          setAnswerFeedbackMsg({
            type: 'accepted',
            text: resp.message || 'Answer accepted! Waiting for timer to expire...',
          });
        } else {
          setAnswerFeedbackMsg({
            type: 'rejected',
            text: resp?.error || 'Answer rejected.',
          });
          addToast(resp?.error || 'Answer rejected.', 'error');
        }
      }
    );
  };

  const handleLeaveGame = () => {
    clearSavedPlayerSession();
    rotatePlayerUid();
    setPlayer(null);
    setSession(null);
    setCurrentQuestion(null);
    setClosedStats(null);
    setMyAnswer(null);
    setAnswerFeedbackMsg(null);
    setLeaderboard([]);
  };

  const ConnectionBadge = () => {
    const cfg =
      connStatus === 'connected'
        ? {
            bg: 'bg-[#19A879]/10 text-[#19A879] border-[#19A879]/25',
            icon: <Wifi className="w-3.5 h-3.5" />,
            label: 'Connected',
          }
        : connStatus === 'reconnecting'
          ? {
              bg: 'bg-[#F2A33A]/15 text-[#B45309] border-[#F2A33A]/30',
              icon: <Loader2 className="w-3.5 h-3.5 animate-spin" />,
              label: 'Reconnecting',
            }
          : {
              bg: 'bg-red-50 text-red-600 border-red-200',
              icon: <WifiOff className="w-3.5 h-3.5" />,
              label: 'Disconnected',
            };

    return (
      <div className="flex items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${cfg.bg}`}
        >
          {cfg.icon}
          {cfg.label}
        </span>
        <span
          className="hidden sm:inline-flex items-center gap-1 rounded-full bg-[#7357E8]/10 text-[#7357E8] px-2.5 py-1 text-xs font-bold"
          title="QuizShield protects your score and session across refreshes or network drops"
        >
          <ShieldCheck className="w-3.5 h-3.5" /> QuizShield
        </span>
      </div>
    );
  };

  // ==================== JOIN SCREEN ====================
  if (!session || !player) {
    return (
      <div className="max-w-md mx-auto py-4 sm:py-8 animate-pop">
        <div className="rounded-3xl bg-white border border-slate-200/80 shadow-xl shadow-slate-900/5 overflow-hidden">
          <div className="bg-gradient-to-r from-[#7357E8] to-[#3985F7] px-6 py-7 text-white text-center">
            <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-xs flex items-center justify-center mx-auto mb-3">
              <Sparkles className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-extrabold">Join Live Quiz</h1>
            <p className="text-white/85 text-sm mt-1">
              Enter your Game PIN and display name to play
            </p>
          </div>

          <div className="p-6 sm:p-7 space-y-5">
            <div className="flex items-center justify-between">
              <ConnectionBadge />
              {restoringBanner && (
                <span className="text-xs font-semibold text-[#7357E8] flex items-center gap-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Restoring...
                </span>
              )}
            </div>

            {joinError && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50/80 p-3.5 text-sm text-red-700">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-500" />
                <span>{joinError}</span>
              </div>
            )}

            <form onSubmit={handleJoinSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Game PIN
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\s+/g, ''))}
                  placeholder="e.g. 482910"
                  className="w-full rounded-2xl border border-slate-200 bg-[#F7F8FC] px-4 py-3.5 text-center font-display text-2xl font-extrabold tracking-widest text-[#0F172A] placeholder:text-slate-300 placeholder:text-lg placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[#7357E8]/35 focus:border-[#7357E8]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Your Display Name
                </label>
                <input
                  type="text"
                  maxLength={24}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Enter a nickname..."
                  className="w-full rounded-2xl border border-slate-200 bg-[#F7F8FC] px-4 py-3 text-base font-semibold text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#7357E8]/35 focus:border-[#7357E8]"
                />
              </div>

              <button
                type="submit"
                disabled={joining}
                className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] hover:opacity-95 text-white font-bold py-4 text-base shadow-lg shadow-[#7357E8]/25 transition-all cursor-pointer disabled:opacity-50"
              >
                {joining ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" /> Joining...
                  </>
                ) : (
                  <>
                    Join Game <ArrowRight className="w-5 h-5" />
                  </>
                )}
              </button>
            </form>

            <div className="rounded-2xl bg-[#F7F8FC] border border-slate-200/70 p-3.5 flex items-start gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#7357E8] shrink-0 mt-0.5" />
              <p className="text-xs text-slate-500 leading-relaxed">
                <strong className="text-[#0F172A]">Protected by QuizShield:</strong> If your connection drops or you refresh your browser, your identity, score, and active question automatically restore.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== IN-GAME HEADER BAR ====================
  const PlayerStatusBar = () => (
    <div className="rounded-2xl bg-white border border-slate-200/80 shadow-xs px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#7357E8] to-[#3985F7] text-white font-display font-extrabold flex items-center justify-center shrink-0">
          {player.displayName.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0">
          <div className="font-bold text-sm text-[#0F172A] truncate">
            {player.displayName}
          </div>
          <div className="text-xs text-slate-500">
            PIN <span className="font-bold text-[#7357E8]">{session.pin}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <ConnectionBadge />
        <div className="rounded-xl bg-[#F7F8FC] border border-slate-200 px-3 py-1.5 text-right">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Score
          </span>
          <span className="font-display font-extrabold text-sm text-[#7357E8]">
            {player.score.toLocaleString()}
            {player.rank ? ` (#${player.rank})` : ''}
          </span>
        </div>
        <button
          type="button"
          onClick={handleLeaveGame}
          className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors cursor-pointer"
          title="Leave game"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  // ==================== WAITING ROOM ====================
  if (session.status === 'waiting') {
    return (
      <div className="max-w-2xl mx-auto space-y-5 animate-pop">
        <PlayerStatusBar />

        <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 sm:p-8 text-center space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#19A879]/10 text-[#19A879] px-3.5 py-1.5 text-xs font-bold">
            <CheckCircle2 className="w-4 h-4" /> You're In!
          </div>

          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#0F172A]">
              {session.quizTitle}
            </h2>
            {session.quizDescription && (
              <p className="text-slate-500 text-sm mt-1.5 max-w-md mx-auto">
                {session.quizDescription}
              </p>
            )}
          </div>

          <div className="rounded-2xl bg-[#F7F8FC] border border-slate-200/70 p-5 space-y-3">
            <div className="flex items-center justify-center gap-2 text-sm font-bold text-[#0F172A]">
              <Users className="w-4 h-4 text-[#7357E8]" />
              {leaderboard.length} {leaderboard.length === 1 ? 'player' : 'players'} in lobby
            </div>

            <div className="flex flex-wrap justify-center gap-2">
              {leaderboard.map((p) => (
                <span
                  key={p.id}
                  className={`rounded-full px-3 py-1 text-xs font-semibold border ${
                    p.playerUid === player.playerUid
                      ? 'bg-[#7357E8] text-white border-[#7357E8]'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {p.displayName}
                </span>
              ))}
            </div>
          </div>

          <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-[#7357E8]" />
            Waiting for host to start the quiz...
          </div>
        </div>
      </div>
    );
  }

  // ==================== ACTIVE / CLOSED QUESTION ====================
  if (
    (session.status === 'question_open' || session.status === 'question_closed') &&
    currentQuestion
  ) {
    const isOpen = session.status === 'question_open';
    const isClosed = session.status === 'question_closed';

    return (
      <div className="max-w-3xl mx-auto space-y-5 animate-pop">
        <PlayerStatusBar />

        {/* Question Card */}
        <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5 sm:p-7 space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center rounded-full bg-[#7357E8]/10 text-[#7357E8] px-3 py-1 text-xs font-bold">
                Question {currentQuestion.index + 1} of {currentQuestion.totalQuestions}
              </span>
              <p className="text-xs text-slate-400 font-medium mt-1.5">
                {isOpen
                  ? 'Tap fast for up to 200 points!'
                  : 'Question closed — check your result below'}
              </p>
            </div>

            <CircularTimer
              deadline={currentQuestion.deadline}
              durationSeconds={currentQuestion.durationSeconds}
              clockOffset={clockOffset}
              active={isOpen}
              size={84}
              playTicks={true}
            />
          </div>

          <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#0F172A] leading-snug">
            {currentQuestion.questionText}
          </h2>

          {/* Answer Status Banner (while question open) */}
          {isOpen && answerFeedbackMsg && (
            <div
              className={`rounded-2xl p-3.5 flex items-center gap-2.5 text-sm font-semibold border animate-pop ${
                answerFeedbackMsg.type === 'accepted'
                  ? 'bg-[#19A879]/10 border-[#19A879]/30 text-[#0F172A]'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {answerFeedbackMsg.type === 'accepted' ? (
                <CheckCircle2 className="w-5 h-5 text-[#19A879] shrink-0" />
              ) : (
                <XCircle className="w-5 h-5 text-red-500 shrink-0" />
              )}
              <span>{answerFeedbackMsg.text}</span>
            </div>
          )}

          {/* Answer Feedback Banner (after question closes) */}
          {isClosed && (
            <div
              className={`rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 border animate-pop ${
                myAnswer?.isCorrect
                  ? 'bg-[#19A879]/12 border-[#19A879]/35'
                  : myAnswer?.accepted
                    ? 'bg-red-50 border-red-200'
                    : 'bg-[#F2A33A]/12 border-[#F2A33A]/35'
              }`}
            >
              <div className="flex items-center gap-3">
                {myAnswer?.isCorrect ? (
                  <CheckCircle2 className="w-7 h-7 text-[#19A879] shrink-0" />
                ) : myAnswer?.accepted ? (
                  <XCircle className="w-7 h-7 text-red-500 shrink-0" />
                ) : (
                  <Clock className="w-7 h-7 text-[#F2A33A] shrink-0" />
                )}
                <div>
                  <div className="font-display font-extrabold text-base sm:text-lg text-[#0F172A]">
                    {myAnswer?.isCorrect
                      ? 'Correct Answer!'
                      : myAnswer?.accepted
                        ? 'Incorrect Answer'
                        : "Time's Up!"}
                  </div>
                  <div className="text-xs sm:text-sm text-slate-600">
                    {myAnswer?.isCorrect
                      ? `Speed bonus awarded!`
                      : `Correct option: ${OPTION_THEMES[closedStats?.correctOption ?? 0].letter}`}
                  </div>
                </div>
              </div>

              <div className="animate-score-bump text-right">
                <span className="font-display text-2xl font-extrabold text-[#7357E8]">
                  +{myAnswer?.pointsAwarded ?? 0}
                </span>
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  points
                </span>
              </div>
            </div>
          )}

          {/* 4 Mobile-Friendly Colorful Answer Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {currentQuestion.options.map((opt, idx) => {
              const theme = OPTION_THEMES[idx];
              const isSelected = myAnswer?.selectedOption === idx;
              const isCorrectOption = isClosed && closedStats?.correctOption === idx;
              const isWrongSelected = isClosed && isSelected && !isCorrectOption;
              const locked = !isOpen || Boolean(myAnswer?.accepted) || submittingAnswer;

              let cardClasses = `${theme.bg} text-white shadow-md`;
              if (isOpen && myAnswer?.accepted) {
                cardClasses = isSelected
                  ? `${theme.bg} text-white ring-4 ${theme.ring}/40 scale-[1.01]`
                  : 'bg-slate-100 text-slate-400 border border-slate-200 shadow-none';
              } else if (isClosed) {
                if (isCorrectOption) {
                  cardClasses =
                    'bg-[#19A879] text-white ring-4 ring-[#19A879]/30 shadow-md';
                } else if (isWrongSelected) {
                  cardClasses =
                    'bg-red-500 text-white ring-4 ring-red-200 shadow-sm';
                } else {
                  cardClasses =
                    'bg-slate-100 text-slate-500 border border-slate-200 opacity-75';
                }
              }

              return (
                <button
                  key={idx}
                  type="button"
                  disabled={locked}
                  onClick={() => handleSelectAnswer(idx)}
                  className={`w-full min-h-[72px] rounded-2xl p-4 text-left flex items-center justify-between gap-3 transition-all active:scale-[0.98] ${
                    locked ? 'cursor-default' : 'cursor-pointer'
                  } ${cardClasses}`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-xs flex items-center justify-center font-display font-extrabold text-base shrink-0">
                      {theme.letter}
                    </span>
                    <span className="font-bold text-base sm:text-lg leading-snug break-words">
                      {opt}
                    </span>
                  </div>

                  {isSelected && isOpen && (
                    <CheckCircle2 className="w-6 h-6 shrink-0 text-white" />
                  )}
                  {isCorrectOption && (
                    <CheckCircle2 className="w-6 h-6 shrink-0 text-white" />
                  )}
                  {isWrongSelected && (
                    <XCircle className="w-6 h-6 shrink-0 text-white" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Next question indicator + Updated Leaderboard shown after question closes */}
        {isClosed && (
          <div className="space-y-4 animate-pop">
            <div className="rounded-2xl bg-gradient-to-r from-[#7357E8]/10 to-[#3985F7]/10 border border-[#7357E8]/25 px-4 py-3.5 flex items-center justify-center gap-2.5 text-sm font-bold text-[#0F172A]">
              <Loader2 className="w-4 h-4 animate-spin text-[#7357E8] shrink-0" />
              {currentQuestion.index + 1 < currentQuestion.totalQuestions ? (
                <span>
                  Question {currentQuestion.index + 2} of {currentQuestion.totalQuestions}{' '}
                  starting automatically...
                </span>
              ) : (
                <span>
                  All questions answered — loading Final Rankings...
                </span>
              )}
            </div>

            <LeaderboardPanel
              leaderboard={leaderboard}
              highlightPlayerUid={player.playerUid}
              title={`Standings After Question ${currentQuestion.index + 1} of ${currentQuestion.totalQuestions}`}
              compact={true}
            />
          </div>
        )}
      </div>
    );
  }

  // ==================== FINAL RESULTS ====================
  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-pop">
      <PlayerStatusBar />

      <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 sm:p-8 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-[#F2A33A]/15 text-[#F2A33A] flex items-center justify-center mx-auto">
          <Trophy className="w-8 h-8" />
        </div>

        <div>
          <span className="inline-block rounded-full bg-[#7357E8]/10 text-[#7357E8] text-xs font-bold px-3 py-1 mb-2">
            FINAL RESULTS
          </span>
          <h2 className="font-display text-3xl font-extrabold text-[#0F172A]">
            {player.rank === 1
              ? 'Champion!'
              : player.rank && player.rank <= 3
                ? `Top ${player.rank} Finish!`
                : 'Great Effort!'}
          </h2>
          <p className="text-slate-500 text-sm mt-1">{session.quizTitle}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-lg mx-auto">
          <div className="rounded-2xl bg-[#F7F8FC] border border-slate-200 p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Final Rank
            </div>
            <div className="font-display text-3xl font-extrabold text-[#7357E8] mt-1">
              #{player.rank || '-'}
            </div>
          </div>
          <div className="rounded-2xl bg-[#F7F8FC] border border-slate-200 p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Total Score
            </div>
            <div className="font-display text-3xl font-extrabold text-[#19A879] mt-1">
              {player.score.toLocaleString()}
            </div>
          </div>
          <div className="rounded-2xl bg-[#F7F8FC] border border-slate-200 p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Total Quiz Time
            </div>
            <div className="font-display text-3xl font-extrabold text-[#3985F7] mt-1">
              {session.totalDurationMs != null
                ? formatQuizDuration(session.totalDurationMs)
                : '-'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleLeaveGame}
          className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-[#7357E8] to-[#3985F7] text-white font-bold px-6 py-3.5 text-sm shadow-md cursor-pointer"
        >
          Play Another Quiz <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      <LeaderboardPanel
        leaderboard={leaderboard}
        highlightPlayerUid={player.playerUid}
        title="Final Leaderboard"
      />
    </div>
  );
}
