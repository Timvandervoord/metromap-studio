/**
 * @fileoverview Authentication helpers for integration tests.
 *
 * Provides convenience functions that perform the full OTP login flow
 * programmatically (bypass CAPTCHA + email delivery) so tests can obtain
 * authenticated `TestClient` instances in a single call.
 *
 * The flow:
 * 1. Look up the user by email
 * 2. Insert a pre-hashed OTP code directly into the database
 * 3. Fetch a page to obtain CSRF cookie + token
 * 4. `POST /api/auth/verify` with the known code
 * 5. Return the client with session cookies set
 *
 * @module tests/helpers/auth
 * @requires {@link module:tests/helpers/client} - HTTP test client
 * @requires {@link module:tests/helpers/fixtures} - OTP creation + test data
 */
import { TestClient } from './client.js';
import { createOtpForUser, ids, TEST_OTP_CODE, prisma } from './fixtures.js';

/**
 * Perform a full OTP login flow for a test user and return an authenticated client.
 *
 * @param email - User email (must already exist in the seeded test database).
 * @param orgSlug - Organization slug to authenticate against (determines session scope).
 * @param baseUrl - Base URL of the running test server (from {@link module:tests/helpers/setup}).
 * @returns A `TestClient` with valid session cookies for the given org.
 * @throws {Error} If the user doesn't exist or OTP verification returns non-200.
 */
export async function loginAs(
  email: string,
  orgSlug: string,
  baseUrl: string,
): Promise<TestClient> {
  const client = new TestClient(baseUrl);

  // Look up the user
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });

  // Create a valid OTP code
  await createOtpForUser(user.id);

  // Fetch CSRF token from the editor page (not rate-limited, unlike /auth/login)
  const csrfToken = await client.fetchCsrfToken(`/${orgSlug}/maps/new`);

  // Verify OTP via API
  const res = await client.postJson(
    `/${orgSlug}/api/auth/verify`,
    { email, code: TEST_OTP_CODE },
    { 'x-csrf-token': csrfToken },
  );

  if (res.status !== 200) {
    const body = await res.text();
    throw new Error(`Login failed for ${email} at /${orgSlug}: ${res.status} — ${body}`);
  }

  return client;
}

/**
 * Log in as Alice — regular `USER` role member of `test-org`.
 *
 * @param baseUrl - Base URL of the running test server.
 * @returns Authenticated `TestClient` scoped to `test-org`.
 */
export async function loginAsAlice(baseUrl: string): Promise<TestClient> {
  return loginAs('testuser-alice@example.com', 'test-org', baseUrl);
}

/**
 * Log in as Bob — regular `USER` role member of `test-org-2`.
 *
 * Used for cross-org isolation tests (Bob's maps should not be visible to Alice).
 *
 * @param baseUrl - Base URL of the running test server.
 * @returns Authenticated `TestClient` scoped to `test-org-2`.
 */
export async function loginAsBob(baseUrl: string): Promise<TestClient> {
  return loginAs('testuser-bob@example.com', 'test-org-2', baseUrl);
}

/**
 * Log in as Admin — `ADMIN` (super admin) role member of `test-org`.
 *
 * Has access to global admin panel and can manage all organizations' data.
 *
 * @param baseUrl - Base URL of the running test server.
 * @returns Authenticated `TestClient` scoped to `test-org`.
 */
export async function loginAsAdmin(baseUrl: string): Promise<TestClient> {
  return loginAs('testuser-admin@example.com', 'test-org', baseUrl);
}

/**
 * Get a CSRF token for an authenticated client.
 * Fetches a page to get the token.
 * @param client - Authenticated TestClient
 * @param orgSlug - Organization slug
 * @returns CSRF token string
 */
export async function getCsrfToken(
  client: TestClient,
  orgSlug: string,
): Promise<string> {
  return client.fetchCsrfToken(`/${orgSlug}/maps/new`);
}
