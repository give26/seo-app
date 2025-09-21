-- Initialize test databases for SEOMax Analytics
-- This script creates the necessary databases and extensions

-- Create test database if it doesn't exist
SELECT 'CREATE DATABASE seomax_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'seomax_test')\gexec

-- Connect to test database and create extensions
\c seomax_test;

-- Create UUID extension for generating UUIDs
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Create pgcrypto extension for password hashing
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Create additional extensions for advanced features
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- For full-text search
CREATE EXTENSION IF NOT EXISTS "btree_gin"; -- For advanced indexing

-- Create test user with limited permissions
DO $$
BEGIN
   IF NOT EXISTS (SELECT FROM pg_catalog.pg_user WHERE usename = 'seomax_test_limited') THEN
      CREATE USER seomax_test_limited WITH PASSWORD 'limited_test_password';
   END IF;
END
$$;

-- Grant necessary permissions
GRANT CONNECT ON DATABASE seomax_test TO seomax_test_limited;
GRANT USAGE ON SCHEMA public TO seomax_test_limited;
GRANT CREATE ON SCHEMA public TO seomax_test_limited;

-- Create performance testing database
SELECT 'CREATE DATABASE seomax_performance'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'seomax_performance')\gexec

\c seomax_performance;

-- Create same extensions for performance database
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
CREATE EXTENSION IF NOT EXISTS "btree_gin";

-- Performance testing specific configurations
ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements';
ALTER SYSTEM SET track_activity_query_size = 2048;
ALTER SYSTEM SET pg_stat_statements.track = 'all';

-- Log settings for performance monitoring
ALTER SYSTEM SET log_statement = 'all';
ALTER SYSTEM SET log_duration = on;
ALTER SYSTEM SET log_min_duration_statement = 0;