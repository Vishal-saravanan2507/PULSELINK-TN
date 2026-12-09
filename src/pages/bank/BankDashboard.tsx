import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { ExpiryCountdown } from '../../components/ExpiryCountdown';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { BLOOD_GROUP_OPTIONS, COMPONENT_OPTIONS } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { BloodComponent, BloodGroup } from '../../types';

interface DashboardData {
  kpis: {
    totalAvailableUnits: number;
    totalReservedUnits: number;
    expiringSoonCount: number;
    expiringSoonUnits: number;
    openRecommendationsCount: number;
    incomingRecommendationsCount: number;
    pendingIncomingRequestsCount: number;
    pendingIncomingOffersCount: number;
    activeTransfersCount: number;
  };
  stockByGroupComponent: Array<{
    bloodGroup: BloodGroup;
    component: BloodComponent;
    availableUnits: number;
    reservedUnits: number;
    parUnits: number;
  }>;
  expiringSoon: Array<{
    _id: string;
    batchCode: string;
    bloodGroup: BloodGroup;
    component: BloodComponent;
    availableUnits: number;
    reservedUnits: number;
    expiryDate: string;
    hoursLeft: number;
  }>;
}

export function BankDashboard() {
  const { showToast } = useToast();
  const [data, setData] = useState<DashboardData | null>(null);
  const [selectedComponent, setSelectedComponent] = useState<BloodComponent>('Red Blood Cells');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<DashboardData>('/api/bank/dashboard');
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load dashboard';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadDashboard();
    const socket = getSocket();
    if (!socket) return;
    const onUpdate = () => loadDashboard();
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
  }, [loadDashboard]);

  if (loading) return <LoadingState rows={6} />;
  if (error || !data) return <ErrorState message={error || 'No dashboard data'} onRetry={loadDashboard} />;

  const matrixItems = BLOOD_GROUP_OPTIONS.map((bg) => {
    const found = data.stockByGroupComponent.find(
      (i) => i.bloodGroup === bg && i.component === selectedComponent,
    );
    return (
      found || {
        bloodGroup: bg,
        component: selectedComponent,
        availableUnits: 0,
        reservedUnits: 0,
        parUnits: 10,
      }
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Operations Overview</h2>
          <p className="text-sm text-slate-500">
            Real-time stock levels, expiry watch, and active redistribution queues.
          </p>
        </div>
        <button
          type="button"
          onClick={loadDashboard}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500 font-medium">Usable Units in Stock</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
            {data.kpis.totalAvailableUnits}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {data.kpis.totalReservedUnits} reserved in transfers
          </div>
        </div>

        <Link
          to="/bank/recommendations"
          className="bg-white border border-slate-200 rounded-lg p-4 hover:border-red-300 transition-colors"
        >
          <div className="text-xs text-slate-500 font-medium">Expiring Soon</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-amber-700 mt-1">
            {data.kpis.expiringSoonUnits}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Across {data.kpis.expiringSoonCount} batch(es)
          </div>
        </Link>

        <Link
          to="/bank/recommendations"
          className="bg-white border border-slate-200 rounded-lg p-4 hover:border-red-300 transition-colors"
        >
          <div className="text-xs text-slate-500 font-medium">Suggested Matches</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-red-700 mt-1">
            {data.kpis.openRecommendationsCount + (data.kpis.incomingRecommendationsCount || 0)}
          </div>
          <div className="text-xs text-red-700 mt-1 inline-flex items-center gap-1 font-medium tabular-nums">
            {data.kpis.openRecommendationsCount} to send · {data.kpis.incomingRecommendationsCount || 0} needed{' '}
            <ArrowRight className="w-3 h-3" />
          </div>
        </Link>

        <Link
          to="/bank/requests"
          className="bg-white border border-slate-200 rounded-lg p-4 hover:border-red-300 transition-colors"
        >
          <div className="text-xs text-slate-500 font-medium">Requests &amp; Offers</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
            {data.kpis.pendingIncomingRequestsCount + data.kpis.pendingIncomingOffersCount}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {data.kpis.pendingIncomingRequestsCount} requests · {data.kpis.pendingIncomingOffersCount} offers
          </div>
        </Link>

        <Link
          to="/bank/transfers"
          className="bg-white border border-slate-200 rounded-lg p-4 hover:border-red-300 transition-colors col-span-2 lg:col-span-1"
        >
          <div className="text-xs text-slate-500 font-medium">Active Transfers</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
            {data.kpis.activeTransfersCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">Initiated, accepted, or in transit</div>
        </Link>
      </div>

      {/* Stock Matrix by Component */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Current Stock vs. Minimum Target</h3>
            <p className="text-xs text-slate-500">
              Usable units ready today compared to the minimum target your bank aims to keep in stock.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {COMPONENT_OPTIONS.map((comp) => (
                <button
                  key={comp}
                  type="button"
                  onClick={() => setSelectedComponent(comp)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedComponent === comp
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {comp}
                </button>
              ))}
            </div>
            <Link
              to="/bank/settings"
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              Edit Target Stock
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {matrixItems.map((item) => {
            const pct = item.parUnits > 0 ? Math.min((item.availableUnits / item.parUnits) * 100, 100) : 100;
            const deficit = Math.max(item.parUnits - item.availableUnits, 0);
            const extra = Math.max(item.availableUnits - item.parUnits, 0);
            const barColor =
              item.availableUnits === 0 || pct < 35
                ? 'bg-red-600'
                : pct < 75
                  ? 'bg-amber-500'
                  : 'bg-emerald-600';

            return (
              <div
                key={item.bloodGroup}
                className="border border-slate-200 rounded-lg p-3 bg-slate-50/50 space-y-2"
              >
                <div className="flex items-center justify-between gap-1">
                  <BloodGroupChip group={item.bloodGroup} />
                  <span className="text-xs text-slate-500 tabular-nums">Target {item.parUnits}u</span>
                </div>
                <div className="text-xl font-mono font-bold tabular-nums text-slate-900">
                  {item.availableUnits}
                  <span className="text-xs font-normal text-slate-500 ml-1">u ready</span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="text-xs text-slate-600 tabular-nums">
                  {deficit > 0 ? (
                    <span className="text-red-700 font-medium">Short by {deficit}u</span>
                  ) : extra > 0 ? (
                    <span className="text-emerald-700">Stocked (+{extra}u extra)</span>
                  ) : (
                    <span className="text-emerald-700">Target met</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Expiring Soon List */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Expiring Within Redistribution Window</h3>
            <p className="text-xs text-slate-500">
              Ordered by earliest expiry (FEFO). Red indicates under 24h; amber under 72h.
            </p>
          </div>
          <Link
            to="/bank/recommendations"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg whitespace-nowrap shrink-0"
          >
            Find Matching Recipients
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {data.expiringSoon.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No batches expiring in the redistribution window"
              description="All active batches currently have shelf life beyond the component expiry window."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Batch Code</th>
                  <th className="py-3 px-4">Blood Group</th>
                  <th className="py-3 px-4">Component</th>
                  <th className="py-3 px-4 text-right">Available</th>
                  <th className="py-3 px-4 text-right">Reserved</th>
                  <th className="py-3 px-4">Expiry Date &amp; Countdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.expiringSoon.map((b) => (
                  <tr key={b._id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900">
                      {b.batchCode}
                    </td>
                    <td className="py-3 px-4">
                      <BloodGroupChip group={b.bloodGroup} />
                    </td>
                    <td className="py-3 px-4 text-slate-700">{b.component}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {b.availableUnits}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                      {b.reservedUnits}
                    </td>
                    <td className="py-3 px-4">
                      <ExpiryCountdown expiryDate={b.expiryDate} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
