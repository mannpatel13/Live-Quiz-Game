import { useCallback, useEffect, useState } from 'react';
import { Zap, Gamepad2, Presentation } from 'lucide-react';
import HostDashboard from './components/HostDashboard.jsx';
import PlayerView from './components/PlayerView.jsx';
import SoundControls from './components/SoundControls.jsx';
import ToastContainer from './components/ToastContainer.jsx';
import { getSavedHostSession } from './utils/quizShield.js';

export default function App() {
  const [urlPin] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('pin') || '';
  });

  // Default to Player mode if ?pin= is present, or Host if a live host session is saved
  const [mode, setMode] = useState(() => {
    if (new URLSearchParams(window.location.search).get('pin')) return 'player';
    if (getSavedHostSession()) return 'host';
    return 'player';
  });

  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    document.title =
      mode === 'host'
        ? 'Host Studio — QuizPulse'
        : 'Join Quiz — QuizPulse';
  }, [mode]);

  return (
    <div className="min-h-screen bg-[#F7F8FC] text-[#0F172A] flex flex-col">
      {/* Top SaaS Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#7357E8] to-[#3985F7] text-white flex items-center justify-center shadow-sm shadow-[#7357E8]/25">
              <Zap className="w-5 h-5 fill-current" />
            </div>
            <div>
              <span className="font-display font-extrabold text-lg tracking-tight text-[#0F172A]">
                QuizPulse
              </span>
              <span className="hidden sm:inline-block ml-2 text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#7357E8]/10 text-[#7357E8]">
                QuizShield
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80">
              <button
                type="button"
                onClick={() => setMode('player')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  mode === 'player'
                    ? 'bg-white text-[#7357E8] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                <Gamepad2 className="w-4 h-4" />
                <span>Play</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('host')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 sm:px-4 py-1.5 text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  mode === 'host'
                    ? 'bg-white text-[#7357E8] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                <Presentation className="w-4 h-4" />
                <span>Host</span>
              </button>
            </div>

            <SoundControls />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {mode === 'host' ? (
          <HostDashboard addToast={addToast} />
        ) : (
          <PlayerView initialPin={urlPin} addToast={addToast} />
        )}
      </main>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
