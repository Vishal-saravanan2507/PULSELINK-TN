import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import {
  BLOOD_GROUPS,
  COMPONENTS,
  DEFAULT_PAR_LEVELS,
  type BloodComponent,
  type BloodGroup,
} from './config/constants.ts';
import { connectDB, disconnectDB } from './config/db.ts';
import { env } from './config/env.ts';
import { AuditLog } from './models/AuditLog.ts';
import { Bank, type IBank } from './models/Bank.ts';
import { BloodRequest } from './models/BloodRequest.ts';
import { InventoryBatch } from './models/InventoryBatch.ts';
import { ParLevel } from './models/ParLevel.ts';
import { getOrCreateSettings } from './models/Settings.ts';
import { Transfer } from './models/Transfer.ts';
import { User } from './models/User.ts';
import { TAMIL_NADU_BANKS } from './seedData.ts';

// Typical shelf lives: Platelets 5d, Whole Blood 35d, Red Blood Cells 42d, Plasma 365d
const SHELF_LIFE_HOURS: Record<BloodComponent, number> = {
  Platelets: 5 * 24,
  'Whole Blood': 35 * 24,
  'Red Blood Cells': 42 * 24,
  Plasma: 365 * 24,
};

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 3600 * 1000);
}

/**
 * Idempotent seed routine. Safe to call on server boot or via `npm run seed`.
 * - Enforces single admin rule: refuses to create a second admin if one already exists.
 * - Uses ADMIN_EMAIL / ADMIN_PASSWORD from env when configured.
 * - Uses BANK_DEMO_PASSWORD from env when configured to create per-bank login accounts.
 */
