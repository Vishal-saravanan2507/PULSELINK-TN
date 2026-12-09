import mongoose, { Schema, type Document } from 'mongoose';
import { BANK_TYPES, type BankType } from '../config/constants.ts';

export interface IBank extends Document {
  name: string;
  type: BankType;
  city: string;
  district: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const bankSchema = new Schema<IBank>(
  {
    name: { type: String, required: true, trim: true, unique: true },
    type: { type: String, enum: BANK_TYPES, required: true },
    city: { type: String, required: true, trim: true },
    district: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

bankSchema.index({ isActive: 1, district: 1 });

export const Bank = mongoose.model<IBank>('Bank', bankSchema);
