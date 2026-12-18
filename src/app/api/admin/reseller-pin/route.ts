import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase';
import bcrypt from 'bcryptjs';
import { getAdminFromRequest, isSuperAdmin } from '@/lib/auth';
import { createResellerAuthAbortSignal } from '@/lib/resellerAuthSecurity';

export async function POST(request: Request) {
  const admin = await getAdminFromRequest(request);
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isSuperAdmin(admin)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => null);
    const resellerId = body?.reseller_id;
    const newPin = typeof body?.new_pin === 'string' ? body.new_pin.trim() : '';
    if (typeof resellerId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(resellerId) || !newPin) {
      return NextResponse.json({ error: 'reseller_id dan new_pin wajib diisi' }, { status: 400 });
    }

    if (newPin.length < 4 || newPin.length > 20 || Buffer.byteLength(newPin) > 72) {
      return NextResponse.json({ error: 'PIN harus antara 4–20 karakter' }, { status: 400 });
    }

    const { data: changed, error } = await supabase.rpc('set_reseller_pin', {
      p_reseller_id: resellerId,
      p_pin_hash: await bcrypt.hash(newPin, 10),
    }).abortSignal(createResellerAuthAbortSignal());

    if (error) {
      return NextResponse.json({ error: 'Gagal menyimpan PIN.' }, { status: 503 });
    }
    if (!changed) return NextResponse.json({ error: 'Mitra tidak ditemukan.' }, { status: 404 });

    return NextResponse.json({ success: true, message: 'PIN berhasil diubah' });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan PIN.' }, { status: 503 });
  }
}
