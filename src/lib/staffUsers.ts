import { NEW_KITCHEN_EMAIL, staffRoles } from './auditAccess';
import { StaffUser } from './types';
import { supabaseServer, isSupabaseConfigured, assertStorageConfigured } from './supabaseServer';

// ── CLEAN BASELINE AUTHORIZED USERS ──
export const INITIAL_STAFF_USERS: StaffUser[] = [
  {
    id: 'user_primerolexyt704', email: NEW_KITCHEN_EMAIL, phone: '',
    name: 'Kitchen Staff', roles: ['kitchen'], badge: 'Kitchen Staff',
    avatarInitials: 'KS', avatarColor: '#15803D', masterPin: '', hasCustomPin: false,
  },
  {
    id: 'user_tanisha',
    email: 'tanishaseal20@gmail.com',
    phone: '8902159596',
    name: 'Tanisha Seal',
    roles: ['admin', 'kitchen'], // Master owner access for Admin & Kitchen
    badge: 'Super Admin & Founder',
    masterPin: '',
    hasCustomPin: false,
    avatarInitials: 'TS',
    avatarColor: '#5C381E',
    preferences: {
      theme: 'light',
      soundEnabled: true,
    },
  },
  {
    id: 'user_sonmarinventure', email: 'sonmarinventure@gmail.com', phone: '',
    name: 'Sonmarin Venture', roles: ['admin', 'kitchen'], badge: 'Owner',
    masterPin: '', hasCustomPin: false, avatarInitials: 'SV', avatarColor: '#5C381E',
  },
  {
    id: 'user_mamoni',
    email: 'mamonix109@gmail.com',
    phone: '6289418003',
    name: 'Mamoni',
    roles: ['kitchen'],
    badge: 'Kitchen Lead',
    masterPin: '',
    hasCustomPin: false,
    avatarInitials: 'M',
    avatarColor: '#15803D',
    preferences: {
      theme: 'light',
      soundEnabled: true,
    },
  },
];

// In-memory cache for fast access & zero-latency lookups
const globalStore = globalThis as unknown as {
  __anassa_staff_users?: StaffUser[];
};

if (!globalStore.__anassa_staff_users) {
  globalStore.__anassa_staff_users = [...INITIAL_STAFF_USERS];
}


/**
 * Retrieve all registered staff users from Supabase or memory
 * Strictly filters out any foreign or legacy user records
 */
export async function getStaffUsers(): Promise<StaffUser[]> {
  assertStorageConfigured();
  if (isSupabaseConfigured && supabaseServer) {
    try {
      const { data, error } = await supabaseServer
        .from('cafe_settings')
        .select('value')
        .eq('key', 'staff_users_config')
        .maybeSingle().throwOnError();

      if (!error && data?.value && Array.isArray(data.value) && data.value.length > 0) {
        const dbUsers: StaffUser[] = data.value.filter((u: StaffUser) => staffRoles(u.email).length).map((u: StaffUser) => ({ ...u, roles: staffRoles(u.email) }));

        const merged: StaffUser[] = [...INITIAL_STAFF_USERS];
        for (const u of dbUsers) {
          const idx = merged.findIndex((m) => m.email.toLowerCase() === u.email.toLowerCase());
          if (idx >= 0) merged[idx] = { ...merged[idx], ...u };
          else merged.push(u);
        }
        globalStore.__anassa_staff_users = merged;
        return merged;
      }
    } catch (err) {
      throw err;
    }
  }

  return globalStore.__anassa_staff_users || INITIAL_STAFF_USERS;
}


/**
 * Save staff users list to Supabase & memory
 */
export async function saveStaffUsers(users: StaffUser[]): Promise<void> {
  const sanitized = users.filter(u => staffRoles(u.email).length).map(u => ({ ...u, roles: staffRoles(u.email) }));

  assertStorageConfigured();

  if (isSupabaseConfigured && supabaseServer) {
    try {
      await supabaseServer.from('cafe_settings').upsert({
        key: 'staff_users_config',
        value: sanitized,
        updated_at: new Date().toISOString(),
      }).throwOnError();
    } catch (err) {
      throw err;
    }
  }
  globalStore.__anassa_staff_users = sanitized;
}

// Updates only become visible locally after the durable write succeeds.
/**
 * Find an approved staff profile by email.
 */
export async function findStaffUserByIdentifier(rawId: string): Promise<StaffUser | null> {
  const email = rawId.trim().toLowerCase();
  return (await getStaffUsers()).find(user => user.email.toLowerCase() === email) ?? null;
}

/**
 * Update staff user profile & preferences
 */
export async function updateStaffProfile(userId: string, updates: Partial<StaffUser>): Promise<StaffUser | null> {
  const users = await getStaffUsers();
  const target = users.find((u) => u.id === userId);
  if (!target) return null;

  if (updates.name && updates.name.trim()) {
    target.name = updates.name.trim();
    // Auto-update initials
    const parts = target.name.split(' ').filter(Boolean);
    if (parts.length >= 2) {
      target.avatarInitials = `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    } else if (parts.length === 1) {
      target.avatarInitials = parts[0].slice(0, 2).toUpperCase();
    }
  }
  if (updates.phone !== undefined) target.phone = updates.phone.trim();
  if (updates.avatarColor) target.avatarColor = updates.avatarColor;
  if (updates.preferences) {
    target.preferences = {
      ...target.preferences,
      ...updates.preferences,
    };
  }

  await saveStaffUsers(users);
  return target;
}
