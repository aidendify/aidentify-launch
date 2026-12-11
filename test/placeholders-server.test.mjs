// ENV-1.2: a server started with the keyyyy placeholders from .env.example behaves as if those keys were never set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers.mjs';
import { clearPlaceholders } from '../lib/placeholders.js';
import { composioOn } from '../lib/composio.js';
import { slackConfigured } from '../lib/slack.js';

const PLACEHOLDERS = { GOOGLE_CLIENT_ID: 'keyyyy', GOOGLE_CLIENT_SECRET: 'keyyyy', COMPOSIO_API_KEY: 'keyyyy', TAVILY_API_KEY: 'keyyyy', SESSION_SECRET: 'keyyyy', DATABASE_URL: 'keyyyy', SLACK_BOT_TOKEN: 'keyyyy', SLACK_APP_TOKEN: 'keyyyy', VERCEL_TOKEN: 'keyyyy', CRON_SECRET: 'keyyyy', ADMIN_PASSWORD: 'keyyyy' };

test('a server with every placeholder set: no Google button, a generated session secret, the file store, and a startup note naming what to fill', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', ...PLACEHOLDERS });
  try {
    const p = await s.api('/api/auth/providers');
    assert.equal(p.status, 200);
    assert.equal(p.d.google, false, 'a placeholder client id must not switch Google sign-in on');
    const su = await s.api('/api/auth/signup', { email: 'owner@mybiz.test', name: 'Owner', password: 'Str0ng-pass-9!' });
    assert.ok(su.d && su.d.token, 'signing up works (a token is signed with the generated secret)');
    const secretFile = path.join(s.dir, 'data', 'session-secret');
    assert.ok(fs.existsSync(secretFile), 'SESSION_SECRET=keyyyy was dropped, so the server made its own secret');
    assert.notEqual(fs.readFileSync(secretFile, 'utf8').trim(), 'keyyyy');
    assert.ok(fs.existsSync(path.join(s.dir, 'data', 'kv.json')) || !/database|postgres/i.test(s.log().replace(/DATABASE_URL/g, '')), 'DATABASE_URL=keyyyy did not send the server looking for a Postgres host');
    const log = s.log();
    assert.match(log, /Not set yet/);
    for (const n of ['GOOGLE_CLIENT_ID', 'COMPOSIO_API_KEY', 'TAVILY_API_KEY', 'SESSION_SECRET', 'DATABASE_URL', 'SLACK_BOT_TOKEN']) assert.ok(log.includes(n), n + ' is named in the startup note');
  } finally { await s.stop(); }
});

test('a real Google client id still switches sign-in on, even next to a placeholder secret of another service', async () => {
  const s = await startServer({ RATE_LIMIT: 'off', GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-realvalue', COMPOSIO_API_KEY: 'keyyyy' });
  try { assert.equal((await s.api('/api/auth/providers')).d.google, true); } finally { await s.stop(); }
});

test('after clearing, Composio and Slack read as off in the same process', () => {
  const keep = { ...process.env };
  try {
    Object.assign(process.env, { COMPOSIO_API_KEY: 'keyyyy', SLACK_BOT_TOKEN: 'keyyyy', SLACK_APP_TOKEN: 'keyyyy', SLACK_OWNER_USER_ID: 'keyyyy', SLACK_ACCOUNT_EMAIL: 'keyyyy' });
    assert.equal(composioOn(), true, 'before: the placeholder counts as a key (this is the bug)');
    assert.deepEqual(clearPlaceholders(), ['COMPOSIO_API_KEY', 'SLACK_ACCOUNT_EMAIL', 'SLACK_APP_TOKEN', 'SLACK_BOT_TOKEN', 'SLACK_OWNER_USER_ID'].sort());
    assert.equal(composioOn(), false); assert.equal(slackConfigured(), false);
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
});
