import crypto from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import type { BloodComponent, BloodGroup } from '../config/constants.ts';
import { Bank } from '../models/Bank.ts';
import { InventoryBatch } from '../models/InventoryBatch.ts';
import { Transfer, type IScoreSnapshot, type ITransfer, type ITransferAllocation } from '../models/Transfer.ts';
import { getOrCreateSettings } from '../models/Settings.ts';
import { haversineKm } from '../engine/scoring.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { emitToAdmin, emitToBank } from '../socket.ts';
import { recordAudit } from './auditService.ts';
import { withDbTransaction } from './txHelper.ts';

function generateTransferCode(): string {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `TRF-${datePart}-${rand}`;
}

export interface ActorMeta {
  userId: string;
  userName: string;
  userRole: 'admin' | 'bank';
  bankId: string;
}

/**
 * Reserves units using FEFO (earliest expiry first) across eligible batches using
 * atomic conditional updates so reservedUnits can never exceed units.
 */
async function reserveUnitsFEFO(
  params: {
    sourceBankId: string;
    bloodGroup: BloodGroup;
    component: BloodComponent;
    unitsNeeded: number;
    preferredBatchId?: string;
    session?: ClientSession;
  },
): Promise<{ allocations: ITransferAllocation[]; rollback: () => Promise<void> }> {
  const now = new Date();
  const filter: Record<string, unknown> = {
    bank: new mongoose.Types.ObjectId(params.sourceBankId),
    bloodGroup: params.bloodGroup,
    component: params.component,
    expiryDate: { $gt: now },
    $expr: { $gt: [{ $subtract: ['$units', '$reservedUnits'] }, 0] },
  };

  if (params.preferredBatchId) {
    filter._id = new mongoose.Types.ObjectId(params.preferredBatchId);
  }

  const candidateBatches = await InventoryBatch.find(filter, null, { session: params.session })
    .sort({ expiryDate: 1 })
    .lean();

  let remaining = params.unitsNeeded;
  const allocations: ITransferAllocation[] = [];
  const appliedReservations: Array<{ batchId: mongoose.Types.ObjectId; units: number }> = [];

  for (const batch of candidateBatches) {
    if (remaining <= 0) break;
    const avail = batch.units - batch.reservedUnits;
    if (avail <= 0) continue;

    const take = Math.min(avail, remaining);

    // Atomic conditional increment: fails if concurrent reservation reduced available units below `take`
    const updated = await InventoryBatch.findOneAndUpdate(
      {
        _id: batch._id,
        bank: new mongoose.Types.ObjectId(params.sourceBankId),
        expiryDate: { $gt: now },
        $expr: { $gte: [{ $subtract: ['$units', '$reservedUnits'] }, take] },
      },
      { $inc: { reservedUnits: take } },
      { new: true, session: params.session },
    );

    if (!updated) {
      continue;
    }

    appliedReservations.push({ batchId: batch._id, units: take });
    allocations.push({
      batch: batch._id,
      batchCode: batch.batchCode,
      units: take,
      originalExpiryDate: batch.expiryDate,
    });
    remaining -= take;
  }

  const rollback = async () => {
    for (const item of appliedReservations) {
      await InventoryBatch.updateOne(
        { _id: item.batchId, reservedUnits: { $gte: item.units } },
        { $inc: { reservedUnits: -item.units } },
      );
    }
  };

  if (remaining > 0) {
    if (!params.session) {
      await rollback();
    }
    throw new AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient available units for FEFO reservation');
  }

  return { allocations, rollback };
}

async function releaseAllocations(
  allocations: ITransferAllocation[],
  session?: ClientSession,
): Promise<void> {
  for (const alloc of allocations) {
    await InventoryBatch.updateOne(
      { _id: alloc.batch, reservedUnits: { $gte: alloc.units } },
      { $inc: { reservedUnits: -alloc.units } },
      { session },
    );
  }
}

