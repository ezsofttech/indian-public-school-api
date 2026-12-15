import {
  runWithOptionalSession,
  supportsMongoTransactions,
} from './mongo-session.util';

describe('mongo-session.util', () => {
  const createMockConnection = (description: Record<string, any> | undefined, sessionOverrides: Record<string, any> = {}) => {
    const mockSession = {
      withTransaction: jest.fn(async (cb: () => Promise<void>) => {
        await cb();
      }),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      abortTransaction: jest.fn().mockResolvedValue(undefined),
      inTransaction: jest.fn().mockReturnValue(true),
      endSession: jest.fn().mockResolvedValue(undefined),
      ...sessionOverrides,
    };

    const connection = {
      startSession: jest.fn().mockResolvedValue(mockSession),
      getClient: jest.fn().mockReturnValue(
        description ? { topology: { description } } : {},
      ),
    };

    return { connection: connection as any, mockSession };
  };

  describe('supportsMongoTransactions', () => {
    it('returns false when target is null, undefined, or has no topology description', () => {
      expect(supportsMongoTransactions(null)).toBe(false);
      expect(supportsMongoTransactions(undefined)).toBe(false);
      const { connection } = createMockConnection(undefined);
      expect(supportsMongoTransactions(connection)).toBe(false);
    });

    it('returns false for standalone Single topology without setName', () => {
      const { connection } = createMockConnection({
        type: 'Single',
        setName: null,
        logicalSessionTimeoutMinutes: 30,
        servers: new Map([['127.0.0.1:27017', { type: 'Standalone' }]]),
      });
      expect(supportsMongoTransactions(connection)).toBe(false);
    });

    it('returns false when logicalSessionTimeoutMinutes is null even for ReplicaSetWithPrimary', () => {
      const { connection } = createMockConnection({
        type: 'ReplicaSetWithPrimary',
        setName: 'atlas-rs',
        logicalSessionTimeoutMinutes: null,
      });
      expect(supportsMongoTransactions(connection)).toBe(false);
    });

    it('returns true for ReplicaSetWithPrimary, Sharded, LoadBalanced, or directConnection RS with setName', () => {
      expect(
        supportsMongoTransactions(
          createMockConnection({
            type: 'ReplicaSetWithPrimary',
            setName: 'atlas-rs',
            logicalSessionTimeoutMinutes: 30,
          }).connection,
        ),
      ).toBe(true);

      expect(
        supportsMongoTransactions(
          createMockConnection({
            type: 'Sharded',
            logicalSessionTimeoutMinutes: 30,
          }).connection,
        ),
      ).toBe(true);

      expect(
        supportsMongoTransactions(
          createMockConnection({
            type: 'LoadBalanced',
            logicalSessionTimeoutMinutes: 30,
          }).connection,
        ),
      ).toBe(true);

      expect(
        supportsMongoTransactions(
          createMockConnection({
            type: 'Single',
            setName: 'rs0',
            logicalSessionTimeoutMinutes: 30,
          }).connection,
        ),
      ).toBe(true);
    });

    it('resolves Connection from a Mongoose Model via model.db', () => {
      const { connection } = createMockConnection({
        type: 'ReplicaSetWithPrimary',
        setName: 'atlas-rs',
        logicalSessionTimeoutMinutes: 30,
      });
      const mockModel = { db: connection } as any;
      expect(supportsMongoTransactions(mockModel)).toBe(true);
    });
  });

  describe('runWithOptionalSession', () => {
    it('runs directly without starting a session on standalone MongoDB', async () => {
      const { connection } = createMockConnection({
        type: 'Single',
        setName: null,
        logicalSessionTimeoutMinutes: 30,
        servers: new Map([['127.0.0.1:27017', { type: 'Standalone' }]]),
      });

      const work = jest.fn(async (session) => {
        expect(session).toBeUndefined();
        return 'standalone-ok';
      });

      const result = await runWithOptionalSession(connection, work);
      expect(result).toBe('standalone-ok');
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('runs inside startSession + withTransaction and ends session on replica sets', async () => {
      const { connection, mockSession } = createMockConnection({
        type: 'ReplicaSetWithPrimary',
        setName: 'atlas-rs',
        logicalSessionTimeoutMinutes: 30,
      });

      const work = jest.fn(async (session) => {
        expect(session).toBe(mockSession);
        return 'replica-ok';
      });

      const result = await runWithOptionalSession(connection, work);
      expect(result).toBe('replica-ok');
      expect(connection.startSession).toHaveBeenCalledTimes(1);
      expect(mockSession.withTransaction).toHaveBeenCalledTimes(1);
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('falls back to non-transactional execution if server rejects transaction numbers (code 20)', async () => {
      const { connection, mockSession } = createMockConnection(
        {
          type: 'Single',
          setName: 'rs0',
          logicalSessionTimeoutMinutes: 30,
        },
        {
          withTransaction: jest
            .fn()
            .mockRejectedValue(
              Object.assign(
                new Error(
                  'Transaction numbers are only allowed on a replica set member or mongos',
                ),
                { code: 20 },
              ),
            ),
        },
      );

      const work = jest.fn(async (session) =>
        session ? 'tx-attempt' : 'fallback-ok',
      );

      const result = await runWithOptionalSession(connection, work);
      expect(result).toBe('fallback-ok');
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('rethrows normal business/DB errors and still ends the session', async () => {
      const { connection, mockSession } = createMockConnection({
        type: 'ReplicaSetWithPrimary',
        setName: 'atlas-rs',
        logicalSessionTimeoutMinutes: 30,
      });

      await expect(
        runWithOptionalSession(connection, async () => {
          throw new Error('Duplicate key');
        }),
      ).rejects.toThrow('Duplicate key');

      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });
  });
});
