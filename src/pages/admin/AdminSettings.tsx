import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { ErrorState, LoadingState } from '../../components/StateViews';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import type { EngineSettings } from '../../types';

export function AdminSettings() {
  const { showToast } = useToast();
  const [settings, setSettings] = useState<EngineSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<{ settings: EngineSettings }>('/api/admin/settings');
      setSettings(res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  if (loading) return <LoadingState rows={6} />;
  if (error || !settings) return <ErrorState message={error || 'No settings'} onRetry={loadSettings} />;

  const weightsSum =
    settings.weights.expiry +
    settings.weights.deficit +
    settings.weights.compatibility +
    settings.weights.distance +
    settings.weights.quantity;
  const weightsValid = Math.abs(weightsSum - 1.0) < 0.001;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!weightsValid) {
      showToast('Scoring weights must sum to exactly 1.00', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ settings: EngineSettings }>('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      showToast('Engine settings updated across network', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Recommendation Engine Settings</h2>
          <p className="text-sm text-slate-500">
            Configure Weighted Sum Model weights, component expiry windows, and transit estimates.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving || !weightsValid}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : 'Save Engine Settings'}
        </button>
      </div>

      {/* Weights */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Weighted Sum Criteria Weights</h3>
            <p className="text-xs text-slate-500">All 5 weights must sum to 1.00.</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() =>
                setSettings({
                  ...settings,
                  weights: { expiry: 0.35, deficit: 0.3, compatibility: 0.15, distance: 0.15, quantity: 0.05 },
                })
              }
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
            >
              Reset Default Weights
            </button>
            <span
              className={`font-mono text-sm font-semibold tabular-nums ${
                weightsValid ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              Sum: {weightsSum.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
          {(
            [
              ['expiry', 'Expiry Urgency (E)'],
              ['deficit', 'Deficit Severity (S)'],
              ['compatibility', 'Compatibility (C)'],
              ['distance', 'Distance (D)'],
              ['quantity', 'Quantity Fit (Q)'],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                required
                value={settings.weights[key]}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  setSettings({
                    ...settings,
                    weights: {
                      ...settings.weights,
                      [key]: Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0,
                    },
                  });
                }}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Expiry Windows */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Redistribution Expiry Windows (Hours)</h3>
          <p className="text-xs text-slate-500">
            Batches are only eligible for recommendation when remaining shelf life is within this window.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          {(['Platelets', 'Whole Blood', 'Red Blood Cells', 'Plasma'] as const).map((comp) => (
            <div key={comp}>
              <label className="block text-xs font-medium text-slate-700 mb-1">{comp} (hours)</label>
              <input
                type="number"
                min="1"
                required
                value={settings.expiryWindowsHours[comp]}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    expiryWindowsHours: {
                      ...settings.expiryWindowsHours,
                      [comp]: Number(e.target.value),
                    },
                  })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Logistics Constraints */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h3 className="text-base font-semibold text-slate-900">Distance, Speed &amp; Safety Constraints</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Max Radius (km)</label>
            <input
              type="number"
              min="10"
              max="1000"
              required
              value={settings.maxRadiusKm}
              onChange={(e) => setSettings({ ...settings, maxRadiusKm: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Avg Speed (km/h)</label>
            <input
              type="number"
              min="10"
              max="120"
              required
              value={settings.avgSpeedKmph}
              onChange={(e) => setSettings({ ...settings, avgSpeedKmph: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Road Factor</label>
            <input
              type="number"
              step="0.05"
              min="1"
              max="2.5"
              required
              value={settings.roadFactor}
              onChange={(e) => setSettings({ ...settings, roadFactor: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Safety Buffer (hours)</label>
            <input
              type="number"
              min="0"
              max="48"
              required
              value={settings.safetyBufferHours}
              onChange={(e) =>
                setSettings({ ...settings, safetyBufferHours: Number(e.target.value) })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </section>
    </form>
  );
}
