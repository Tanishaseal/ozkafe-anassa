import { staffLogin } from '@/lib/staffLogin';
import { NextResponse } from 'next/server';
import { addAuditLog } from '@/lib/store';
import { verifyToken, getTokenFromRequest } from '@/lib/auth';
import { getStaffUsers } from '@/lib/staffUsers';

export async function GET(request: Request) {
  const token = getTokenFromRequest(request, 'oz_admin_token');
  if (token) {
    const payload = verifyToken(token);
    if (payload && (payload.role === 'admin' || payload.role === 'floor') && payload.email) {
      const emailNorm = payload.email.toLowerCase().trim();

      {
        const users = await getStaffUsers();
        const matched = users.find((u) => u.email.toLowerCase() === emailNorm);

        return NextResponse.json({
          authenticated: true,
          staff: {
            id: matched?.id || 'admin_user',
            name: matched?.name || payload.name || 'Floor Admin',
            phone: matched?.phone || payload.phone || '',
            email: emailNorm,
            badge: matched?.badge || 'Floor Admin',
            roles: matched?.roles || ['admin'],
            avatarInitials: matched?.avatarInitials || 'AD',
            avatarColor: matched?.avatarColor || '#5C381E',
            hasCustomPin: matched?.hasCustomPin || false,
            preferences: matched?.preferences,
          },
        });
      }
    }
  }
  return NextResponse.json({ authenticated: false }, { status: 401 });
}

export async function POST(request: Request) {
  return staffLogin(request, 'admin');
}

export async function DELETE(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || '127.0.0.1';
  const userAgent = (request.headers.get('user-agent') || 'Unknown').slice(0, 100);

  await addAuditLog({
    actor: 'admin',
    action: 'AUTH_LOGOUT',
    details: 'Admin logged out',
    ipAddress: ip,
    userAgent,
  });

  const response = NextResponse.json({ success: true, message: 'Logged out' });
  response.cookies.delete('oz_admin_token');
  response.cookies.delete('oz_audit_token');
  return response;
}
