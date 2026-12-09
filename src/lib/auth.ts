import crypto from 'crypto';
import { staffRoles } from './auditAccess';

export const STAFF_SESSION_VERSION = 4;

function sessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) throw new Error('SESSION_SECRET must be configured in production');
  return 'anassa-local-development-only';
}

export interface TokenPayload {
  role: 'admin' | 'floor' | 'kitchen' | 'table';
  tableNumber?: number | string;
  sessionId?: string;
  name?: string;
  phone?: string;
  email?: string;
  auditVerified?: boolean;
  staffSession?: number;
  exp: number; // Unix timestamp ms
}

/**
 * Generate a cryptographically signed HMAC-SHA256 token
 */
export function signToken(payload: TokenPayload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', sessionSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${signature}`;
}

/**
 * Verify and decode an HMAC-SHA256 signed token
 */
export function verifyToken(token: string): TokenPayload | null {
  if (!token || !token.includes('.')) return null;

  const [data, signature] = token.split('.');
  if (!data || !signature) return null;

  const expectedSignature = crypto
    .createHmac('sha256', sessionSecret())
    .update(data)
    .digest('base64url');

  // Timing-safe comparison to prevent timing attacks
  try {
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSignature);
    const isSignatureValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

    if (!isSignatureValid) return null;

    const payload: TokenPayload = JSON.parse(
      Buffer.from(data, 'base64url').toString('utf-8')
    );

    // Check expiration
    if (!Number.isFinite(payload.exp) || Date.now() >= payload.exp || !['admin', 'floor', 'kitchen', 'table'].includes(payload.role)) {
      return null;
    }

    if (payload.role !== 'table') {
      const roles = staffRoles(payload.email);
      if (payload.staffSession !== STAFF_SESSION_VERSION) return null;
      if (payload.role === 'floor' ? !roles.includes('kitchen') || roles.includes('admin') : !roles.includes(payload.role)) return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Generate a tamper-proof Table QR Token for a specific table
 */
export function generateTableQRToken(tableNumber: number | string, secretKey: string): string {
  const payload = {
    table: String(tableNumber),
    keyHash: crypto.createHash('sha256').update(secretKey).digest('hex').substring(0, 16),
    ts: Date.now(),
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secretKey + sessionSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

/**
 * Validate a Table QR Token against the table's registered secret key
 */
export function verifyTableQRToken(tableNumber: number | string, secretKey: string, token: string): boolean {
  if (!token || !token.includes('.')) return false;

  const [data, sig] = token.split('.');
  if (!data || !sig) return false;

  try {
    const expectedSig = crypto
      .createHmac('sha256', secretKey + sessionSecret())
      .update(data)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    const isValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

    if (!isValid) return false;

    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8'));
    return String(parsed.table) === String(tableNumber);
  } catch {
    return false;
  }
}

/**
 * Helper to inspect cookie string or Next.js Request cookies for role
 */
export function floorSession(request: Request) {
  const identity = verifyToken(getTokenFromRequest(request, 'oz_admin_token') || '');
  return identity?.role === 'floor' ? identity : null;
}

export function verifyAuthHeaderOrCookie(request: Request, allowedRoles: ('admin' | 'kitchen')[]): boolean {
  // 1. Check Authorization Bearer header
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const payload = verifyToken(token);
    if (payload) {
      if (payload.role === 'admin' || allowedRoles.includes(payload.role as 'admin' | 'kitchen')) {
        return true;
      }
    }
  }

  // 2. Check Cookie header
  const cookieHeader = request.headers.get('cookie') || '';
  const cookies = parseCookies(cookieHeader);

  // Admin cookie grants both admin & kitchen (except mamonix109@gmail.com who is strictly prohibited from admin)
  if (cookies.oz_admin_token) {
    const payload = verifyToken(cookies.oz_admin_token);
    if (payload && payload.role === 'admin') {
      return true;
    }
  }

  // Kitchen cookie grants kitchen role
  if (allowedRoles.includes('kitchen') && cookies.oz_kitchen_token) {
    const payload = verifyToken(cookies.oz_kitchen_token);
    if (payload && (payload.role === 'kitchen' || payload.role === 'admin')) return true;
  }

  // 3. Check query param for SSE EventSource connections (browsers cannot set headers on EventSource)
  try {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get('token') || url.searchParams.get('auth');
    if (queryToken) {
      const payload = verifyToken(queryToken);
      if (payload) {
        if (payload.role === 'admin' || allowedRoles.includes(payload.role as 'admin' | 'kitchen')) {
          return true;
        }
      }
    }
  } catch {
    // ignore
  }

  return false;
}

/**
 * Extract token from Authorization header, query param, or specific cookie
 */
export function getTokenFromRequest(request: Request, cookieName: string): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7);
  }
  try {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get('token') || url.searchParams.get('auth');
    if (queryToken) return queryToken;
  } catch {
    // ignore
  }
  const cookieHeader = request.headers.get('cookie') || '';
  const cookies = parseCookies(cookieHeader);
  return cookies[cookieName] || null;
}

/**
 * Extract table session payload from request
 */
export function getTableSessionFromRequest(request: Request, tableNumber: number | string): TokenPayload | null {
  const cookieHeader = request.headers.get('cookie') || '';
  const cookies = parseCookies(cookieHeader);
  const cookieName = `oz_tbl_session_${tableNumber}`;

  const token = cookies[cookieName] || request.headers.get('x-table-session');
  if (!token) return null;

  const payload = verifyToken(token);
  if (payload && payload.role === 'table' && String(payload.tableNumber) === String(tableNumber)) {
    return payload;
  }
  return null;
}

function parseCookies(cookieString: string): Record<string, string> {
  const list: Record<string, string> = {};
  cookieString.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    if (parts.length >= 2) {
      const name = parts[0]?.trim();
      const val = parts.slice(1).join('=').trim();
      if (name) { try { list[name] = decodeURIComponent(val); } catch { /* Ignore malformed cookies. */ } }
    }
  });
  return list;
}
