import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, Plus, RefreshCw, Search, Trash2, Edit3, Upload, AlertOctagon } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { ExpiryCountdown } from '../../components/ExpiryCountdown';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { BLOOD_GROUP_OPTIONS, COMPONENT_OPTIONS } from '../../lib/format';
import { getSocket } from '../../lib/socket';
import type { BloodComponent, BloodGroup, InventoryBatchItem } from '../../types';

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BankInventory() {
  const { showToast } = useToast();
  const [batches, setBatches] = useState<InventoryBatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters & sort
  const [search, setSearch] = useState('');
  const [componentFilter, setComponentFilter] = useState<string>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'expiryDate' | 'units' | 'collectedAt'>('expiryDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Add / Edit modal
  const [modalMode, setModalMode] = useState<'add' | 'edit' | null>(null);
  const [editingBatch, setEditingBatch] = useState<InventoryBatchItem | null>(null);
  const [formBatchCode, setFormBatchCode] = useState('');
  const [formGroup, setFormGroup] = useState<BloodGroup>('O+');
  const [formComponent, setFormComponent] = useState<BloodComponent>('Red Blood Cells');
  const [formUnits, setFormUnits] = useState(5);
  const [formCollectedAt, setFormCollectedAt] = useState(() => toLocalInputValue(new Date()));
  const [formExpiryDate, setFormExpiryDate] = useState(() =>
    toLocalInputValue(new Date(Date.now() + 35 * 24 * 3600 * 1000)),
  );
  const [saving, setSaving] = useState(false);

  // Discard modal
  const [discardTarget, setDiscardTarget] = useState<InventoryBatchItem | null>(null);
  const [discardReason, setDiscardReason] = useState('');

  // CSV Import modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'batchCode,bloodGroup,component,units,collectedAt,expiryDate\nBATCH-CSV-01,O+,Red Blood Cells,6,2026-12-01T08:00:00Z,2026-12-11T08:00:00Z',
  );

  const loadBatches = useCallback(async () => {
    try {
      setError(null);
      const params = new URLSearchParams({
        sortBy,
        sortDir,
        ...(componentFilter !== 'all' ? { component: componentFilter } : {}),
        ...(groupFilter !== 'all' ? { bloodGroup: groupFilter } : {}),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await apiFetch<{ batches: InventoryBatchItem[] }>(`/api/bank/inventory?${params}`);
      setBatches(res.batches);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load inventory';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [componentFilter, groupFilter, statusFilter, search, sortBy, sortDir, showToast]);

  useEffect(() => {
    loadBatches();
    const socket = getSocket();
    if (!socket) return;
    const onInv = () => loadBatches();
    socket.on('inventory:updated', onInv);
    socket.on('transfer:updated', onInv);
    return () => {
      socket.off('inventory:updated', onInv);
      socket.off('transfer:updated', onInv);
    };
  }, [loadBatches]);

  const openAddModal = () => {
    setModalMode('add');
    setEditingBatch(null);
    setFormBatchCode(`TN-${Date.now().toString().slice(-6)}`);
    setFormGroup('O+');
    setFormComponent('Red Blood Cells');
    setFormUnits(5);
    setFormCollectedAt(toLocalInputValue(new Date()));
    setFormExpiryDate(toLocalInputValue(new Date(Date.now() + 35 * 24 * 3600 * 1000)));
  };

  const openEditModal = (b: InventoryBatchItem) => {
    setModalMode('edit');
    setEditingBatch(b);
    setFormBatchCode(b.batchCode);
    setFormGroup(b.bloodGroup);
    setFormComponent(b.component);
    setFormUnits(b.units);
    setFormCollectedAt(toLocalInputValue(new Date(b.collectedAt)));
    setFormExpiryDate(toLocalInputValue(new Date(b.expiryDate)));
  };

  const handleSaveBatch = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (modalMode === 'add') {
        await apiFetch('/api/bank/inventory', {
          method: 'POST',
          body: JSON.stringify({
            batchCode: formBatchCode,
            bloodGroup: formGroup,
            component: formComponent,
            units: Number(formUnits),
            collectedAt: new Date(formCollectedAt).toISOString(),
            expiryDate: new Date(formExpiryDate).toISOString(),
          }),
        });
        showToast('Inventory batch added', 'success');
      } else if (modalMode === 'edit' && editingBatch) {
        await apiFetch(`/api/bank/inventory/${editingBatch._id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            bloodGroup: formGroup,
            component: formComponent,
            units: Number(formUnits),
            collectedAt: new Date(formCollectedAt).toISOString(),
            expiryDate: new Date(formExpiryDate).toISOString(),
          }),
        });
        showToast('Inventory batch updated', 'success');
      }
      setModalMode(null);
      loadBatches();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save batch', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = async (e: FormEvent) => {
    e.preventDefault();
    if (!discardTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/bank/inventory/${discardTarget._id}/discard`, {
        method: 'POST',
        body: JSON.stringify({ reason: discardReason }),
      });
      showToast(`Batch ${discardTarget.batchCode} discarded`, 'success');
      setDiscardTarget(null);
      setDiscardReason('');
      loadBatches();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Discard failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkExpired = async (b: InventoryBatchItem) => {
    try {
      await apiFetch(`/api/bank/inventory/${b._id}/mark-expired`, { method: 'POST' });
      showToast(`Batch ${b.batchCode} marked expired and excluded from availability`, 'info');
      loadBatches();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed', 'error');
    }
  };

  const handleCsvFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleCsvImport = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const startIdx = lines[0]?.toLowerCase().includes('batchcode') ? 1 : 0;
      const rows = lines.slice(startIdx).map((line) => {
        const [batchCode, bloodGroup, component, unitsStr, collectedAt, expiryDate] = line
          .split(',')
          .map((c) => c.trim());
        return {
          batchCode,
          bloodGroup,
          component,
          units: Number(unitsStr),
          collectedAt,
          expiryDate,
        };
      });

      const res = await apiFetch<{ importedCount: number }>('/api/bank/inventory/import-csv', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      showToast(`Imported ${res.importedCount} batches from CSV`, 'success');
      setCsvModalOpen(false);
      loadBatches();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'CSV import failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await fetch('/api/bank/inventory/export-csv', {
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!res.ok) {
        throw new Error('Failed to export inventory CSV');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pulselink-inventory.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Inventory CSV exported', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Blood Inventory Batches</h2>
          <p className="text-sm text-slate-500">
            Manage collected and received blood units. Expired batches are excluded from availability automatically.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setCsvModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Batch
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search batch code..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <select
          aria-label="Filter by blood group"
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Blood Groups</option>
          {BLOOD_GROUP_OPTIONS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by component"
          value={componentFilter}
          onChange={(e) => setComponentFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Components</option>
          {COMPONENT_OPTIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="healthy">Healthy</option>
          <option value="expiring">Expiring Soon</option>
          <option value="expired">Expired</option>
          <option value="discarded">Discarded</option>
        </select>

        <select
          aria-label="Sort batches"
          value={`${sortBy}:${sortDir}`}
          onChange={(e) => {
            const [f, d] = e.target.value.split(':') as ['expiryDate' | 'units' | 'collectedAt', 'asc' | 'desc'];
            setSortBy(f);
            setSortDir(d);
          }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="expiryDate:asc">Expiry (Earliest First)</option>
          <option value="expiryDate:desc">Expiry (Latest First)</option>
          <option value="units:desc">Units (High to Low)</option>
          <option value="units:asc">Units (Low to High)</option>
          <option value="collectedAt:desc">Newest Collected</option>
        </select>

        <button
          type="button"
          onClick={loadBatches}
          className="p-2 text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          aria-label="Refresh inventory"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {loading ? (
        <LoadingState rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadBatches} />
      ) : batches.length === 0 ? (
        <EmptyState
          title="No inventory batches match your filters"
          description="Add a new blood unit batch or reset your search filters to view all stock."
          action={
            <button
              type="button"
              onClick={openAddModal}
              className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
            >
              Add First Batch
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Batch Code</th>
                  <th className="py-3 px-4">Group</th>
                  <th className="py-3 px-4">Component</th>
                  <th className="py-3 px-4 text-right">Available</th>
                  <th className="py-3 px-4 text-right">Reserved</th>
                  <th className="py-3 px-4">Origin</th>
                  <th className="py-3 px-4">Expiry &amp; Countdown</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {batches.map((b) => (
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
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {b.origin === 'received_transfer' ? 'Received Transfer' : 'Collected'}
                    </td>
                    <td className="py-3 px-4">
                      <ExpiryCountdown expiryDate={b.expiryDate} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={b.status} />
                      {b.discardReason && (
                        <div className="text-xs text-slate-500 mt-1 max-w-[160px] truncate" title={b.discardReason}>
                          {b.discardReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(b)}
                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                          title="Edit batch"
                          aria-label={`Edit batch ${b.batchCode}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {b.status !== 'expired' && b.status !== 'discarded' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleMarkExpired(b)}
                              className="p-1.5 text-amber-700 hover:bg-amber-50 rounded"
                              title="Mark expired"
                              aria-label={`Mark batch ${b.batchCode} expired`}
                            >
                              <AlertOctagon className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDiscardTarget(b);
                                setDiscardReason('');
                              }}
                              className="p-1.5 text-red-700 hover:bg-red-50 rounded"
                              title="Discard batch"
                              aria-label={`Discard batch ${b.batchCode}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              {modalMode === 'add' ? 'Add Inventory Batch' : `Edit Batch ${editingBatch?.batchCode}`}
            </h3>
            <form onSubmit={handleSaveBatch} className="mt-4 space-y-3.5">
              {modalMode === 'add' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Batch Code</label>
                  <input
                    type="text"
                    required
                    value={formBatchCode}
                    onChange={(e) => setFormBatchCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                  <select
                    value={formGroup}
                    onChange={(e) => setFormGroup(e.target.value as BloodGroup)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {BLOOD_GROUP_OPTIONS.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Units</label>
                  <input
                    type="number"
                    min={modalMode === 'edit' && editingBatch ? editingBatch.reservedUnits : 1}
                    max={500}
                    required
                    value={formUnits}
                    onChange={(e) => setFormUnits(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Component</label>
                <select
                  value={formComponent}
                  onChange={(e) => setFormComponent(e.target.value as BloodComponent)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {COMPONENT_OPTIONS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Collected At</label>
                  <input
                    type="datetime-local"
                    required
                    value={formCollectedAt}
                    onChange={(e) => setFormCollectedAt(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={formExpiryDate}
                    onChange={(e) => setFormExpiryDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Discard Modal */}
      {discardTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Discard Batch {discardTarget.batchCode}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              This will discard {discardTarget.availableUnits} available unit(s) and record the reason in the audit log.
            </p>
            <form onSubmit={handleDiscard} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Discard Reason</label>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={discardReason}
                  onChange={(e) => setDiscardReason(e.target.value)}
                  placeholder="e.g., Cold-chain excursion, failed serology, hemolysis, expired on shelf"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDiscardTarget(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Discarding...' : 'Confirm Discard'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Bulk CSV Import</h3>
            <p className="text-xs text-slate-500 mt-1">
              Columns: batchCode, bloodGroup, component, units, collectedAt (ISO), expiryDate (ISO).
            </p>
            <form onSubmit={handleCsvImport} className="mt-4 space-y-3">
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFileUpload} className="text-xs text-slate-600" />
              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCsvModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Importing...' : 'Import Batches'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
