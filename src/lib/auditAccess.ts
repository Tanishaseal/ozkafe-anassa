export const AUDIT_OWNER_EMAILS = ['tanishaseal20@gmail.com', 'sonmarinventure@gmail.com'];
export const isAuditOwner = (email?: string) => AUDIT_OWNER_EMAILS.includes(email?.trim().toLowerCase() || '');
