import { useEffect, useRef, useState } from 'react';
import { soundManager } from '../utils/sound.js';

export default function CircularTimer({
  deadline,
  durationSeconds = 10,
  clockOffset = 0,
  active = false,
  size = 96,
  playTicks = true,
}) {
  const [remainingMs, setRemainingMs] = useState(durationSeconds * 1000);
  const lastTickSecRef = useRef(null);

  useEffect(() => {
    lastTickSecRef.current = null;
  }, [deadline]);

  useEffect(() => {
    if (!active || !deadline) {
      setRemainingMs(0);
      return;
    }

    const update = () => {
      const serverNow = Date.now() + clockOffset;
      const left = Math.max(0, deadline - serverNow);
      setRemainingMs(left);

      const ceilSec = Math.ceil(left / 1000);
      if (playTicks && ceilSec >= 1 && ceilSec <= 3 && lastTickSecRef.current !== ceilSec) {
        lastTickSecRef.current = ceilSec;
        soundManager.playCountdownTick(ceilSec);
      }
    };

    update();
    const id = setInterval(update, 100);
    return () => clearInterval(id);
  }, [deadline, clockOffset, active, playTicks]);

  const totalMs = Math.max(1000, durationSeconds * 1000);
  const ratio = active ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const secondsDisplay = Math.ceil(remainingMs / 1000);

  const strokeWidth = size >= 90 ? 8 : 6;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - ratio);

  let strokeColor = '#7357E8';
  let textColor = 'text-[#0F172A]';
  if (secondsDisplay <= 3 && active) {
    strokeColor = '#F2A33A';
    textColor = 'text-[#D97706]';
  } else if (ratio <= 0.5 && active) {
    strokeColor = '#3985F7';
  }

  return (
    <div
      className="relative inline-flex items-center justify-center select-none"
      style={{ width: size, height: size }}
      aria-label={`${secondsDisplay} seconds remaining`}
    >
      <svg className="-rotate-90" width={size} height={size}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          style={{ transition: 'stroke-dashoffset 100ms linear, stroke 200ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`font-display font-extrabold leading-none ${size >= 90 ? 'text-2xl' : 'text-lg'} ${textColor}`}>
          {secondsDisplay}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          sec
        </span>
      </div>
    </div>
  );
}
