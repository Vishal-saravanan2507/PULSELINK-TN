import mongoose from 'mongoose';
import {
  BLOOD_GROUPS,
  DEFAULT_PAR_LEVELS,
  type BloodComponent,
  type BloodGroup,
} from '../config/constants.ts';
import { Bank } from '../models/Bank.ts';
import { BloodRequest } from '../models/BloodRequest.ts';
import { DismissedRecommendation } from '../models/DismissedRecommendation.ts';
import { InventoryBatch } from '../models/InventoryBatch.ts';
import { ParLevel } from '../models/ParLevel.ts';
import { getOrCreateSettings } from '../models/Settings.ts';
import { Transfer } from '../models/Transfer.ts';
import { evaluateCandidate, haversineKm, type EngineSettingsInput } from '../engine/scoring.ts';

export interface ScoreCriteriaBreakdown {
  expiry: { raw: number; normalized: number; weight: number; contribution: number };
  deficit: { raw: number; normalized: number; weight: number; contribution: number };
  compatibility: { raw: number; normalized: number; weight: number; contribution: number };
  distance: { raw: number; normalized: number; weight: number; contribution: number };
  quantity: { raw: number; normalized: number; weight: number; contribution: number };
}

export interface RecommendationItem {
  recommendationKey: string;
  batchId: string;
  batchCode: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  availableUnits: number;
  expiryDate: string;
  hoursLeft: number;
  sourceUsableUnits: number;
  sourceParUnits: number;
  sourceBelowPar: boolean;
  destinationBank: {
    _id: string;
    name: string;
    type: string;
    city: string;
    district: string;
    phone: string;
  };
  recipientBloodGroup: BloodGroup;
  unitsToMove: number;
  deficitUnits: number;
  destinationUsableUnits: number;
  destinationParUnits: number;
  distanceKm: number;
  etaMinutes: number;
  totalScore: number;
  priority: 'Critical' | 'High' | 'Normal';
  compatibilityType: 'exact' | 'substitute';
  isUniversalDonorSubstitute: boolean;
  compatibilityNote: string;
  hasActiveTransfer: boolean;
  criteria: ScoreCriteriaBreakdown;
}

export interface IncomingRecommendationItem {
  recommendationKey: string;
  batchId: string;
  batchCode: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  availableUnits: number;
  expiryDate: string;
  hoursLeft: number;
  sourceBank: {
    _id: string;
    name: string;
    type: string;
    city: string;
    district: string;
    phone: string;
  };
  recipientBloodGroup: BloodGroup;
  unitsToMove: number;
  deficitUnits: number;
  destinationUsableUnits: number;
  destinationParUnits: number;
  distanceKm: number;
  etaMinutes: number;
  totalScore: number;
  priority: 'Critical' | 'High' | 'Normal';
  compatibilityType: 'exact' | 'substitute';
  isUniversalDonorSubstitute: boolean;
  compatibilityNote: string;
  hasActiveTransfer: boolean;
  hasOpenRequest: boolean;
  criteria: ScoreCriteriaBreakdown;
}

