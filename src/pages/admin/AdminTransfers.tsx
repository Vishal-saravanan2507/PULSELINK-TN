import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { apiFetch, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { TransferItem } from '../../types';

export function AdminTransfers() {
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const params = new URLSearchParams({
        ...(status !== 'all' ? { status } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await apiFetch<{ transfers: TransferItem[] }>(`/api/admin/transfers?${params}`);
      setTransfers(res.transfers);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load transfers');
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    loadData();
    const socket = getSocket();
    if (!socket) return;
    const onTrf = () => loadData();
    socket.on('transfer:updated', onTrf);
    return () => {
      socket.off('transfer:updated', onTrf);
    };
  }, [loadData]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">All Network Transfers</h2>
          <p className="text-sm text-slate-500">Full status timelines across all Tamil Nadu blood banks.</p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search transfer code, bank, blood group..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="initiated">Initiated</option>
          <option value="accepted">Accepted</option>
          <option value="in_transit">In Transit</option>
          <option value="completed">Completed</option>
          <option value="declined">Declined</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {loading ? (
        <LoadingState rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : transfers.length === 0 ? (
        <EmptyState title="No transfers found" description="Try clearing filters." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Route</th>
                  <th className="py-3 px-4">Blood &amp; Units</th>
                  <th className="py-3 px-4">Timeline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {transfers.map((t) => (
                  <tr key={t._id} className="hover:bg-slate-50 align-top">
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-semibold text-slate-900">{t.code}</div>
                      <div className="text-xs text-slate-500 capitalize">{t.origin}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-900">
                        {t.sourceBank?.name} ({t.sourceBank?.city})
                      </div>
                      <div className="text-slate-500 my-0.5">-&gt;</div>
                      <div className="font-medium text-slate-900">
                        {t.destinationBank?.name} ({t.destinationBank?.city})
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <BloodGroupChip group={t.bloodGroup} />
                        <span className="font-mono font-semibold tabular-nums">{t.units}u</span>
                      </div>
                      <div className="text-xs text-slate-600 mt-1">{t.component}</div>
                    </td>
                    <td className="py-3 px-4 space-y-1">
                      <StatusBadge status={t.status} />
                      <div className="text-xs text-slate-500 tabular-nums space-y-0.5">
                        <div>Initiated: {formatDateTime(t.initiatedAt)}</div>
                        {t.acceptedAt && <div>Accepted: {formatDateTime(t.acceptedAt)}</div>}
                        {t.inTransitAt && <div>Dispatched: {formatDateTime(t.inTransitAt)}</div>}
                        {t.completedAt && <div>Completed: {formatDateTime(t.completedAt)}</div>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
