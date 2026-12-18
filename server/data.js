import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { createSupabaseRepository } from './supabase-db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function resolveBackend(env = process.env) {
  const requested = String(env.DB_BACKEND || '').trim().toLowerCase();
  if (requested === 'sqlite' || requested === 'supabase') return requested;
  return env.SUPABASE_URL && env.SUPABASE_SECRET_KEY ? 'supabase' : 'sqlite';
}

export function createDataStore({ env = process.env, dbFile, seed = true } = {}) {
  const backend = resolveBackend(env);

  if (backend === 'supabase') {
    const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const secretKey = String(env.SUPABASE_SECRET_KEY || '').trim();
    if (!url || !secretKey) {
      throw new Error('Supabase is selected but SUPABASE_URL or SUPABASE_SECRET_KEY is missing.');
    }
    return {
      backend,
      label: `Supabase (${url})`,
      db: createSupabaseRepository({ url, secretKey }),
    };
  }

  const file = dbFile || env.DB_FILE || path.resolve(__dirname, '..', 'data', 'famiara.db');
  return {
    backend: 'sqlite',
    label: `SQLite (${file})`,
    db: createDatabase(file, { seed }),
  };
}
