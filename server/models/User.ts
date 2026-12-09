import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { USER_ROLES, type UserRole } from '../config/constants.ts';

export interface IUser extends Document {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  bank?: Types.ObjectId;
  isActive: boolean;
  failedAttempts: number;
  lockUntil: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: USER_ROLES, required: true },
    bank: {
      type: Schema.Types.ObjectId,
      ref: 'Bank',
      required: function (this: IUser) {
        return this.role === 'bank';
      },
    },
    isActive: { type: Boolean, default: true },
    failedAttempts: { type: Number, default: 0, min: 0 },
    lockUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Database-level enforcement: at most ONE admin account can ever exist.
userSchema.index(
  { role: 1 },
  {
    unique: true,
    partialFilterExpression: { role: 'admin' },
    name: 'unique_single_admin_role',
  },
);

userSchema.index({ bank: 1 });

export const User = mongoose.model<IUser>('User', userSchema);
