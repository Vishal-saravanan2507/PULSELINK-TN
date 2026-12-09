import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { AuditLogItem, BankType } from '../../types';

interface OverviewBankSummary {
  _id: string;
  name: string;
  type: BankType;
  city: string;
  district: string;
  address: string;
  phone: string;
  isActive: boolean;
  totalUnits: number;
  expiringUnits: number;
  stockHealth: 'healthy' | 'warning' | 'critical';
}

interface OverviewData {
  kpis: {
    connectedBanks: number;
    totalBanks: number;
    unitsExpiringInWindow: number;
    activeTransfers: number;
    unitsSaved: number;
  };
  banks: OverviewBankSummary[];
  recentActivity: AuditLogItem[];
}

export function AdminOverview() {
  const { showToast } = useToast();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [healthFilter, setHealthFilter] = useState<'all' | 'healthy' | 'warning' | 'critical'>('all');

  const loadOverview = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<OverviewData>('/api/admin/overview');
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load network overview';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadOverview();
    const socket = getSocket();
    if (!socket) return;
    const onUpdate = () => loadOverview();
    socket.on('transfer:updated', onUpdate);
    socket.on('inventory:updated', onUpdate);
    socket.on('request:updated', onUpdate);
    socket.on('audit:created', onUpdate);
    return () => {
      socket.off('transfer:updated', onUpdate);
      socket.off('inventory:updated', onUpdate);
      socket.off('request:updated', onUpdate);
      socket.off('audit:created', onUpdate);
    };
  }, [loadOverview]);

  if (loading) return <LoadingState rows={6} />;
  if (error || !data) return <ErrorState message={error || 'No overview data'} onRetry={loadOverview} />;

  const filteredBanks = data.banks.filter((b) =>
    healthFilter === 'all' ? true : b.stockHealth === healthFilter,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Tamil Nadu Network Overview</h2>
          <p className="text-sm text-slate-500">
            Live stock health across connected facilities, active transfers, and recent network activity.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOverview}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Connected Banks</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
            {data.kpis.connectedBanks}
            <span className="text-sm font-normal text-slate-400"> / {data.kpis.totalBanks}</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Units Expiring in Window</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-amber-700 mt-1">
            {data.kpis.unitsExpiringInWindow}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Active Transfers</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
            {data.kpis.activeTransfers}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Total Units Saved / Transferred</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-emerald-700 mt-1">
            {data.kpis.unitsSaved}
          </div>
        </div>
      </div>

      {/* Facilities Health Table + Live Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Connected Blood Banks Health</h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {(['all', 'healthy', 'warning', 'critical'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setHealthFilter(status)}
                  className={`px-2.5 py-1 rounded-md font-medium capitalize transition-colors ${
                    healthFilter === status
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto overflow-y-auto max-h-[460px] flex-1">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Blood Bank</th>
                  <th className="py-2.5 px-4">City</th>
                  <th className="py-2.5 px-4 text-right">Usable Stock</th>
                  <th className="py-2.5 px-4 text-right">Expiring</th>
                  <th className="py-2.5 px-4">Health</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredBanks.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-4 text-center text-xs text-slate-500">
                      No blood banks match the selected health status.
                    </td>
                  </tr>
                ) : (
                  filteredBanks.map((b) => {
                    const healthClass =
                      b.stockHealth === 'critical'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : b.stockHealth === 'warning'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    return (
                      <tr key={b._id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{b.name}</div>
                          <div className="text-xs text-slate-500">{b.type}</div>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">
                          {b.city}, {b.district}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {b.totalUnits}u
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700">
                          {b.expiringUnits}u
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 text-xs font-medium border rounded-md capitalize ${healthClass}`}
                          >
                            {b.stockHealth}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Live Activity Feed</h3>
          </div>
          <div className="divide-y divide-slate-100 overflow-y-auto max-h-[460px] flex-1">
            {data.recentActivity.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">No network events yet.</div>
            ) : (
              data.recentActivity.map((log) => (
                <div key={log._id} className="px-4 py-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-slate-800">{log.action}</span>
                    <StatusBadge status={log.actorRole} />
                  </div>
                  <div className="text-slate-600">
                    {log.actorName} · {log.entity}
                  </div>
                  <div className="text-slate-400 tabular-nums">{formatDateTime(log.createdAt)}</div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
