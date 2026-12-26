export function requireProductionEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (value) {
    return value;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} is required in production`);
  }

  return '';
}

const MIN_PRODUCTION_JWT_SECRET_LEN = 32;
const FORBIDDEN_SECRET_PREFIXES = ['placeholder_build', 'fallback_dev_secret', 'change_me'];

export function getJwtSecret(): string {
  const value = process.env.JWT_SECRET?.trim();
  if (value) {
    if (process.env.NODE_ENV === 'production') {
      const lower = value.toLowerCase();
      if (
        value.length < MIN_PRODUCTION_JWT_SECRET_LEN ||
        FORBIDDEN_SECRET_PREFIXES.some(prefix => lower.startsWith(prefix))
      ) {
        throw new Error(
          `JWT_SECRET tidak aman untuk produksi (minimal ${MIN_PRODUCTION_JWT_SECRET_LEN} karakter acak, bukan placeholder).`
        );
      }
    }
    return value;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET is required in production');
  }

  return 'fallback_dev_secret';
}
