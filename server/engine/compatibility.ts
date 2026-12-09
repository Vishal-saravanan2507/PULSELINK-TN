import type { BloodComponent, BloodGroup } from '../config/constants.ts';

export interface CompatibilityResult {
  compatible: boolean;
  score: number; // 1.0 exact, 0.6 valid substitute, 0 incompatible
  type: 'exact' | 'substitute' | 'incompatible';
  isUniversalDonorSubstitute: boolean;
  note: string;
}

function splitGroup(group: BloodGroup): { abo: 'A' | 'B' | 'AB' | 'O'; rh: '+' | '-' } {
  const rh = group.endsWith('+') ? '+' : '-';
  const abo = group.slice(0, -1) as 'A' | 'B' | 'AB' | 'O';
  return { abo, rh };
}

function isRbcAboCompatible(donorAbo: string, recipientAbo: string): boolean {
  if (donorAbo === 'O') return true;
  if (donorAbo === 'A') return recipientAbo === 'A' || recipientAbo === 'AB';
  if (donorAbo === 'B') return recipientAbo === 'B' || recipientAbo === 'AB';
  if (donorAbo === 'AB') return recipientAbo === 'AB';
  return false;
}

function isPlasmaAboCompatible(donorAbo: string, recipientAbo: string): boolean {
  // Reverse ABO rules: AB plasma has neither anti-A nor anti-B (universal plasma donor)
  if (donorAbo === 'AB') return true;
  if (donorAbo === 'A') return recipientAbo === 'A' || recipientAbo === 'O';
  if (donorAbo === 'B') return recipientAbo === 'B' || recipientAbo === 'O';
  if (donorAbo === 'O') return recipientAbo === 'O';
  return false;
}

export function getCompatibility(
  donor: BloodGroup,
  recipient: BloodGroup,
  component: BloodComponent,
): CompatibilityResult {
  if (donor === recipient) {
    return {
      compatible: true,
      score: 1.0,
      type: 'exact',
      isUniversalDonorSubstitute: false,
      note: 'Exact ABO/Rh match',
    };
  }

  const d = splitGroup(donor);
  const r = splitGroup(recipient);

  if (component === 'Whole Blood') {
    return {
      compatible: false,
      score: 0,
      type: 'incompatible',
      isUniversalDonorSubstitute: false,
      note: 'Whole Blood requires an exact ABO/Rh match',
    };
  }

  if (component === 'Red Blood Cells') {
    const rhOk = d.rh === '-' || d.rh === r.rh;
    const aboOk = isRbcAboCompatible(d.abo, r.abo);
    if (rhOk && aboOk) {
      const isUniv = donor === 'O-';
      return {
        compatible: true,
        score: 0.6,
        type: 'substitute',
        isUniversalDonorSubstitute: isUniv,
        note: isUniv
          ? 'Universal RBC donor (O-) used as substitute — reserve carefully'
          : `Compatible RBC substitute (${donor} -> ${recipient})`,
      };
    }
    return {
      compatible: false,
      score: 0,
      type: 'incompatible',
      isUniversalDonorSubstitute: false,
      note: `Incompatible RBC transfer (${donor} -> ${recipient})`,
    };
  }

  if (component === 'Plasma') {
    const aboOk = isPlasmaAboCompatible(d.abo, r.abo);
    if (aboOk) {
      const isUniv = d.abo === 'AB';
      return {
        compatible: true,
        score: 0.6,
        type: 'substitute',
        isUniversalDonorSubstitute: isUniv,
        note: isUniv
          ? `Universal plasma donor (${donor}) used as substitute`
          : `Compatible Plasma reverse-ABO substitute (${donor} -> ${recipient})`,
      };
    }
    return {
      compatible: false,
      score: 0,
      type: 'incompatible',
      isUniversalDonorSubstitute: false,
      note: `Incompatible Plasma transfer (${donor} -> ${recipient})`,
    };
  }

  // Platelets: prefer same ABO; limited substitution (same ABO across Rh- -> Rh+, or AB universal plasma-free anti-A/B)
  const plateletRhOk = d.rh === '-' || d.rh === r.rh;
  const plateletAboOk = d.abo === r.abo || d.abo === 'AB';
  if (plateletRhOk && plateletAboOk) {
    const isUniv = donor === 'AB-';
    return {
      compatible: true,
      score: 0.6,
      type: 'substitute',
      isUniversalDonorSubstitute: isUniv,
      note: `Limited Platelet substitution (${donor} -> ${recipient})`,
    };
  }

  return {
    compatible: false,
    score: 0,
    type: 'incompatible',
    isUniversalDonorSubstitute: false,
    note: `Incompatible Platelet transfer (${donor} -> ${recipient})`,
  };
}