export async function initiateRecommendationTransfer(input: {
  sourceBankId: string;
  destinationBankId: string;
  batchId: string;
  recipientBloodGroup: BloodGroup;
  units: number;
  scoreSnapshot: IScoreSnapshot;
  distanceKm: number;
  etaMinutes: number;
  idempotencyKey?: string;
  actor: ActorMeta;
}): Promise<ITransfer> {
  if (input.sourceBankId === input.destinationBankId) {
    throw new AppError(400, 'INVALID_TRANSFER', 'Source and destination banks must differ');
  }

  if (input.idempotencyKey) {
    const existing = await Transfer.findOne({ idempotencyKey: input.idempotencyKey });
    if (existing) {
      return existing;
    }
  }

  const batch = await InventoryBatch.findOne({
    _id: input.batchId,
    bank: input.sourceBankId,
  }).lean();

  if (!batch) {
    throw new AppError(404, 'BATCH_NOT_FOUND', 'Source inventory batch not found');
  }

  if (new Date(batch.expiryDate) <= new Date()) {
    throw new AppError(400, 'BATCH_EXPIRED', 'Cannot transfer an expired blood batch');
  }

  const destBank = await Bank.findById(input.destinationBankId).lean();
  if (!destBank || !destBank.isActive) {
    throw new AppError(404, 'BANK_NOT_FOUND', 'Destination bank not found or inactive');
  }

  // Guard against duplicate active transfer for the exact same batch and destination
  const duplicateActive = await Transfer.findOne({
    sourceBank: input.sourceBankId,
    destinationBank: input.destinationBankId,
    'allocations.batch': batch._id,
    status: { $in: ['initiated', 'accepted', 'in_transit'] },
  });
  if (duplicateActive) {
    throw new AppError(
      409,
      'DUPLICATE_TRANSFER',
      'An active transfer already exists for this batch and destination',
    );
  }

  let standaloneRollback: (() => Promise<void>) | undefined;

  const createdTransfer = await withDbTransaction(
    async (session) => {
      const { allocations, rollback } = await reserveUnitsFEFO({
        sourceBankId: input.sourceBankId,
        bloodGroup: batch.bloodGroup,
        component: batch.component,
        unitsNeeded: input.units,
        preferredBatchId: batch._id.toString(),
        session,
      });
      standaloneRollback = rollback;

      const transferPayload = {
        code: generateTransferCode(),
        sourceBank: new mongoose.Types.ObjectId(input.sourceBankId),
        destinationBank: new mongoose.Types.ObjectId(input.destinationBankId),
        bloodGroup: batch.bloodGroup,
        component: batch.component,
        units: input.units,
        allocations,
        origin: 'recommendation' as const,
        requestRef: null,
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
        scoreSnapshot: input.scoreSnapshot,
        distanceKm: input.distanceKm,
        etaMinutes: input.etaMinutes,
        status: 'initiated' as const,
        initiatedAt: new Date(),
        createdBy: new mongoose.Types.ObjectId(input.actor.userId),
      };

      let transferDoc: ITransfer;
      if (session) {
        const arr = await Transfer.create([transferPayload], { session });
        transferDoc = arr[0];
      } else {
        transferDoc = await Transfer.create(transferPayload);
      }

      await recordAudit({
        actor: input.actor.userId,
        actorName: input.actor.userName,
        actorRole: input.actor.userRole,
        actorBank: input.sourceBankId,
        action: 'transfer.initiated',
        entity: 'Transfer',
        entityId: transferDoc._id.toString(),
        meta: {
          code: transferDoc.code,
          sourceBank: input.sourceBankId,
          destinationBank: input.destinationBankId,
          bloodGroup: batch.bloodGroup,
          component: batch.component,
          units: input.units,
        },
        session,
      });

      return transferDoc;
    },
    async () => {
      if (standaloneRollback) await standaloneRollback();
    },
  );

  const eventPayload = {
    transferId: createdTransfer._id.toString(),
    code: createdTransfer.code,
    status: createdTransfer.status,
    sourceBank: input.sourceBankId,
    destinationBank: input.destinationBankId,
  };
  emitToBank(input.sourceBankId, 'transfer:updated', eventPayload);
  emitToBank(input.destinationBankId, 'transfer:updated', eventPayload);
  emitToBank(input.sourceBankId, 'inventory:updated', { bankId: input.sourceBankId });
  emitToAdmin('transfer:updated', eventPayload);

  return createdTransfer;
}

