import { NextResponse } from 'next/server';
import { verifyToken, getTokenFromRequest } from '@/lib/auth';
import { getStaffUsers, updateStaffProfile } from '@/lib/staffUsers';

function profileIdentity(request: Request) {
  const panel = new URL(request.url).searchParams.get('panel');
  for (const role of ['admin', 'kitchen'] as const) {
    if (panel && panel !== role) continue;
    const identity = verifyToken(getTokenFromRequest(request, 'oz_' + role + '_token') || '');
    if (identity?.email && (identity.role === role || (role === 'admin' && identity.role === 'floor'))) return identity;
  }
  return null;
}

export async function GET(request: Request) {
  const payload = profileIdentity(request);
  if (!payload) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const users = await getStaffUsers();
  const user = users.find((u) => u.email.toLowerCase() === payload.email?.toLowerCase());

  if (!user) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  return NextResponse.json({
    authenticated: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      roles: user.roles,
      badge: user.badge,
      hasCustomPin: user.hasCustomPin,
      avatarInitials: user.avatarInitials,
      avatarColor: user.avatarColor,
      preferences: user.preferences,
    },
  });
}

export const PATCH = auditStaffMutation(handlePATCH);
async function handlePATCH(request: Request) {
  const payload = profileIdentity(request);
  if (!payload) {
    return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
  }

  try {
    const users = await getStaffUsers();
    const user = users.find((u) => u.email.toLowerCase() === payload.email?.toLowerCase());
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const body = await request.json();
    const { name, phone, avatarColor, preferences } = body;
    if (body.newPin) return NextResponse.json({error:'PIN sign-in has been retired.'}, {status:400});

    // Update profile
    const updated = await updateStaffProfile(user.id, {
      name,
      phone,
      avatarColor,
      preferences,
    });

    return NextResponse.json({
      success: true,
      message: 'Account updated successfully!',
      user: updated ? { ...updated, masterPin: undefined } : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Update failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { auditStaffMutation } from '@/lib/staffMutation';
