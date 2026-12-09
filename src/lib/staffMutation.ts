import { getTokenFromRequest, verifyToken } from './auth';
import { isAuditOwner } from './auditAccess';
import { addAuditLog } from './store';

/** Record the signed-in staff account before permitting a change. Only record
 * the operation and record ID; request bodies may contain private information. */
export function auditStaffMutation(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    const url = new URL(request.url);
    const kitchen = url.searchParams.get('panel') === 'kitchen' || request.headers.get('x-staff-panel') === 'kitchen';
    const cookies = kitchen ? ['oz_kitchen_token', 'oz_admin_token'] : ['oz_admin_token', 'oz_kitchen_token'];
    const identity = cookies.map(key => verifyToken(getTokenFromRequest(request, key) || ''))
      .find(token => token?.email && token.role !== 'table');
    if (!identity?.email || isAuditOwner(identity.email)) return handler(request);

    const body = request.headers.get('content-type')?.includes('application/json')
      ? await request.clone().json().catch(() => null) : null;
    const action = url.searchParams.get('action') || body?.action;
    const id = url.searchParams.get('id') || body?.orderId || body?.id;
    const description = [identity.email, request.method, url.pathname, action, id]
      .filter(value => typeof value === 'string').map(value => value.slice(0, 100)).join(' ');
    const actor = identity.role === 'kitchen' ? 'kitchen' : 'admin';
    await addAuditLog({actor, action:'STAFF_ACTIVITY', details:description + ' requested'});
    const response = await handler(request);
    await addAuditLog({actor, action:'STAFF_ACTIVITY', details:description + ' — HTTP ' + response.status});
    return response;
  };
}