export async function initiateRequestTransfer(input: {
  sourceBankId: string;
  destinationBankId: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  requestId: string;
  actor: ActorMeta;
  session?: ClientSession;
}): Promise<{ transfer: ITransfer; rollback: () => Promise<void> }> {
  const [srcBank, dstBank, settings] = await Promise.all([
    Bank.findById(input.sourceBankId).lean(),
    Bank.findById(input.destinationBankId).lean(),
    getOrCreateSettings(),
  ]);

  if (!srcBank || !dstBank) {
    throw new AppError(404, 'BANK_NOT_FOUND', 'Source or destination bank not found');
  }

  const straightKm = haversineKm(srcBank.lat, srcBank.lng, dstBank.lat, dstBank.lng);
  const distanceKm = Number((straightKm * settings.roadFactor).toFixed(2));
  const etaMinutes = Math.round((distanceKm / settings.avgSpeedKmph) * 60);

  const { allocations, rollback } = await reserveUnitsFEFO({
    sourceBankId: input.sourceBankId,
    bloodGroup: input.bloodGroup,
    component: input.component,
    unitsNeeded: input.units,
    session: input.session,
  });

  const payload = {
    code: generateTransferCode(),
    sourceBank: new mongoose.Types.ObjectId(input.sourceBankId),
    destinationBank: new mongoose.Types.ObjectId(input.destinationBankId),
    bloodGroup: input.bloodGroup,
    component: input.component,
    units: input.units,
    allocations,
    origin: 'request' as const,
    requestRef: new mongoose.Types.ObjectId(input.requestId),
    idempotencyKey: `req:${input.requestId}`,
    distanceKm,
    etaMinutes,
    status: 'accepted' as const, // Requesting bank already requested this blood; responder accepted it
    initiatedAt: new Date(),
    acceptedAt: new Date(),
    createdBy: new mongoose.Types.ObjectId(input.actor.userId),
  };

  let transferDoc: ITransfer;
  if (input.session) {
    const arr = await Transfer.create([payload], { session: input.session });
    transferDoc = arr[0];
  } else {
    transferDoc = await Transfer.create(payload);
  }

  return { transfer: transferDoc, rollback };
}

export async function acceptTransfer(
  transferId: string,
  destinationBankId: string,
  actor: ActorMeta,
): Promise<ITransfer> {
  const updated = await Transfer.findOneAndUpdate(
    {
      _id: transferId,
      destinationBank: destinationBankId,
      status: 'initiated',
    },
    {
      $set: { status: 'accepted', acceptedAt: new Date() },
    },
    { new: true },
  );

  if (!updated) {
    const existing = await Transfer.findById(transferId);
    if (!existing) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
    if (existing.destinationBank.toString() !== destinationBankId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the destination bank can accept this offer');
    }
    throw new AppError(409, 'INVALID_STATE', `Transfer is already ${existing.status}`);
  }

  await recordAudit({
    actor: actor.userId,
    actorName: actor.userName,
    actorRole: actor.userRole,
    actorBank: destinationBankId,
    action: 'transfer.accepted',
    entity: 'Transfer',
    entityId: updated._id.toString(),
    meta: { code: updated.code },
  });

  const payload = {
    transferId: updated._id.toString(),
    code: updated.code,
    status: updated.status,
    sourceBank: updated.sourceBank.toString(),
    destinationBank: updated.destinationBank.toString(),
  };
  emitToBank(updated.sourceBank.toString(), 'transfer:updated', payload);
  emitToBank(updated.destinationBank.toString(), 'transfer:updated', payload);
  emitToAdmin('transfer:updated', payload);

  return updated;
}

