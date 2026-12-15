import { Logger } from '@nestjs/common';
import type { ClientSession, Connection, Model } from 'mongoose';

const logger = new Logger('MongoSessionUtil');

export type MongoSessionTarget = Connection | Model<any> | null | undefined;

/**
 * Resolve a Mongoose Connection from either a Connection or a Mongoose Model.
 */
function resolveConnection(target: MongoSessionTarget): Connection | undefined {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) {
    return undefined;
  }
  const candidate = (target as { db?: Connection }).db ?? target;
  if (candidate && typeof candidate === 'object') {
    return candidate as Connection;
  }
  return undefined;
}

/**
 * Inspect the in-memory MongoDB driver TopologyDescription (0 extra DB round-trips)
 * to determine whether the connected deployment supports multi-document transactions
 * (replica set, sharded cluster, or load-balanced deployment).
 */
export function supportsMongoTransactions(target: MongoSessionTarget): boolean {
  const connection = resolveConnection(target);
  if (!connection || typeof connection.startSession !== 'function') {
    return false;
  }

  const client =
    typeof (connection as any).getClient === 'function'
      ? (connection as any).getClient()
      : (connection as any).client;

  const description = client?.topology?.description;
  if (!description) {
    return false;
  }

  if (description.logicalSessionTimeoutMinutes === null) {
    return false;
  }

  if (
    description.type === 'ReplicaSetWithPrimary' ||
    description.type === 'Sharded' ||
    description.type === 'LoadBalanced'
  ) {
    return true;
  }

  // Covers single-node replica sets connected with directConnection=true
  if (typeof description.setName === 'string' && description.setName.trim().length > 0) {
    return true;
  }

  const servers = description.servers;
  if (servers && typeof servers.values === 'function') {
    for (const server of servers.values()) {
      if (server?.type === 'RSPrimary' || server?.type === 'Mongos') {
        return true;
      }
    }
  }

  return false;
}

function isStandaloneTransactionError(err: any): boolean {
  const message = String(err?.message || '').toLowerCase();
  return (
    err?.code === 20 ||
    message.includes('transaction numbers are only allowed on a replica set member or mongos') ||
    message.includes('transactions are not supported')
  );
}

/**
 * Execute database work inside a MongoDB transaction session when the connected
 * deployment supports replica-set transactions, and transparently run without a
 * session on standalone MongoDB instances (e.g. local dev).
 *
 * Note: Keep external side effects (e.g. Cloudinary HTTP uploads/deletes) outside
 * the `work` callback so automatic `withTransaction` retries stay side-effect free.
 */
export async function runWithOptionalSession<T>(
  target: MongoSessionTarget,
  work: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  if (!supportsMongoTransactions(target)) {
    return work(undefined);
  }

  const connection = resolveConnection(target)!;
  const session = await connection.startSession();

  try {
    let result!: T;

    if (typeof session.withTransaction === 'function') {
      await session.withTransaction(async () => {
        result = await work(session);
      });
    } else {
      session.startTransaction();
      try {
        result = await work(session);
        await session.commitTransaction();
      } catch (txErr) {
        if (session.inTransaction()) {
          await session.abortTransaction();
        }
        throw txErr;
      }
    }

    return result;
  } catch (err: any) {
    if (isStandaloneTransactionError(err)) {
      logger.warn(
        `MongoDB deployment rejected transaction session (${err?.message || err}); falling back to non-transactional execution.`,
      );
      return work(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
