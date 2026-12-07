import { NextResponse } from 'next/server';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { findStaffUserByIdentifier } from '@/lib/staffUsers';
import { NEW_KITCHEN_EMAIL, staffRoles } from '@/lib/auditAccess';
import { supabaseServer } from '@/lib/supabaseServer';
import { checkRateLimit, getClientIdentifier } from '@/lib/rateLimit';
import { addAuditLog } from '@/lib/store';
import { getTokenFromRequest, verifyToken, signToken, STAFF_SESSION_VERSION } from '@/lib/auth';

const deriveKey = promisify(scrypt);
const lifetime = 30 * 24 * 60 * 60;

export async function staffLogin(request: Request, role: 'admin' | 'kitchen') {
  const body = await request.json().catch(() => ({}));
  const cookieName = 'oz_' + role + '_token';
  let email: string;
  if (body.action === 'renew') {
    const identity = verifyToken(getTokenFromRequest(request, cookieName) || '');
    if (identity?.role !== role || !identity.email) return NextResponse.json({error:'Session expired'}, {status:401});
    email = identity.email;
  } else {
    const rate = checkRateLimit(getClientIdentifier(request, 'staff_login'), 20, 60000);
    if (!rate.allowed) return NextResponse.json({error:'Please try again in a minute.'}, {status:429});
    email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const denied = () => NextResponse.json({error:'Incorrect email or password for this panel.'}, {status:401});
    if (!staffRoles(email).includes(role) || typeof body.password !== 'string' || body.password.length > 256) return denied();
    const credentialKey = email === NEW_KITCHEN_EMAIL ? 'staff_password_scrypt:' + email : 'staff_password_scrypt';
    const config = await supabaseServer?.from('cafe_settings').select('value').eq('key', credentialKey).maybeSingle();
    const credential = config?.data?.value;
    if (!credential?.salt || !credential?.hash) return NextResponse.json({error:'Staff sign-in is unavailable.'}, {status:503});
    const actual = await deriveKey(body.password, credential.salt, 64) as Buffer;
    const expected = Buffer.from(credential.hash, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return denied();
  }
  const user = await findStaffUserByIdentifier(email);
  if (!user) return NextResponse.json({error:'Unknown staff account'}, {status:401});
  const token = signToken({role, email, name:user.name, staffSession:STAFF_SESSION_VERSION, exp:Date.now() + lifetime * 1000});
  if (body.action !== 'renew') {
    await addAuditLog({actor:role, action:role === 'admin' ? 'AUTH_ADMIN_SUCCESS' : 'AUTH_KITCHEN_SUCCESS', details:`Staff sign-in: ${email}`});
  }
  const response = NextResponse.json({success:true, staff:{...user, masterPin:undefined}, token});
  response.cookies.set(cookieName, token, {httpOnly:true, secure:process.env.NODE_ENV === 'production', sameSite:'lax', path:'/', maxAge:lifetime});
  return response;
}
