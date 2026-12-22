import assert from 'node:assert/strict';
import { test } from 'node:test';
import { language } from '../src/language.ts';
import { critical } from '../src/critical.ts';
import { Intent } from '../src/intent.ts';

test('locale precedence and fallback', () => {
  const pick = (env: NodeJS.ProcessEnv) => language(env).text('en', 'ru');
  assert.equal(pick({}), 'en');
  assert.equal(pick({ LANG: 'ru_RU.UTF-8' }), 'ru');
  assert.equal(pick({ LANG: 'ru', LC_MESSAGES: 'de_DE' }), 'en');
  assert.equal(pick({ LC_ALL: 'ru-RU', LC_MESSAGES: 'en' }), 'ru');
  assert.equal(pick({ OMP_AUTO_LANG: 'en', LC_ALL: 'ru' }), 'en');
  assert.equal(pick({ OMP_AUTO_LANG: 'fr', LANG: 'ru' }), 'en');
});
for (const lang of ['ru', 'en']) test(`${lang}: translated risk with both instruction languages`, () => {
  const ui = language({ OMP_AUTO_LANG: lang });
  const risk = critical('bash', { command: 'rm draft' });
  assert.ok(risk);
  assert.equal(ui.reason(risk), lang === 'ru' ? 'Безвозвратное удаление файлов' : 'Permanent file deletion');
  for (const text of ['Do not delete files.', 'Не удаляй файлы.']) {
    const intent = new Intent();
    intent.submit(text, 'interactive');
    intent.deliver(text);
    assert.equal(intent.predict('bash', risk), 'deny');
  }
});