export async function declineTransfer(
  transferId: string,
  destinationBankId: string,
  reason: string,
  actor: ActorMeta,
): Promise<ITransfer> {
  const updated = await withDbTransaction(async (session) => {
    const doc = await Transfer.findOneAndUpdate(
      {
        _id: transferId,
        destinationBank: destinationBankId,
        status: 'initiated',
      },
      {
        $set: {
          status: 'declined',
          declinedAt: new Date(),
          declineReason: reason,
        },
      },
      { new: true, session },
    );

    if (!doc) {
      const existing = await Transfer.findById(transferId);
      if (!existing) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
      if (existing.destinationBank.toString() !== destinationBankId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the destination bank can decline this offer');
      }
      throw new AppError(409, 'INVALID_STATE', `Transfer is already ${existing.status}`);
    }

    await releaseAllocations(doc.allocations, session);

    await recordAudit({
      actor: actor.userId,
      actorName: actor.userName,
      actorRole: actor.userRole,
      actorBank: destinationBankId,
      action: 'transfer.declined',
      entity: 'Transfer',
      entityId: doc._id.toString(),
      meta: { code: doc.code, reason },
      session,
    });

    return doc;
  });

  const payload = {
    transferId: updated._id.toString(),
    code: updated.code,
    status: updated.status,
    sourceBank: updated.sourceBank.toString(),
    destinationBank: updated.destinationBank.toString(),
  };
  emitToBank(updated.sourceBank.toString(), 'transfer:updated', payload);
  emitToBank(updated.destinationBank.toString(), 'transfer:updated', payload);
  emitToBank(updated.sourceBank.toString(), 'inventory:updated', {
    bankId: updated.sourceBank.toString(),
  });
  emitToAdmin('transfer:updated', payload);

  return updated;
}

export async function dispatchTransfer(
  transferId: string,
  sourceBankId: string,
  actor: ActorMeta,
): Promise<ITransfer> {
  const updated = await Transfer.findOneAndUpdate(
    {
      _id: transferId,
      sourceBank: sourceBankId,
      status: 'accepted',
    },
    {
      $set: { status: 'in_transit', inTransitAt: new Date() },
    },
    { new: true },
  );

  if (!updated) {
    const existing = await Transfer.findById(transferId);
    if (!existing) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
    if (existing.sourceBank.toString() !== sourceBankId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the source bank can dispatch this transfer');
    }
    throw new AppError(
      409,
      'INVALID_STATE',
      `Transfer must be accepted before dispatch (current: ${existing.status})`,
    );
  }

  await recordAudit({
    actor: actor.userId,
    actorName: actor.userName,
    actorRole: actor.userRole,
    actorBank: sourceBankId,
    action: 'transfer.dispatched',
    entity: 'Transfer',
    entityId: updated._id.toString(),
    meta: { code: updated.code },
  });

  const payload = {
    transferId: updated._id.toString(),
    code: updated.code,
    status: updated.status,
    sourceBank: updated.sourceBank.toString(),
    destinationBank: updated.destinationBank.toString(),
  };
  emitToBank(updated.sourceBank.toString(), 'transfer:updated', payload);
  emitToBank(updated.destinationBank.toString(), 'transfer:updated', payload);
  emitToAdmin('transfer:updated', payload);

  return updated;
}

