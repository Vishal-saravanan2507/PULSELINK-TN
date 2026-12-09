import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { env } from './env.ts';

let memoryReplSet: MongoMemoryReplSet | null = null;
let supportsTransactions = false;

const LOCAL_REPLSET_PORT = 27018;
const LOCAL_REPLSET_NAME = 'pulselinkrs';

export function isTransactionSupported(): boolean {
  return supportsTransactions;
}

async function detectTransactionSupport(): Promise<void> {
  try {
    const admin = mongoose.connection.db?.admin();
    const hello = await admin?.command({ hello: 1 });
    supportsTransactions = Boolean(hello && hello.setName);
  } catch {
    supportsTransactions = false;
  }
}

export async function connectDB(): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  let uri = env.mongodbUri;

  if (!uri) {
    const localUri = `mongodb://127.0.0.1:${LOCAL_REPLSET_PORT}/pulselink?replicaSet=${LOCAL_REPLSET_NAME}`;

    // If a local embedded replSet is already running on LOCAL_REPLSET_PORT (e.g. dev server running while running `npm run seed`), reuse it.
    let reusedRunningInstance = false;
    try {
      await mongoose.connect(localUri, { serverSelectionTimeoutMS: 900 });
      reusedRunningInstance = true;
      uri = localUri;
      console.log(`[DB] Connected to active local MongoDB ReplicaSet on port ${LOCAL_REPLSET_PORT}`);
    } catch {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
    }

    if (!reusedRunningInstance) {
      const dbPath = path.resolve(process.cwd(), '.mongodb-data');
      fs.mkdirSync(dbPath, { recursive: true });

      memoryReplSet = await MongoMemoryReplSet.create({
        replSet: {
          name: LOCAL_REPLSET_NAME,
          count: 1,
          ip: '127.0.0.1',
          storageEngine: 'wiredTiger',
        },
        instanceOpts: [
          {
            port: LOCAL_REPLSET_PORT,
            dbPath,
            storageEngine: 'wiredTiger',
          },
        ],
      });
      uri = memoryReplSet.getUri('pulselink');
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
      console.log(
        `[DB] Booted persistent local MongoMemoryReplSet on port ${LOCAL_REPLSET_PORT} (.mongodb-data)`,
      );
    }
  } else {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  }

  await detectTransactionSupport();
  console.log(
    `[DB] Connected to MongoDB (${supportsTransactions ? 'ReplicaSet transactions enabled' : 'Standalone atomic + compensating mode'})`,
  );
}

export async function disconnectDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryReplSet) {
    await memoryReplSet.stop();
    memoryReplSet = null;
  }
}
