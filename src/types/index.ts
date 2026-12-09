export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'O+' | 'O-' | 'AB+' | 'AB-';
export type BloodComponent = 'Whole Blood' | 'Red Blood Cells' | 'Platelets' | 'Plasma';
export type BankType = 'Government' | 'Red Cross' | 'Private';
export type UserRole = 'admin' | 'bank';
export type TransferStatus =
  | 'initiated'
  | 'accepted'
  | 'in_transit'
  | 'completed'
  | 'declined'
  | 'cancelled';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  bankId: string | null;
  bankName: string | null;
}

export interface BankSummary {
  _id: string;
  name: string;
  type: BankType;
  city: string;
  district: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  isActive: boolean;
  distanceKm?: number;
}

export interface InventoryBatchItem {
  _id: string;
  bank: string | { _id: string; name: string; city: string; district: string; type: BankType };
  batchCode: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  reservedUnits: number;
  availableUnits: number;
  collectedAt: string;
  expiryDate: string;
  hoursLeft: number;
  origin: 'collected' | 'received_transfer';
  discardedUnits: number;
  discardReason?: string;
  discardedAt?: string | null;
  status: 'healthy' | 'expiring' | 'expired' | 'discarded';
}

export interface CriterionBreakdown {
  raw: number;
  normalized: number;
  weight: number;
  contribution: number;
}

export interface RecommendationItem {
  recommendationKey: string;
  batchId: string;
  batchCode: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  availableUnits: number;
  expiryDate: string;
  hoursLeft: number;
  sourceUsableUnits: number;
  sourceParUnits: number;
  sourceBelowPar: boolean;
  destinationBank: {
    _id: string;
    name: string;
    type: string;
    city: string;
    district: string;
    phone: string;
  };
  recipientBloodGroup: BloodGroup;
  unitsToMove: number;
  deficitUnits: number;
  destinationUsableUnits: number;
  destinationParUnits: number;
  distanceKm: number;
  etaMinutes: number;
  totalScore: number;
  priority: 'Critical' | 'High' | 'Normal';
  compatibilityType: 'exact' | 'substitute';
  isUniversalDonorSubstitute: boolean;
  compatibilityNote: string;
  hasActiveTransfer: boolean;
  criteria: {
    expiry: CriterionBreakdown;
    deficit: CriterionBreakdown;
    compatibility: CriterionBreakdown;
    distance: CriterionBreakdown;
    quantity: CriterionBreakdown;
  };
}

export interface IncomingRecommendationItem {
  recommendationKey: string;
  batchId: string;
  batchCode: string;
  bloodGroup: BloodGroup;
  component: BloodComponent;
  availableUnits: number;
  expiryDate: string;
  hoursLeft: number;
  sourceBank: {
    _id: string;
    name: string;
    type: string;
    city: string;
    district: string;
    phone: string;
  };
  recipientBloodGroup: BloodGroup;
  unitsToMove: number;
  deficitUnits: number;
  destinationUsableUnits: number;
  destinationParUnits: number;
  distanceKm: number;
  etaMinutes: number;
  totalScore: number;
  priority: 'Critical' | 'High' | 'Normal';
  compatibilityType: 'exact' | 'substitute';
  isUniversalDonorSubstitute: boolean;
  compatibilityNote: string;
  hasActiveTransfer: boolean;
  hasOpenRequest: boolean;
  criteria: {
    expiry: CriterionBreakdown;
    deficit: CriterionBreakdown;
    compatibility: CriterionBreakdown;
    distance: CriterionBreakdown;
    quantity: CriterionBreakdown;
  };
}

export interface BloodRequestItem {
  _id: string;
  requesterBank: {
    _id: string;
    name: string;
    city: string;
    district: string;
    type: BankType;
    phone?: string;
  };
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  urgency: 'routine' | 'urgent' | 'emergency';
  neededBy: string;
  targetScope: 'all_nearby' | 'specific';
  targetBanks: Array<{ _id: string; name: string; city: string }>;
  status: 'open' | 'fulfilled' | 'cancelled' | 'expired';
  fulfilledBy?: { _id: string; name: string; city: string } | null;
  distanceKm?: number;
  myResponse?: { decision: 'accept' | 'decline'; reason?: string; at: string } | null;
  responses: Array<{
    bank: { _id: string; name: string; city: string } | string;
    decision: 'accept' | 'decline';
    reason?: string;
    at: string;
  }>;
  createdAt: string;
}

export interface TransferItem {
  _id: string;
  code: string;
  sourceBank: { _id: string; name: string; city: string; district: string; type: BankType; phone?: string };
  destinationBank: { _id: string; name: string; city: string; district: string; type: BankType; phone?: string };
  bloodGroup: BloodGroup;
  component: BloodComponent;
  units: number;
  allocations: Array<{
    batch: string;
    batchCode: string;
    units: number;
    originalExpiryDate: string;
  }>;
  origin: 'recommendation' | 'request';
  distanceKm: number;
  etaMinutes: number;
  status: TransferStatus;
  scoreSnapshot?: {
    totalScore: number;
    priority: 'Critical' | 'High' | 'Normal';
    compatibilityType: 'exact' | 'substitute';
    isUniversalDonorSubstitute: boolean;
    recipientBloodGroup: BloodGroup;
    criteria: {
      expiry: CriterionBreakdown;
      deficit: CriterionBreakdown;
      compatibility: CriterionBreakdown;
      distance: CriterionBreakdown;
      quantity: CriterionBreakdown;
    };
  } | null;
  initiatedAt: string;
  acceptedAt?: string | null;
  declinedAt?: string | null;
  declineReason?: string;
  inTransitAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string;
  createdAt: string;
}

export interface EngineSettings {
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
}

export interface AuditLogItem {
  _id: string;
  actorName: string;
  actorRole: 'admin' | 'bank' | 'system';
  action: string;
  entity: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}
