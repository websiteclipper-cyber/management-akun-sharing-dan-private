import bcrypt from 'bcryptjs';
import { supabaseAdmin } from '@/lib/supabase';
import {
  checkResellerRequestRateLimit,
  createResellerAuthAbortSignal,
  getResellerClientIp,
} from '@/lib/resellerAuthSecurity';
import { hashResellerResetToken } from '@/lib/resellerPinReset';

function invalidLink() {
  return Response.json({ error: 'Link reset tidak berlaku atau sudah digunakan. Minta link baru ke admin.' }, { status: 410 });
}

export async function POST(request: Request) {
  const rate = checkResellerRequestRateLimit(`pin-reset:${getResellerClientIp(request)}`);
  if (rate.limited) {
    return Response.json({ error: 'Terlalu banyak percobaan. Silakan coba lagi sebentar.' }, {
      status: 429,
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
    });
  }

  try {
    const body = await request.json().catch(() => null);
    const token = body?.token;
    const pin = body?.new_pin;
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return invalidLink();
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      return Response.json({ error: 'PIN baru harus terdiri dari 6 angka.' }, { status: 400 });
    }

    const tokenHash = hashResellerResetToken(token);
    // Skip bcrypt for unknown or expired links. The transaction rechecks the link before using it.
    const { data: link, error: lookupError } = await supabaseAdmin.from('reseller_pin_resets')
      .select('reseller_id')
      .eq('token_hash', tokenHash)
      .gt('expires_at', new Date().toISOString())
      .abortSignal(createResellerAuthAbortSignal())
      .maybeSingle();
    if (lookupError) throw new Error('Could not read reseller PIN reset');
    if (!link) return invalidLink();

    const { data: changed, error } = await supabaseAdmin.rpc('set_reseller_pin', {
      p_reseller_id: link.reseller_id,
      p_pin_hash: await bcrypt.hash(pin, 10),
      p_token_hash: tokenHash,
    }).abortSignal(createResellerAuthAbortSignal());
    if (error) throw new Error('Could not save reseller PIN');
    if (!changed) return invalidLink();

    return Response.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'PIN belum bisa disimpan. Silakan coba lagi.' }, { status: 503 });
  }
}
