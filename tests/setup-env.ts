// Isolated test configuration: separate database, fake credentials only, never production tokens.
(process.env as Record<string, string>).NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://torch:torch_dev_only@localhost:5432/torch_test";
process.env.SESSION_SECRET = "test-session-secret-test-session-secret-0123456789";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.TOKEN_KEY_VERSION = "1";
process.env.ASSET_ROOT = process.env.TEST_ASSET_ROOT ?? "./data/test-assets";
process.env.ALLOW_MOCK_PROVIDER = "true";
process.env.LINKEDIN_CLIENT_ID = "test-client-id";
process.env.LINKEDIN_CLIENT_SECRET = "test-client-secret";
process.env.LINKEDIN_REDIRECT_URI = "http://localhost:3000/api/connections/linkedin/callback";
process.env.LINKEDIN_API_VERSION = "202601";
process.env.AI_PROVIDER = "none";
process.env.AI_ROUND_WAIT_MS = "10";
