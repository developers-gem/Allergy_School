// @ts-check
import mongoose from 'mongoose';
import { logger } from '../utils/logger.js';
import dns from "dns"

dns.setServers(["1.1.1.1", "8.8.8.8"]);
mongoose.set('strictQuery', true);
// Never auto-build indexes in production at connection time; `syncIndexes` runs in deploy/migrate steps.
mongoose.set('autoIndex', process.env.NODE_ENV !== 'production');

/** @param {string} uri */
export async function connectDatabase(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000, maxPoolSize: 20 });
  logger.info({ db: mongoose.connection.name }, 'MongoDB connected');
  return mongoose.connection;
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}

/**
 * Run work in a transaction. Retries transient errors (mongoose withTransaction).
 * @template T
 * @param {(session: mongoose.ClientSession) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withTransaction(work) {
  const session = await mongoose.startSession();
  try {
    /** @type {T} */
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
