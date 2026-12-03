import { NextResponse } from 'next/server';
import { resolveAssignmentCredentials, type AdminOrderCredential, type AssignmentCredentialOverride } from '@/lib/assignmentCredentials';
import { getAdminFromRequest, isSuperAdmin } from '@/lib/auth';
import { decrypt, encrypt } from '@/lib/crypto';
import { readJsonBody } from '@/lib/publicApiSecurity';
import { supabaseAdmin } from '@/lib/supabase';

const ASSIGNMENT_SELECT = `
  *,
  stock_account:stock_accounts!inner(
    account_identifier, account_secret_encrypted, two_factor_secret_encrypted, profile_info, pin_info
  )
`;

function json(data: Record<string, unknown>, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

type StockCredentials = AssignmentCredentialOverride & { profile_info: string | null; pin_info: string | null };

function summarize(row: {
  id: number;
  updated_at: string;
  credential_override: AssignmentCredentialOverride | null;
  stock_account: StockCredentials | StockCredentials[];
}, delivery?: { canDecrypt: boolean }): AdminOrderCredential {
  const stockAccount = Array.isArray(row.stock_account) ? row.stock_account[0] : row.stock_account;
  const credentials = resolveAssignmentCredentials(stockAccount, row.credential_override);
  const summary: AdminOrderCredential = {
    id: row.id,
    updatedAt: row.updated_at,
    accountIdentifier: credentials.account_identifier ?? '',
    hasTwoFactor: Boolean(credentials.two_factor_secret_encrypted),
  };
  if (!delivery) return summary;

  if (delivery.canDecrypt && credentials.account_secret_encrypted) {
    try {
      summary.password = decrypt(credentials.account_secret_encrypted);
    } catch {
      // WhatsApp can still show the other account details if a password cannot be decrypted.
    }
  }
  return { ...summary, profileInfo: stockAccount.profile_info, pinInfo: stockAccount.pin_info };
}

function activeAssignments(orderId: number) {
  return supabaseAdmin.from('account_assignments').select(ASSIGNMENT_SELECT)
    .eq('order_id', orderId)
    .eq('status', 'active')
    .gt('expired_at', new Date().toISOString());
}

export async function GET(request: Request) {
  try {
    const admin = await getAdminFromRequest(request);
    if (!admin) return json({ error: 'Unauthorized' }, 401);

    const params = new URL(request.url).searchParams;
    const orderId = Number(params.get('orderId'));
    if (!validId(orderId)) return json({ error: 'ID pesanan tidak valid.' }, 400);
    const delivery = params.get('delivery') === 'whatsapp' ? { canDecrypt: isSuperAdmin(admin) } : undefined;

    const { data, error } = await activeAssignments(orderId).order('id');
    if (error) return json({ error: 'Akun pesanan gagal dimuat.' }, 500);
    return json({ accounts: (data ?? []).map(row => summarize(row, delivery)) });
  } catch {
    return json({ error: 'Akun pesanan gagal dimuat.' }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    if (!(await getAdminFromRequest(request))) return json({ error: 'Unauthorized' }, 401);

    const body = await readJsonBody<Record<string, unknown> | null>(request, 64 * 1024);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Data edit tidak valid.' }, 400);
    const { orderId, assignmentId, expectedUpdatedAt, accountIdentifier, password, twoFactor } = body;

    if (!validId(orderId) || !validId(assignmentId)) return json({ error: 'ID pesanan atau akun tidak valid.' }, 400);
    if (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt))) {
      return json({ error: 'Muat ulang data akun sebelum mengedit.' }, 400);
    }
    if (accountIdentifier !== undefined && (typeof accountIdentifier !== 'string' || !accountIdentifier.trim() || accountIdentifier.length > 4096)) {
      return json({ error: 'Email atau username akun tidak valid.' }, 400);
    }
    if (password !== undefined && (typeof password !== 'string' || !password || password.length > 4096)) {
      return json({ error: 'Password baru tidak valid.' }, 400);
    }
    if (twoFactor !== undefined && twoFactor !== null && (typeof twoFactor !== 'string' || !twoFactor.trim() || twoFactor.length > 4096)) {
      return json({ error: 'Kode 2FA baru tidak valid.' }, 400);
    }
    if (accountIdentifier === undefined && password === undefined && twoFactor === undefined) {
      return json({ error: 'Belum ada perubahan untuk disimpan.' }, 400);
    }

    const { data: assignment, error: readError } = await activeAssignments(orderId).eq('id', assignmentId).maybeSingle();
    if (readError) return json({ error: 'Akun pesanan gagal dimuat.' }, 500);
    if (!assignment) return json({ error: 'Akun aktif untuk pesanan ini tidak ditemukan.' }, 404);
    if (assignment.updated_at !== expectedUpdatedAt) {
      return json({ error: 'Data akun sudah berubah. Muat ulang akun dan coba lagi.' }, 409);
    }

    const override: AssignmentCredentialOverride = { ...assignment.credential_override };
    if (typeof accountIdentifier === 'string') override.account_identifier = accountIdentifier.trim();
    if (typeof password === 'string') override.account_secret_encrypted = encrypt(password);
    if (twoFactor === null) override.two_factor_secret_encrypted = null;
    if (typeof twoFactor === 'string') override.two_factor_secret_encrypted = encrypt(twoFactor.trim());

    const now = new Date();
    const updatedAt = new Date(Math.max(now.getTime(), Date.parse(expectedUpdatedAt) + 1)).toISOString();
    const { data: updated, error: writeError } = await supabaseAdmin.from('account_assignments')
      .update({ credential_override: override, updated_at: updatedAt })
      .eq('id', assignmentId)
      .eq('order_id', orderId)
      .eq('status', 'active')
      .gt('expired_at', now.toISOString())
      .eq('updated_at', expectedUpdatedAt)
      .select(ASSIGNMENT_SELECT)
      .maybeSingle();
    if (writeError?.code === 'PGRST204' || writeError?.code === '42703') {
      return json({ error: 'Edit akun belum aktif. Migrasi database perlu diterapkan.' }, 503);
    }
    if (writeError) return json({ error: 'Perubahan akun gagal disimpan.' }, 500);
    if (!updated) return json({ error: 'Data akun sudah berubah. Muat ulang akun dan coba lagi.' }, 409);
    return json({ account: summarize(updated) });
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: 'Data edit tidak valid.' }, 400);
    if (error instanceof Error && error.message === 'REQUEST_TOO_LARGE') return json({ error: 'Data edit terlalu besar.' }, 413);
    if (error instanceof Error && error.message === 'UNSUPPORTED_CONTENT_TYPE') return json({ error: 'Content-Type harus application/json.' }, 415);
    return json({ error: 'Perubahan akun gagal disimpan.' }, 500);
  }
}
