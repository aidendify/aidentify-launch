// ENV-1.1: a placeholder left in .env (keyyyy) is removed from the environment, so it behaves as "not set".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearPlaceholders, realKey, PLACEHOLDER_KEY, SECRET_LIKE } from '../lib/placeholders.js';
import * as llm from '../lib/llm.js';

test('placeholders in credential-like variables are removed, and only their names are reported', () => {
  const env = {
    GOOGLE_CLIENT_ID: 'keyyyy', GOOGLE_CLIENT_SECRET: 'keyyyy', COMPOSIO_API_KEY: 'KEYYYY', TAVILY_API_KEY: ' keyyy ', SESSION_SECRET: 'keyyyy',
    DATABASE_URL: 'keyyyy', SLACK_BOT_TOKEN: 'changeme', ADMIN_EMAIL: 'replace-me', ADMIN_PASSWORD: 'keyyyy', VERCEL_TOKEN: 'your-key-here', CRON_SECRET: 'xxxxxxxx',
  };
  const cleared = clearPlaceholders(env);
  assert.deepEqual(cleared, ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'COMPOSIO_API_KEY', 'CRON_SECRET', 'DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET', 'SLACK_BOT_TOKEN', 'TAVILY_API_KEY', 'VERCEL_TOKEN']);
  assert.deepEqual(env, {}, 'every one of them is gone from the environment');
});
test('real values, empty values and unrelated variables are left alone', () => {
  const env = { GOOGLE_CLIENT_ID: '1234-abc.apps.googleusercontent.com', SESSION_SECRET: 'a'.repeat(64), DATABASE_URL: 'postgres://u:p@host/db', OPENROUTER_API_KEY: 'sk-or-v1-abc', COMPOSIO_API_KEY: '',
    AI_PROVIDER: 'keyyyy', PORT: 'todo', BRAND_NAME: 'placeholder', SLACK_OWNER_USER_ID: 'U0123ABCD', TAVILY_API_KEY: 'tvly-abc', OPENAI_API_KEY: 'or' };
  const before = { ...env };
  assert.deepEqual(clearPlaceholders(env), []);
  assert.deepEqual(env, before, 'nothing changed (a variable that is not credential-like is never touched, whatever it holds)');
});
test('the rule is the same one the AI code uses, and the name filter covers every key the file asks for', () => {
  assert.equal(llm.realKey, realKey); assert.equal(llm.PLACEHOLDER_KEY, PLACEHOLDER_KEY);
  for (const no of ['', '  ', undefined, 'keyyy', 'keyyyy', 'KEYYYYY', 'changeme', 'xxx', 'todo']) assert.equal(realKey(no), false, JSON.stringify(no));
  for (const yes of ['sk-abc', 'or', 'a1b2c3', 'postgres://x']) assert.equal(realKey(yes), true, yes);
  for (const n of ['OPENROUTER_API_KEY', 'SESSION_SECRET', 'DATABASE_URL', 'ADMIN_PASSWORD', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'COMPOSIO_API_KEY', 'TAVILY_API_KEY', 'VERCEL_TOKEN', 'SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN', 'CRON_SECRET', 'ADMIN_EMAIL', 'SLACK_ACCOUNT_EMAIL', 'SLACK_OWNER_USER_ID']) assert.ok(SECRET_LIKE.test(n), n + ' is covered');
});
test('with the default argument it works on process.env, and a placeholder is then really unset', () => {
  process.env.ZZ_TEST_TOKEN = 'keyyyy'; process.env.ZZ_TEST_NOTE = 'keyyyy';
  try { assert.deepEqual(clearPlaceholders(), ['ZZ_TEST_TOKEN']); assert.equal(process.env.ZZ_TEST_TOKEN, undefined); assert.equal(process.env.ZZ_TEST_NOTE, 'keyyyy'); }
  finally { delete process.env.ZZ_TEST_TOKEN; delete process.env.ZZ_TEST_NOTE; }
});
