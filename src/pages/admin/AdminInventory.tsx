import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { ExpiryCountdown } from '../../components/ExpiryCountdown';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { apiFetch, ApiError } from '../../lib/api';
import { BLOOD_GROUP_OPTIONS, COMPONENT_OPTIONS } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { BankSummary, InventoryBatchItem } from '../../types';

export function AdminInventory() {
  const [batches, setBatches] = useState<InventoryBatchItem[]>([]);
  const [banks, setBanks] = useState<BankSummary[]>([]);
  const [bankId, setBankId] = useState('all');
  const [bloodGroup, setBloodGroup] = useState('all');
  const [component, setComponent] = useState('all');
  const [expiryStatus, setExpiryStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const params = new URLSearchParams({
        ...(bankId !== 'all' ? { bankId } : {}),
        ...(bloodGroup !== 'all' ? { bloodGroup } : {}),
        ...(component !== 'all' ? { component } : {}),
        ...(expiryStatus !== 'all' ? { expiryStatus } : {}),
      });
      const [invRes, banksRes] = await Promise.all([
        apiFetch<{ batches: InventoryBatchItem[] }>(`/api/admin/inventory?${params}`),
        apiFetch<{ banks: BankSummary[] }>('/api/admin/banks'),
      ]);
      setBatches(invRes.batches);
      setBanks(banksRes.banks);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load network inventory');
    } finally {
      setLoading(false);
    }
  }, [bankId, bloodGroup, component, expiryStatus]);

  useEffect(() => {
    loadData();
    const socket = getSocket();
    if (!socket) return;
    const onInv = () => loadData();
    socket.on('inventory:updated', onInv);
    return () => {
      socket.off('inventory:updated', onInv);
    };
  }, [loadData]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Network Inventory (Read-Only)</h2>
          <p className="text-sm text-slate-500">
            Statewide visibility across all connected blood banks. Only banks modify their own stock.
          </p>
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
        <select
          aria-label="Filter by bank"
          value={bankId}
          onChange={(e) => setBankId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white max-w-xs"
        >
          <option value="all">All Banks</option>
          {banks.map((b) => (
            <option key={b._id} value={b._id}>
              {b.name} ({b.city})
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by blood group"
          value={bloodGroup}
          onChange={(e) => setBloodGroup(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Blood Groups</option>
          {BLOOD_GROUP_OPTIONS.map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>

        <select
          aria-label="Filter by component"
          value={component}
          onChange={(e) => setComponent(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Components</option>
          {COMPONENT_OPTIONS.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <select
          aria-label="Filter by expiry status"
          value={expiryStatus}
          onChange={(e) => setExpiryStatus(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Expiry States</option>
          <option value="expiring">Expiring Soon</option>
          <option value="healthy">Healthy</option>
          <option value="expired">Expired</option>
          <option value="discarded">Discarded</option>
        </select>
      </div>

      {loading ? (
        <LoadingState rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : batches.length === 0 ? (
        <EmptyState title="No inventory batches match filters" description="Adjust filters to view batches." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Bank</th>
                  <th className="py-3 px-4">Batch Code</th>
                  <th className="py-3 px-4">Group</th>
                  <th className="py-3 px-4">Component</th>
                  <th className="py-3 px-4 text-right">Available</th>
                  <th className="py-3 px-4 text-right">Reserved</th>
                  <th className="py-3 px-4">Expiry &amp; Countdown</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {batches.map((b) => {
                  const bankObj = typeof b.bank === 'object' ? b.bank : null;
                  return (
                    <tr key={b._id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{bankObj?.name}</div>
                        <div className="text-xs text-slate-500">{bankObj?.city}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-800">{b.batchCode}</td>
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
                        <ExpiryCountdown expiryDate={b.expiryDate} />
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={b.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
