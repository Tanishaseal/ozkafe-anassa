import { getTokenFromRequest, verifyToken } from './auth';
import { isAuditOwner } from './auditAccess';

export function auditSession(request: Request) {
  const token = getTokenFromRequest(request, 'oz_admin_token');
  const identity = token ? verifyToken(token) : null;
  return identity?.role === 'admin' && isAuditOwner(identity.email) ? identity : null;
}

export function canReadAudits(request: Request): boolean {
  return Boolean(auditSession(request));
}
