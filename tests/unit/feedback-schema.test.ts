/**
 * Unit tests for the feedback submission schema.
 * Validates trimming, length bounds, the optional reply address and key stripping.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { feedbackSchema, MAX_FEEDBACK_LENGTH } from '../../src/modules/feedback/feedback.schemas.js';

describe('feedbackSchema', () => {
  describe('message', () => {
    it('trims surrounding whitespace', () => {
      const result = feedbackSchema.safeParse({ message: '  hello  ' });
      assert.equal(result.success, true);
      assert.equal(result.data?.message, 'hello');
    });

    it('rejects an empty message', () => {
      assert.equal(feedbackSchema.safeParse({ message: '' }).success, false);
    });

    it('rejects a whitespace-only message', () => {
      assert.equal(feedbackSchema.safeParse({ message: '   \n\t ' }).success, false);
    });

    it('rejects a missing message', () => {
      assert.equal(feedbackSchema.safeParse({}).success, false);
    });

    it('accepts a message at the maximum length', () => {
      const result = feedbackSchema.safeParse({ message: 'a'.repeat(MAX_FEEDBACK_LENGTH) });
      assert.equal(result.success, true);
    });

    it('rejects a message over the maximum length', () => {
      const result = feedbackSchema.safeParse({ message: 'a'.repeat(MAX_FEEDBACK_LENGTH + 1) });
      assert.equal(result.success, false);
    });

    it('accepts multi-line and Unicode content', () => {
      const message = 'Lijn verdwijnt 🚇\nna opslaan';
      const result = feedbackSchema.safeParse({ message });
      assert.equal(result.success, true);
      assert.equal(result.data?.message, message);
    });
  });

  describe('email', () => {
    it('accepts an omitted email', () => {
      assert.equal(feedbackSchema.safeParse({ message: 'hi' }).success, true);
    });

    it('accepts an empty email (the form always posts the field)', () => {
      const result = feedbackSchema.safeParse({ message: 'hi', email: '' });
      assert.equal(result.success, true);
      assert.equal(result.data?.email, '');
    });

    it('accepts a valid email', () => {
      const result = feedbackSchema.safeParse({ message: 'hi', email: 'user@example.com' });
      assert.equal(result.success, true);
      assert.equal(result.data?.email, 'user@example.com');
    });

    it('rejects a malformed email', () => {
      assert.equal(feedbackSchema.safeParse({ message: 'hi', email: 'not-an-email' }).success, false);
    });
  });

  describe('unknown keys', () => {
    it('strips extra fields such as the Turnstile token', () => {
      const result = feedbackSchema.safeParse({
        message: 'hi',
        'cf-turnstile-response': 'token',
        role: 'ADMIN',
      });
      assert.equal(result.success, true);
      assert.deepEqual(Object.keys(result.data!).sort(), ['message']);
    });
  });
});
