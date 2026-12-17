import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { apiError } from '@/lib/api/response';

export async function GET(req: Request) {
  const userId = req.headers.get('x-user-id');
  const userRole = req.headers.get('x-user-role');

  if (!userId || !userRole) {
    return apiError('unauthorized', 'Not logged in', 401);
  }

  try {
    const { rows } = await db.query(
      'SELECT id, username, full_name, role FROM core.users WHERE id = $1 AND is_active = true LIMIT 1',
      [userId]
    );
    if (rows.length === 0) {
      return apiError('unauthorized', 'Sesi tidak valid.', 401);
    }
    const user = rows[0];
    return NextResponse.json({
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
    });
  } catch (err) {
    console.error('auth/me GET error:', err);
    return NextResponse.json({ id: userId, role: userRole });
  }
}
