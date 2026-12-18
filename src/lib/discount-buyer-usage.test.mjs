import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function load(path, dependencies = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: name => dependencies[name] });
  return exports;
}

const pricing = load('./discount-pricing.ts');
const buyer = { id: 10, name: 'Buyer test', email: 'buyer@example.test', phone: '12025550123' };
const product = { id: 7, price: 150_000, name: 'GPT Plus', newcomer_price: null };
const campaign = {
  id: 'promo-id', code: 'NATARU40', product_id: 7,
  min_quantity: 1, discount_type: 'fixed', discount_value: 40_000,
  fixed_discount_mode: 'per_order', max_uses: 10, current_uses: 4,
};

function mockDatabase({ offer, paidUses = 1, pendingOrder = null, rpc }) {
  return {
    rpc,
    from(table) {
      const filters = {};
      const query = {
        select: () => query,
        eq(key, value) { filters[key] = value; return query; },
        lte: () => query, gte: () => query, order: () => query, limit: () => query,
        async single() { assert.equal(table, 'products'); return { data: product }; },
        async maybeSingle() {
          if (table === 'discount_campaigns') return { data: offer };
          if (table === 'promos') return { data: null };
          assert.equal(table, 'orders');
          assert.equal(filters.buyer_id, buyer.id);
          assert.equal(filters.discount_campaign_id, campaign.id);
          assert.equal(filters.payment_status, 'pending_payment');
          return { data: pendingOrder };
        },
        then(resolve) {
          assert.equal(table, 'orders');
          assert.equal(filters.buyer_id, buyer.id);
          assert.equal(filters.payment_status, 'paid');
          resolve({ count: filters.discount_campaign_id ? paidUses : 1 });
        },
      };
      return query;
    },
  };
}

const request = body => new Request('https://example.test/api', { method: 'POST', body: JSON.stringify(body) });

test('Apply accepts another paid use for unlimited NATARU40 and preserves the buyer, pending and total limits', async () => {
  const cases = [
    [{}, null, 400, 'Kamu sudah pernah menggunakan kode diskon ini'],
    [{ max_uses_per_buyer: 2 }, null, 200],
    [{ max_uses_per_buyer: 2 }, null, 400, 'Kode diskon ini sudah dipakai 2 kali di akun kamu', 2],
    [{ max_uses_per_buyer: null }, null, 200],
    [{ max_uses_per_buyer: null }, { order_number: 'ORD-PENDING' }, 400, 'Kode ini sedang dipakai pada pesanan ORD-PENDING'],
    [{ max_uses_per_buyer: null, current_uses: 10 }, null, 400, 'Kuota kode diskon sudah habis'],
  ];
  for (const [changes, pendingOrder, status, message, paidUses] of cases) {
    const route = load('../app/api/public/discounts/validate/route.ts', {
      'next/server': { NextResponse: Response },
      '@/lib/auth': { getBuyerFromRequest: () => buyer },
      '@/lib/discount-pricing': pricing,
      '@/lib/supabase': { supabaseAdmin: mockDatabase({ offer: { ...campaign, ...changes }, pendingOrder, paidUses }) },
    });
    const response = await route.POST(request({ code: 'NATARU40', product_id: 7, quantity: 1 }));
    const result = await response.json();
    assert.equal(response.status, status);
    if (status === 200) assert.equal(result.final_price, 110_000);
    else assert.equal(result.error, message);
  }
});

test('checkout uses server pricing and keeps retries and limit decisions in the discount transaction', async () => {
  const order = { id: 42, order_number: 'ORD-TEST', payment_status: 'pending_payment', order_status: 'pending', total_amount: 110_000, discount_amount: 40_000 };
  const cases = [
    [{ status: 'created', order }, 200, undefined],
    [{ status: 'reused', order }, 200, undefined],
    [{ status: 'pending', order_number: 'ORD-TEST' }, 400, 'Kode ini sedang dipakai pada pesanan ORD-TEST'],
    [{ status: 'buyer_limit', limit: 1 }, 400, 'Kamu sudah pernah menggunakan kode diskon ini'],
    [{ status: 'quota' }, 400, 'Kuota kode diskon sudah habis'],
  ];
  for (const [decision, status, message] of cases) {
    let notifications = 0;
    const supabaseAdmin = mockDatabase({ offer: { ...campaign, max_uses_per_buyer: null }, rpc: async (name, args) => {
      assert.equal(name, 'create_order_with_discount');
      assert.equal(args.p_order.buyer_id, buyer.id);
      assert.equal(args.p_order.discount_campaign_id, campaign.id);
      assert.equal(args.p_order.total_amount, 110_000);
      assert.equal(args.p_terms.discount_value, 40_000);
      return { data: decision };
    } });
    const route = load('../app/api/public/orders/route.ts', {
      'next/server': { NextResponse: Response },
      crypto,
      '@/lib/auth': { getBuyerAccessFromRequest: async () => ({ status: 'active', buyer }) },
      '@/lib/buyerBan': { isBuyerBannedStatus: () => false },
      '@/lib/discount-pricing': pricing,
      '@/lib/publicApiSecurity': { consumePublicRateLimit: async () => ({ limited: false }), readJsonBody: request => request.json() },
      '@/lib/supabase': { supabaseAdmin },
      '@/lib/telegram': { sendTelegramNotification: () => { notifications++; } },
    });
    const response = await route.POST(request({ discount_code: campaign.code, product_id: 7, total_amount: 1 }));
    const result = await response.json();
    assert.equal(response.status, status);
    if (status === 200) assert.equal(result.reused, decision.status === 'reused' ? true : undefined);
    else assert.equal(result.error, message);
    assert.equal(notifications, decision.status === 'created' ? 1 : 0);
  }
});
