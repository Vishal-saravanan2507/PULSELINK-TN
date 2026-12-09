import { X } from 'lucide-react';
import type { IncomingRecommendationItem, RecommendationItem } from '../types';
import { BloodGroupChip } from './BloodGroupChip';
import { StatusBadge } from './StatusBadge';

export function CalculationModal({
  item,
  onClose,
}: {
  item: RecommendationItem | IncomingRecommendationItem | null;
  onClose: () => void;
}) {
  if (!item) return null;

  const isIncoming = 'sourceBank' in item;
  const routeText = isIncoming
    ? `Batch ${item.batchCode} from ${item.sourceBank.name} to Your Bank`
    : `Batch ${item.batchCode} to ${item.destinationBank.name}`;

  const rows = [
    {
      label: 'Expiring Soon',
      formula: 'Closer to expiry gets higher priority',
      raw: `${item.criteria.expiry.raw}h left`,
      normalized: item.criteria.expiry.normalized,
      weight: item.criteria.expiry.weight,
      contribution: item.criteria.expiry.contribution,
    },
    {
      label: 'Stock Shortage',
      formula: 'How short the receiving bank is vs. its target',
      raw: `Short ${item.criteria.deficit.raw} of ${item.destinationParUnits}u target`,
      normalized: item.criteria.deficit.normalized,
      weight: item.criteria.deficit.weight,
      contribution: item.criteria.deficit.contribution,
    },
    {
      label: 'Blood Compatibility',
      formula: 'Exact blood match scores higher than safe substitute',
      raw: item.compatibilityType === 'exact' ? 'Exact match' : 'Safe substitute',
      normalized: item.criteria.compatibility.normalized,
      weight: item.criteria.compatibility.weight,
      contribution: item.criteria.compatibility.contribution,
    },
    {
      label: 'Travel Distance',
      formula: 'Closer hospitals score higher for safe transit',
      raw: `~${item.criteria.distance.raw} km (est.)`,
      normalized: item.criteria.distance.normalized,
      weight: item.criteria.distance.weight,
      contribution: item.criteria.distance.contribution,
    },
    {
      label: 'Units Needed Fit',
      formula: 'How much of the shortage this batch covers',
      raw: `${item.criteria.quantity.raw} of ${item.deficitUnits}u needed`,
      normalized: item.criteria.quantity.normalized,
      weight: item.criteria.quantity.weight,
      contribution: item.criteria.quantity.contribution,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="calc-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h3 id="calc-modal-title" className="text-base font-semibold text-slate-900">
              How This Match Score Was Calculated
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{routeText}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close calculation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
            <div className="flex items-center gap-3 text-sm">
              <BloodGroupChip group={item.bloodGroup} size="md" />
              <span className="text-slate-400">-&gt;</span>
              <BloodGroupChip group={item.recipientBloodGroup} size="md" />
              <span className="text-slate-700 font-medium">{item.component}</span>
            </div>
            <div className="flex items-center gap-3">
              <StatusBadge status={item.priority} />
              <div className="text-right">
                <div className="text-xs text-slate-500">Total Score</div>
                <div className="text-xl font-mono font-bold tabular-nums text-slate-900">
                  {item.totalScore.toFixed(2)} / 100
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-3">Criterion</th>
                  <th className="py-2.5 px-3">Raw Value</th>
                  <th className="py-2.5 px-3 text-right">Normalized</th>
                  <th className="py-2.5 px-3 text-right">Weight</th>
                  <th className="py-2.5 px-3 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((r) => (
                  <tr key={r.label} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{r.label}</div>
                      <div className="text-xs text-slate-500">{r.formula}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 tabular-nums">{r.raw}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {r.normalized.toFixed(3)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {r.weight.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                      +{r.contribution.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-slate-500">
            Formula: Score = 100 x (wE·E + wS·S + wC·C + wD·D + wQ·Q). Distance ({item.distanceKm} km est.) and ETA (~{item.etaMinutes} min est.) use Haversine x road factor estimates.
          </p>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
