/**
 * Unit tests for organization service functions.
 * Tests parseOrgConfig and reserved slug validation.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOrgConfig,
  getAllowedEmailDomains,
  emailMatchesDomains,
} from '../../src/modules/organization/organization.service.js';

describe('Organization Service', () => {
  describe('parseOrgConfig', () => {
    it('parses valid JSON config', () => {
      const result = parseOrgConfig('{"maxMapsPerUser":50}');
      assert.deepEqual(result, { maxMapsPerUser: 50 });
    });

    it('returns empty object for empty JSON', () => {
      const result = parseOrgConfig('{}');
      assert.deepEqual(result, {});
    });

    it('returns empty object for invalid JSON', () => {
      const result = parseOrgConfig('not-json');
      assert.deepEqual(result, {});
    });

    it('returns empty object for empty string', () => {
      const result = parseOrgConfig('');
      assert.deepEqual(result, {});
    });

    it('handles nested config objects', () => {
      const config = JSON.stringify({
        applicationConfig: { defaultColor: '#ff0000' },
        maxMapsPerUser: 100,
      });
      const result = parseOrgConfig(config);
      assert.deepEqual(result, {
        applicationConfig: { defaultColor: '#ff0000' },
        maxMapsPerUser: 100,
      });
    });
  });

  describe('getAllowedEmailDomains', () => {
    it('is empty (open organization) when the key is missing or empty', () => {
      assert.deepEqual(getAllowedEmailDomains({}), []);
      assert.deepEqual(getAllowedEmailDomains(undefined), []);
      assert.deepEqual(getAllowedEmailDomains({ allowedEmailDomains: [] }), []);
    });

    it('normalizes case, whitespace and a leading @', () => {
      assert.deepEqual(
        getAllowedEmailDomains({ allowedEmailDomains: [' School.EXAMPLE ', '@student.school.example'] }),
        ['school.example', 'student.school.example'],
      );
    });

    it('accepts a comma-separated string from hand-written config', () => {
      assert.deepEqual(getAllowedEmailDomains({ allowedEmailDomains: 'a.nl, b.com' }), ['a.nl', 'b.com']);
    });

    it('drops entries that are not domain names', () => {
      assert.deepEqual(
        getAllowedEmailDomains({ allowedEmailDomains: ['ok.nl', 'no spaces.nl', 42, 'nodot', null] }),
        ['ok.nl'],
      );
    });
  });

  describe('emailMatchesDomains', () => {
    const domains = ['school.example'];

    it('matches the domain itself', () => {
      assert.equal(emailMatchesDomains('tim@school.example', domains), true);
    });

    it('matches subdomains', () => {
      assert.equal(emailMatchesDomains('tim@student.school.example', domains), true);
    });

    it('rejects look-alikes', () => {
      assert.equal(emailMatchesDomains('tim@notschool.example', domains), false);
      assert.equal(emailMatchesDomains('tim@school.example.evil.com', domains), false);
      assert.equal(emailMatchesDomains('school.example@evil.com', domains), false);
    });
  });
});