export async function generateRecommendationsForBank(bankId: string): Promise<RecommendationItem[]> {
  const now = new Date();
  const bankObjectId = new mongoose.Types.ObjectId(bankId);

  const [
    settingsDoc,
    sourceBank,
    otherBanks,
    sourceBatches,
    allOtherBatches,
    parDocs,
    incomingTransfers,
    activeOutgoingFromSource,
    dismissedDocs,
  ] = await Promise.all([
    getOrCreateSettings(),
    Bank.findById(bankObjectId).lean(),
    Bank.find({ _id: { $ne: bankObjectId }, isActive: true }).lean(),
    InventoryBatch.find({
      bank: bankObjectId,
      expiryDate: { $gt: now },
      $expr: { $gt: [{ $subtract: ['$units', '$reservedUnits'] }, 0] },
    })
      .sort({ expiryDate: 1 })
      .lean(),
    InventoryBatch.find({
      bank: { $ne: bankObjectId },
      expiryDate: { $gt: now },
      $expr: { $gt: [{ $subtract: ['$units', '$reservedUnits'] }, 0] },
    }).lean(),
    ParLevel.find({}).lean(),
    Transfer.find({
      destinationBank: { $ne: bankObjectId },
      status: { $in: ['initiated', 'accepted', 'in_transit'] },
    }).lean(),
    Transfer.find({
      sourceBank: bankObjectId,
      status: { $in: ['initiated', 'accepted', 'in_transit'] },
    }).lean(),
    DismissedRecommendation.find({
      bank: bankObjectId,
      expiresAt: { $gt: now },
    }).lean(),
  ]);

  if (!sourceBank || !sourceBank.isActive) {
    return [];
  }

  const engineSettings: EngineSettingsInput = {
    weights: {
      expiry: settingsDoc.weights.expiry,
      deficit: settingsDoc.weights.deficit,
      compatibility: settingsDoc.weights.compatibility,
      distance: settingsDoc.weights.distance,
      quantity: settingsDoc.weights.quantity,
    },
    expiryWindowsHours: {
      Platelets: settingsDoc.expiryWindowsHours.Platelets,
      'Whole Blood': settingsDoc.expiryWindowsHours['Whole Blood'],
      'Red Blood Cells': settingsDoc.expiryWindowsHours['Red Blood Cells'],
      Plasma: settingsDoc.expiryWindowsHours.Plasma,
    },
    maxRadiusKm: settingsDoc.maxRadiusKm,
    avgSpeedKmph: settingsDoc.avgSpeedKmph,
    roadFactor: settingsDoc.roadFactor,
    safetyBufferHours: settingsDoc.safetyBufferHours,
  };

  // Build stock map for destination banks & source bank
  const stockMap = new Map<string, number>();
  for (const b of allOtherBatches) {
    const avail = Math.max(b.units - b.reservedUnits, 0);
    if (avail <= 0) continue;
    const key = `${b.bank.toString()}|${b.bloodGroup}|${b.component}`;
    stockMap.set(key, (stockMap.get(key) || 0) + avail);
  }

  const sourceStockMap = new Map<string, number>();
  for (const b of sourceBatches) {
    const avail = Math.max(b.units - b.reservedUnits, 0);
    if (avail <= 0) continue;
    const key = `${b.bloodGroup}|${b.component}`;
    sourceStockMap.set(key, (sourceStockMap.get(key) || 0) + avail);
  }

  // Add incoming active transfers to destination usable stock
  for (const t of incomingTransfers) {
    const recipientGroup = (t.scoreSnapshot?.recipientBloodGroup || t.bloodGroup) as BloodGroup;
    const key = `${t.destinationBank.toString()}|${recipientGroup}|${t.component}`;
    stockMap.set(key, (stockMap.get(key) || 0) + t.units);
  }

  const parMap = new Map<string, number>();
  for (const p of parDocs) {
    const key = `${p.bank.toString()}|${p.bloodGroup}|${p.component}`;
    parMap.set(key, p.parUnits);
  }

  const dismissedSet = new Set(dismissedDocs.map((d) => d.recommendationKey));
  const activeBatchDestSet = new Set<string>();
  for (const t of activeOutgoingFromSource) {
    for (const alloc of t.allocations) {
      activeBatchDestSet.add(`${alloc.batch.toString()}|${t.destinationBank.toString()}`);
    }
  }

  const allRecommendations: RecommendationItem[] = [];

  for (const batch of sourceBatches) {
    const availableUnits = batch.units - batch.reservedUnits;
    if (availableUnits <= 0) continue;

    const hoursLeft = (new Date(batch.expiryDate).getTime() - now.getTime()) / (1000 * 60 * 60);
    const windowHours = engineSettings.expiryWindowsHours[batch.component];
    if (hoursLeft <= 0 || hoursLeft > windowHours) continue;

    const sourceStockKey = `${batch.bloodGroup}|${batch.component}`;
    const sourceUsableUnits = sourceStockMap.get(sourceStockKey) ?? 0;
    const sourceParUnits =
      parMap.get(`${bankId}|${batch.bloodGroup}|${batch.component}`) ??
      DEFAULT_PAR_LEVELS[batch.component][batch.bloodGroup];
    const sourceBelowPar = sourceUsableUnits < sourceParUnits;

    const batchCandidates: RecommendationItem[] = [];

    for (const destBank of otherBanks) {
      const straightLineKm = haversineKm(sourceBank.lat, sourceBank.lng, destBank.lat, destBank.lng);
      const destId = destBank._id.toString();

      for (const recipientGroup of BLOOD_GROUPS) {
        const key = `${destId}|${recipientGroup}|${batch.component}`;
        const destPar = parMap.get(key) ?? DEFAULT_PAR_LEVELS[batch.component][recipientGroup];
        const destUsable = stockMap.get(key) ?? 0;

        const scored = evaluateCandidate({
          donorGroup: batch.bloodGroup,
          recipientGroup,
          component: batch.component,
          availableUnits,
          hoursLeft,
          destinationParUnits: destPar,
          destinationUsableUnits: destUsable,
          straightLineKm,
          settings: engineSettings,
        });

        if (!scored.eligible) continue;

        const recommendationKey = `${batch._id.toString()}_${destId}_${recipientGroup}`;
        if (dismissedSet.has(recommendationKey)) continue;

        batchCandidates.push({
          recommendationKey,
          batchId: batch._id.toString(),
          batchCode: batch.batchCode,
          bloodGroup: batch.bloodGroup,
          component: batch.component,
          availableUnits,
          expiryDate: new Date(batch.expiryDate).toISOString(),
          hoursLeft: Number(hoursLeft.toFixed(1)),
          sourceUsableUnits,
          sourceParUnits,
          sourceBelowPar,
          destinationBank: {
            _id: destId,
            name: destBank.name,
            type: destBank.type,
            city: destBank.city,
            district: destBank.district,
            phone: destBank.phone,
          },
          recipientBloodGroup: recipientGroup,
          unitsToMove: scored.unitsToMove,
          deficitUnits: scored.deficitUnits,
          destinationUsableUnits: destUsable,
          destinationParUnits: destPar,
          distanceKm: scored.distanceKm,
          etaMinutes: scored.etaMinutes,
          totalScore: scored.totalScore,
          priority: scored.priority,
          compatibilityType: scored.compatibilityType,
          isUniversalDonorSubstitute: scored.isUniversalDonorSubstitute,
          compatibilityNote: scored.compatibilityNote,
          hasActiveTransfer: activeBatchDestSet.has(`${batch._id.toString()}|${destId}`),
          criteria: scored.criteria,
        });
      }
    }

    // Best 3 destinations per batch sorted by score descending
    batchCandidates.sort((a, b) => b.totalScore - a.totalScore);
    allRecommendations.push(...batchCandidates.slice(0, 3));
  }

  allRecommendations.sort((a, b) => b.totalScore - a.totalScore);
  return allRecommendations;
}

