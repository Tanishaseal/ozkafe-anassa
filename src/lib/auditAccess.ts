export const AUDIT_OWNER_EMAILS = ['tanishaseal20@gmail.com', 'sonmarinventure@gmail.com'];
export const NEW_KITCHEN_EMAIL = 'primerolexyt704@gmail.com';
export const isAuditOwner = (email?: string) => AUDIT_OWNER_EMAILS.includes(email?.trim().toLowerCase() || '');

export function staffRoles(email?: string): ('admin' | 'kitchen')[] {
  if (isAuditOwner(email)) return ['admin', 'kitchen'];
  return ['mamonix109@gmail.com', NEW_KITCHEN_EMAIL].includes(email?.trim().toLowerCase() || '') ? ['kitchen'] : [];
}
