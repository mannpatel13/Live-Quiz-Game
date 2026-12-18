import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { soundManager } from '../utils/sound.js';

export default function SoundControls() {
  const [enabled, setEnabled] = useState(soundManager.enabled);
  const [volume, setVolume] = useState(soundManager.volume);

  useEffect(() => {
    return soundManager.subscribe((state) => {
      setEnabled(state.enabled);
      setVolume(state.volume);
    });
  }, []);

  return (
    <div className="flex items-center gap-2 rounded-xl bg-slate-100/90 px-2.5 py-1.5 border border-slate-200/80">
      <button
        type="button"
        onClick={() => soundManager.setEnabled(!enabled)}
        className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#7357E8] transition-colors cursor-pointer"
        title={enabled ? 'Mute sound effects' : 'Enable sound effects'}
      >
        {enabled ? (
          <Volume2 className="w-4 h-4 text-[#7357E8]" />
        ) : (
          <VolumeX className="w-4 h-4 text-slate-400" />
        )}
        <span className="hidden sm:inline">{enabled ? 'Sound On' : 'Muted'}</span>
      </button>
      {enabled && (
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={volume}
          onChange={(e) => soundManager.setVolume(parseFloat(e.target.value))}
          className="w-16 accent-[#7357E8] cursor-pointer hidden md:block"
          aria-label="Sound volume"
        />
      )}
    </div>
  );
}
