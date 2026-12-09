import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Plus, RefreshCw, X } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { ExpiryCountdown } from '../../components/ExpiryCountdown';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { BLOOD_GROUP_OPTIONS, COMPONENT_OPTIONS, formatDateTime, formatEta } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { BankSummary, BloodComponent, BloodGroup, BloodRequestItem, TransferItem } from '../../types';

interface RequestsData {
  incomingRequests: BloodRequestItem[];
  incomingOffers: TransferItem[];
  myRequests: BloodRequestItem[];
  nearbyBanks: BankSummary[];
}

export function BankRequests() {
  const { showToast } = useToast();
  const [data, setData] = useState<RequestsData | null>(null);
  const [tab, setTab] = useState<'incoming_requests' | 'incoming_offers' | 'my_requests'>('incoming_requests');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create request modal
  const [createOpen, setCreateOpen] = useState(false);
  const [reqGroup, setReqGroup] = useState<BloodGroup>('O+');
  const [reqComp, setReqComp] = useState<BloodComponent>('Red Blood Cells');
  const [reqUnits, setReqUnits] = useState(4);
  const [reqUrgency, setReqUrgency] = useState<'routine' | 'urgent' | 'emergency'>('urgent');
  const [reqNeededBy, setReqNeededBy] = useState(() => {
    const d = new Date(Date.now() + 24 * 3600 * 1000);
    return d.toISOString().slice(0, 16);
  });
  const [reqScope, setReqScope] = useState<'all_nearby' | 'specific'>('all_nearby');
  const [reqTargetBanks, setReqTargetBanks] = useState<string[]>([]);

  // Decline modal (for request or offer)
  const [declineTarget, setDeclineTarget] = useState<{
    kind: 'request' | 'offer';
    id: string;
    label: string;
  } | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<RequestsData>('/api/bank/requests');
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load requests';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
    const socket = getSocket();
    if (!socket) return;
    const onUpdate = () => loadData();
    socket.on('request:updated', onUpdate);
    socket.on('transfer:updated', onUpdate);
    return () => {
      socket.off('request:updated', onUpdate);
      socket.off('transfer:updated', onUpdate);
    };
  }, [loadData]);

  const handleAcceptRequest = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await apiFetch(`/api/bank/requests/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'accept' }),
      });
      showToast('Request accepted — FEFO stock reserved and transfer created', 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not accept request', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptOffer = async (transferId: string) => {
    if (busyId) return;
    setBusyId(transferId);
    try {
      await apiFetch(`/api/bank/transfers/${transferId}/accept`, { method: 'POST' });
      showToast('Incoming transfer offer accepted', 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not accept offer', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDecline = async (e: FormEvent) => {
    e.preventDefault();
    if (!declineTarget) return;
    setBusyId(declineTarget.id);
    try {
      if (declineTarget.kind === 'request') {
        await apiFetch(`/api/bank/requests/${declineTarget.id}/respond`, {
          method: 'POST',
          body: JSON.stringify({ decision: 'decline', reason: declineReason }),
        });
        showToast('Request declined', 'info');
      } else {
        await apiFetch(`/api/bank/transfers/${declineTarget.id}/decline`, {
          method: 'POST',
          body: JSON.stringify({ reason: declineReason }),
        });
        showToast('Incoming offer declined and source reservation released', 'info');
      }
      setDeclineTarget(null);
      setDeclineReason('');
      await loadData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Decline failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelRequest = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await apiFetch(`/api/bank/requests/${id}/cancel`, { method: 'POST' });
      showToast('Request cancelled', 'info');
      await loadData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Cancel failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateRequest = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('create');
    try {
      await apiFetch('/api/bank/requests', {
        method: 'POST',
        body: JSON.stringify({
          bloodGroup: reqGroup,
          component: reqComp,
          units: Number(reqUnits),
          urgency: reqUrgency,
          neededBy: new Date(reqNeededBy).toISOString(),
          targetScope: reqScope,
          targetBanks: reqScope === 'specific' ? reqTargetBanks : [],
        }),
      });
      showToast('Blood request broadcast to target banks', 'success');
      setCreateOpen(false);
      setTab('my_requests');
      await loadData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to create request', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleTargetBank = (id: string) => {
    setReqTargetBanks((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const openIncomingCount = data?.incomingRequests.filter((r) => r.status === 'open' && !r.myResponse).length || 0;
  const offersCount = data?.incomingOffers.length || 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Requests &amp; Incoming Offers</h2>
          <p className="text-sm text-slate-500">
            Respond to blood requests from nearby Tamil Nadu banks, review incoming transfer proposals, or broadcast a shortage request.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Blood Request
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('incoming_requests')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            tab === 'incoming_requests' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Incoming Requests ({openIncomingCount})
        </button>
        <button
          type="button"
          onClick={() => setTab('incoming_offers')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            tab === 'incoming_offers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Incoming Offers ({offersCount})
        </button>
        <button
          type="button"
          onClick={() => setTab('my_requests')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
            tab === 'my_requests' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          My Requests ({data?.myRequests.length || 0})
        </button>
      </div>

      {loading ? (
        <LoadingState rows={5} />
      ) : error || !data ? (
        <ErrorState message={error || 'Unable to load requests'} onRetry={loadData} />
      ) : (
        <>
          {tab === 'incoming_requests' && (
            data.incomingRequests.length === 0 ? (
              <EmptyState
                title="No incoming blood requests"
                description="Requests addressed to your bank or within your regional radius will appear here in real time."
              />
            ) : (
              <div className="space-y-3">
                {data.incomingRequests.map((req) => {
                  const canRespond = req.status === 'open' && !req.myResponse;
                  return (
                    <div
                      key={req._id}
                      className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <BloodGroupChip group={req.bloodGroup} size="md" />
                          <span className="font-semibold text-slate-900 text-sm">
                            {req.units}u {req.component}
                          </span>
                          <StatusBadge status={req.urgency} />
                          <StatusBadge status={req.status} />
                        </div>
                        <div className="text-sm text-slate-800 font-medium">
                          Requested by {req.requesterBank?.name} ({req.requesterBank?.city})
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                          <span>Needed by {formatDateTime(req.neededBy)}</span>
                          {req.distanceKm !== undefined && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">~{req.distanceKm} km est.</span>
                            </>
                          )}
                          {req.fulfilledBy && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Fulfilled by {req.fulfilledBy.name}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {canRespond ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === req._id}
                              onClick={() =>
                                setDeclineTarget({
                                  kind: 'request',
                                  id: req._id,
                                  label: `${req.units}u ${req.bloodGroup} ${req.component} for ${req.requesterBank?.name}`,
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                            >
                              <X className="w-3.5 h-3.5" />
                              Decline
                            </button>
                            <button
                              type="button"
                              disabled={busyId === req._id}
                              onClick={() => handleAcceptRequest(req._id)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {busyId === req._id ? 'Reserving FEFO...' : 'Accept & Reserve'}
                            </button>
                          </>
                        ) : req.myResponse ? (
                          <span className="text-xs text-slate-600">
                            You {req.myResponse.decision}d {req.myResponse.reason ? `(${req.myResponse.reason})` : ''}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">Closed</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {tab === 'incoming_offers' && (
            data.incomingOffers.length === 0 ? (
              <EmptyState
                title="No pending incoming transfer offers"
                description="When nearby blood banks propose sending expiring units to cover your deficits, offers appear here."
              />
            ) : (
              <div className="space-y-3">
                {data.incomingOffers.map((offer) => (
                  <div
                    key={offer._id}
                    className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-700">{offer.code}</span>
                        <BloodGroupChip group={offer.bloodGroup} size="md" />
                        <span className="font-semibold text-sm text-slate-900">
                          {offer.units}u {offer.component}
                        </span>
                        <StatusBadge status={offer.status} />
                      </div>
                      <div className="text-sm text-slate-800 font-medium">
                        Offered by {offer.sourceBank?.name} ({offer.sourceBank?.city})
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <span>
                          Est. {offer.distanceKm} km · {formatEta(offer.etaMinutes)}
                        </span>
                        {offer.allocations[0]?.originalExpiryDate && (
                          <ExpiryCountdown expiryDate={offer.allocations[0].originalExpiryDate} compact />
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === offer._id}
                        onClick={() =>
                          setDeclineTarget({
                            kind: 'offer',
                            id: offer._id,
                            label: `Transfer ${offer.code} from ${offer.sourceBank?.name}`,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                      >
                        <X className="w-3.5 h-3.5" />
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={busyId === offer._id}
                        onClick={() => handleAcceptOffer(offer._id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {busyId === offer._id ? 'Accepting...' : 'Accept Offer'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {tab === 'my_requests' && (
            data.myRequests.length === 0 ? (
              <EmptyState
                title="No blood requests created yet"
                description="Create a request when your bank faces a shortage and needs units from nearby banks."
                action={
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
                  >
                    Create Blood Request
                  </button>
                }
              />
            ) : (
              <div className="space-y-3">
                {data.myRequests.map((req) => (
                  <div
                    key={req._id}
                    className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <BloodGroupChip group={req.bloodGroup} size="md" />
                        <span className="font-semibold text-sm text-slate-900">
                          {req.units}u {req.component}
                        </span>
                        <StatusBadge status={req.urgency} />
                        <StatusBadge status={req.status} />
                      </div>
                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                        <span>Needed by {formatDateTime(req.neededBy)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Target:{' '}
                          {req.targetScope === 'all_nearby'
                            ? 'All banks within radius'
                            : req.targetBanks.map((b) => b.name).join(', ')}
                        </span>
                        {req.fulfilledBy && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700 font-medium">
                              Fulfilled by {req.fulfilledBy.name}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {req.status === 'open' && (
                      <button
                        type="button"
                        disabled={busyId === req._id}
                        onClick={() => handleCancelRequest(req._id)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 shrink-0"
                      >
                        Cancel Request
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          )}
        </>
      )}

      {/* Create Request Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-semibold text-slate-900">Create Blood Request</h3>
            <form onSubmit={handleCreateRequest} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                  <select
                    value={reqGroup}
                    onChange={(e) => setReqGroup(e.target.value as BloodGroup)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {BLOOD_GROUP_OPTIONS.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Units Needed</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    required
                    value={reqUnits}
                    onChange={(e) => setReqUnits(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Component</label>
                  <select
                    value={reqComp}
                    onChange={(e) => setReqComp(e.target.value as BloodComponent)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {COMPONENT_OPTIONS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
                  <select
                    value={reqUrgency}
                    onChange={(e) => setReqUrgency(e.target.value as 'routine' | 'urgent' | 'emergency')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="routine">Routine</option>
                    <option value="urgent">Urgent</option>
                    <option value="emergency">Emergency</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Needed By</label>
                <input
                  type="datetime-local"
                  required
                  value={reqNeededBy}
                  onChange={(e) => setReqNeededBy(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Target Banks</label>
                <div className="flex gap-3 text-sm mb-2">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={reqScope === 'all_nearby'}
                      onChange={() => setReqScope('all_nearby')}
                    />
                    <span>All banks within radius</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={reqScope === 'specific'}
                      onChange={() => setReqScope('specific')}
                    />
                    <span>Specific banks</span>
                  </label>
                </div>
                {reqScope === 'specific' && data && (
                  <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1">
                    {data.nearbyBanks.map((b) => (
                      <label
                        key={b._id}
                        className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-slate-50 rounded cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={reqTargetBanks.includes(b._id)}
                          onChange={() => toggleTargetBank(b._id)}
                        />
                        <span className="font-medium text-slate-800">{b.name}</span>
                        <span className="text-slate-500">({b.city})</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'create'}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg"
                >
                  {busyId === 'create' ? 'Sending...' : 'Broadcast Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Decline Modal */}
      {declineTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Decline Reason</h3>
            <p className="text-xs text-slate-500 mt-1">{declineTarget.label}</p>
            <form onSubmit={handleConfirmDecline} className="mt-4 space-y-4">
              <textarea
                required
                minLength={2}
                rows={3}
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder="Provide a reason (e.g., Insufficient stock, cold-chain transport unavailable)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeclineTarget(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyId)}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
                >
                  Confirm Decline
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
