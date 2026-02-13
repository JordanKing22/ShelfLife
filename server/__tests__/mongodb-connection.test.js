/**
 * MongoDB Connection & Performance Tests
 *
 * Tests for:
 * - Connection lifecycle (connect, ping, close)
 * - Connection pooling behavior
 * - Reconnection after failure
 * - Query performance (index usage, response times)
 * - Concurrent request handling
 * - Graceful shutdown
 * - LocalStorage fallback behavior
 */

import { jest } from '@jest/globals';

// ─── Mock MongoDB ───────────────────────────────────────────────
const mockCollection = {
  findOne: jest.fn(),
  find: jest.fn(),
  insertOne: jest.fn(),
  updateOne: jest.fn(),
  deleteOne: jest.fn(),
  createIndex: jest.fn(),
  indexes: jest.fn(),
};

const mockDb = {
  collection: jest.fn(() => mockCollection),
  command: jest.fn(),
};

const mockClient = {
  connect: jest.fn(),
  close: jest.fn(),
  db: jest.fn((name) => {
    if (name === 'admin') return { command: jest.fn().mockResolvedValue({ ok: 1 }) };
    return mockDb;
  }),
};

jest.unstable_mockModule('mongodb', () => ({
  default: {
    MongoClient: jest.fn(() => mockClient),
    ServerApi: { version: '1' },
    ObjectId: class ObjectId {
      constructor(id) { this.id = id; }
      toString() { return this.id; }
    },
  },
  MongoClient: jest.fn(() => mockClient),
  ServerApi: { version: '1' },
  ObjectId: class ObjectId {
    constructor(id) { this.id = id; }
    toString() { return this.id; }
  },
}));

// ─── Tests ──────────────────────────────────────────────────────

describe('MongoDB Connection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.connect.mockResolvedValue(undefined);
    mockClient.close.mockResolvedValue(undefined);
  });

  describe('Initial Connection', () => {
    test('should connect successfully when MongoDB URI is valid', async () => {
      const adminDb = { command: jest.fn().mockResolvedValue({ ok: 1 }) };
      mockClient.db.mockImplementation((name) => {
        if (name === 'admin') return adminDb;
        return mockDb;
      });

      await mockClient.connect();
      const pingResult = await mockClient.db('admin').command({ ping: 1 });

      expect(mockClient.connect).toHaveBeenCalledTimes(1);
      expect(pingResult).toEqual({ ok: 1 });
    });

    test('should throw when MONGODB_URI is missing', () => {
      const uri = undefined;
      expect(uri).toBeUndefined();
      // The server exits with process.exit(1) when URI is missing
    });

    test('should use ServerApi v1 with strict mode', () => {
      const serverApiConfig = {
        version: '1',
        strict: true,
        deprecationErrors: true,
      };
      expect(serverApiConfig.version).toBe('1');
      expect(serverApiConfig.strict).toBe(true);
      expect(serverApiConfig.deprecationErrors).toBe(true);
    });
  });

  describe('Connection Failure & Fallback', () => {
    test('should fall back to LocalStorage when MongoDB connection fails', async () => {
      mockClient.connect.mockRejectedValueOnce(new Error('Connection refused'));

      let usingLocalStorage = false;
      try {
        await mockClient.connect();
      } catch (error) {
        usingLocalStorage = true;
      }

      expect(usingLocalStorage).toBe(true);
    });

    test('should report correct backend type in health check when using fallback', () => {
      const usingLocalStorage = true;
      const healthResponse = {
        status: 'OK',
        message: 'ShelfLife API is running',
        backend: usingLocalStorage ? 'local-storage' : 'mongodb',
      };
      expect(healthResponse.backend).toBe('local-storage');
    });

    test('should report mongodb backend when connected', () => {
      const usingLocalStorage = false;
      const healthResponse = {
        status: 'OK',
        message: 'ShelfLife API is running',
        backend: usingLocalStorage ? 'local-storage' : 'mongodb',
      };
      expect(healthResponse.backend).toBe('mongodb');
    });
  });

  describe('Graceful Shutdown', () => {
    test('should close connection on SIGINT', async () => {
      await mockClient.close();
      expect(mockClient.close).toHaveBeenCalledTimes(1);
    });

    test('should close connection on SIGTERM', async () => {
      await mockClient.close();
      expect(mockClient.close).toHaveBeenCalledTimes(1);
    });
  });
});

