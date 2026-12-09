import type { BloodComponent, BloodGroup } from '../config/constants.ts';
import { getCompatibility } from './compatibility.ts';

export interface EngineWeights {
  expiry: number;
  deficit: number;
  compatibility: number;
  distance: number;
  quantity: number;
}

export interface EngineSettingsInput {
  weights: EngineWeights;
  expiryWindowsHours: Record<BloodComponent, number>;
  maxRadiusKm: number;
  avgSpeedKmph: number;
  roadFactor: number;
  safetyBufferHours: number;
}

export interface CandidateEvaluationInput {
  donorGroup: BloodGroup;
  recipientGroup: BloodGroup;
  component: BloodComponent;
  availableUnits: number;
  hoursLeft: number;
  destinationParUnits: number;
  destinationUsableUnits: number;
  straightLineKm: number;
  settings: EngineSettingsInput;
}

export interface CriterionBreakdown {
  raw: number;
  normalized: number;
  weight: number;
  contribution: number;
}

export interface ScoredCandidate {
  eligible: boolean;
  rejectionReason?: string;
  unitsToMove: number;
  deficitUnits: number;
  distanceKm: number;
  etaMinutes: number;
  totalScore: number;
  priority: 'Critical' | 'High' | 'Normal';
  compatibilityType: 'exact' | 'substitute';
  isUniversalDonorSubstitute: boolean;
  compatibilityNote: string;
  criteria: {
    expiry: CriterionBreakdown;
    deficit: CriterionBreakdown;
    compatibility: CriterionBreakdown;
    distance: CriterionBreakdown;
    quantity: CriterionBreakdown;
  };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function getPriorityLabel(score: number): 'Critical' | 'High' | 'Normal' {
  if (score >= 75) return 'Critical';
  if (score >= 55) return 'High';
  return 'Normal';
}

export function evaluateCandidate(input: CandidateEvaluationInput): ScoredCandidate | { eligible: false; rejectionReason: string } {
  const {
    donorGroup,
    recipientGroup,
    component,
    availableUnits,
    hoursLeft,
    destinationParUnits,
    destinationUsableUnits,
    straightLineKm,
    settings,
  } = input;

  if (availableUnits <= 0) {
    return { eligible: false, rejectionReason: 'No available units in batch' };
  }

  if (hoursLeft <= 0) {
    return { eligible: false, rejectionReason: 'Batch is already expired' };
  }

  const windowHours = settings.expiryWindowsHours[component];
  if (hoursLeft > windowHours) {
    return { eligible: false, rejectionReason: 'Batch is outside redistribution expiry window' };
  }

  const distanceKm = Number((straightLineKm * settings.roadFactor).toFixed(2));
  if (distanceKm > settings.maxRadiusKm) {
    return { eligible: false, rejectionReason: 'Destination exceeds maxRadiusKm' };
  }

  const etaHours = distanceKm / settings.avgSpeedKmph;
  const etaMinutes = Math.round(etaHours * 60);
  if (etaHours + settings.safetyBufferHours >= hoursLeft) {
    return {
      eligible: false,
      rejectionReason: 'Estimated delivery time plus safety buffer exceeds remaining shelf life',
    };
  }

  const compat = getCompatibility(donorGroup, recipientGroup, component);
  if (!compat.compatible || compat.score <= 0) {
    return { eligible: false, rejectionReason: compat.note };
  }

  const deficitUnits = Math.max(destinationParUnits - destinationUsableUnits, 0);
  if (deficitUnits <= 0 || destinationParUnits <= 0) {
    return { eligible: false, rejectionReason: 'Destination bank has no deficit for this group/component' };
  }

  const unitsToMove = Math.min(availableUnits, deficitUnits);

  const E = 1 - clamp(hoursLeft / windowHours, 0, 1);
  const S = clamp(deficitUnits / destinationParUnits, 0, 1);
  const C = compat.score;
  const D = 1 - clamp(distanceKm / settings.maxRadiusKm, 0, 1);
  const Q = clamp(unitsToMove / deficitUnits, 0, 1);

  const w = settings.weights;
  const cE = w.expiry * E;
  const cS = w.deficit * S;
  const cC = w.compatibility * C;
  const cD = w.distance * D;
  const cQ = w.quantity * Q;

  const totalScore = Number((100 * (cE + cS + cC + cD + cQ)).toFixed(2));

  return {
    eligible: true,
    unitsToMove,
    deficitUnits,
    distanceKm,
    etaMinutes,
    totalScore,
    priority: getPriorityLabel(totalScore),
    compatibilityType: compat.type as 'exact' | 'substitute',
    isUniversalDonorSubstitute: compat.isUniversalDonorSubstitute,
    compatibilityNote: compat.note,
    criteria: {
      expiry: {
        raw: Number(hoursLeft.toFixed(2)),
        normalized: Number(E.toFixed(4)),
        weight: w.expiry,
        contribution: Number((100 * cE).toFixed(2)),
      },
      deficit: {
        raw: deficitUnits,
        normalized: Number(S.toFixed(4)),
        weight: w.deficit,
        contribution: Number((100 * cS).toFixed(2)),
      },
      compatibility: {
        raw: compat.score,
        normalized: Number(C.toFixed(4)),
        weight: w.compatibility,
        contribution: Number((100 * cC).toFixed(2)),
      },
      distance: {
        raw: distanceKm,
        normalized: Number(D.toFixed(4)),
        weight: w.distance,
        contribution: Number((100 * cD).toFixed(2)),
      },
      quantity: {
        raw: unitsToMove,
        normalized: Number(Q.toFixed(4)),
        weight: w.quantity,
        contribution: Number((100 * cQ).toFixed(2)),
      },
    },
  };
}
