export type ManageableStaffRole = 'owner' | 'cashier' | 'warehouse';

export const MANAGEABLE_STAFF_ROLES: readonly ManageableStaffRole[] = [
  'owner',
  'cashier',
  'warehouse',
] as const;

export interface StaffMember {
  id: string;
  username: string;
  full_name: string;
  role: string;
  is_active: boolean;
  outlet_id: string | null;
  outlet_name: string | null;
  created_at: string;
  updated_at?: string;
}

export interface StaffCreateInput {
  username: string;
  full_name: string;
  role: ManageableStaffRole;
  pin: string;
  outlet_id?: string | null;
}

export interface StaffUpdatePatch {
  full_name?: string;
  role?: ManageableStaffRole;
  pin?: string;
  is_active?: boolean;
  outlet_id?: string | null;
}

const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_PIN_LENGTH = 6;
const MAX_PIN_LENGTH = 64;

function isManageableRole(value: unknown): value is ManageableStaffRole {
  return (
    typeof value === 'string' &&
    MANAGEABLE_STAFF_ROLES.includes(value as ManageableStaffRole)
  );
}

function parseOutletIdField(raw: unknown): {
  valid: boolean;
  value: string | null;
  error?: string;
} {
  if (raw === null || raw === '') {
    return { valid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { valid: false, value: null, error: 'Format ID cabang tidak valid.' };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!UUID_REGEX.test(trimmed)) {
    return { valid: false, value: null, error: 'Format ID cabang harus UUID yang valid.' };
  }
  return { valid: true, value: trimmed };
}

/**
 * Validates and sanitizes a new staff account payload, including optional branch assignment.
 *
 * @param raw - Unknown JSON body from client.
 * @returns Validated staff create payload or Indonesian error message.
 * @example
 * validateStaffCreateInput({ username: 'kasir1', full_name: 'Siti', role: 'cashier', pin: '123456', outlet_id: '00000000-0000-4000-8000-000000000002' });
 */
export function validateStaffCreateInput(raw: unknown): {
  valid: boolean;
  data?: StaffCreateInput;
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Payload akun karyawan tidak valid.' };
  }
  const input = raw as Record<string, unknown>;
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  const fullName = typeof input.full_name === 'string' ? input.full_name.trim().slice(0, 100) : '';
  const role = isManageableRole(input.role) ? input.role : null;
  const pin = typeof input.pin === 'string' ? input.pin : '';

  if (!USERNAME_REGEX.test(username)) {
    return { valid: false, error: 'Username harus 3–32 karakter (huruf kecil, angka, titik, underscore, atau strip).' };
  }
  if (fullName.length < 2) {
    return { valid: false, error: 'Nama lengkap minimal 2 karakter.' };
  }
  if (!role) {
    return { valid: false, error: 'Role harus owner, cashier, atau warehouse.' };
  }
  if (pin.length < MIN_PIN_LENGTH || pin.length > MAX_PIN_LENGTH) {
    return { valid: false, error: `Password / PIN minimal ${MIN_PIN_LENGTH} karakter.` };
  }

  let outletId: string | null | undefined = undefined;
  if ('outlet_id' in input && input.outlet_id !== undefined) {
    const parsedOutlet = parseOutletIdField(input.outlet_id);
    if (!parsedOutlet.valid) {
      return { valid: false, error: parsedOutlet.error };
    }
    outletId = parsedOutlet.value;
    if (role !== 'owner' && outletId === null) {
      return { valid: false, error: 'Kasir dan Staf Gudang wajib ditempatkan pada cabang tertentu.' };
    }
  }

  return {
    valid: true,
    data: {
      username,
      full_name: fullName,
      role,
      pin,
      ...(outletId !== undefined ? { outlet_id: outletId } : {}),
    },
  };
}

/**
 * Validates a partial update payload for an existing staff account, including branch reassignment.
 *
 * @param raw - Unknown JSON body from client.
 * @returns Validated patch or Indonesian error message.
 * @example
 * validateStaffUpdateInput({ is_active: false, outlet_id: '00000000-0000-4000-8000-000000000002' });
 */
export function validateStaffUpdateInput(raw: unknown): {
  valid: boolean;
  patch?: StaffUpdatePatch;
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Payload pembaruan karyawan tidak valid.' };
  }
  const input = raw as Record<string, unknown>;
  const patch: StaffUpdatePatch = {};

  if ('full_name' in input) {
    const fullName = typeof input.full_name === 'string' ? input.full_name.trim().slice(0, 100) : '';
    if (fullName.length < 2) {
      return { valid: false, error: 'Nama lengkap minimal 2 karakter.' };
    }
    patch.full_name = fullName;
  }

  if ('role' in input) {
    if (!isManageableRole(input.role)) {
      return { valid: false, error: 'Role harus owner, cashier, atau warehouse.' };
    }
    patch.role = input.role;
  }

  if ('pin' in input && input.pin !== undefined && input.pin !== '') {
    if (typeof input.pin !== 'string' || input.pin.length < MIN_PIN_LENGTH || input.pin.length > MAX_PIN_LENGTH) {
      return { valid: false, error: `Password / PIN baru minimal ${MIN_PIN_LENGTH} karakter.` };
    }
    patch.pin = input.pin;
  }

  if ('is_active' in input) {
    if (typeof input.is_active !== 'boolean') {
      return { valid: false, error: 'Status is_active harus boolean.' };
    }
    patch.is_active = input.is_active;
  }

  if ('outlet_id' in input && input.outlet_id !== undefined) {
    const parsedOutlet = parseOutletIdField(input.outlet_id);
    if (!parsedOutlet.valid) {
      return { valid: false, error: parsedOutlet.error };
    }
    patch.outlet_id = parsedOutlet.value;
  }

  if (Object.keys(patch).length === 0) {
    return { valid: false, error: 'Tidak ada perubahan yang dikirim.' };
  }

  return { valid: true, patch };
}
