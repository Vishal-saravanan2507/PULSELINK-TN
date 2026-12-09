import mongoose, { type ClientSession } from 'mongoose';
import { isTransactionSupported } from '../config/db.ts';

/**
 * Runs an operation inside a MongoDB ACID transaction when connected to a Replica Set
 * (including our embedded MongoMemoryReplSet). When connected to a standalone MongoDB
 * server via external MONGODB_URI, runs without a session using atomic conditional
 * updates plus explicit compensating rollback handlers on failure.
 */
export async function withDbTransaction<T>(
  work: (session: ClientSession | undefined) => Promise<T>,
  compensateOnStandalone?: () => Promise<void>,
): Promise<T> {
  if (isTransactionSupported()) {
    const session = await mongoose.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  try {
    return await work(undefined);
  } catch (err) {
    if (compensateOnStandalone) {
      await compensateOnStandalone().catch((compErr) => {
        console.error('[Transaction Compensation Failed]', compErr);
      });
    }
    throw err;
  }
}
