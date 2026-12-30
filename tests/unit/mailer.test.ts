/**
 * Unit tests for the mailer's log masking (audit finding 11).
 *
 * Production mail logs stay in the container log indefinitely; they must not
 * become a list of everyone who logged in.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { maskEmail } from '../../src/utils/mailer.js';

describe('maskEmail', () => {
  it('keeps the first letter and the domain', () => {
    assert.equal(maskEmail('tim@school.example'), 't***@school.example');
  });

  it('hides the length of the local part', () => {
    assert.equal(maskEmail('a@x.nl'), 'a***@x.nl');
    assert.equal(maskEmail('averyverylongname@x.nl'), 'a***@x.nl');
  });

  it('uses the last @ for quoted local parts', () => {
    assert.equal(maskEmail('"a@b"@x.nl'), '"***@x.nl');
  });

  it('fully masks anything that is not an address', () => {
    assert.equal(maskEmail('nonsense'), '***');
    assert.equal(maskEmail('@x.nl'), '***');
  });
});
