import { NextResponse } from 'next/server';
import { getCafeSettings, updateCafeSettings } from '@/lib/store';
import { verifyAuthHeaderOrCookie } from '@/lib/auth';
import { checkRateLimit, getClientIdentifier, rateLimitProfiles } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const clientKey = getClientIdentifier(request, 'settings_get');
    const rate = checkRateLimit(clientKey, rateLimitProfiles.settingsPolling.maxRequests, rateLimitProfiles.settingsPolling.windowMs);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many settings requests. Please wait a moment.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rate.resetInMs / 1000)) } }
      );
    }

    const full = await getCafeSettings();

    // Sanitize sensitive credentials from public response
    const sanitized = {
      cafeName: full.cafeName,
      tagline: full.tagline,
      address: full.address,
      contactPhone: full.contactPhone,
      currencySymbol: full.currencySymbol,
      gstPercent: full.gstPercent,
      christmasOfferEnabled: false, // Disable the retired offer in older open tabs.
      isOpen: full.isOpen,
      closedMessage: full.closedMessage,
      geofencingEnabled: full.geofencingEnabled,
      cafeLatitude: full.cafeLatitude,
      cafeLongitude: full.cafeLongitude,
      geofenceRadiusMeters: full.geofenceRadiusMeters,
      allowTakeawayWithoutGeofence: full.allowTakeawayWithoutGeofence ?? false,
      geofenceDevMode: full.geofenceDevMode ?? false,
      tableKeyValidationStrict: full.tableKeyValidationStrict ?? true,
      tableSessionTimeoutMinutes: full.tableSessionTimeoutMinutes ?? 120,
      urlCleansingEnabled: full.urlCleansingEnabled ?? true,
      sessionIsolationEnabled: full.sessionIsolationEnabled ?? true,
      requireCustomerPhone: full.requireCustomerPhone ?? true,
      requireCustomerName: full.requireCustomerName ?? true,
      allowCustomerFlatInput: full.allowCustomerFlatInput ?? true,
      minOrderAmount: full.minOrderAmount ?? 0,
      maxItemsPerOrder: full.maxItemsPerOrder ?? 25,
      orderCooldownSeconds: full.orderCooldownSeconds ?? 10,
      kitchenSoundEnabled: full.kitchenSoundEnabled ?? true,
      warningTimeMinutes: full.warningTimeMinutes ?? 10,
      dangerTimeMinutes: full.dangerTimeMinutes ?? 15,
      allowOrderCancellation: full.allowOrderCancellation ?? true,
    };

    return NextResponse.json({ success: true, settings: sanitized });
  } catch (error) {
    console.error('API GET /api/settings error:', error);
    return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 });
  }
}

export const PATCH = auditStaffMutation(handlePATCH);
async function handlePATCH(request: Request) {
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required.' }, { status: 401 });
  }

  try {
    const body = await request.json();
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid settings body' }, { status: 400 });
    }
    if (body.adminPin !== undefined && !String(body.adminPin).trim()) {
      return NextResponse.json({ error: 'Master Admin PIN cannot be empty' }, { status: 400 });
    }
    if (body.gstPercent !== undefined) {
      const gst = Number(body.gstPercent);
      if (isNaN(gst) || gst < 0 || gst > 100) {
        return NextResponse.json({ error: 'GST percent must be between 0 and 100' }, { status: 400 });
      }
      body.gstPercent = gst;
    }
    if (body.geofenceRadiusMeters !== undefined) {
      const rad = Number(body.geofenceRadiusMeters);
      if (isNaN(rad) || rad < 10 || rad > 10000) {
        return NextResponse.json({ error: 'Geofence radius must be between 10 and 10000 meters' }, { status: 400 });
      }
      body.geofenceRadiusMeters = rad;
    }
    const updated = await updateCafeSettings(body);
    return NextResponse.json({ success: true, settings: updated });
  } catch (error) {
    console.error('API PATCH /api/settings error:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}

import { auditStaffMutation } from '@/lib/staffMutation';
