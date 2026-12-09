import mongoose, { Schema, type Document, type Types } from 'mongoose';
import {
  BLOOD_GROUPS,
  COMPONENTS,
  TRANSFER_STATUSES,
  type BloodComponent,
  type BloodGroup,
  type TransferStatus,
} from '../config/constants.ts';

export interface ITransferAllocation {
  batch: Types.ObjectId;
  batchCode: string;
  units: number;
  originalExpiryDate: Date;
}

export interface IScoreCriterionDetail {
  raw: number;
  normalized: number;
  weight: number;
  contribution: number;
}

export interface IScoreSnapshot {
  totalScore: number;
  priority: 'Critical' | 'High' | 'Normal';
  compatibilityType: 'exact' | 'substitute';
  isUniversalDonorSubstitute: boolean;
  recipientBloodGroup: BloodGroup;
  criteria: {
    expiry: IScoreCriterionDetail;
    deficit: IScoreCriterionDetail;
    compatibility: IScoreCriterionDetail;
    distance: IScoreCriterionDetail;
    quantity: IScoreCriterionDetail;
  };
}

export interface ITransfer extends Document {
  code: string;
  sourceBank: Types.ObjectId;
  destinationBank: Types.ObjectId;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  allocations: ITransferAllocation[];
  origin: 'recommendation' | 'request';
  requestRef?: Types.ObjectId | null;
  idempotencyKey?: string;
  scoreSnapshot?: IScoreSnapshot | null;
  distanceKm: number;
  etaMinutes: number;
  status: TransferStatus;
  initiatedAt: Date;
  acceptedAt?: Date | null;
  declinedAt?: Date | null;
  declineReason?: string;
  inTransitAt?: Date | null;
  completedAt?: Date | null;
  cancelledAt?: Date | null;
  cancelReason?: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const scoreCriterionSchema = new Schema(
  {
    raw: { type: Number, required: true },
    normalized: { type: Number, required: true },
    weight: { type: Number, required: true },
    contribution: { type: Number, required: true },
  },
  { _id: false },
);

const transferSchema = new Schema<ITransfer>(
  {
    code: { type: String, required: true, unique: true },
    sourceBank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
    destinationBank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    component: { type: String, enum: COMPONENTS, required: true },
    units: { type: Number, required: true, min: 1 },
    allocations: [
      {
        batch: { type: Schema.Types.ObjectId, ref: 'InventoryBatch', required: true },
        batchCode: { type: String, required: true },
        units: { type: Number, required: true, min: 1 },
        originalExpiryDate: { type: Date, required: true },
      },
    ],
    origin: { type: String, enum: ['recommendation', 'request'], required: true },
    requestRef: { type: Schema.Types.ObjectId, ref: 'BloodRequest', default: null },
    idempotencyKey: { type: String, sparse: true, unique: true },
    scoreSnapshot: {
      type: {
        totalScore: Number,
        priority: { type: String, enum: ['Critical', 'High', 'Normal'] },
        compatibilityType: { type: String, enum: ['exact', 'substitute'] },
        isUniversalDonorSubstitute: Boolean,
        recipientBloodGroup: { type: String, enum: BLOOD_GROUPS },
        criteria: {
          expiry: scoreCriterionSchema,
          deficit: scoreCriterionSchema,
          compatibility: scoreCriterionSchema,
          distance: scoreCriterionSchema,
          quantity: scoreCriterionSchema,
        },
      },
      default: null,
    },
    distanceKm: { type: Number, required: true, min: 0 },
    etaMinutes: { type: Number, required: true, min: 0 },
    status: { type: String, enum: TRANSFER_STATUSES, default: 'initiated' },
    initiatedAt: { type: Date, default: Date.now },
    acceptedAt: { type: Date, default: null },
    declinedAt: { type: Date, default: null },
    declineReason: { type: String, trim: true },
    inTransitAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

transferSchema.index({ sourceBank: 1, status: 1 });
transferSchema.index({ destinationBank: 1, status: 1 });
transferSchema.index({ createdAt: -1 });

export const Transfer = mongoose.model<ITransfer>('Transfer', transferSchema);
