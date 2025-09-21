/**
 * Jest Test Setup
 * Configures testing environment with database isolation and test utilities
 */

import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';
import { Redis } from 'ioredis';
import { GenericContainer, StartedTestContainer } from 'testcontainers';

// Global test configuration
const TEST_TIMEOUT = 30000;
jest.setTimeout(TEST_TIMEOUT);

// Global variables for test containers
let postgresContainer: StartedTestContainer;
let redisContainer: StartedTestContainer;
let prisma: PrismaClient;
let redis: Redis;

/**
 * Setup test database with containers
 */
async function setupTestDatabase(): Promise<void> {
  // Start PostgreSQL test container
  postgresContainer = await new GenericContainer('postgres:16-alpine')
    .withEnvironment({
      POSTGRES_DB: 'seomax_test',
      POSTGRES_USER: 'test_user',
      POSTGRES_PASSWORD: 'test_password',
      POSTGRES_HOST_AUTH_METHOD: 'trust',
    })
    .withExposedPorts(5432)
    .withHealthCheck({
      test: ['CMD-SHELL', 'pg_isready -U test_user -d seomax_test'],
      interval: 1000,
      timeout: 3000,
      retries: 5,
    })
    .start();

  // Start Redis test container
  redisContainer = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .withHealthCheck({
      test: ['CMD', 'redis-cli', 'ping'],
      interval: 1000,
      timeout: 3000,
      retries: 5,
    })
    .start();

  const postgresPort = postgresContainer.getMappedPort(5432);
  const redisPort = redisContainer.getMappedPort(6379);

  // Set environment variables for test database
  process.env.DATABASE_URL = `postgresql://test_user:test_password@localhost:${postgresPort}/seomax_test`;
  process.env.REDIS_URL = `redis://localhost:${redisPort}`;
  process.env.NODE_ENV = 'test';

  // Initialize Prisma client
  prisma = new PrismaClient({
    datasources: {
      db: {
        url: process.env.DATABASE_URL,
      },
    },
    log: process.env.DEBUG ? ['query', 'info', 'warn', 'error'] : [],
  });

  // Initialize Redis client
  redis = new Redis(process.env.REDIS_URL);

  // Run database migrations
  try {
    execSync('npx prisma db push --force-reset', {
      env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
      stdio: 'ignore',
    });
    
    console.log('✅ Test database setup completed');
  } catch (error) {
    console.error('❌ Failed to setup test database:', error);
    throw error;
  }
}

/**
 * Clean up test data between tests
 */
async function cleanupTestData(): Promise<void> {
  const tablenames = await prisma.$queryRaw<
    Array<{ tablename: string }>
  >`SELECT tablename FROM pg_tables WHERE schemaname='public'`;

  const tables = tablenames
    .map(({ tablename }) => tablename)
    .filter((name) => name !== '_prisma_migrations')
    .map((name) => `"public"."${name}"`)
    .join(', ');

  try {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} CASCADE;`);
    await redis.flushall();
  } catch (error) {
    console.log('⚠️  Error cleaning up test data:', error);
  }
}

/**
 * Setup function run before all tests
 */
beforeAll(async () => {
  await setupTestDatabase();
});

/**
 * Cleanup function run before each test
 */
beforeEach(async () => {
  await cleanupTestData();
});

/**
 * Teardown function run after all tests
 */
afterAll(async () => {
  try {
    await prisma?.$disconnect();
    await redis?.quit();
    await postgresContainer?.stop();
    await redisContainer?.stop();
    console.log('✅ Test containers stopped successfully');
  } catch (error) {
    console.error('❌ Error stopping test containers:', error);
  }
});

// Export test utilities
export const testUtils = {
  prisma,
  redis,
  
  /**
   * Create test user with specified role
   */
  async createTestUser(userData: {
    email: string;
    password: string;
    role?: string;
    isVerified?: boolean;
  }) {
    const bcrypt = await import('bcryptjs');
    const hashedPassword = await bcrypt.hash(userData.password, 10);
    
    return prisma.user.create({
      data: {
        email: userData.email,
        password: hashedPassword,
        role: userData.role || 'USER',
        isVerified: userData.isVerified ?? true,
        profile: {
          create: {
            firstName: 'Test',
            lastName: 'User',
          },
        },
      },
      include: {
        profile: true,
      },
    });
  },

  /**
   * Generate JWT token for testing
   */
  async generateTestToken(userId: string): Promise<string> {
    const jwt = await import('jsonwebtoken');
    return jwt.sign(
      { userId, type: 'access' },
      process.env.JWT_SECRET || 'test-secret',
      { expiresIn: '1h' }
    );
  },

  /**
   * Wait for async operations to complete
   */
  async waitFor(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  },

  /**
   * Generate random test data
   */
  generateRandomEmail(): string {
    return `test-${Date.now()}-${Math.random().toString(36).substring(7)}@example.com`;
  },

  generateRandomString(length: number = 10): string {
    return Math.random().toString(36).substring(2, 2 + length);
  },

  generateRandomNumber(min: number = 1, max: number = 1000): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  },
};

// Mock external services for testing
jest.mock('nodemailer', () => ({
  createTransport: () => ({
    sendMail: jest.fn().mockResolvedValue({ messageId: 'test-message-id' }),
  }),
}));

// Console override for cleaner test output
const originalConsoleError = console.error;
console.error = (...args) => {
  if (
    typeof args[0] === 'string' &&
    args[0].includes('Warning: ReactDOM.render is deprecated')
  ) {
    return;
  }
  originalConsoleError.call(console, ...args);
};

export default testUtils;