export async function receiveTransfer(
  transferId: string,
  destinationBankId: string,
  actor: ActorMeta,
): Promise<ITransfer> {
  const completed = await withDbTransaction(async (session) => {
    const doc = await Transfer.findOneAndUpdate(
      {
        _id: transferId,
        destinationBank: destinationBankId,
        status: 'in_transit',
      },
      {
        $set: { status: 'completed', completedAt: new Date() },
      },
      { new: true, session },
    );

    if (!doc) {
      const existing = await Transfer.findById(transferId);
      if (!existing) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
      if (existing.destinationBank.toString() !== destinationBankId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the destination bank can confirm receipt');
      }
      throw new AppError(
        409,
        'INVALID_STATE',
        `Transfer must be in_transit to mark received (current: ${existing.status})`,
      );
    }

    // Deduct permanently from source batches and create destination batches preserving original expiryDate
    for (let i = 0; i < doc.allocations.length; i++) {
      const alloc = doc.allocations[i];
      const deducted = await InventoryBatch.findOneAndUpdate(
        {
          _id: alloc.batch,
          bank: doc.sourceBank,
          units: { $gte: alloc.units },
          reservedUnits: { $gte: alloc.units },
        },
        {
          $inc: { units: -alloc.units, reservedUnits: -alloc.units },
        },
        { new: true, session },
      );

      if (!deducted) {
        throw new AppError(
          409,
          'ALLOCATION_MISMATCH',
          'Source batch reservation could not be finalized',
        );
      }

      const destBatchCode = `${doc.code}-${alloc.batchCode}-${i + 1}`;
      const newBatchPayload = {
        bank: doc.destinationBank,
        batchCode: destBatchCode,
        bloodGroup: doc.bloodGroup,
        component: doc.component,
        units: alloc.units,
        reservedUnits: 0,
        collectedAt: deducted.collectedAt,
        expiryDate: alloc.originalExpiryDate, // Blood keeps its ORIGINAL expiry date
        origin: 'received_transfer' as const,
        createdBy: new mongoose.Types.ObjectId(actor.userId),
      };

      if (session) {
        await InventoryBatch.create([newBatchPayload], { session });
      } else {
        await InventoryBatch.create(newBatchPayload);
      }
    }

    await recordAudit({
      actor: actor.userId,
      actorName: actor.userName,
      actorRole: actor.userRole,
      actorBank: destinationBankId,
      action: 'transfer.completed',
      entity: 'Transfer',
      entityId: doc._id.toString(),
      meta: {
        code: doc.code,
        units: doc.units,
        bloodGroup: doc.bloodGroup,
        component: doc.component,
      },
      session,
    });

    return doc;
  });

  const payload = {
    transferId: completed._id.toString(),
    code: completed.code,
    status: completed.status,
    sourceBank: completed.sourceBank.toString(),
    destinationBank: completed.destinationBank.toString(),
  };
  emitToBank(completed.sourceBank.toString(), 'transfer:updated', payload);
  emitToBank(completed.destinationBank.toString(), 'transfer:updated', payload);
  emitToBank(completed.sourceBank.toString(), 'inventory:updated', {
    bankId: completed.sourceBank.toString(),
  });
  emitToBank(completed.destinationBank.toString(), 'inventory:updated', {
    bankId: completed.destinationBank.toString(),
  });
  emitToAdmin('transfer:updated', payload);

  return completed;
}

export async function cancelTransfer(
  transferId: string,
  sourceBankId: string,
  reason: string,
  actor: ActorMeta,
): Promise<ITransfer> {
  const cancelled = await withDbTransaction(async (session) => {
    const doc = await Transfer.findOneAndUpdate(
      {
        _id: transferId,
        sourceBank: sourceBankId,
        status: { $in: ['initiated', 'accepted'] },
      },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: reason,
        },
      },
      { new: true, session },
    );

    if (!doc) {
      const existing = await Transfer.findById(transferId);
      if (!existing) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
      if (existing.sourceBank.toString() !== sourceBankId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the source bank can cancel this transfer');
      }
      throw new AppError(
        409,
        'INVALID_STATE',
        `Cannot cancel transfer after dispatch (current: ${existing.status})`,
      );
    }

    await releaseAllocations(doc.allocations, session);

    await recordAudit({
      actor: actor.userId,
      actorName: actor.userName,
      actorRole: actor.userRole,
      actorBank: sourceBankId,
      action: 'transfer.cancelled',
      entity: 'Transfer',
      entityId: doc._id.toString(),
      meta: { code: doc.code, reason },
      session,
    });

    return doc;
  });

  const payload = {
    transferId: cancelled._id.toString(),
    code: cancelled.code,
    status: cancelled.status,
    sourceBank: cancelled.sourceBank.toString(),
    destinationBank: cancelled.destinationBank.toString(),
  };
  emitToBank(cancelled.sourceBank.toString(), 'transfer:updated', payload);
  emitToBank(cancelled.destinationBank.toString(), 'transfer:updated', payload);
  emitToBank(cancelled.sourceBank.toString(), 'inventory:updated', {
    bankId: cancelled.sourceBank.toString(),
  });
  emitToAdmin('transfer:updated', payload);

  return cancelled;
}
