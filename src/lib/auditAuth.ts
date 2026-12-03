import { getTokenFromRequest, verifyToken } from './auth';
import { isAuditOwner } from './auditAccess';

export function auditSession(request: Request) {
  const token = getTokenFromRequest(request, 'oz_admin_token');
  const identity = token ? verifyToken(token) : null;
  return identity?.role === 'admin' && isAuditOwner(identity.email) ? identity : null;
}

export function canReadAudits(request: Request): boolean {
  const identity = auditSession(request);
  if (!identity) return false;
  const cookieRequest = new Request(request.url, {headers: {cookie: request.headers.get('cookie') || ''}});
  const token = getTokenFromRequest(cookieRequest, 'oz_audit_token');
  const proof = token ? verifyToken(token) : null;
  return Boolean(proof?.auditVerified && proof.role === 'admin' && proof.email === identity.email);
}
