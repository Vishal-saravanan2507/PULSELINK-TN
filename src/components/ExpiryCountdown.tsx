import { useEffect, useState } from 'react';
import { formatDateTime, formatExpiryCountdown } from '../lib/format';

export function ExpiryCountdown({
  expiryDate,
  compact = false,
}: {
  expiryDate: string;
  compact?: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const { label, severity } = formatExpiryCountdown(expiryDate, nowMs);

  const badgeStyles =
    severity === 'expired' || severity === 'critical'
      ? 'bg-red-50 text-red-800 border-red-200'
      : severity === 'warning'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-emerald-50 text-emerald-800 border-emerald-200';

  return (
    <div className={compact ? 'flex items-center gap-2 flex-wrap' : 'flex flex-col gap-1'}>
      <span className="text-xs text-slate-600 tabular-nums">{formatDateTime(expiryDate)}</span>
      <span
        className={`inline-flex w-fit items-center px-2 py-0.5 text-xs font-mono font-medium tabular-nums rounded border whitespace-nowrap ${badgeStyles}`}
      >
        {label}
      </span>
    </div>
  );
}
