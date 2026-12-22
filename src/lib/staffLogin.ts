import { after, NextResponse } from 'next/server';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { findStaffUserByIdentifier } from '@/lib/staffUsers';
import { isAuditOwner, staffRoles } from '@/lib/auditAccess';
import { supabaseServer } from '@/lib/supabaseServer';
import { checkRateLimit, getClientIdentifier } from '@/lib/rateLimit';
import { addAuditLog, recordStaffSignIn } from '@/lib/store';
import { getTokenFromRequest, verifyToken, signToken, STAFF_SESSION_VERSION } from '@/lib/auth';

const deriveKey = promisify(scrypt);
const lifetime = 30 * 24 * 60 * 60;

export async function staffLogin(request: Request, role: 'admin' | 'kitchen') {
  const body = await request.json().catch(() => ({}));
  const cookieName = 'oz_' + role + '_token';
  let email: string;
  let user;
  if (body.action === 'renew') {
    const identity = verifyToken(getTokenFromRequest(request, cookieName) || '');
    if (!identity?.email || (identity.role !== role && !(role === 'admin' && identity.role === 'floor'))) return NextResponse.json({error:'Session expired'}, {status:401});
    email = identity.email;
    user = await findStaffUserByIdentifier(email);
  } else {
    const rate = checkRateLimit(getClientIdentifier(request, 'staff_login'), 20, 60000);
    if (!rate.allowed) return NextResponse.json({error:'Please try again in a minute.'}, {status:429});
    email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const denied = () => NextResponse.json({error:'Incorrect email or password for this panel.'}, {status:401});
    if (!staffRoles(email).length || typeof body.password !== 'string' || body.password.length > 256) return denied();
    const credentialKey = 'staff_login_v4:' + email;
    const [config, profile] = await Promise.all([
      supabaseServer?.from('cafe_settings').select('value').eq('key', credentialKey).maybeSingle(),
      findStaffUserByIdentifier(email),
    ]);
    user = profile;
    const credential = config?.data?.value;
    if (!credential?.salt || !credential?.hash) return NextResponse.json({error:'Staff sign-in is unavailable.'}, {status:503});
    const actual = await deriveKey(body.password, credential.salt, 64) as Buffer;
    const expected = Buffer.from(credential.hash, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return denied();
  }
  if (!user) return NextResponse.json({error:'Unknown staff account'}, {status:401});
  const sessionRole = role === 'admin' && !isAuditOwner(email) ? 'floor' : role;
  const token = signToken({role:sessionRole, email, name:user.name, staffSession:STAFF_SESSION_VERSION, exp:Date.now() + lifetime * 1000});
  if (body.action !== 'renew') {
    await recordStaffSignIn(email, role);
    after(async () => {
      await addAuditLog({actor:role, action:role === 'admin' ? 'AUTH_ADMIN_SUCCESS' : 'AUTH_KITCHEN_SUCCESS', details:`Staff sign-in: ${email}`});
    });
  }
  const response = NextResponse.json({success:true, staff:{...user, masterPin:undefined}, token});
  if (body.action !== 'renew' && !isAuditOwner(email)) {
    const otherCookie = role === 'kitchen' ? 'oz_admin_token' : 'oz_kitchen_token';
    const previous = verifyToken(getTokenFromRequest(request, otherCookie) || '');
    if (previous?.email && previous.email !== email) response.cookies.delete(otherCookie);
    response.cookies.delete('oz_audit_token');
  }
  response.cookies.set(cookieName, token, {httpOnly:true, secure:process.env.NODE_ENV === 'production', sameSite:'lax', path:'/', maxAge:lifetime});
  return response;
}
