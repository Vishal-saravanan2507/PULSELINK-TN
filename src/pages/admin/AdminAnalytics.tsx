import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { ErrorState, LoadingState } from '../../components/StateViews';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import type { BloodGroup } from '../../types';

interface AnalyticsData {
  days: number;
  summary: {
    unitsSaved: number;
    totalTransferredUnits: number;
    completedTransfersCount: number;
    expiredUnits: number;
    discardedUnits: number;
    wastedUnits: number;
    wasteReductionPct: number;
  };
  transferTrend: Array<{
    date: string;
    unitsSaved: number;
    totalUnits: number;
    count: number;
  }>;
  demandByBloodGroup: Array<{
    bloodGroup: BloodGroup;
    requestedUnits: number;
    transferredUnits: number;
  }>;
}

export function AdminAnalytics() {
  const { showToast } = useToast();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (range: 7 | 30 | 90 = days) => {
      try {
        setLoading(true);
        setError(null);
        const res = await apiFetch<AnalyticsData>(`/api/admin/analytics?days=${range}`);
        setData(res);
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Failed to load analytics';
        setError(msg);
        showToast(msg, 'error');
      } finally {
        setLoading(false);
      }
    },
    [days, showToast],
  );

  useEffect(() => {
    loadAnalytics(days);
  }, [days, loadAnalytics]);

  const maxTrendUnits = data ? Math.max(...data.transferTrend.map((d) => d.totalUnits), 1) : 1;
  const maxGroupDemand = data
    ? Math.max(...data.demandByBloodGroup.map((d) => d.requestedUnits + d.transferredUnits), 1)
    : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Network Waste-Reduction Analytics</h2>
          <p className="text-sm text-slate-500">
            Track units saved from expiry, waste reduction rate, transfer volume, and blood group demand.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  days === d ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Last {d} Days
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => loadAnalytics(days)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingState rows={6} />
      ) : error || !data ? (
        <ErrorState message={error || 'No analytics data'} onRetry={() => loadAnalytics(days)} />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Units Saved (Expiring Transfers)</div>
              <div className="text-2xl font-mono font-bold tabular-nums text-emerald-700 mt-1">
                {data.summary.unitsSaved}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {data.summary.totalTransferredUnits} total transferred across {data.summary.completedTransfersCount} transfers
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Expired &amp; Discarded Units</div>
              <div className="text-2xl font-mono font-bold tabular-nums text-red-700 mt-1">
                {data.summary.wastedUnits}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {data.summary.expiredUnits} expired · {data.summary.discardedUnits} discarded
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Expiry-Waste Reduction</div>
              <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
                {data.summary.wasteReductionPct}%
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Saved / (Saved + Wasted) in {data.days}d window
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500 font-medium">Completed Transfers</div>
              <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
                {data.summary.completedTransfersCount}
              </div>
              <div className="text-xs text-slate-500 mt-1">Delivered with original expiry intact</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Transfer Trend */}
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Daily Transfer Volume ({data.days} Days)
                </h3>
                <p className="text-xs text-slate-500">
                  Units moved per day (emerald = expiring units saved, slate = total transferred).
                </p>
              </div>
              <div className="h-56 flex items-end gap-1 pt-4 border-b border-slate-200">
                {data.transferTrend.map((bucket) => {
                  const totalH = Math.max((bucket.totalUnits / maxTrendUnits) * 100, bucket.totalUnits > 0 ? 8 : 2);
                  const savedH =
                    bucket.totalUnits > 0 ? (bucket.unitsSaved / bucket.totalUnits) * 100 : 0;
                  return (
                    <div
                      key={bucket.date}
                      className="flex-1 flex flex-col justify-end items-center h-full group relative"
                      title={`${bucket.date}: ${bucket.unitsSaved} saved / ${bucket.totalUnits} total units`}
                    >
                      <div
                        className="w-full max-w-[18px] bg-slate-300 rounded-t overflow-hidden flex flex-col justify-end"
                        style={{ height: `${totalH}%` }}
                      >
                        <div className="w-full bg-emerald-600" style={{ height: `${savedH}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-xs font-mono text-slate-500">
                <span>{data.transferTrend[0]?.date}</span>
                <span>{data.transferTrend[data.transferTrend.length - 1]?.date}</span>
              </div>
            </section>

            {/* Demand by Blood Group */}
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Demand &amp; Transfers by Blood Group</h3>
                <p className="text-xs text-slate-500">
                  Units requested and units transferred across the selected {data.days}-day window.
                </p>
              </div>
              <div className="space-y-3">
                {data.demandByBloodGroup.map((row) => {
                  const reqW = (row.requestedUnits / maxGroupDemand) * 100;
                  const trfW = (row.transferredUnits / maxGroupDemand) * 100;
                  return (
                    <div key={row.bloodGroup} className="flex items-center gap-3 text-xs">
                      <BloodGroupChip group={row.bloodGroup} />
                      <div className="flex-1 h-4 bg-slate-100 rounded overflow-hidden flex">
                        <div
                          className="bg-red-700 h-full"
                          style={{ width: `${trfW}%` }}
                          title={`Transferred: ${row.transferredUnits}u`}
                        />
                        <div
                          className="bg-amber-400 h-full"
                          style={{ width: `${reqW}%` }}
                          title={`Requested: ${row.requestedUnits}u`}
                        />
                      </div>
                      <div className="w-36 text-right font-mono tabular-nums text-slate-700 shrink-0">
                        {row.transferredUnits}u trf · {row.requestedUnits}u req
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
