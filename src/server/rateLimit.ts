import net from 'node:net';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { authRateLimits } from '../db/schema.ts';

class MinimalRedisClient {
  private url: URL | null = null;

  constructor(redisUrl?: string) {
    if (redisUrl && redisUrl.startsWith('redis://')) {
      try {
        this.url = new URL(redisUrl);
      } catch {
        this.url = null;
      }
    }
  }

  get enabled(): boolean {
    return this.url !== null;
  }

  async command(...args: (string | number)[]): Promise<string | number | null> {
    if (!this.url) return null;
    const host = this.url.hostname || '127.0.0.1';
    const port = Number(this.url.port || 6379);
    const password = this.url.password ? decodeURIComponent(this.url.password) : null;

    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port });
      socket.setTimeout(1500);
      let buffer = '';
      let authed = !password;

      const encode = (parts: (string | number)[]) =>
        `*${parts.length}\r\n` +
        parts.map((p) => {
          const s = String(p);
          return `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
        }).join('');

      socket.on('connect', () => {
        if (password) {
          socket.write(encode(['AUTH', password]));
        } else {
          socket.write(encode(args));
        }
      });

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (!authed && buffer.includes('\r\n')) {
          const firstLine = buffer.split('\r\n')[0];
          if (firstLine.startsWith('+OK')) {
            authed = true;
            buffer = '';
            socket.write(encode(args));
            return;
          }
          socket.destroy();
          resolve(null);
          return;
        }
        if (buffer.endsWith('\r\n')) {
          socket.end();
          if (buffer.startsWith(':')) {
            resolve(Number(buffer.slice(1).trim()));
          } else if (buffer.startsWith('$-1')) {
            resolve(null);
          } else if (buffer.startsWith('$')) {
            const lines = buffer.split('\r\n');
            resolve(lines[1] ?? null);
          } else if (buffer.startsWith('+')) {
            resolve(buffer.slice(1).trim());
          } else {
            resolve(null);
          }
        }
      });

      socket.on('error', () => {
        socket.destroy();
        resolve(null);
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve(null);
      });
    });
  }
}

export const redisClient = new MinimalRedisClient(process.env['REDIS_URL']);

export async function checkRateLimit(key: string): Promise<{ allowed: boolean; retryAfterSec: number }> {
  // Prefer Redis when configured and reachable
  if (redisClient.enabled) {
    const blocked = await redisClient.command('GET', `rl:block:${key}`);
    if (blocked) {
      const ttl = await redisClient.command('TTL', `rl:block:${key}`);
      const sec = typeof ttl === 'number' && ttl > 0 ? ttl : 30;
      return { allowed: false, retryAfterSec: sec };
    }
  }

  // Persistent PostgreSQL fallback
  try {
    const rows = await db.select().from(authRateLimits).where(eq(authRateLimits.key, key)).limit(1);
    const row = rows[0];
    if (row?.blockedUntil && row.blockedUntil.getTime() > Date.now()) {
      const retryAfterSec = Math.ceil((row.blockedUntil.getTime() - Date.now()) / 1000);
      return { allowed: false, retryAfterSec };
    }
  } catch (err) {
    console.error('Rate limit check error:', err);
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function recordAuthFailure(key: string): Promise<{ blockedUntil: Date | null; attempts: number }> {
  let attempts = 1;
  if (redisClient.enabled) {
    const r = await redisClient.command('INCR', `rl:att:${key}`);
    if (typeof r === 'number') {
      attempts = r;
      await redisClient.command('EXPIRE', `rl:att:${key}`, 900);
      if (attempts >= 5) {
        const lockSec = Math.min(900, 30 * Math.pow(2, attempts - 5));
        await redisClient.command('SETEX', `rl:block:${key}`, Math.round(lockSec), '1');
      }
    }
  }

  try {
    const existing = await db.select().from(authRateLimits).where(eq(authRateLimits.key, key)).limit(1);
    const prevAttempts = existing[0]?.attempts ?? 0;
    attempts = Math.max(attempts, prevAttempts + 1);
    let blockedUntil: Date | null = null;
    if (attempts >= 5) {
      const lockMs = Math.min(15 * 60 * 1000, 30 * 1000 * Math.pow(2, attempts - 5));
      blockedUntil = new Date(Date.now() + lockMs);
    }
    await db
      .insert(authRateLimits)
      .values({ key, attempts, blockedUntil, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: authRateLimits.key,
        set: { attempts, blockedUntil, updatedAt: new Date() },
      });
    return { blockedUntil, attempts };
  } catch (err) {
    console.error('Rate limit record error:', err);
    return { blockedUntil: null, attempts };
  }
}

export async function clearAuthFailures(key: string): Promise<void> {
  if (redisClient.enabled) {
    await redisClient.command('DEL', `rl:att:${key}`, `rl:block:${key}`);
  }
  try {
    await db.delete(authRateLimits).where(eq(authRateLimits.key, key));
  } catch (err) {
    console.error('Rate limit clear error:', err);
  }
}
