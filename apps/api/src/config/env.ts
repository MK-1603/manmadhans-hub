import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(__dirname, '../../.env');
if (fs.existsSync(apiEnvPath)) {
  dotenv.config({ path: apiEnvPath });
} else {
  dotenv.config();
}

export const PORT = Number(process.env.PORT) || 4000;
export const VERSION = process.env.VERSION || 'v1';
export const ENV = process.env.NODE_ENV || 'development';
export const IS_PRODUCTION = ENV === 'production';

export function getJwtSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error('SESSION_SECRET environment variable must be set (minimum 16 characters).');
  }
  return secret;
}

export function getJwtExpiresIn(): string {
  return process.env.JWT_EXPIRES_IN || '24h';
}

export function getCorsOrigins(): string[] {
  const raw = process.env.CORS_ORIGIN || '';
  const parsed = raw
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter((o) => o && o !== '*');

  if (!IS_PRODUCTION && !parsed.includes('http://localhost:3000')) {
    parsed.push('http://localhost:3000');
  }
  return Array.from(new Set(parsed));
}

export function getClientUrl(): string {
  const origins = getCorsOrigins();
  if (process.env.CLIENT_URL) {
    return process.env.CLIENT_URL.replace(/\/$/, '');
  }
  if (origins.length > 0) {
    return origins[0];
  }
  return IS_PRODUCTION ? '' : 'http://localhost:3000';
}

export function getApiUrl(): string {
  const raw = process.env.API_URL || (IS_PRODUCTION ? '' : `http://localhost:${PORT}`);
  try {
    const parsed = new URL(raw);
    if (parsed.hostname === '127.0.0.1') {
      parsed.hostname = 'localhost';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return raw.replace(/\/$/, '');
  }
}

export function getVapidConfig(): { email: string; publicKey: string; privateKey: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const email = process.env.VAPID_EMAIL?.trim() || 'mailto:admin@hub.local';
  if (!publicKey || !privateKey) {
    return null;
  }
  return { email, publicKey, privateKey };
}
