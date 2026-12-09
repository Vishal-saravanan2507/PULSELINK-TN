import mongoose, { Schema, type Document, type Types } from 'mongoose';
import {
  BATCH_ORIGINS,
  BLOOD_GROUPS,
  COMPONENTS,
  type BatchOrigin,
  type BloodComponent,
  type BloodGroup,
} from '../config/constants.ts';

export interface IInventoryBatch extends Document {
  bank: Types.ObjectId;
  batchCode: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  reservedUnits: number;
  collectedAt: Date;
  expiryDate: Date;
  origin: BatchOrigin;
  discardedUnits: number;
  discardReason?: string;
  discardedAt?: Date | null;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const inventoryBatchSchema = new Schema<IInventoryBatch>(
  {
    bank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
    batchCode: { type: String, required: true, trim: true },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    component: { type: String, enum: COMPONENTS, required: true },
    units: { type: Number, required: true, min: 0 },
    reservedUnits: { type: Number, default: 0, min: 0 },
    collectedAt: { type: Date, required: true },
    expiryDate: { type: Date, required: true },
    origin: { type: String, enum: BATCH_ORIGINS, default: 'collected' },
    discardedUnits: { type: Number, default: 0, min: 0 },
    discardReason: { type: String, trim: true },
    discardedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

inventoryBatchSchema.index({ bank: 1, expiryDate: 1 });
inventoryBatchSchema.index({ bloodGroup: 1, component: 1 });
inventoryBatchSchema.index({ bank: 1, batchCode: 1 }, { unique: true });

export const InventoryBatch = mongoose.model<IInventoryBatch>('InventoryBatch', inventoryBatchSchema);
