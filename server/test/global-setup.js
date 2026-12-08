import { MongoMemoryReplSet } from 'mongodb-memory-server';

/** One in-memory single-node replica set (transactions need a replica set). */
let replSet;
export async function setup() {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.TEST_MONGODB_URI = replSet.getUri('allergy_school_test');
}
export async function teardown() {
  await replSet?.stop();
}
