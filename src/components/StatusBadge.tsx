import type { TransferStatus } from '../types';

type BadgeStatus =
  | TransferStatus
  | 'healthy'
  | 'expiring'
  | 'expired'
  | 'discarded'
  | 'open'
  | 'fulfilled'
  | 'cancelled'
  | 'routine'
  | 'urgent'
  | 'emergency'
  | 'Critical'
  | 'High'
  | 'Normal'
  | 'active'
  | 'inactive'
  | 'warning'
  | 'critical';

const STATUS_MAP: Record<string, { label: string; classes: string }> = {
  initiated: { label: 'Initiated', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
  accepted: { label: 'Accepted', classes: 'bg-sky-50 text-sky-800 border-sky-200' },
  in_transit: { label: 'In Transit', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  completed: { label: 'Completed', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  declined: { label: 'Declined', classes: 'bg-slate-100 text-slate-700 border-slate-300' },
  cancelled: { label: 'Cancelled', classes: 'bg-slate-100 text-slate-600 border-slate-300' },
  healthy: { label: 'Healthy', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  expiring: { label: 'Expiring Soon', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
  expired: { label: 'Expired', classes: 'bg-red-50 text-red-800 border-red-200' },
  discarded: { label: 'Discarded', classes: 'bg-slate-100 text-slate-700 border-slate-300' },
  open: { label: 'Open', classes: 'bg-sky-50 text-sky-800 border-sky-200' },
  fulfilled: { label: 'Fulfilled', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  routine: { label: 'Routine', classes: 'bg-slate-100 text-slate-700 border-slate-300' },
  urgent: { label: 'Urgent', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
  emergency: { label: 'Emergency', classes: 'bg-red-50 text-red-800 border-red-200' },
  Critical: { label: 'Critical', classes: 'bg-red-50 text-red-800 border-red-200' },
  High: { label: 'High', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
  Normal: { label: 'Normal', classes: 'bg-slate-100 text-slate-700 border-slate-300' },
  active: { label: 'Active', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  inactive: { label: 'Inactive', classes: 'bg-slate-100 text-slate-600 border-slate-300' },
  warning: { label: 'Warning', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
  critical: { label: 'Critical', classes: 'bg-red-50 text-red-800 border-red-200' },
};

export function StatusBadge({ status }: { status: BadgeStatus | string }) {
  const cfg = STATUS_MAP[status] || {
    label: status,
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0 ${cfg.classes}`}
    >
      {cfg.label}
    </span>
  );
}
