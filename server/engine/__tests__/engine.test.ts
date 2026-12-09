import { describe, expect, it } from 'vitest';
import { getCompatibility } from '../compatibility.ts';
import { evaluateCandidate, haversineKm, type EngineSettingsInput } from '../scoring.ts';
import { DEFAULT_EXPIRY_WINDOWS_HOURS, DEFAULT_WEIGHTS } from '../../config/constants.ts';

const baseSettings: EngineSettingsInput = {
  weights: DEFAULT_WEIGHTS,
  expiryWindowsHours: DEFAULT_EXPIRY_WINDOWS_HOURS,
  maxRadiusKm: 200,
  avgSpeedKmph: 50,
  roadFactor: 1.25,
  safetyBufferHours: 4,
};

describe('Component-aware Blood Compatibility Rules', () => {
  it('enforces exact match only for Whole Blood', () => {
    expect(getCompatibility('O-', 'O-', 'Whole Blood').score).toBe(1.0);
    expect(getCompatibility('O-', 'A+', 'Whole Blood').compatible).toBe(false);
    expect(getCompatibility('O+', 'O-', 'Whole Blood').compatible).toBe(false);
  });

  it('applies standard ABO/Rh rules for Red Blood Cells and flags O- substitute', () => {
    const exact = getCompatibility('A+', 'A+', 'Red Blood Cells');
    expect(exact.score).toBe(1.0);
    expect(exact.type).toBe('exact');
    expect(exact.isUniversalDonorSubstitute).toBe(false);

    const oNegSub = getCompatibility('O-', 'A+', 'Red Blood Cells');
    expect(oNegSub.compatible).toBe(true);
    expect(oNegSub.score).toBe(0.6);
    expect(oNegSub.type).toBe('substitute');
    expect(oNegSub.isUniversalDonorSubstitute).toBe(true);

    const aPlusToONeg = getCompatibility('A+', 'O-', 'Red Blood Cells');
    expect(aPlusToONeg.compatible).toBe(false);
    expect(aPlusToONeg.score).toBe(0);
  });

  it('applies reverse ABO rules for Plasma (AB is universal donor)', () => {
    const abToO = getCompatibility('AB+', 'O+', 'Plasma');
    expect(abToO.compatible).toBe(true);
    expect(abToO.score).toBe(0.6);
    expect(abToO.isUniversalDonorSubstitute).toBe(true);

    const oToAB = getCompatibility('O+', 'AB+', 'Plasma');
    expect(oToAB.compatible).toBe(false);

    const exact = getCompatibility('B+', 'B+', 'Plasma');
    expect(exact.score).toBe(1.0);
  });

  it('applies platelet rules preferring same ABO and limited substitution', () => {
    expect(getCompatibility('A+', 'A+', 'Platelets').score).toBe(1.0);
    expect(getCompatibility('A-', 'A+', 'Platelets').score).toBe(0.6);
    expect(getCompatibility('AB-', 'O+', 'Platelets').score).toBe(0.6);
    expect(getCompatibility('B+', 'A+', 'Platelets').compatible).toBe(false);
  });
});

