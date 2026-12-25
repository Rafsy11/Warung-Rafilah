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
const USERNAME_ALPHANUM_REGEX = /^(?=.*[a-z])(?=.*\d)[a-z0-9._-]{3,32}$/;
const PASSWORD_ALPHANUM_REGEX = /^(?=.*[A-Za-z])(?=.*\d).+$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_EMPLOYEE_PIN_LENGTH = 6;
const MIN_OWNER_PASSWORD_LENGTH = 8;
const MAX_PIN_LENGTH = 64;

/**
 * Returns the minimum password/PIN length required for a staff role.
 *
 * @param role - Target staff role.
 * @returns Minimum length (`8` for owner, `6` for cashier/warehouse).
 * @example
 * getMinPasswordLengthForRole('owner'); // 8
 */
export function getMinPasswordLengthForRole(role: ManageableStaffRole): number {
  return role === 'owner' ? MIN_OWNER_PASSWORD_LENGTH : MIN_EMPLOYEE_PIN_LENGTH;
}

/**
 * Validates a staff login username (letters, digits, dot, underscore, dash).
 * Employee accounts (`cashier`/`warehouse`) and new staff accounts must include both a letter and a digit.
 *
 * @param username - Normalized lowercase username candidate.
 * @param role - Target role (defaults to `'cashier'`).
 * @returns Indonesian error message when invalid, or `null` when valid.
 * @example
 * validateStaffUsername('kasir01', 'cashier'); // null
 */
export function validateStaffUsername(username: string, role: ManageableStaffRole = 'cashier'): string | null {
  if (!USERNAME_REGEX.test(username)) {
    return 'Username harus 3–32 karakter (huruf kecil, angka, titik, underscore, atau strip).';
  }
  if (!USERNAME_ALPHANUM_REGEX.test(username)) {
    return role === 'owner'
      ? 'Username pemilik baru wajib mengandung kombinasi minimal 1 huruf dan 1 angka (contoh: owner01).'
      : 'Username pegawai wajib mengandung huruf dan angka (contoh: kasir01 atau gudang1).';
  }
  return null;
}

/**
 * Validates a staff password or PIN for creation or reset.
 * Requires at least one letter and one digit, with role-specific minimum length.
 *
 * @param pin - Plaintext password/PIN candidate.
 * @param role - Target role.
 * @returns Indonesian error message when invalid, or `null` when valid.
 * @example
 * validateStaffPassword('K4sir1', 'cashier'); // null
 */
export function validateStaffPassword(pin: string, role: ManageableStaffRole): string | null {
  const minLen = getMinPasswordLengthForRole(role);
  if (pin.length < minLen || pin.length > MAX_PIN_LENGTH) {
    return role === 'owner'
      ? `Password Pemilik minimal ${minLen} karakter (kombinasi huruf dan angka).`
      : `Password / PIN pegawai minimal ${minLen} karakter (kombinasi huruf dan angka).`;
  }
  if (!PASSWORD_ALPHANUM_REGEX.test(pin)) {
    return 'Password / PIN wajib mengandung kombinasi minimal 1 huruf dan 1 angka.';
  }
  return null;
}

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
 * Validates and sanitizes a new staff account payload, including optional branch assignment
 * and strict alphanumeric username/password policy.
 *
 * @param raw - Unknown JSON body from client.
 * @returns Validated staff create payload or Indonesian error message.
 * @example
 * validateStaffCreateInput({ username: 'kasir1', full_name: 'Siti', role: 'cashier', pin: 'abc123', outlet_id: '00000000-0000-4000-8000-000000000002' });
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

  if (fullName.length < 2) {
    return { valid: false, error: 'Nama lengkap minimal 2 karakter.' };
  }
  if (!role) {
    return { valid: false, error: 'Role harus owner, cashier, atau warehouse.' };
  }
  const usernameError = validateStaffUsername(username, role);
  if (usernameError) {
    return { valid: false, error: usernameError };
  }
  const pinError = validateStaffPassword(pin, role);
  if (pinError) {
    return { valid: false, error: pinError };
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
    if (typeof input.pin !== 'string') {
      return { valid: false, error: 'Format password / PIN tidak valid.' };
    }
    const targetRole: ManageableStaffRole = patch.role ?? 'cashier';
    const pinError = validateStaffPassword(input.pin, targetRole);
    if (pinError) {
      return { valid: false, error: pinError };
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
