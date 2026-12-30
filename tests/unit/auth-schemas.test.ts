/**
 * Unit tests for auth Zod schemas.
 * Tests emailSchema and otpSchema validation.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { emailSchema, otpSchema } from '../../src/modules/auth/auth.schemas.js';

describe('Auth Schemas', () => {
  describe('emailSchema', () => {
    it('accepts valid email', () => {
      const result = emailSchema.safeParse({ email: 'user@example.com' });
      assert.equal(result.success, true);
    });

    it('rejects missing email', () => {
      const result = emailSchema.safeParse({});
      assert.equal(result.success, false);
    });

    it('rejects empty email', () => {
      const result = emailSchema.safeParse({ email: '' });
      assert.equal(result.success, false);
    });

    it('rejects invalid email format', () => {
      const result = emailSchema.safeParse({ email: 'not-an-email' });
      assert.equal(result.success, false);
    });

    it('rejects email without domain', () => {
      const result = emailSchema.safeParse({ email: 'user@' });
      assert.equal(result.success, false);
    });

    it('accepts email with subdomain', () => {
      const result = emailSchema.safeParse({ email: 'user@mail.example.com' });
      assert.equal(result.success, true);
    });

    it('accepts email with plus addressing', () => {
      const result = emailSchema.safeParse({ email: 'user+tag@example.com' });
      assert.equal(result.success, true);
    });
  });

  describe('otpSchema', () => {
    it('accepts valid email + 6-digit code', () => {
      const result = otpSchema.safeParse({ email: 'user@example.com', code: '123456' });
      assert.equal(result.success, true);
    });

    it('rejects missing code', () => {
      const result = otpSchema.safeParse({ email: 'user@example.com' });
      assert.equal(result.success, false);
    });

    it('rejects code with less than 6 digits', () => {
      const result = otpSchema.safeParse({ email: 'user@example.com', code: '12345' });
      assert.equal(result.success, false);
    });

    it('rejects code with more than 6 digits', () => {
      const result = otpSchema.safeParse({ email: 'user@example.com', code: '1234567' });
      assert.equal(result.success, false);
    });

    it('rejects non-numeric 6-char code', () => {
      const result = otpSchema.safeParse({ email: 'user@example.com', code: 'abcdef' });
      assert.equal(result.success, false);
    });

    it('rejects missing email', () => {
      const result = otpSchema.safeParse({ code: '123456' });
      assert.equal(result.success, false);
    });

    it('rejects both fields missing', () => {
      const result = otpSchema.safeParse({});
      assert.equal(result.success, false);
    });
  });
});
