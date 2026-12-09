import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { formatDateTime, formatEta } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { TransferItem } from '../../types';

export function BankTransfers() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<'all' | 'sent' | 'received'>('all');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [reasonModal, setReasonModal] = useState<{
    id: string;
    code: string;
    action: 'decline' | 'cancel';
  } | null>(null);
  const [reasonText, setReasonText] = useState('');

  const loadTransfers = useCallback(async () => {
    try {
      setError(null);
      const params = new URLSearchParams({
        page: String(page),
        limit: '12',
        direction,
        status,
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await apiFetch<{
        transfers: TransferItem[];
        pagination: { page: number; totalPages: number; total: number };
      }>(`/api/bank/transfers?${params}`);
      setTransfers(res.transfers);
      setTotalPages(res.pagination.totalPages);
      setTotal(res.pagination.total);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load transfers';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [page, direction, status, search, showToast]);

  useEffect(() => {
    loadTransfers();
    const socket = getSocket();
    if (!socket) return;
    const onUpdate = () => loadTransfers();
    socket.on('transfer:updated', onUpdate);
    return () => {
      socket.off('transfer:updated', onUpdate);
    };
  }, [loadTransfers]);

  const handleAction = async (id: string, action: 'accept' | 'dispatch' | 'receive') => {
    if (busyId) return;
    setBusyId(id);
    try {
      await apiFetch(`/api/bank/transfers/${id}/${action}`, { method: 'POST' });
      const labels = {
        accept: 'Transfer accepted',
        dispatch: 'Transfer marked dispatched (in transit)',
        receive: 'Transfer received — units added to inventory with original expiry date',
      };
      showToast(labels[action], 'success');
      await loadTransfers();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitReason = async (e: FormEvent) => {
    e.preventDefault();
    if (!reasonModal) return;
    setBusyId(reasonModal.id);
    try {
      await apiFetch(`/api/bank/transfers/${reasonModal.id}/${reasonModal.action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: reasonText }),
      });
      showToast(
        reasonModal.action === 'decline'
          ? 'Transfer declined and reservation released'
          : 'Transfer cancelled and reservation released',
        'info',
      );
      setReasonModal(null);
      setReasonText('');
      await loadTransfers();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Transfers Ledger</h2>
          <p className="text-sm text-slate-500">
            Track sent and received blood redistributions across every lifecycle stage ({total} total).
          </p>
        </div>
        <button
          type="button"
          onClick={loadTransfers}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search ID, bank, blood group, component, status..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <select
          aria-label="Filter by direction"
          value={direction}
          onChange={(e) => {
            setPage(1);
            setDirection(e.target.value as 'all' | 'sent' | 'received');
          }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Directions</option>
          <option value="sent">Sent (Outgoing)</option>
          <option value="received">Received (Incoming)</option>
        </select>

        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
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
        <ErrorState message={error} onRetry={loadTransfers} />
      ) : transfers.length === 0 ? (
        <EmptyState
          title="No transfers found"
          description="Initiated recommendations, accepted requests, and completed transfers will appear here."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Transfer ID</th>
                  <th className="py-3 px-4">Direction &amp; Counterparty</th>
                  <th className="py-3 px-4">Blood &amp; Units</th>
                  <th className="py-3 px-4">Status &amp; Timeline</th>
                  <th className="py-3 px-4">Logistics (Est.)</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {transfers.map((t) => {
                  const isSource = t.sourceBank?._id === user?.bankId;
                  const counterparty = isSource ? t.destinationBank : t.sourceBank;
                  const busy = busyId === t._id;

                  return (
                    <tr key={t._id} className="hover:bg-slate-50 align-top">
                      <td className="py-3.5 px-4">
                        <div className="font-mono text-xs font-semibold text-slate-900">{t.code}</div>
                        <div className="text-xs text-slate-500 mt-0.5 capitalize">{t.origin}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-xs font-semibold text-slate-700">
                          {isSource ? 'Sent to' : 'Received from'}
                        </div>
                        <div className="text-sm font-medium text-slate-900">{counterparty?.name}</div>
                        <div className="text-xs text-slate-500">{counterparty?.city}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <BloodGroupChip group={t.bloodGroup} />
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {t.units}u
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-1">{t.component}</div>
                      </td>
                      <td className="py-3.5 px-4 space-y-1.5">
                        <StatusBadge status={t.status} />
                        <div className="text-xs text-slate-500 space-y-0.5 tabular-nums">
                          <div>Initiated: {formatDateTime(t.initiatedAt)}</div>
                          {t.acceptedAt && <div>Accepted: {formatDateTime(t.acceptedAt)}</div>}
                          {t.inTransitAt && <div>Dispatched: {formatDateTime(t.inTransitAt)}</div>}
                          {t.completedAt && <div>Completed: {formatDateTime(t.completedAt)}</div>}
                          {t.declinedAt && (
                            <div className="text-slate-600">
                              Declined: {formatDateTime(t.declinedAt)} ({t.declineReason})
                            </div>
                          )}
                          {t.cancelledAt && (
                            <div className="text-slate-600">
                              Cancelled: {formatDateTime(t.cancelledAt)} ({t.cancelReason})
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 tabular-nums">
                        <div>{t.distanceKm} km (est.)</div>
                        <div>{formatEta(t.etaMinutes)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          {!isSource && t.status === 'initiated' && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleAction(t._id, 'accept')}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md whitespace-nowrap"
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  setReasonModal({ id: t._id, code: t.code, action: 'decline' })
                                }
                                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap"
                              >
                                Decline
                              </button>
                            </div>
                          )}

                          {isSource && t.status === 'accepted' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleAction(t._id, 'dispatch')}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-md whitespace-nowrap"
                            >
                              Mark Dispatched
                            </button>
                          )}

                          {!isSource && t.status === 'in_transit' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleAction(t._id, 'receive')}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md whitespace-nowrap"
                            >
                              Mark Received
                            </button>
                          )}

                          {isSource && (t.status === 'initiated' || t.status === 'accepted') && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setReasonModal({ id: t._id, code: t.code, action: 'cancel' })
                              }
                              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md whitespace-nowrap"
                            >
                              Cancel Transfer
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span className="tabular-nums">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1.5 border border-slate-300 rounded bg-white disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 border border-slate-300 rounded bg-white disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {reasonModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              {reasonModal.action === 'decline' ? 'Decline Transfer' : 'Cancel Transfer'} ({reasonModal.code})
            </h3>
            <form onSubmit={handleSubmitReason} className="mt-4 space-y-4">
              <textarea
                required
                minLength={2}
                rows={3}
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                placeholder="Enter reason..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReasonModal(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyId)}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
                >
                  Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
