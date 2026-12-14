export type ManageableStaffRole = 'owner' | 'cashier';

export interface StaffMember {
  id: string;
  username: string;
  full_name: string;
  role: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface StaffCreateInput {
  username: string;
  full_name: string;
  role: ManageableStaffRole;
  pin: string;
}

export interface StaffUpdatePatch {
  full_name?: string;
  role?: ManageableStaffRole;
  pin?: string;
  is_active?: boolean;
}

const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;
const MIN_PIN_LENGTH = 6;
const MAX_PIN_LENGTH = 64;

/**
 * Validates and sanitizes a new staff account payload.
 *
 * @param raw - Unknown JSON body from client.
 * @returns Validated staff create payload or Indonesian error message.
 * @example
 * validateStaffCreateInput({ username: 'kasir1', full_name: 'Siti', role: 'cashier', pin: '123456' });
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
  const role = input.role === 'owner' || input.role === 'cashier' ? input.role : null;
  const pin = typeof input.pin === 'string' ? input.pin : '';

  if (!USERNAME_REGEX.test(username)) {
    return { valid: false, error: 'Username harus 3–32 karakter (huruf kecil, angka, titik, underscore, atau strip).' };
  }
  if (fullName.length < 2) {
    return { valid: false, error: 'Nama lengkap minimal 2 karakter.' };
  }
  if (!role) {
    return { valid: false, error: 'Role harus owner atau cashier.' };
  }
  if (pin.length < MIN_PIN_LENGTH || pin.length > MAX_PIN_LENGTH) {
    return { valid: false, error: `Password / PIN minimal ${MIN_PIN_LENGTH} karakter.` };
  }

  return {
    valid: true,
    data: { username, full_name: fullName, role, pin },
  };
}

/**
 * Validates a partial update payload for an existing staff account.
 *
 * @param raw - Unknown JSON body from client.
 * @returns Validated patch or Indonesian error message.
 * @example
 * validateStaffUpdateInput({ is_active: false });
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
    if (input.role !== 'owner' && input.role !== 'cashier') {
      return { valid: false, error: 'Role harus owner atau cashier.' };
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

  if (Object.keys(patch).length === 0) {
    return { valid: false, error: 'Tidak ada perubahan yang dikirim.' };
  }

  return { valid: true, patch };
}
