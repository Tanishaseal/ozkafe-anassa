import { NextResponse } from 'next/server';
import { getAuditLogs } from '@/lib/store';
import { floorSession, verifyAuthHeaderOrCookie } from '@/lib/auth';
import { canReadAudits } from '@/lib/auditAuth';

export async function GET(request: Request) {
  // Guard: Only authenticated Admin can view audit logs
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    if (floorSession(request)) return NextResponse.json({ error: 'Owner access required.' }, { status: 403 });
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required to view audit logs.' }, { status: 401 });
  }
  if (!canReadAudits(request)) return NextResponse.json({error:'Owner access required.'},{status:403});

  try {
    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get('limit') || '50') || 50;
    const action = searchParams.get('action') || undefined;
    const actor = searchParams.get('actor') || undefined;
    const isCsv = searchParams.get('export') === 'csv';

    const records = await getAuditLogs({ limit, action, actor });
    const logs = records.map(log => ({
      ...log,
      details: log.details.replace(/\bsettledBy(?=:)/g, 'Payment recorded by'),
    }));

    if (isCsv) {
      // Export audit logs to CSV
      const headers = ['Timestamp', 'Actor', 'Action', 'Details', 'IP Address', 'User Agent'];
      const rows = logs.map((l) => [
        `"${new Date(l.timestamp).toISOString()}"`,
        `"${l.actor}"`,
        `"${l.action === 'BILL_SETTLED' ? 'PAYMENT_RECORDED' : l.action}"`,
        `"${l.details.replace(/"/g, '""')}"`,
        `"${l.ipAddress || ''}"`,
        `"${(l.userAgent || '').replace(/"/g, '""')}"`,
      ]);

      const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      return new NextResponse(csvContent, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'Content-Disposition': `attachment; filename="anassa_audit_logs_${Date.now()}.csv"`,
        },
      });
    }

    return NextResponse.json({
      success: true,
      logs,
      count: logs.length,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('API /api/audit-logs error:', error);
    return NextResponse.json({ error: 'Failed to retrieve audit logs' }, { status: 500 });
  }
}