export async function runSeed(options: { cliMode?: boolean } = {}): Promise<void> {
  await getOrCreateSettings();

  // 1. Single Admin creation (strictly from env if provided; never create a second admin)
  const existingAdmins = await User.find({ role: 'admin' }).lean();
  if (existingAdmins.length > 1) {
    throw new Error('Integrity error: multiple admin accounts detected');
  }

  let systemActorId: mongoose.Types.ObjectId | null = existingAdmins[0]?._id ?? null;

  if (existingAdmins.length === 0) {
    if (env.adminEmail && env.adminPassword) {
      const passwordHash = await bcrypt.hash(env.adminPassword, 12);
      const adminUser = await User.create({
        name: 'State Blood Transfusion Administrator',
        email: env.adminEmail,
        passwordHash,
        role: 'admin',
        isActive: true,
      });
      systemActorId = adminUser._id;
      console.log(`[Seed] Created single admin account: ${adminUser.email}`);
    } else if (options.cliMode) {
      console.log(
        '[Seed] ADMIN_EMAIL / ADMIN_PASSWORD not set in .env — skipping admin creation (claim via /admin/login first-run setup or set env vars).',
      );
    }
  } else if (options.cliMode) {
    console.log(
      `[Seed] Admin account already exists (${existingAdmins[0].email}) — refusing to create a second admin.`,
    );
  }

  // 2. Seed all 14 Tamil Nadu blood banks idempotently
  const bankDocs: IBank[] = [];
  for (const def of TAMIL_NADU_BANKS) {
    let bank = await Bank.findOne({ name: def.name });
    if (!bank) {
      bank = await Bank.create({
        name: def.name,
        type: def.type,
        city: def.city,
        district: def.district,
        address: def.address,
        phone: def.phone,
        lat: def.lat,
        lng: def.lng,
        isActive: true,
      });
    }
    bankDocs.push(bank);
  }

  // 3. Create demo bank user logins when BANK_DEMO_PASSWORD is provided in env
  if (env.bankDemoPassword) {
    const bankHash = await bcrypt.hash(env.bankDemoPassword, 10);
    for (let i = 0; i < TAMIL_NADU_BANKS.length; i++) {
      const def = TAMIL_NADU_BANKS[i];
      const bank = bankDocs[i];
      const email = `${def.emailSlug}@pulselink.tn.gov.in`;
      const existingUser = await User.findOne({ bank: bank._id, role: 'bank' });
      if (!existingUser) {
        await User.create({
          name: `${def.city} Blood Bank Officer`,
          email,
          passwordHash: bankHash,
          role: 'bank',
          bank: bank._id,
          isActive: true,
        });
      }
    }
    console.log(`[Seed] Verified demo login accounts for ${bankDocs.length} Tamil Nadu banks.`);
  }

  // Fallback creator ObjectId for inventory batches if admin hasn't been claimed yet
  const creatorObjectId = systemActorId || new mongoose.Types.ObjectId();

  // 4. Seed ParLevels idempotently for all banks
  const parOps: Array<{
    updateOne: {
      filter: { bank: mongoose.Types.ObjectId; bloodGroup: BloodGroup; component: BloodComponent };
      update: { $setOnInsert: { parUnits: number } };
      upsert: true;
    };
  }> = [];

  for (const bank of bankDocs) {
    for (const component of COMPONENTS) {
      for (const bloodGroup of BLOOD_GROUPS) {
        parOps.push({
          updateOne: {
            filter: { bank: bank._id, bloodGroup, component },
            update: { $setOnInsert: { parUnits: DEFAULT_PAR_LEVELS[component][bloodGroup] } },
            upsert: true,
          },
        });
      }
    }
  }
  await ParLevel.bulkWrite(parOps);

  // 5. Seed realistic relative-to-now inventory only if inventory is empty (idempotent)
  const existingBatchCount = await InventoryBatch.countDocuments({});
  if (existingBatchCount === 0) {
    const batchesToInsert: Array<Record<string, unknown>> = [];

    // Indian blood-group distribution weights (O+ 36%, B+ 31%, A+ 22%, AB+ 7%, Rh- ~5%)
    const surplusMix: Array<{ group: BloodGroup; comp: BloodComponent; units: number; hoursLeft: number }> = [
      { group: 'O+', comp: 'Red Blood Cells', units: 16, hoursLeft: 36 }, // expiring soon
      { group: 'O+', comp: 'Red Blood Cells', units: 26, hoursLeft: 26 * 24 },
      { group: 'B+', comp: 'Red Blood Cells', units: 14, hoursLeft: 58 }, // expiring soon
      { group: 'B+', comp: 'Red Blood Cells', units: 22, hoursLeft: 21 * 24 },
      { group: 'A+', comp: 'Red Blood Cells', units: 11, hoursLeft: 84 }, // expiring soon
      { group: 'A+', comp: 'Red Blood Cells', units: 16, hoursLeft: 28 * 24 },
      { group: 'AB+', comp: 'Plasma', units: 9, hoursLeft: 18 * 24 }, // expiring plasma (universal donor)
      { group: 'O+', comp: 'Platelets', units: 8, hoursLeft: 19 }, // critical platelet expiry
      { group: 'B+', comp: 'Platelets', units: 7, hoursLeft: 32 }, // warning platelet expiry
      { group: 'A+', comp: 'Whole Blood', units: 10, hoursLeft: 44 }, // expiring whole blood
      { group: 'O-', comp: 'Red Blood Cells', units: 5, hoursLeft: 40 }, // scarce O- expiring
      { group: 'B-', comp: 'Red Blood Cells', units: 4, hoursLeft: 14 * 24 },
      { group: 'A-', comp: 'Plasma', units: 5, hoursLeft: 120 * 24 },
      { group: 'AB-', comp: 'Plasma', units: 3, hoursLeft: 200 * 24 },
    ];

    const deficitMix: Array<{ group: BloodGroup; comp: BloodComponent; units: number; hoursLeft: number }> = [
      // Deliberately low/missing O+, B+, Platelets, Whole Blood so nearby surplus hubs match strongly
      { group: 'O+', comp: 'Red Blood Cells', units: 4, hoursLeft: 18 * 24 },
      { group: 'B+', comp: 'Red Blood Cells', units: 5, hoursLeft: 22 * 24 },
      { group: 'A+', comp: 'Red Blood Cells', units: 3, hoursLeft: 16 * 24 },
      { group: 'O+', comp: 'Platelets', units: 2, hoursLeft: 62 },
      { group: 'B+', comp: 'Platelets', units: 1, hoursLeft: 70 },
      { group: 'AB+', comp: 'Plasma', units: 3, hoursLeft: 180 * 24 },
      { group: 'O-', comp: 'Red Blood Cells', units: 1, hoursLeft: 19 * 24 },
    ];

    const balancedMix: Array<{ group: BloodGroup; comp: BloodComponent; units: number; hoursLeft: number }> = [
      { group: 'O+', comp: 'Red Blood Cells', units: 22, hoursLeft: 24 * 24 },
      { group: 'B+', comp: 'Red Blood Cells', units: 18, hoursLeft: 20 * 24 },
      { group: 'A+', comp: 'Red Blood Cells', units: 14, hoursLeft: 18 * 24 },
      { group: 'O+', comp: 'Platelets', units: 6, hoursLeft: 26 },
      { group: 'B+', comp: 'Whole Blood', units: 8, hoursLeft: 64 },
      { group: 'AB+', comp: 'Plasma', units: 7, hoursLeft: 90 * 24 },
    ];

    for (let i = 0; i < TAMIL_NADU_BANKS.length; i++) {
      const def = TAMIL_NADU_BANKS[i];
      const bank = bankDocs[i];
      const template =
        def.profile === 'surplus_hub'
          ? surplusMix
          : def.profile === 'deficit_hub'
            ? deficitMix
            : balancedMix;

      template.forEach((item, idx) => {
        const shelfHours = SHELF_LIFE_HOURS[item.comp];
        const expiryDate = hoursFromNow(item.hoursLeft);
        const collectedAt = new Date(expiryDate.getTime() - shelfHours * 3600 * 1000);
        batchesToInsert.push({
          bank: bank._id,
          batchCode: `${def.code}-${item.group.replace('+', 'P').replace('-', 'N')}-${idx + 101}`,
          bloodGroup: item.group,
          component: item.comp,
          units: item.units,
          reservedUnits: 0,
          collectedAt,
          expiryDate,
          origin: 'collected',
          createdBy: creatorObjectId,
        });
      });

      // Add 1 historical expired batch on first 3 surplus hubs for analytics & expired filter verification
      if (i < 3) {
        const expiredDate = hoursFromNow(-14);
        batchesToInsert.push({
          bank: bank._id,
          batchCode: `${def.code}-EXP-901`,
          bloodGroup: 'B+',
          component: 'Platelets',
          units: 2,
          reservedUnits: 0,
          collectedAt: new Date(expiredDate.getTime() - 5 * 24 * 3600 * 1000),
          expiryDate: expiredDate,
          origin: 'collected',
          createdBy: creatorObjectId,
        });
      }
    }

    const insertedBatches = await InventoryBatch.insertMany(batchesToInsert);

    // 6. Seed historical completed transfers + open blood requests for analytics & demo richness
    const rgggh = bankDocs[0];
    const stanley = bankDocs[1];
    const ircs = bankDocs[2];
    const cmch = bankDocs[3];
    const psg = bankDocs[4];
    const tiruppur = bankDocs[5];
    const salem = bankDocs[8];
    const trichy = bankDocs[9];
    const thanjavur = bankDocs[10];
    const madurai = bankDocs[11];
    const tirunelveli = bankDocs[12];

    const sampleBatch = insertedBatches[0];

    await Transfer.insertMany([
      {
        code: 'TRF-DEMO-1001',
        sourceBank: rgggh._id,
        destinationBank: stanley._id,
        bloodGroup: 'O+',
        component: 'Red Blood Cells',
        units: 6,
        allocations: [
          {
            batch: sampleBatch._id,
            batchCode: sampleBatch.batchCode,
            units: 6,
            originalExpiryDate: hoursFromNow(30),
          },
        ],
        origin: 'recommendation',
        distanceKm: 4.1,
        etaMinutes: 8,
        status: 'completed',
        initiatedAt: hoursFromNow(-48),
        acceptedAt: hoursFromNow(-47),
        inTransitAt: hoursFromNow(-46),
        completedAt: hoursFromNow(-45),
        createdBy: creatorObjectId,
      },
      {
        code: 'TRF-DEMO-1002',
        sourceBank: cmch._id,
        destinationBank: tiruppur._id,
        bloodGroup: 'B+',
        component: 'Platelets',
        units: 4,
        allocations: [
          {
            batch: sampleBatch._id,
            batchCode: sampleBatch.batchCode,
            units: 4,
            originalExpiryDate: hoursFromNow(20),
          },
        ],
        origin: 'recommendation',
        distanceKm: 54.6,
        etaMinutes: 73,
        status: 'completed',
        initiatedAt: hoursFromNow(-96),
        acceptedAt: hoursFromNow(-95),
        inTransitAt: hoursFromNow(-94),
        completedAt: hoursFromNow(-92),
        createdBy: creatorObjectId,
      },
      {
        code: 'TRF-DEMO-1003',
        sourceBank: ircs._id,
        destinationBank: stanley._id,
        bloodGroup: 'A+',
        component: 'Whole Blood',
        units: 5,
        allocations: [
          {
            batch: sampleBatch._id,
            batchCode: sampleBatch.batchCode,
            units: 5,
            originalExpiryDate: hoursFromNow(72),
          },
        ],
        origin: 'recommendation',
        distanceKm: 5.5,
        etaMinutes: 10,
        status: 'completed',
        initiatedAt: hoursFromNow(-140),
        acceptedAt: hoursFromNow(-139),
        inTransitAt: hoursFromNow(-138),
        completedAt: hoursFromNow(-137),
        createdBy: creatorObjectId,
      },
      {
        code: 'TRF-DEMO-1004',
        sourceBank: trichy._id,
        destinationBank: thanjavur._id,
        bloodGroup: 'O+',
        component: 'Red Blood Cells',
        units: 8,
        allocations: [
          {
            batch: sampleBatch._id,
            batchCode: sampleBatch.batchCode,
            units: 8,
            originalExpiryDate: hoursFromNow(40),
          },
        ],
        origin: 'recommendation',
        distanceKm: 59.4,
        etaMinutes: 79,
        status: 'completed',
        initiatedAt: hoursFromNow(-210),
        acceptedAt: hoursFromNow(-209),
        inTransitAt: hoursFromNow(-208),
        completedAt: hoursFromNow(-206),
        createdBy: creatorObjectId,
      },
      {
        code: 'TRF-DEMO-1005',
        sourceBank: madurai._id,
        destinationBank: tirunelveli._id,
        bloodGroup: 'B+',
        component: 'Red Blood Cells',
        units: 7,
        allocations: [
          {
            batch: sampleBatch._id,
            batchCode: sampleBatch.batchCode,
            units: 7,
            originalExpiryDate: hoursFromNow(50),
          },
        ],
        origin: 'request',
        distanceKm: 175.8,
        etaMinutes: 234,
        status: 'completed',
        initiatedAt: hoursFromNow(-280),
        acceptedAt: hoursFromNow(-279),
        inTransitAt: hoursFromNow(-278),
        completedAt: hoursFromNow(-274),
        createdBy: creatorObjectId,
      },
    ]);

    await BloodRequest.insertMany([
      {
        requesterBank: stanley._id,
        bloodGroup: 'O+',
        component: 'Platelets',
        units: 4,
        urgency: 'emergency',
        neededBy: hoursFromNow(14),
        targetScope: 'all_nearby',
        targetBanks: [],
        status: 'open',
        createdBy: creatorObjectId,
      },
      {
        requesterBank: psg._id,
        bloodGroup: 'B+',
        component: 'Red Blood Cells',
        units: 6,
        urgency: 'urgent',
        neededBy: hoursFromNow(24),
        targetScope: 'specific',
        targetBanks: [cmch._id, salem._id],
        status: 'open',
        createdBy: creatorObjectId,
      },
      {
        requesterBank: thanjavur._id,
        bloodGroup: 'A+',
        component: 'Red Blood Cells',
        units: 5,
        urgency: 'routine',
        neededBy: hoursFromNow(48),
        targetScope: 'all_nearby',
        targetBanks: [],
        status: 'open',
        createdBy: creatorObjectId,
      },
    ]);

    await AuditLog.create({
      actorName: 'PulseLink Seed Engine',
      actorRole: 'system',
      action: 'seed.initialized',
      entity: 'Network',
      meta: { banksCount: bankDocs.length, batchesCount: insertedBatches.length },
    });

    console.log(
      `[Seed] Seeded ${bankDocs.length} Tamil Nadu banks, ${insertedBatches.length} inventory batches, sample transfers, and requests.`,
    );
  }
}

// Allow direct execution via `npm run seed`
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectRun) {
  connectDB()
    .then(() => runSeed({ cliMode: true }))
    .then(() => disconnectDB())
    .then(() => {
      console.log('[Seed] Done.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Seed] Failed:', err);
      process.exit(1);
    });
}
