import { getAdminFromRequest, isSuperAdmin } from '@/lib/auth';
import { normalizeWhatsAppPhone } from '@/lib/phone';
import { createResellerAuthAbortSignal } from '@/lib/resellerAuthSecurity';
import { createResellerResetToken, hashResellerResetToken } from '@/lib/resellerPinReset';
import { supabaseAdmin } from '@/lib/supabase';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  try {
    const admin = await getAdminFromRequest(request);
    if (!admin) return Response.json({ error: 'Silakan masuk kembali sebagai admin.' }, { status: 401 });
    if (!isSuperAdmin(admin)) {
      return Response.json({ error: 'Hanya Super Admin yang dapat membuat link reset.' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const resellerId = body?.reseller_id;
    const phone = body?.phone;
    if (
      typeof resellerId !== 'string'
      || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(resellerId)
      || typeof phone !== 'string'
      || !normalizeWhatsAppPhone(phone)
    ) {
      return Response.json({ error: 'Data mitra atau nomor WhatsApp tidak valid.' }, { status: 400 });
    }

    const token = createResellerResetToken();
    const { data: expiresAt, error } = await supabaseAdmin.rpc('issue_reseller_pin_reset', {
      p_reseller_id: resellerId,
      p_phone: phone,
      p_token_hash: hashResellerResetToken(token),
    }).abortSignal(createResellerAuthAbortSignal());

    if (error) throw new Error('Could not issue reseller PIN reset');
    if (!expiresAt) {
      return Response.json({ error: 'Data mitra sudah berubah atau akun tidak aktif. Muat ulang daftar mitra.' }, { status: 409 });
    }

    return Response.json({
      reset_path: `/reseller/reset-pin#token=${token}`,
      expires_at: expiresAt,
    }, { headers: noStore });
  } catch {
    return Response.json({ error: 'Link reset belum bisa dibuat. Silakan coba lagi.' }, { status: 503 });
  }
}
