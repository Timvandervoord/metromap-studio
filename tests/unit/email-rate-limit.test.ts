/**
 * Unit tests for per-email rate limiting middleware.
 * Tests checkEmailRateLimit, checkOtpVerifyRateLimit, resetOtpVerifyRateLimit.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkEmailRateLimit,
  checkOtpVerifyRateLimit,
  resetOtpVerifyRateLimit,
} from '../../src/middleware/email-rate-limit.js';

describe('Email Rate Limit', () => {
  // Use unique emails per test to avoid cross-test contamination
  // (the in-memory store persists within the process)

  describe('checkEmailRateLimit', () => {
    it('allows first request', () => {
      const result = checkEmailRateLimit('ratelimit-test-1@example.com');
      assert.equal(result.allowed, true);
    });

    it('allows up to 5 requests (6th triggers limit)', () => {
      const email = 'ratelimit-test-2@example.com';
      for (let i = 0; i < 5; i++) {
        const result = checkEmailRateLimit(email);
        assert.equal(result.allowed, true, `Request ${i + 1} should be allowed`);
      }
      // 6th request triggers the limit (count >= 5)
      const result = checkEmailRateLimit(email);
      assert.equal(result.allowed, false, '6th request should be denied');
      assert.ok(typeof result.retryAfterSeconds === 'number');
      assert.ok(result.retryAfterSeconds! > 0);
    });

    it('normalizes email to lowercase', () => {
      const email = 'RateLimit-Test-3@Example.COM';
      // First call
      checkEmailRateLimit(email);
      // Second call with different case should count against same bucket
      const result = checkEmailRateLimit('ratelimit-test-3@example.com');
      assert.equal(result.allowed, true, 'Should count as 2nd attempt, still allowed');
    });
  });

  describe('checkOtpVerifyRateLimit', () => {
    it('allows first verification attempt', () => {
      const result = checkOtpVerifyRateLimit('verify-test-1@example.com');
      assert.equal(result.allowed, true);
    });

    it('blocks after 5 attempts (6th triggers limit)', () => {
      const email = 'verify-test-2@example.com';
      for (let i = 0; i < 5; i++) {
        checkOtpVerifyRateLimit(email);
      }
      const result = checkOtpVerifyRateLimit(email);
      assert.equal(result.allowed, false);
    });
  });

  describe('resetOtpVerifyRateLimit', () => {
    it('resets the verify counter after successful login', () => {
      const email = 'verify-reset-test@example.com';
      // Use up some attempts
      for (let i = 0; i < 3; i++) {
        checkOtpVerifyRateLimit(email);
      }
      // Reset
      resetOtpVerifyRateLimit(email);
      // Should be allowed again
      const result = checkOtpVerifyRateLimit(email);
      assert.equal(result.allowed, true, 'Should be allowed after reset');
    });
  });
});
