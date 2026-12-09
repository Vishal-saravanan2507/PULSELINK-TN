import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RotateCcw, Save } from 'lucide-react';
import { BloodGroupChip } from '../../components/BloodGroupChip';
import { ErrorState, LoadingState } from '../../components/StateViews';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { BLOOD_GROUP_OPTIONS, COMPONENT_OPTIONS } from '../../lib/format';
import type { BankSummary, BloodComponent, BloodGroup } from '../../types';

interface ParItem {
  bloodGroup: BloodGroup;
  component: BloodComponent;
  parUnits: number;
}

const DEFAULT_PAR_VALUES: Record<BloodComponent, Record<BloodGroup, number>> = {
  'Red Blood Cells': { 'O+': 28, 'B+': 24, 'A+': 18, 'AB+': 8, 'O-': 6, 'B-': 4, 'A-': 4, 'AB-': 3 },
  'Whole Blood': { 'O+': 14, 'B+': 12, 'A+': 10, 'AB+': 4, 'O-': 4, 'B-': 3, 'A-': 3, 'AB-': 2 },
  Platelets: { 'O+': 12, 'B+': 10, 'A+': 8, 'AB+': 4, 'O-': 3, 'B-': 2, 'A-': 2, 'AB-': 2 },
  Plasma: { 'O+': 16, 'B+': 14, 'A+': 12, 'AB+': 6, 'O-': 4, 'B-': 3, 'A-': 3, 'AB-': 2 },
};

function clampPar(val: number): number {
  if (!Number.isFinite(val)) return 1;
  return Math.min(500, Math.max(1, Math.round(val)));
}

export function BankSettings() {
  const { showToast } = useToast();
  const [bank, setBank] = useState<BankSummary | null>(null);
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [draftPars, setDraftPars] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPars, setSavingPars] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [profileRes, parRes] = await Promise.all([
        apiFetch<{ bank: BankSummary }>('/api/bank/profile'),
        apiFetch<{ items: ParItem[] }>('/api/bank/par-levels'),
      ]);
      setBank(profileRes.bank);
      setPhone(profileRes.bank.phone);
      setAddress(profileRes.bank.address);
      const nextDrafts: Record<string, string> = {};
      for (const item of parRes.items) {
        nextDrafts[`${item.bloodGroup}|${item.component}`] = String(item.parUnits);
      }
      setDraftPars(nextDrafts);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load profile settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ bank: BankSummary }>('/api/bank/profile', {
        method: 'PATCH',
        body: JSON.stringify({ phone, address }),
      });
      setBank(res.bank);
      showToast('Bank profile updated', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleParChange = (bloodGroup: BloodGroup, component: BloodComponent, raw: string) => {
    const key = `${bloodGroup}|${component}`;
    if (raw === '' || /^\d{0,3}$/.test(raw)) {
      setDraftPars((prev) => ({ ...prev, [key]: raw }));
    }
  };

  const handleParBlur = (bloodGroup: BloodGroup, component: BloodComponent) => {
    const key = `${bloodGroup}|${component}`;
    const parsed = parseInt(draftPars[key] ?? '', 10);
    const clamped = clampPar(parsed || DEFAULT_PAR_VALUES[component][bloodGroup]);
    setDraftPars((prev) => ({ ...prev, [key]: String(clamped) }));
  };

  const handleResetDefaults = () => {
    const nextDrafts: Record<string, string> = {};
    for (const comp of COMPONENT_OPTIONS) {
      for (const bg of BLOOD_GROUP_OPTIONS) {
        nextDrafts[`${bg}|${comp}`] = String(DEFAULT_PAR_VALUES[comp][bg]);
      }
    }
    setDraftPars(nextDrafts);
    showToast('Default par levels loaded — click Save Par Levels to apply', 'info');
  };

  const handleSavePars = async () => {
    const items: ParItem[] = [];
    const normalizedDrafts: Record<string, string> = {};
    for (const component of COMPONENT_OPTIONS) {
      for (const bloodGroup of BLOOD_GROUP_OPTIONS) {
        const key = `${bloodGroup}|${component}`;
        const parsed = parseInt(draftPars[key] ?? '', 10);
        const parUnits = clampPar(Number.isNaN(parsed) ? DEFAULT_PAR_VALUES[component][bloodGroup] : parsed);
        items.push({ bloodGroup, component, parUnits });
        normalizedDrafts[key] = String(parUnits);
      }
    }
    setDraftPars(normalizedDrafts);
    setSavingPars(true);
    try {
      await apiFetch('/api/bank/par-levels', {
        method: 'PUT',
        body: JSON.stringify({ items }),
      });
      showToast('Par levels saved — recommendations updated across the network', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save par levels', 'error');
    } finally {
      setSavingPars(false);
    }
  };

  if (loading) return <LoadingState rows={6} />;
  if (error || !bank) return <ErrorState message={error || 'Unable to load'} onRetry={loadAll} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Bank Profile &amp; Target Stock</h2>
          <p className="text-sm text-slate-500">
            Update facility contact details and set the minimum units your bank aims to keep in stock.
          </p>
        </div>
        <Link
          to="/bank/recommendations?tab=incoming"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
        >
          View Matches for Your Shortages
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* Bank Details */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h3 className="text-base font-semibold text-slate-900">Facility Details</h3>
        <div className="mt-2 text-xs text-slate-500 flex flex-wrap gap-3">
          <span>{bank.name}</span>
          <span aria-hidden="true">·</span>
          <span>{bank.type}</span>
          <span aria-hidden="true">·</span>
          <span>
            {bank.city}, {bank.district}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {bank.lat.toFixed(4)}° N, {bank.lng.toFixed(4)}° E
          </span>
        </div>

        <form onSubmit={handleSaveProfile} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Contact Phone</label>
            <input
              type="text"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
            <input
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="md:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              {savingProfile ? 'Saving...' : 'Save Facility Details'}
            </button>
          </div>
        </form>
      </section>

      {/* Par Levels Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Minimum Target Stock Levels (Units)</h3>
            <p className="text-xs text-slate-500">
              When your usable stock drops below this target, your Dashboard flags &ldquo;Short by X u&rdquo; and Recommendations finds nearby expiring units to fill the gap.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Defaults
            </button>
            <button
              type="button"
              disabled={savingPars}
              onClick={handleSavePars}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              {savingPars ? 'Saving...' : 'Save Target Levels'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4">Blood Group</th>
                {COMPONENT_OPTIONS.map((c) => (
                  <th key={c} className="py-2.5 px-4">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {BLOOD_GROUP_OPTIONS.map((bg) => (
                <tr key={bg} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4">
                    <BloodGroupChip group={bg} />
                  </td>
                  {COMPONENT_OPTIONS.map((comp) => {
                    const key = `${bg}|${comp}`;
                    return (
                      <td key={comp} className="py-2.5 px-4">
                        <input
                          type="number"
                          min={1}
                          max={500}
                          aria-label={`${bg} ${comp} par units`}
                          value={draftPars[key] ?? String(DEFAULT_PAR_VALUES[comp][bg])}
                          onChange={(e) => handleParChange(bg, comp, e.target.value)}
                          onBlur={() => handleParBlur(bg, comp)}
                          className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
