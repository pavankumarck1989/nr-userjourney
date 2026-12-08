/**
 * Which kind of user a role is, whatever prefix the application gives it (UPXAgent, UPXAgentStaff,
 * SIQSupportStaff, Administrator ...): 'staff', 'client', 'agent' or '' for anything else.
 */
export function roleKind(role) {
  const r = String(role || '');
  if (/staff|support|admin/i.test(r)) return 'staff';
  if (/client|customer/i.test(r)) return 'client';
  if (/agent/i.test(r)) return 'agent';
  return '';
}
