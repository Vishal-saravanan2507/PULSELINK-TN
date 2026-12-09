export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const COMPONENTS = [
  'Whole Blood',
  'Red Blood Cells',
  'Platelets',
  'Plasma',
] as const;
export type BloodComponent = (typeof COMPONENTS)[number];

export const BANK_TYPES = ['Government', 'Red Cross', 'Private'] as const;
export type BankType = (typeof BANK_TYPES)[number];

export const USER_ROLES = ['admin', 'bank'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const BATCH_ORIGINS = ['collected', 'received_transfer'] as const;
export type BatchOrigin = (typeof BATCH_ORIGINS)[number];

export const REQUEST_URGENCIES = ['routine', 'urgent', 'emergency'] as const;
export type RequestUrgency = (typeof REQUEST_URGENCIES)[number];

export const REQUEST_STATUSES = ['open', 'fulfilled', 'cancelled', 'expired'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const TRANSFER_STATUSES = [
  'initiated',
  'accepted',
  'in_transit',
  'completed',
  'declined',
  'cancelled',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const DEFAULT_EXPIRY_WINDOWS_HOURS: Record<BloodComponent, number> = {
  Platelets: 48,
  'Whole Blood': 120, // 5 days
  'Red Blood Cells': 168, // 7 days
  Plasma: 720, // 30 days
};

export const DEFAULT_PAR_LEVELS: Record<BloodComponent, Record<BloodGroup, number>> = {
  'Red Blood Cells': {
    'O+': 28,
    'B+': 24,
    'A+': 18,
    'AB+': 8,
    'O-': 6,
    'B-': 4,
    'A-': 4,
    'AB-': 3,
  },
  'Whole Blood': {
    'O+': 14,
    'B+': 12,
    'A+': 10,
    'AB+': 4,
    'O-': 4,
    'B-': 3,
    'A-': 3,
    'AB-': 2,
  },
  Platelets: {
    'O+': 12,
    'B+': 10,
    'A+': 8,
    'AB+': 4,
    'O-': 3,
    'B-': 2,
    'A-': 2,
    'AB-': 2,
  },
  Plasma: {
    'O+': 16,
    'B+': 14,
    'A+': 12,
    'AB+': 6,
    'O-': 4,
    'B-': 3,
    'A-': 3,
    'AB-': 2,
  },
};

export const DEFAULT_WEIGHTS = {
  expiry: 0.35,
  deficit: 0.3,
  compatibility: 0.15,
  distance: 0.15,
  quantity: 0.05,
};
