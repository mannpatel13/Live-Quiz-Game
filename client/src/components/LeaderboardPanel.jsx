import { Trophy, Wifi, WifiOff } from 'lucide-react';

export default function LeaderboardPanel({
  leaderboard = [],
  highlightPlayerUid = null,
  showConnectionStatus = false,
  hideScores = false,
  title = 'Live Leaderboard',
  compact = false,
}) {
  return (
    <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#7357E8]/10 flex items-center justify-center">
            <Trophy className="w-5 h-5 text-[#7357E8]" />
          </div>
          <div>
            <h3 className="font-display font-bold text-base text-[#0F172A]">{title}</h3>
            <p className="text-xs text-slate-500">
              {leaderboard.length} {leaderboard.length === 1 ? 'player' : 'players'}
            </p>
          </div>
        </div>
      </div>

      {leaderboard.length === 0 ? (
        <div className="rounded-xl bg-[#F7F8FC] border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
          No players joined yet. Share the Game PIN to get started!
        </div>
      ) : (
        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
          {leaderboard.map((player, idx) => {
            const isMe = highlightPlayerUid && player.playerUid === highlightPlayerUid;
            const rankBadge = hideScores
              ? 'bg-slate-100 text-slate-600'
              : player.rank === 1
                ? 'bg-[#F2A33A] text-white'
                : player.rank === 2
                  ? 'bg-slate-400 text-white'
                  : player.rank === 3
                    ? 'bg-amber-700 text-white'
                    : 'bg-slate-100 text-slate-600';

            return (
              <div
                key={player.id}
                className={`flex items-center justify-between gap-3 rounded-xl px-3.5 ${
                  compact ? 'py-2.5' : 'py-3'
                } transition-all duration-300 border ${
                  isMe
                    ? 'bg-[#7357E8]/8 border-[#7357E8]/35 shadow-xs'
                    : 'bg-[#F7F8FC]/80 border-slate-200/60 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 ${rankBadge}`}
                  >
                    {hideScores ? idx + 1 : player.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-[#0F172A] truncate">
                        {player.displayName}
                      </span>
                      {isMe && (
                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-[#7357E8] text-white">
                          You
                        </span>
                      )}
                    </div>
                    {showConnectionStatus && (
                      <div className="flex items-center gap-1 mt-0.5">
                        {player.connected ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#19A879]">
                            <Wifi className="w-3 h-3" /> Connected
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600">
                            <WifiOff className="w-3 h-3" /> Disconnected
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {!hideScores && (
                  <div className="text-right shrink-0">
                    <span className="font-display font-extrabold text-base text-[#0F172A]">
                      {player.score.toLocaleString()}
                    </span>
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      pts
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
