export function formatExpiryCountdown(expiryDateIso: string, nowMs = Date.now()): {
  label: string;
  severity: 'critical' | 'warning' | 'healthy' | 'expired';
  hoursLeft: number;
} {
  const diffMs = new Date(expiryDateIso).getTime() - nowMs;
  const hoursLeft = diffMs / (1000 * 60 * 60);

  if (diffMs <= 0) {
    return { label: 'Expired', severity: 'expired', hoursLeft: 0 };
  }

  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let label = '';
  if (days > 0) {
    label = `Expires in ${days}d ${hours}h`;
  } else if (hours > 0) {
    label = `Expires in ${hours}h ${minutes}m`;
  } else {
    label = `Expires in ${minutes}m`;
  }

  let severity: 'critical' | 'warning' | 'healthy' = 'healthy';
  if (hoursLeft < 24) {
    severity = 'critical';
  } else if (hoursLeft < 72) {
    severity = 'warning';
  }

  return { label, severity, hoursLeft };
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatEta(minutes: number): string {
  if (minutes < 60) return `~${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `~${h}h ${m}m` : `~${h}h`;
}

export const BLOOD_GROUP_OPTIONS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'] as const;
export const COMPONENT_OPTIONS = ['Whole Blood', 'Red Blood Cells', 'Platelets', 'Plasma'] as const;
