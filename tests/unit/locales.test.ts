/** Every visible text exists in all five languages, with the same placeholders. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const LANGUAGES = ['nl', 'en', 'de', 'fr', 'es'];

const texts = Object.fromEntries(LANGUAGES.map((language) => [
  language,
  JSON.parse(fs.readFileSync(`public/frontend/locales/${language}.json`, 'utf8')) as Record<string, string>,
]));
const placeholders = (text: string) => (text.match(/\{\{.*?\}\}/g) ?? []).sort();

describe('locale files', () => {
  for (const language of LANGUAGES.slice(1)) {
    it(`${language} has the same keys and placeholders as nl`, () => {
      assert.deepEqual(Object.keys(texts[language]!).sort(), Object.keys(texts['nl']!).sort());
      for (const [key, text] of Object.entries(texts['nl']!)) {
        assert.deepEqual(placeholders(texts[language]![key]!), placeholders(text), key);
      }
    });
  }

  it('has no empty texts', () => {
    for (const language of LANGUAGES) {
      for (const [key, text] of Object.entries(texts[language]!)) assert.ok(text.trim(), `${language}: ${key}`);
    }
  });
});
