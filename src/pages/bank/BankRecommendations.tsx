import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Calculator, EyeOff, RefreshCw, Send, SlidersHorizontal } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { CalculationModal } from '../../components/CalculationModal';
import { ExpiryCountdown } from '../../components/ExpiryCountdown';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { formatEta } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { EngineSettings, IncomingRecommendationItem, RecommendationItem } from '../../types';

export function BankRecommendations() {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'incoming' ? 'incoming' : 'outgoing';
  const [activeTab, setActiveTab] = useState<'outgoing' | 'incoming'>(initialTab);

  const [items, setItems] = useState<RecommendationItem[]>([]);
  const [incomingItems, setIncomingItems] = useState<IncomingRecommendationItem[]>([]);
  const [settings, setSettings] = useState<EngineSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});
  const [inspectItem, setInspectItem] = useState<RecommendationItem | IncomingRecommendationItem | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'Critical' | 'High' | 'Normal'>('all');

  const switchTab = (tab: 'outgoing' | 'incoming') => {
    setActiveTab(tab);
    setSearchParams(tab === 'incoming' ? { tab: 'incoming' } : {}, { replace: true });
  };

  const loadRecommendations = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<{
        recommendations: RecommendationItem[];
        incomingRecommendations: IncomingRecommendationItem[];
        settings: EngineSettings;
      }>('/api/bank/recommendations');
      setItems(res.recommendations);
      setIncomingItems(res.incomingRecommendations || []);
      setSettings(res.settings);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load recommendations';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadRecommendations();
    const socket = getSocket();
    if (!socket) return;
    const onUpdate = () => loadRecommendations();
    socket.on('inventory:updated', onUpdate);
    socket.on('transfer:updated', onUpdate);
    socket.on('request:updated', onUpdate);
    socket.on('settings:updated', onUpdate);
    return () => {
      socket.off('inventory:updated', onUpdate);
      socket.off('transfer:updated', onUpdate);
      socket.off('request:updated', onUpdate);
      socket.off('settings:updated', onUpdate);
    };
  }, [loadRecommendations]);

  const handleInitiateTransfer = async (rec: RecommendationItem) => {
    if (pendingKeys[rec.recommendationKey]) return;
    setPendingKeys((prev) => ({ ...prev, [rec.recommendationKey]: true }));
    try {
      await apiFetch('/api/bank/transfers', {
        method: 'POST',
        body: JSON.stringify({
          destinationBankId: rec.destinationBank._id,
          batchId: rec.batchId,
          recipientBloodGroup: rec.recipientBloodGroup,
          units: rec.unitsToMove,
          distanceKm: rec.distanceKm,
          etaMinutes: rec.etaMinutes,
          idempotencyKey: `rec:${rec.recommendationKey}`,
          scoreSnapshot: {
            totalScore: rec.totalScore,
            priority: rec.priority,
            compatibilityType: rec.compatibilityType,
            isUniversalDonorSubstitute: rec.isUniversalDonorSubstitute,
            recipientBloodGroup: rec.recipientBloodGroup,
            criteria: rec.criteria,
          },
        }),
      });
      showToast('Transfer initiated', 'success');
      await loadRecommendations();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Unable to initiate transfer', 'error');
    } finally {
      setPendingKeys((prev) => ({ ...prev, [rec.recommendationKey]: false }));
    }
  };

  const handleRequestIncoming = async (rec: IncomingRecommendationItem) => {
    if (pendingKeys[rec.recommendationKey]) return;
    setPendingKeys((prev) => ({ ...prev, [rec.recommendationKey]: true }));
    try {
      const urgency =
        rec.priority === 'Critical' ? 'emergency' : rec.priority === 'High' ? 'urgent' : 'routine';
      await apiFetch('/api/bank/requests', {
        method: 'POST',
        body: JSON.stringify({
          bloodGroup: rec.recipientBloodGroup,
          component: rec.component,
          units: rec.unitsToMove,
          urgency,
          neededBy: rec.expiryDate,
          targetScope: 'specific',
          targetBanks: [rec.sourceBank._id],
        }),
      });
      showToast(`Request sent to ${rec.sourceBank.name}`, 'success');
      await loadRecommendations();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Unable to send request', 'error');
    } finally {
      setPendingKeys((prev) => ({ ...prev, [rec.recommendationKey]: false }));
    }
  };

  const handleDismiss = async (recommendationKey: string, direction: 'outgoing' | 'incoming') => {
    setPendingKeys((prev) => ({ ...prev, [recommendationKey]: true }));
    try {
      await apiFetch(`/api/bank/recommendations/${encodeURIComponent(recommendationKey)}/dismiss`, {
        method: 'POST',
      });
      showToast('Recommendation dismissed for 12 hours', 'info');
      if (direction === 'outgoing') {
        setItems((prev) => prev.filter((i) => i.recommendationKey !== recommendationKey));
      } else {
        setIncomingItems((prev) => prev.filter((i) => i.recommendationKey !== recommendationKey));
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Dismiss failed', 'error');
    } finally {
      setPendingKeys((prev) => ({ ...prev, [recommendationKey]: false }));
    }
  };

  const filteredOutgoing = items.filter((i) => (priorityFilter === 'all' ? true : i.priority === priorityFilter));
  const filteredIncoming = incomingItems.filter((i) =>
    priorityFilter === 'all' ? true : i.priority === priorityFilter,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Redistribution Recommendations</h2>
          <p className="text-sm text-slate-500">
            Matches expiring blood units within {settings?.maxRadiusKm ?? 250} km with banks that are short of their target stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'Critical', 'High', 'Normal'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriorityFilter(p)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  priorityFilter === p
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p === 'all' ? 'All Priorities' : p}
              </button>
            ))}
          </div>
          <Link
            to="/bank/settings"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Edit Target Stock
          </Link>
          <button
            type="button"
            onClick={loadRecommendations}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Recalculate
          </button>
        </div>
      </div>

      {/* Direction Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => switchTab('outgoing')}
          className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'outgoing'
              ? 'bg-red-700 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Send Expiring Stock ({items.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('incoming')}
          className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'incoming'
              ? 'bg-red-700 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Fill Your Shortages ({incomingItems.length})
        </button>
      </div>

      {loading ? (
        <LoadingState rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadRecommendations} />
      ) : activeTab === 'outgoing' ? (
        filteredOutgoing.length === 0 ? (
          <EmptyState
            title="No outgoing redistribution recommendations right now"
            description="Either no unreserved batches are within their component expiry window, or nearby banks currently have no matching deficits."
          />
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {filteredOutgoing.map((rec) => {
              const busy = Boolean(pendingKeys[rec.recommendationKey]);
              return (
                <article
                  key={rec.recommendationKey}
                  className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono font-medium text-slate-700">{rec.batchCode}</span>
                          <span aria-hidden="true">·</span>
                          <span>{rec.component}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{rec.availableUnits}u available</span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 mt-1">
                          {rec.destinationBank.name}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {rec.destinationBank.city}, {rec.destinationBank.district} · {rec.destinationBank.type}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <StatusBadge status={rec.priority} />
                        <div className="text-lg font-mono font-bold tabular-nums text-slate-900 mt-1">
                          {rec.totalScore.toFixed(1)}
                          <span className="text-xs font-normal text-slate-500">/100</span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-3 border-y border-slate-100 text-xs">
                      <div className="space-y-1.5">
                        <div className="text-slate-500">Match &amp; Volume</div>
                        <div className="flex items-center gap-2">
                          <BloodGroupChip group={rec.bloodGroup} />
                          <span className="text-slate-400">-&gt;</span>
                          <BloodGroupChip group={rec.recipientBloodGroup} />
                          <span className="font-semibold text-slate-900 tabular-nums">
                            Send {rec.unitsToMove}u
                          </span>
                        </div>
                        <div className="text-slate-600 tabular-nums">
                          Recipient short by {rec.deficitUnits}u (has {rec.destinationUsableUnits}u · target{' '}
                          {rec.destinationParUnits}u)
                        </div>
                        <div className="text-slate-500 tabular-nums">
                          Your stock: {rec.sourceUsableUnits}u · Your target: {rec.sourceParUnits}u
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-slate-500">Expiry &amp; Transit Estimate</div>
                        <ExpiryCountdown expiryDate={rec.expiryDate} compact />
                        <div className="text-slate-600 tabular-nums">
                          Est. road distance: {rec.distanceKm} km · ETA: {formatEta(rec.etaMinutes)}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600">
                      <span className="font-medium text-slate-800">Why it matches:</span> {rec.compatibilityNote}
                    </div>

                    {rec.sourceBelowPar && (
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Note: Your own {rec.bloodGroup} {rec.component} stock ({rec.sourceUsableUnits}u) is below
                          your target ({rec.sourceParUnits}u). Send only if you cannot use these units before expiry.
                        </span>
                      </div>
                    )}

                    {rec.isUniversalDonorSubstitute && (
                      <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <span>
                          Scarce universal donor ({rec.bloodGroup}) is being allocated as a substitute for{' '}
                          {rec.recipientBloodGroup}. Confirm no exact-match inventory is needed locally first.
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setInspectItem(rec)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                        View calculation
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDismiss(rec.recommendationKey, 'outgoing')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        Dismiss 12h
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={busy || rec.hasActiveTransfer}
                      onClick={() => handleInitiateTransfer(rec)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {rec.hasActiveTransfer
                        ? 'Transfer Active'
                        : busy
                          ? 'Initiating...'
                          : 'Initiate Transfer'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : filteredIncoming.length === 0 ? (
        <EmptyState
          title="No shortages needing nearby stock right now"
          description="Your usable stock is currently at or above your minimum target levels for all compatible blood groups available nearby."
          action={
            <Link
              to="/bank/settings"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Edit Target Stock Levels
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredIncoming.map((rec) => {
            const busy = Boolean(pendingKeys[rec.recommendationKey]);
            return (
              <article
                key={rec.recommendationKey}
                className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-medium text-slate-700">{rec.batchCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{rec.component}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{rec.availableUnits}u available at source</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 mt-1">
                        From: {rec.sourceBank.name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {rec.sourceBank.city}, {rec.sourceBank.district} · {rec.sourceBank.type}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <StatusBadge status={rec.priority} />
                      <div className="text-lg font-mono font-bold tabular-nums text-slate-900 mt-1">
                        {rec.totalScore.toFixed(1)}
                        <span className="text-xs font-normal text-slate-500">/100</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-3 border-y border-slate-100 text-xs">
                    <div className="space-y-1.5">
                      <div className="text-slate-500">Match &amp; Your Par Deficit</div>
                      <div className="flex items-center gap-2">
                        <BloodGroupChip group={rec.bloodGroup} />
                        <span className="text-slate-400">-&gt;</span>
                        <BloodGroupChip group={rec.recipientBloodGroup} />
                        <span className="font-semibold text-slate-900 tabular-nums">
                          Request {rec.unitsToMove}u
                        </span>
                      </div>
                      <div className="text-slate-700 font-medium tabular-nums">
                        You are short by {rec.deficitUnits}u (have {rec.destinationUsableUnits}u · your target{' '}
                        {rec.destinationParUnits}u)
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-slate-500">Expiry &amp; Transit Estimate</div>
                      <ExpiryCountdown expiryDate={rec.expiryDate} compact />
                      <div className="text-slate-600 tabular-nums">
                        Est. road distance: {rec.distanceKm} km · ETA: {formatEta(rec.etaMinutes)}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-800">Why it matches:</span> {rec.compatibilityNote}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setInspectItem(rec)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      View calculation
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDismiss(rec.recommendationKey, 'incoming')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      Dismiss 12h
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={busy || rec.hasActiveTransfer || rec.hasOpenRequest}
                    onClick={() => handleRequestIncoming(rec)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {rec.hasActiveTransfer
                      ? 'Transfer Active'
                      : rec.hasOpenRequest
                        ? 'Request Sent'
                        : busy
                          ? 'Sending...'
                          : 'Request Stock'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <CalculationModal item={inspectItem} onClose={() => setInspectItem(null)} />
    </div>
  );
}