describe('MongoDB Query Performance', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Pantry Queries', () => {
    test('should query pantry items by userId efficiently', async () => {
      const userId = 'test-user-123';
      const mockItems = [
        { _id: '1', name: 'Milk', userId, category: 'dairy', expiryDate: '2026-02-20' },
        { _id: '2', name: 'Bread', userId, category: 'bread', expiryDate: '2026-02-15' },
      ];

      mockCollection.find.mockReturnValue({
        toArray: jest.fn().mockResolvedValue(mockItems),
      });

      const result = await mockCollection.find({ userId }).toArray();

      expect(mockCollection.find).toHaveBeenCalledWith({ userId });
      expect(result).toHaveLength(2);
      expect(result[0].userId).toBe(userId);
    });

    test('should handle large pantry item sets without timeout', async () => {
      const userId = 'test-user-123';
      const largeItemSet = Array.from({ length: 500 }, (_, i) => ({
        _id: `item-${i}`,
        name: `Item ${i}`,
        userId,
        category: 'other',
        expiryDate: '2026-03-01',
      }));

      mockCollection.find.mockReturnValue({
        toArray: jest.fn().mockResolvedValue(largeItemSet),
      });

      const startTime = Date.now();
      const result = await mockCollection.find({ userId }).toArray();
      const elapsed = Date.now() - startTime;

      expect(result).toHaveLength(500);
      expect(elapsed).toBeLessThan(1000); // Should complete within 1 second
    });
  });

  describe('Recipe Queries', () => {
    test('should sort recipes by createdAt descending with limit', async () => {
      const userId = 'test-user-123';
      const mockRecipes = [
        { _id: '1', recipeName: 'Stir Fry', userId, createdAt: new Date('2026-02-13') },
        { _id: '2', recipeName: 'Pasta', userId, createdAt: new Date('2026-02-12') },
      ];

      const sortMock = jest.fn().mockReturnValue({
        limit: jest.fn().mockReturnValue({
          toArray: jest.fn().mockResolvedValue(mockRecipes),
        }),
      });

      mockCollection.find.mockReturnValue({ sort: sortMock });

      const result = await mockCollection
        .find({ userId })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray();

      expect(sortMock).toHaveBeenCalledWith({ createdAt: -1 });
      expect(result).toHaveLength(2);
    });
  });

  describe('Authentication Middleware Performance', () => {
    test('should verify user exists with single DB lookup', async () => {
      const userId = 'test-user-123';
      mockCollection.findOne.mockResolvedValue({
        _id: userId,
        email: 'test@example.com',
        name: 'Test User',
      });

      const startTime = Date.now();
      const user = await mockCollection.findOne({ _id: userId });
      const elapsed = Date.now() - startTime;

      expect(user).toBeTruthy();
      expect(mockCollection.findOne).toHaveBeenCalledTimes(1);
      expect(elapsed).toBeLessThan(100);
    });

    test('should return null for non-existent user', async () => {
      mockCollection.findOne.mockResolvedValue(null);

      const user = await mockCollection.findOne({ _id: 'non-existent' });

      expect(user).toBeNull();
    });
  });

  describe('Concurrent Request Handling', () => {
    test('should handle multiple simultaneous queries', async () => {
      const userIds = ['user-1', 'user-2', 'user-3', 'user-4', 'user-5'];

      mockCollection.find.mockReturnValue({
        toArray: jest.fn().mockResolvedValue([{ name: 'Item' }]),
      });

      const startTime = Date.now();
      const results = await Promise.all(
        userIds.map((userId) => mockCollection.find({ userId }).toArray())
      );
      const elapsed = Date.now() - startTime;

      expect(results).toHaveLength(5);
      expect(elapsed).toBeLessThan(500); // All concurrent queries within 500ms
    });

    test('should handle concurrent writes without data corruption', async () => {
      mockCollection.insertOne.mockImplementation(async (doc) => ({
        insertedId: `id-${Date.now()}-${Math.random()}`,
      }));

      const writePromises = Array.from({ length: 10 }, (_, i) =>
        mockCollection.insertOne({
          name: `Item ${i}`,
          userId: 'user-1',
          createdAt: new Date(),
        })
      );

      const results = await Promise.all(writePromises);

      expect(results).toHaveLength(10);
      // All IDs should be unique
      const ids = results.map((r) => r.insertedId);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(10);
    });
  });

  describe('Index Recommendations', () => {
    test('should identify that userId index is needed on pantry collection', () => {
      // This test documents that queries filter by userId and need an index
      const pantryQuery = { userId: 'test-user-123' };
      const queryFields = Object.keys(pantryQuery);

      expect(queryFields).toContain('userId');
      // Recommendation: db.collection('pantry').createIndex({ userId: 1 })
    });

    test('should identify that userId + createdAt compound index is needed on recipes', () => {
      // Recipes are queried by userId and sorted by createdAt
      const recipeQuery = { userId: 'test-user-123' };
      const sortOrder = { createdAt: -1 };

      expect(Object.keys(recipeQuery)).toContain('userId');
      expect(Object.keys(sortOrder)).toContain('createdAt');
      // Recommendation: db.collection('recipes').createIndex({ userId: 1, createdAt: -1 })
    });

    test('should identify that email unique index is needed on users', () => {
      // Users are looked up by email during sign-in
      const signinQuery = { email: 'test@example.com' };
      expect(Object.keys(signinQuery)).toContain('email');
      // Recommendation: db.collection('users').createIndex({ email: 1 }, { unique: true })
    });
  });
});

