import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

try { process.loadEnvFile(`${ROOT}.env`); } catch (e) { if (e.code !== 'ENOENT') throw e; }

const env = process.env;

export const config = {
  port: Number(env.PORT || 4100),
  brain: env.BRAIN || 'auto',
  managerPin: env.MANAGER_PIN || '9999',
  dayCloseAt: env.DAY_CLOSE_AT || '',
  dbPath: env.DB_PATH || `${ROOT}data/kirana.db`,
  ollama: { url: (env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, ''), model: env.OLLAMA_MODEL || 'qwen3.5:4b' },
  cloud: { url: (env.CLOUD_BASE_URL || '').replace(/\/$/, ''), key: env.CLOUD_API_KEY || '', model: env.CLOUD_MODEL || '' }
};

export const LIMITS = {
  autoDiscount: 5,
  maxDiscount: 20,
  autoRefund: 20000,
  maxOffer: 25,
  maxQty: 500
};
