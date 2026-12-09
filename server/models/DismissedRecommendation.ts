import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IDismissedRecommendation extends Document {
  bank: Types.ObjectId;
  recommendationKey: string;
  expiresAt: Date;
  createdAt: Date;
}

const dismissedRecommendationSchema = new Schema<IDismissedRecommendation>(
  {
    bank: { type: Schema.Types.ObjectId, ref: 'Bank', required: true },
    recommendationKey: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

dismissedRecommendationSchema.index({ bank: 1, recommendationKey: 1 }, { unique: true });
dismissedRecommendationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const DismissedRecommendation = mongoose.model<IDismissedRecommendation>(
  'DismissedRecommendation',
  dismissedRecommendationSchema,
);
