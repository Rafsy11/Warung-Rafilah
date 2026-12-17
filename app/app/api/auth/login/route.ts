import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import * as crypto from 'crypto';
import { rateLimiter, RATE_LIMITS, getRateLimitActor } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { validateRequest, loginSchema } from '@/lib/validation';
import { getJwtSecret } from '@/lib/runtime-env';

const JWT_SECRET = getJwtSecret();
const SESSION_DURATION_DEFAULT_SEC = 60 * 60 * 24;
const SESSION_DURATION_REMEMBER_SEC = 60 * 60 * 24 * 30;

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);
  
  try {
    // Parse & validate input
    const body = await req.json();
    const validation = validateRequest(loginSchema, body);
    
    if (!validation.success) {
      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: validation.error
      });
      return NextResponse.json(
        { error: { code: 'validation_error', message: validation.error } },
        { status: 400 }
      );
    }

    const { username, pin, rememberMe } = validation.data;
    const normalizedUsername = username.trim().toLowerCase();
    const sessionDurationSec = rememberMe
      ? SESSION_DURATION_REMEMBER_SEC
      : SESSION_DURATION_DEFAULT_SEC;

    // 1. Client/IP rate limit (15 attempts per 5 mins) without collapsing LAN terminals into ip:unknown
    const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
    const ipRateLimitKey = `login:${actorBucket}`;
    if (rateLimiter.isRateLimited(ipRateLimitKey, 15, RATE_LIMITS.LOGIN.windowMs)) {
      const retryAfter = rateLimiter.getTimeUntilReset(ipRateLimitKey, RATE_LIMITS.LOGIN.windowMs);
      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'IP rate limit exceeded',
        metadata: { username }
      });
      return NextResponse.json(
        { 
          error: { 
            code: 'rate_limited', 
            message: `Terlalu banyak percobaan dari IP ini. Tunggu ${retryAfter} detik.` 
          } 
        },
        { 
          status: 429,
          headers: { 'Retry-After': retryAfter.toString() }
        }
      );
    }

    // 2. Account-specific rate limit (5 attempts per 5 mins)
    const rateLimitKey = `login:account:${normalizedUsername}`;
    if (rateLimiter.isRateLimited(rateLimitKey, RATE_LIMITS.LOGIN.limit, RATE_LIMITS.LOGIN.windowMs)) {
      const retryAfter = rateLimiter.getTimeUntilReset(rateLimitKey, RATE_LIMITS.LOGIN.windowMs);
      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'User rate limit exceeded',
        metadata: { username }
      });
      return NextResponse.json(
        { 
          error: { 
            code: 'rate_limited', 
            message: `Terlalu banyak percobaan untuk akun ini. Coba lagi dalam ${retryAfter} detik.` 
          } 
        },
        { 
          status: 429,
          headers: { 'Retry-After': retryAfter.toString() }
        }
      );
    }

    // Always perform exactly one expensive comparison, including unknown accounts.
    const lookup = await pool.query(
      'SELECT id, username, full_name, role, pin_hash, is_active FROM core.users WHERE LOWER(username) = $1 LIMIT 1',
      [normalizedUsername]
    );
    const candidate = lookup.rows[0];
    const dummyHash = '$2a$12$e8Y5lqfQvM1wS5YgC6eIquP9lC6dC0x7.hEaL1lG6qJ2bC8kL4e2G';
    const verified = await pool.query('SELECT crypt($1,$2) = $2 AS valid', [pin,candidate?.pin_hash || dummyHash]);
    const rows = candidate?.is_active && verified.rows[0].valid ? [candidate] : [];
    if (rows.length === 0) {
      const remaining = rateLimiter.getRemainingAttempts(rateLimitKey, RATE_LIMITS.LOGIN.limit, RATE_LIMITS.LOGIN.windowMs);

      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'Invalid credentials',
        metadata: { username, remaining_attempts: remaining }
      });
      
      return NextResponse.json(
        { 
          error: { 
            code: 'invalid_credentials', 
            message: `Username atau password salah.${remaining <= 2 && remaining > 0 ? ` Sisa percobaan: ${remaining} kali.` : ''}` 
          } 
        },
        { 
          status: 401,
          headers: {
            'X-RateLimit-Remaining': remaining.toString()
          }
        }
      );
    }

    const user = rows[0];

    // Sign JWT manually (no external lib dependency)
    const header     = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payloadObj = {
      sub:       user.id,
      username:  user.username,
      full_name: user.full_name,
      role:      user.role,
      jti:       crypto.randomUUID(),
      exp:       Math.floor(Date.now() / 1000) + sessionDurationSec,
    };
    const payload   = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    const signature = crypto
      .createHmac('sha256', JWT_SECRET)
      .update(`${header}.${payload}`)
      .digest('base64url');
    const token = `${header}.${payload}.${signature}`;

    await pool.query('INSERT INTO core.sessions(token_hash,user_id,expires_at) VALUES ($1,$2,to_timestamp($3))', [crypto.createHash('sha256').update(token).digest('hex'),user.id,payloadObj.exp]);
    await pool.query('DELETE FROM core.sessions WHERE expires_at < now()');
    // Reset rate limits on successful login
    rateLimiter.reset(rateLimitKey);

    
    // Log successful login
    await logAudit({
      user_id: user.id,
      action: 'login_success',
      ip_address: ip,
      user_agent: userAgent,
      status: 'success',
      metadata: { username: user.username, role: user.role }
    });
    
    const res = NextResponse.json({
      user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role },
    });

    const forwardedProto = req.headers.get('x-forwarded-proto');
    const cfVisitor = req.headers.get('cf-visitor');
    const isHttps = forwardedProto === 'https' || (cfVisitor && cfVisitor.includes('https')) || new URL(req.url).protocol === 'https:';

    res.cookies.set(process.env.SESSION_COOKIE_NAME || 'pos_session', token, {
      httpOnly: true,
      secure:   isHttps || process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path:     '/',
      maxAge:   sessionDurationSec,
    });


    return res;
  } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
    console.error("Login API Error:", err);
    return NextResponse.json(
      { error: { code: 'internal_error', message: 'Terjadi kesalahan server.' } },
      { status: 500 }
    );
  }
}
