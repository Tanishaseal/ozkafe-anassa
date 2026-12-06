import { staffLogin } from '@/lib/staffLogin';
import { NextResponse } from 'next/server';
import { addAuditLog } from '@/lib/store';
import { verifyToken, getTokenFromRequest } from '@/lib/auth';
import { getStaffUsers } from '@/lib/staffUsers';

export async function GET(request: Request) {
  const token = getTokenFromRequest(request, 'oz_kitchen_token');
  if (token) {
    const payload = verifyToken(token);
    if (payload && (payload.role === 'kitchen' || payload.role === 'admin')) {
      const users = await getStaffUsers();
      const matched = users.find((u) => u.email.toLowerCase() === payload.email?.toLowerCase());

      return NextResponse.json({
        authenticated: true,
        staff: {
          id: matched?.id || 'kitchen_user',
          name: matched?.name || payload.name || 'Kitchen Staff',
          phone: matched?.phone || payload.phone || '',
          email: matched?.email || payload.email || '',
          badge: matched?.badge || 'Kitchen Station Lead',
          roles: matched?.roles || ['kitchen'],
          avatarInitials: matched?.avatarInitials || 'KS',
          avatarColor: matched?.avatarColor || '#15803D',
          hasCustomPin: matched?.hasCustomPin || false,
          preferences: matched?.preferences,
        },
      });
    }
  }
  return NextResponse.json({ authenticated: false }, { status: 401 });
}

export async function POST(request: Request) {
  return staffLogin(request, 'kitchen');
}

export async function DELETE(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || '127.0.0.1';
  const userAgent = (request.headers.get('user-agent') || 'Unknown').slice(0, 100);

  await addAuditLog({
    actor: 'kitchen',
    action: 'AUTH_LOGOUT',
    details: 'Kitchen staff logged out',
    ipAddress: ip,
    userAgent,
  });

  const response = NextResponse.json({ success: true, message: 'Kitchen logged out' });
  response.cookies.delete('oz_kitchen_token');
  return response;
}