/**
 * Finds expiring batches at nearby active banks that match the logged-in bank's
 * own Target Par Level deficits, scored with the exact Weighted Sum Model.
 */
export async function generateIncomingRecommendationsForBank(
  bankId: string,
): Promise<IncomingRecommendationItem[]> {
  const now = new Date();
  const bankObjectId = new mongoose.Types.ObjectId(bankId);

  const [
    settingsDoc,
    myBank,
    otherBanks,
    myBatches,
    otherBatches,
    myParDocs,
    incomingToMe,
    openRequestsByMe,
    dismissedDocs,
  ] = await Promise.all([
    getOrCreateSettings(),
    Bank.findById(bankObjectId).lean(),
    Bank.find({ _id: { $ne: bankObjectId }, isActive: true }).lean(),
    InventoryBatch.find({
      bank: bankObjectId,
      expiryDate: { $gt: now },
      $expr: { $gt: [{ $subtract: ['$units', '$reservedUnits'] }, 0] },
    }).lean(),
    InventoryBatch.find({
      bank: { $ne: bankObjectId },
      expiryDate: { $gt: now },
      $expr: { $gt: [{ $subtract: ['$units', '$reservedUnits'] }, 0] },
    })
      .sort({ expiryDate: 1 })
      .lean(),
    ParLevel.find({ bank: bankObjectId }).lean(),
    Transfer.find({
      destinationBank: bankObjectId,
      status: { $in: ['initiated', 'accepted', 'in_transit'] },
    }).lean(),
    BloodRequest.find({
      requesterBank: bankObjectId,
      status: 'open',
      neededBy: { $gt: now },
    }).lean(),
    DismissedRecommendation.find({
      bank: bankObjectId,
      expiresAt: { $gt: now },
    }).lean(),
  ]);

  if (!myBank || !myBank.isActive) {
    return [];
  }

  const engineSettings: EngineSettingsInput = {
    weights: {
      expiry: settingsDoc.weights.expiry,
      deficit: settingsDoc.weights.deficit,
      compatibility: settingsDoc.weights.compatibility,
      distance: settingsDoc.weights.distance,
      quantity: settingsDoc.weights.quantity,
    },
    expiryWindowsHours: {
      Platelets: settingsDoc.expiryWindowsHours.Platelets,
      'Whole Blood': settingsDoc.expiryWindowsHours['Whole Blood'],
      'Red Blood Cells': settingsDoc.expiryWindowsHours['Red Blood Cells'],
      Plasma: settingsDoc.expiryWindowsHours.Plasma,
    },
    maxRadiusKm: settingsDoc.maxRadiusKm,
    avgSpeedKmph: settingsDoc.avgSpeedKmph,
    roadFactor: settingsDoc.roadFactor,
    safetyBufferHours: settingsDoc.safetyBufferHours,
  };

  // Usable stock at the logged-in bank (unreserved non-expired + incoming active transfers)
  const myStockMap = new Map<string, number>();
  for (const b of myBatches) {
    const avail = Math.max(b.units - b.reservedUnits, 0);
    if (avail <= 0) continue;
    const key = `${b.bloodGroup}|${b.component}`;
    myStockMap.set(key, (myStockMap.get(key) || 0) + avail);
  }
  for (const t of incomingToMe) {
    const recipientGroup = (t.scoreSnapshot?.recipientBloodGroup || t.bloodGroup) as BloodGroup;
    const key = `${recipientGroup}|${t.component}`;
    myStockMap.set(key, (myStockMap.get(key) || 0) + t.units);
  }

  const myParMap = new Map<string, number>();
  for (const p of myParDocs) {
    myParMap.set(`${p.bloodGroup}|${p.component}`, p.parUnits);
  }

  const otherBankMap = new Map(otherBanks.map((b) => [b._id.toString(), b]));
  const dismissedSet = new Set(dismissedDocs.map((d) => d.recommendationKey));

  const activeIncomingBatchSet = new Set<string>();
  for (const t of incomingToMe) {
    for (const alloc of t.allocations) {
      activeIncomingBatchSet.add(alloc.batch.toString());
    }
  }

  const openRequestKeys = new Set<string>();
  for (const r of openRequestsByMe) {
    if (r.targetScope === 'specific') {
      for (const tb of r.targetBanks) {
        openRequestKeys.add(`${tb.toString()}|${r.bloodGroup}|${r.component}`);
      }
    } else {
      openRequestKeys.add(`ALL|${r.bloodGroup}|${r.component}`);
    }
  }

  const results: IncomingRecommendationItem[] = [];

  for (const batch of otherBatches) {
    const sourceBank = otherBankMap.get(batch.bank.toString());
    if (!sourceBank) continue;

    const availableUnits = batch.units - batch.reservedUnits;
    if (availableUnits <= 0) continue;

    const hoursLeft = (new Date(batch.expiryDate).getTime() - now.getTime()) / (1000 * 60 * 60);
    const windowHours = engineSettings.expiryWindowsHours[batch.component];
    if (hoursLeft <= 0 || hoursLeft > windowHours) continue;

    const straightLineKm = haversineKm(sourceBank.lat, sourceBank.lng, myBank.lat, myBank.lng);
    const batchCandidates: IncomingRecommendationItem[] = [];

    for (const recipientGroup of BLOOD_GROUPS) {
      const key = `${recipientGroup}|${batch.component}`;
      const myPar = myParMap.get(key) ?? DEFAULT_PAR_LEVELS[batch.component][recipientGroup];
      const myUsable = myStockMap.get(key) ?? 0;

      const scored = evaluateCandidate({
        donorGroup: batch.bloodGroup,
        recipientGroup,
        component: batch.component,
        availableUnits,
        hoursLeft,
        destinationParUnits: myPar,
        destinationUsableUnits: myUsable,
        straightLineKm,
        settings: engineSettings,
      });

      if (!scored.eligible) continue;

      const recommendationKey = `in_${batch._id.toString()}_${bankId}_${recipientGroup}`;
      if (dismissedSet.has(recommendationKey)) continue;

      const sourceId = sourceBank._id.toString();
      const hasOpenRequest =
        openRequestKeys.has(`${sourceId}|${recipientGroup}|${batch.component}`) ||
        openRequestKeys.has(`ALL|${recipientGroup}|${batch.component}`);

      batchCandidates.push({
        recommendationKey,
        batchId: batch._id.toString(),
        batchCode: batch.batchCode,
        bloodGroup: batch.bloodGroup,
        component: batch.component,
        availableUnits,
        expiryDate: new Date(batch.expiryDate).toISOString(),
        hoursLeft: Number(hoursLeft.toFixed(1)),
        sourceBank: {
          _id: sourceId,
          name: sourceBank.name,
          type: sourceBank.type,
          city: sourceBank.city,
          district: sourceBank.district,
          phone: sourceBank.phone,
        },
        recipientBloodGroup: recipientGroup,
        unitsToMove: scored.unitsToMove,
        deficitUnits: scored.deficitUnits,
        destinationUsableUnits: myUsable,
        destinationParUnits: myPar,
        distanceKm: scored.distanceKm,
        etaMinutes: scored.etaMinutes,
        totalScore: scored.totalScore,
        priority: scored.priority,
        compatibilityType: scored.compatibilityType,
        isUniversalDonorSubstitute: scored.isUniversalDonorSubstitute,
        compatibilityNote: scored.compatibilityNote,
        hasActiveTransfer: activeIncomingBatchSet.has(batch._id.toString()),
        hasOpenRequest,
        criteria: scored.criteria,
      });
    }

    // Best recipient blood-group match per expiring source batch
    batchCandidates.sort((a, b) => b.totalScore - a.totalScore);
    if (batchCandidates.length > 0) {
      results.push(batchCandidates[0]);
    }
  }

  results.sort((a, b) => b.totalScore - a.totalScore);
  return results;
}
