import mongoose, { Schema, type Document, type Types } from 'mongoose';
import {
  BLOOD_GROUPS,
  COMPONENTS,
  type BloodComponent,
  type BloodGroup,
} from '../config/constants.ts';

export interface IParLevel extends Document {
  bank: Types.ObjectId;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  parUnits: number;
  createdAt: Date;
  updatedAt: Date;
}

const parLevelSchema = new Schema<IParLevel>(
  {
    bank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    component: { type: String, enum: COMPONENTS, required: true },
    parUnits: { type: Number, required: true, min: 1 },
  },
  { timestamps: true },
);

parLevelSchema.index({ bank: 1, bloodGroup: 1, component: 1 }, { unique: true });

export const ParLevel = mongoose.model<IParLevel>('ParLevel', parLevelSchema);
