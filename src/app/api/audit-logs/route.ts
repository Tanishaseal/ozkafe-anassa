import { NextResponse } from 'next/server';
import { getAuditLogs, addAuditLog } from '@/lib/store';
import { verifyAuthHeaderOrCookie } from '@/lib/auth';
import { signToken } from '@/lib/auth';
import { auditSession, canReadAudits } from '@/lib/auditAuth';
import { findStaffUserByIdentifier, generateAndSendOtp, verifyStaffOtp } from '@/lib/staffUsers';
import { checkRateLimit, getClientIdentifier } from '@/lib/rateLimit';

export async function POST(request: Request) {
  const identity = auditSession(request);
  if (!identity?.email) return NextResponse.json({error: 'Audits are restricted to the two owners.'}, {status:403});
  const rate = checkRateLimit(getClientIdentifier(request, 'audit_otp'), 8, 60000);
  if (!rate.allowed) return NextResponse.json({error:'Too many attempts. Try again in a minute.'},{status:429});
  try {
    const {action, code} = await request.json();
    const owner = await findStaffUserByIdentifier(identity.email);
    if (!owner) return NextResponse.json({error:'Owner not found'},{status:403});
    // A separate challenge prevents a normal login OTP from unlocking audit logs.
    const challenge = {...owner, id: owner.id + ':audit'};
    if (action === 'send_code') {
      const result = await generateAndSendOtp(challenge, owner.email, 'admin');
      return NextResponse.json({success:true,message:result.message,previewOtp:result.previewOtp});
    }
    if (action !== 'verify_code' || typeof code !== 'string') return NextResponse.json({error:'Invalid request'},{status:400});
    const result = await verifyStaffOtp(challenge.id, code, 'admin');
    if (!result.valid) return NextResponse.json({error:result.reason},{status:400});
    await addAuditLog({actor:'admin',action:'AUTH_AUDIT_ACCESS',details:`${owner.name} (${owner.email}) verified their email and unlocked Audits & Logs for 30 minutes.`});
    const token = signToken({...identity,auditVerified:true,exp:Date.now()+30*60*1000});
    const response = NextResponse.json({success:true});
    response.cookies.set('oz_audit_token',token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/',maxAge:1800});
    return response;
  } catch {
    return NextResponse.json({error:'Unable to send or verify the email code. Check the email delivery configuration and retry.'},{status:503});
  }
}

export async function GET(request: Request) {
  // Guard: Only authenticated Admin can view audit logs
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required to view audit logs.' }, { status: 401 });
  }
  if (!canReadAudits(request)) return NextResponse.json({error:'Owner email verification is required.',code:'AUDIT_OTP_REQUIRED'},{status:403});

  try {
    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get('limit') || '50') || 50;
    const action = searchParams.get('action') || undefined;
    const actor = searchParams.get('actor') || undefined;
    const isCsv = searchParams.get('export') === 'csv';

    const logs = await getAuditLogs({ limit, action, actor });

    if (isCsv) {
      // Export audit logs to CSV
      const headers = ['Timestamp', 'Actor', 'Action', 'Details', 'IP Address', 'User Agent'];
      const rows = logs.map((l) => [
        `"${new Date(l.timestamp).toISOString()}"`,
        `"${l.actor}"`,
        `"${l.action}"`,
        `"${l.details.replace(/"/g, '""')}"`,
        `"${l.ipAddress || ''}"`,
        `"${(l.userAgent || '').replace(/"/g, '""')}"`,
      ]);

      const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      return new NextResponse(csvContent, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="anassa_audit_logs_${Date.now()}.csv"`,
        },
      });
    }

    return NextResponse.json({
      success: true,
      logs,
      count: logs.length,
    });
  } catch (error) {
    console.error('API /api/audit-logs error:', error);
    return NextResponse.json({ error: 'Failed to retrieve audit logs' }, { status: 500 });
  }
}
