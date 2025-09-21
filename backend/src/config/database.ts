// Database configuration
export const config = {
  database: {
    url: process.env.DATABASE_URL || 'postgresql://localhost:5432/seomax_development',
    ssl: process.env.NODE_ENV === 'production',
    maxConnections: process.env.NODE_ENV === 'production' ? 20 : 5,
  },
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    enabled: process.env.NODE_ENV !== 'test'
  }
};

// For development without database connection, we'll skip database initialization
// This allows the server to run without requiring PostgreSQL to be installed
console.log('📊 Database configuration loaded (connection will be established when needed)');