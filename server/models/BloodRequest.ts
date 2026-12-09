import mongoose, { Schema, type Document, type Types } from 'mongoose';
import {
  BLOOD_GROUPS,
  COMPONENTS,
  REQUEST_STATUSES,
  REQUEST_URGENCIES,
  type BloodComponent,
  type BloodGroup,
  type RequestStatus,
  type RequestUrgency,
} from '../config/constants.ts';

export interface IRequestResponse {
  bank: Types.ObjectId;
  decision: 'accept' | 'decline';
  reason?: string;
  at: Date;
}

export interface IBloodRequest extends Document {
  requesterBank: Types.ObjectId;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  urgency: RequestUrgency;
  neededBy: Date;
  targetScope: 'all_nearby' | 'specific';
  targetBanks: Types.ObjectId[];
  status: RequestStatus;
  fulfilledBy?: Types.ObjectId | null;
  transferRef?: Types.ObjectId | null;
  responses: IRequestResponse[];
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const bloodRequestSchema = new Schema<IBloodRequest>(
  {
    requesterBank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    component: { type: String, enum: COMPONENTS, required: true },
    units: { type: Number, required: true, min: 1 },
    urgency: { type: String, enum: REQUEST_URGENCIES, default: 'urgent' },
    neededBy: { type: Date, required: true },
    targetScope: { type: String, enum: ['all_nearby', 'specific'], default: 'all_nearby' },
    targetBanks: [{ type: Schema.Types.ObjectId, ref: 'Bank' }],
    status: { type: String, enum: REQUEST_STATUSES, default: 'open' },
    fulfilledBy: { type: Schema.Types.ObjectId, ref: 'Bank', default: null },
    transferRef: { type: Schema.Types.ObjectId, ref: 'Transfer', default: null },
    responses: [
      {
        bank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
        decision: { type: String, enum: ['accept', 'decline'], required: true },
        reason: { type: String, trim: true },
        at: { type: Date, default: Date.now },
      },
    ],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

bloodRequestSchema.index({ requesterBank: 1, status: 1 });
bloodRequestSchema.index({ targetBanks: 1, status: 1 });

export const BloodRequest = mongoose.model<IBloodRequest>('BloodRequest', bloodRequestSchema);
