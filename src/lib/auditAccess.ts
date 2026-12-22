export const AUDIT_OWNER_EMAILS = ['tanishaseal20@gmail.com', 'sonmarinventure@gmail.com', 'sknishanali25@gmail.com'];
export const isAuditOwner = (email?: string) => AUDIT_OWNER_EMAILS.includes(email?.trim().toLowerCase() || '');

export function staffRoles(email?: string): ('admin' | 'kitchen')[] {
  if (isAuditOwner(email)) return ['admin', 'kitchen'];
  return email?.trim().toLowerCase() === 'mamonix109@gmail.com' ? ['kitchen'] : [];
}
