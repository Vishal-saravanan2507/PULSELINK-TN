import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { apiFetch, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { BloodRequestItem } from '../../types';

export function AdminRequests() {
  const [requests, setRequests] = useState<BloodRequestItem[]>([]);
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
      const res = await apiFetch<{ requests: BloodRequestItem[] }>(`/api/admin/requests?${params}`);
      setRequests(res.requests);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load requests');
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    loadData();
    const socket = getSocket();
    if (!socket) return;
    const onReq = () => loadData();
    socket.on('request:updated', onReq);
    return () => {
      socket.off('request:updated', onReq);
    };
  }, [loadData]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">All Blood Requests</h2>
          <p className="text-sm text-slate-500">Monitor regional shortage broadcasts and fulfillment status.</p>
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
            placeholder="Search bank, blood group, urgency..."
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
          <option value="open">Open</option>
          <option value="fulfilled">Fulfilled</option>
          <option value="cancelled">Cancelled</option>
          <option value="expired">Expired</option>
        </select>
      </div>

      {loading ? (
        <LoadingState rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : requests.length === 0 ? (
        <EmptyState title="No blood requests found" description="Try adjusting search or status filters." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Requester Bank</th>
                  <th className="py-3 px-4">Requirement</th>
                  <th className="py-3 px-4">Urgency</th>
                  <th className="py-3 px-4">Needed By</th>
                  <th className="py-3 px-4">Status &amp; Fulfillment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {requests.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{r.requesterBank?.name}</div>
                      <div className="text-xs text-slate-500">{r.requesterBank?.city}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <BloodGroupChip group={r.bloodGroup} />
                        <span className="font-mono font-semibold tabular-nums">{r.units}u</span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">{r.component}</div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={r.urgency} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                      {formatDateTime(r.neededBy)}
                    </td>
                    <td className="py-3 px-4 space-y-1">
                      <StatusBadge status={r.status} />
                      {r.fulfilledBy && (
                        <div className="text-xs text-emerald-700">By {r.fulfilledBy.name}</div>
                      )}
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