describe('Weighted Sum Model Scoring & Hard Filters', () => {
  it('computes exact hand-verified score and per-criterion breakdown', () => {
    /**
     * Hand-computed example:
     * - Component: Red Blood Cells (windowHours = 168)
     * - donorGroup: O+, recipientGroup: O+ -> Compatibility C = 1.0
     * - hoursLeft = 42h -> E = 1 - (42 / 168) = 1 - 0.25 = 0.75
     * - par = 20, usable = 10 -> deficit = 10 -> S = 10 / 20 = 0.50
     * - straightLineKm = 40, roadFactor = 1.25 -> distanceKm = 50, maxRadiusKm = 200
     *   -> D = 1 - (50 / 200) = 0.75
     *   -> ETA = 50 / 50 = 1h (60 min); 1 + 4 (safetyBuffer) = 5h < 42h (valid)
     * - availableUnits = 5, deficit = 10 -> unitsToMove = 5 -> Q = 5 / 10 = 0.50
     * - Weights: E=0.35, S=0.30, C=0.15, D=0.15, Q=0.05
     * - Score = 100 * (0.35*0.75 + 0.30*0.50 + 0.15*1.0 + 0.15*0.75 + 0.05*0.50)
     *         = 100 * (0.2625 + 0.15 + 0.15 + 0.1125 + 0.025)
     *         = 100 * 0.70 = 70.00 (High)
     */
    const res = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Red Blood Cells',
      availableUnits: 5,
      hoursLeft: 42,
      destinationParUnits: 20,
      destinationUsableUnits: 10,
      straightLineKm: 40,
      settings: baseSettings,
    });

    expect(res.eligible).toBe(true);
    if (!res.eligible) return;

    expect(res.distanceKm).toBe(50);
    expect(res.etaMinutes).toBe(60);
    expect(res.unitsToMove).toBe(5);
    expect(res.deficitUnits).toBe(10);
    expect(res.totalScore).toBe(70);
    expect(res.priority).toBe('High');
    expect(res.criteria.expiry.contribution).toBe(26.25);
    expect(res.criteria.deficit.contribution).toBe(15);
    expect(res.criteria.compatibility.contribution).toBe(15);
    expect(res.criteria.distance.contribution).toBe(11.25);
    expect(res.criteria.quantity.contribution).toBe(2.5);
  });

  it('drops batches outside the expiry window or already expired', () => {
    const tooFresh = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Platelets', // window 48h
      availableUnits: 4,
      hoursLeft: 60,
      destinationParUnits: 10,
      destinationUsableUnits: 2,
      straightLineKm: 10,
      settings: baseSettings,
    });
    expect(tooFresh.eligible).toBe(false);

    const expired = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Platelets',
      availableUnits: 4,
      hoursLeft: 0,
      destinationParUnits: 10,
      destinationUsableUnits: 2,
      straightLineKm: 10,
      settings: baseSettings,
    });
    expect(expired.eligible).toBe(false);
  });

  it('drops candidates where ETA + safetyBufferHours >= hoursLeft', () => {
    // distanceKm = 160 * 1.25 = 200 -> ETA = 4h; safetyBuffer = 4h; total = 8h >= 7h
    const res = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Platelets',
      availableUnits: 4,
      hoursLeft: 7,
      destinationParUnits: 10,
      destinationUsableUnits: 2,
      straightLineKm: 160,
      settings: baseSettings,
    });
    expect(res.eligible).toBe(false);
  });

  it('drops candidates exceeding maxRadiusKm or having zero deficit', () => {
    const tooFar = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Red Blood Cells',
      availableUnits: 4,
      hoursLeft: 48,
      destinationParUnits: 10,
      destinationUsableUnits: 2,
      straightLineKm: 180, // 180 * 1.25 = 225km > 200km
      settings: baseSettings,
    });
    expect(tooFar.eligible).toBe(false);

    const noDeficit = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Red Blood Cells',
      availableUnits: 4,
      hoursLeft: 48,
      destinationParUnits: 10,
      destinationUsableUnits: 10,
      straightLineKm: 20,
      settings: baseSettings,
    });
    expect(noDeficit.eligible).toBe(false);
  });

  it('recalculates deficit, S contribution, and totalScore when destinationParUnits changes', () => {
    const lowPar = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Red Blood Cells',
      availableUnits: 6,
      hoursLeft: 42,
      destinationParUnits: 20,
      destinationUsableUnits: 12,
      straightLineKm: 40,
      settings: baseSettings,
    });
    const highPar = evaluateCandidate({
      donorGroup: 'O+',
      recipientGroup: 'O+',
      component: 'Red Blood Cells',
      availableUnits: 6,
      hoursLeft: 42,
      destinationParUnits: 40,
      destinationUsableUnits: 12,
      straightLineKm: 40,
      settings: baseSettings,
    });

    expect(lowPar.eligible).toBe(true);
    expect(highPar.eligible).toBe(true);
    if (!lowPar.eligible || !highPar.eligible) return;

    expect(lowPar.deficitUnits).toBe(8);
    expect(highPar.deficitUnits).toBe(28);
    expect(highPar.criteria.deficit.contribution).toBeGreaterThan(lowPar.criteria.deficit.contribution);
    expect(highPar.totalScore).toBeGreaterThan(lowPar.totalScore);
  });

  it('calculates reasonable Haversine distance between Chennai RGGGH and Stanley Hospital', () => {
    const km = haversineKm(13.081417, 80.277194, 13.106225, 80.286745);
    expect(km).toBeGreaterThan(2);
    expect(km).toBeLessThan(5);
  });
});
