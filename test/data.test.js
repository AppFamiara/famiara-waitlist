import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDataStore, resolveBackend } from '../server/data.js';

test('resolveBackend auto-detects Supabase only when both values are present', () => {
  assert.equal(resolveBackend({}), 'sqlite');
  assert.equal(resolveBackend({ SUPABASE_URL: 'https://example.supabase.co' }), 'sqlite');
  assert.equal(resolveBackend({ SUPABASE_SECRET_KEY: 'sb_secret_test' }), 'sqlite');
  assert.equal(
    resolveBackend({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test',
    }),
    'supabase'
  );
  assert.equal(
    resolveBackend({
      DB_BACKEND: 'sqlite',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test',
    }),
    'sqlite'
  );
  assert.equal(resolveBackend({ DB_BACKEND: 'supabase' }), 'supabase');
});

test('createDataStore falls back to SQLite and serves the starter ideas', async () => {
  const store = createDataStore({ env: {}, dbFile: ':memory:' });
  assert.equal(store.backend, 'sqlite');
  assert.match(store.label, /^SQLite /);

  const ideas = await store.db.listSuggestions();
  assert.equal(ideas.length, 4);
  assert.equal(ideas.every((idea) => idea.isTeam), true);
  await store.db.close();
});

test('createDataStore builds a Supabase store when the keys are present', async () => {
  const store = createDataStore({
    env: {
      SUPABASE_URL: 'https://example.supabase.co/',
      SUPABASE_SECRET_KEY: 'sb_secret_test',
    },
  });
  assert.equal(store.backend, 'supabase');
  assert.equal(store.label, 'Supabase (https://example.supabase.co)');
  await store.db.close();
});

test('createDataStore explains what is missing when Supabase is forced without keys', () => {
  assert.throws(
    () =>
      createDataStore({
        env: { DB_BACKEND: 'supabase', SUPABASE_URL: 'https://example.supabase.co' },
      }),
    /SUPABASE_SECRET_KEY/
  );
});
