import mongoose, { Schema, type Document } from 'mongoose';
import { DEFAULT_EXPIRY_WINDOWS_HOURS, DEFAULT_WEIGHTS } from '../config/constants.ts';

export interface ISettings extends Document {
  key: 'global';
  weights: {
    expiry: number;
    deficit: number;
    compatibility: number;
    distance: number;
    quantity: number;
  };
  expiryWindowsHours: {
    Platelets: number;
    'Whole Blood': number;
    'Red Blood Cells': number;
    Plasma: number;
  };
  maxRadiusKm: number;
  avgSpeedKmph: number;
  roadFactor: number;
  safetyBufferHours: number;
  updatedAt: Date;
}

const settingsSchema = new Schema<ISettings>(
  {
    key: { type: String, default: 'global', unique: true },
    weights: {
      expiry: { type: Number, default: DEFAULT_WEIGHTS.expiry, min: 0, max: 1 },
      deficit: { type: Number, default: DEFAULT_WEIGHTS.deficit, min: 0, max: 1 },
      compatibility: { type: Number, default: DEFAULT_WEIGHTS.compatibility, min: 0, max: 1 },
      distance: { type: Number, default: DEFAULT_WEIGHTS.distance, min: 0, max: 1 },
      quantity: { type: Number, default: DEFAULT_WEIGHTS.quantity, min: 0, max: 1 },
    },
    expiryWindowsHours: {
      Platelets: { type: Number, default: DEFAULT_EXPIRY_WINDOWS_HOURS.Platelets, min: 1 },
      'Whole Blood': { type: Number, default: DEFAULT_EXPIRY_WINDOWS_HOURS['Whole Blood'], min: 1 },
      'Red Blood Cells': {
        type: Number,
        default: DEFAULT_EXPIRY_WINDOWS_HOURS['Red Blood Cells'],
        min: 1,
      },
      Plasma: { type: Number, default: DEFAULT_EXPIRY_WINDOWS_HOURS.Plasma, min: 1 },
    },
    maxRadiusKm: { type: Number, default: 250, min: 10, max: 1000 },
    avgSpeedKmph: { type: Number, default: 45, min: 10, max: 120 },
    roadFactor: { type: Number, default: 1.25, min: 1, max: 2.5 },
    safetyBufferHours: { type: Number, default: 4, min: 0, max: 48 },
  },
  { timestamps: true },
);

export const Settings = mongoose.model<ISettings>('Settings', settingsSchema);

export async function getOrCreateSettings(): Promise<ISettings> {
  let doc = await Settings.findOne({ key: 'global' });
  if (!doc) {
    doc = await Settings.create({ key: 'global' });
  }
  return doc;
}