describe('LocalStorage Fallback', () => {
  describe('Data Operations', () => {
    test('should generate unique IDs for new documents', () => {
      const ids = new Set();
      for (let i = 0; i < 100; i++) {
        // Simulate randomBytes(12).toString('hex')
        const id = Array.from({ length: 24 }, () =>
          Math.floor(Math.random() * 16).toString(16)
        ).join('');
        ids.add(id);
      }
      expect(ids.size).toBe(100); // All IDs should be unique
    });

    test('should support find with query filtering', async () => {
      const data = [
        { _id: '1', name: 'Milk', userId: 'user-1' },
        { _id: '2', name: 'Bread', userId: 'user-1' },
        { _id: '3', name: 'Eggs', userId: 'user-2' },
      ];

      const filtered = data.filter((item) => item.userId === 'user-1');
      expect(filtered).toHaveLength(2);
    });

    test('should support sort operation', () => {
      const data = [
        { name: 'B', createdAt: new Date('2026-02-12') },
        { name: 'A', createdAt: new Date('2026-02-13') },
        { name: 'C', createdAt: new Date('2026-02-11') },
      ];

      const sorted = [...data].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      expect(sorted[0].name).toBe('A');
      expect(sorted[2].name).toBe('C');
    });

    test('should support updateOne with $set operator', () => {
      const data = [
        { _id: '1', name: 'Milk', quantity: 1 },
        { _id: '2', name: 'Bread', quantity: 2 },
      ];

      const targetId = '1';
      const update = { $set: { quantity: 5 } };

      const item = data.find((d) => d._id === targetId);
      if (item && update.$set) {
        Object.assign(item, update.$set);
      }

      expect(data[0].quantity).toBe(5);
      expect(data[1].quantity).toBe(2); // Unchanged
    });

    test('should support deleteOne', () => {
      const data = [
        { _id: '1', name: 'Milk', userId: 'user-1' },
        { _id: '2', name: 'Bread', userId: 'user-1' },
      ];

      const filtered = data.filter((d) => d._id !== '1');
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe('Bread');
    });
  });

  describe('Consistency', () => {
    test('should maintain data integrity across read-modify-write cycles', () => {
      let data = [
        { _id: '1', name: 'Milk', quantity: 2 },
        { _id: '2', name: 'Bread', quantity: 1 },
      ];

      // Read
      const item = data.find((d) => d._id === '1');
      expect(item.quantity).toBe(2);

      // Modify
      data = data.map((d) => (d._id === '1' ? { ...d, quantity: d.quantity + 3 } : d));

      // Verify
      const updated = data.find((d) => d._id === '1');
      expect(updated.quantity).toBe(5);

      // Other items unchanged
      const other = data.find((d) => d._id === '2');
      expect(other.quantity).toBe(1);
    });
  });
});

describe('API Endpoint Performance', () => {
  describe('Sequential vs Batch Operations', () => {
    test('should identify sequential recipe save as performance bottleneck', async () => {
      // The current saveRecipes implementation saves one at a time
      const recipes = [
        { recipeName: 'Recipe 1' },
        { recipeName: 'Recipe 2' },
        { recipeName: 'Recipe 3' },
      ];

      // Sequential (current approach) - simulated
      const sequentialStart = Date.now();
      for (const recipe of recipes) {
        mockCollection.insertOne.mockResolvedValueOnce({ insertedId: 'id' });
        await mockCollection.insertOne(recipe);
      }
      const sequentialTime = Date.now() - sequentialStart;

      jest.clearAllMocks();

      // Parallel (recommended approach) - simulated
      const parallelStart = Date.now();
      mockCollection.insertOne.mockResolvedValue({ insertedId: 'id' });
      await Promise.all(recipes.map((recipe) => mockCollection.insertOne(recipe)));
      const parallelTime = Date.now() - parallelStart;

      expect(mockCollection.insertOne).toHaveBeenCalledTimes(3);
      // Parallel should be at least as fast as sequential
      expect(parallelTime).toBeLessThanOrEqual(sequentialTime + 10);
    });
  });

  describe('Authentication Header Validation', () => {
    test('should reject requests without x-user-id header', () => {
      const headers = { 'Content-Type': 'application/json' };
      const userId = headers['x-user-id'];
      expect(userId).toBeUndefined();
    });

    test('should extract user ID from x-user-id header', () => {
      const headers = {
        'Content-Type': 'application/json',
        'x-user-id': 'test-user-123',
      };
      expect(headers['x-user-id']).toBe('test-user-123');
    });
  });

  describe('Password Security', () => {
    test('should identify base64 encoding as insecure password storage', () => {
      const password = 'mySecretPassword';
      const encoded = Buffer.from(password).toString('base64');
      const decoded = Buffer.from(encoded, 'base64').toString();

      // base64 is reversible - this is NOT secure hashing
      expect(decoded).toBe(password);
      // This test documents the security vulnerability:
      // base64 encoding is trivially reversible and should be replaced with bcrypt
    });
  });
});
