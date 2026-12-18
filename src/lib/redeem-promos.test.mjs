import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function loadModule(path, dependencies = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const exports = {};
  runInNewContext(outputText, { exports, AbortSignal, require: name => dependencies[name] });
  return exports;
}

test('the banner sees eligible codes after a full exhausted page and the popup keeps its product price', async () => {
  const offer = {
    id: 'global', code: 'ALL15', is_active: true,
    discount_type: 'percentage', discount_value: 15, product_id: null, product: null,
    min_quantity: 1, fixed_discount_mode: 'per_item', max_uses: 2, current_uses: 1,
    valid_from: '2000-01-01T00:00:00.000Z', valid_until: '2099-01-01T00:00:00.000Z',
  };
  const productDeal = {
    ...offer, id: 'product', code: 'EDITOR10', discount_type: 'fixed', discount_value: 10_000,
    min_quantity: 2, fixed_discount_mode: 'per_order', product_id: 12,
    product: { name: 'Editor Premium', platform_name: 'Editor', price: 50_000, status: 'active' },
  };
  const rows = [
    ...Array.from({ length: 100 }, (_, id) => ({ ...offer, id: `used-${id}`, current_uses: 2 })),
    offer,
    productDeal,
    { ...productDeal, id: 'hidden', product: { ...productDeal.product, status: 'inactive' } },
    { ...offer, id: 'off', is_active: false },
    { ...offer, id: 'expired', valid_until: '2001-01-01T00:00:00.000Z' },
    { ...offer, id: 'future', valid_from: '2098-01-01T00:00:00.000Z' },
  ];
  const requestedPages = [];
  const route = loadModule('../app/api/public/discounts/featured/route.ts', {
    'next/server': { NextResponse: Response },
    'next/cache': { unstable_cache: fn => fn },
    '@/lib/discount-pricing': loadModule('./discount-pricing.ts'),
    '@/lib/supabase': { supabaseAdmin: {
      from(table) {
        let matches = rows;
        const query = {
          select: () => query,
          order: () => query,
          eq(key, value) { matches = matches.filter(row => row[key] === value); return query; },
          lte(key, value) { matches = matches.filter(row => row[key] <= value); return query; },
          gt(key, value) { matches = matches.filter(row => row[key] > value); return query; },
          gte: () => query,
          range(start, end) { requestedPages.push([start, end]); matches = matches.slice(start, end + 1); return query; },
          abortSignal: () => query,
          then: resolve => resolve({ data: matches, error: null }),
          maybeSingle: async () => ({ data: { promo_price: 40_000 }, error: null }),
        };
        assert.ok(table === 'discount_campaigns' || table === 'promos');
        return query;
      },
    } },
  });

  const result = await (await route.GET()).json();
  assert.deepEqual(requestedPages, [[0, 99], [100, 199]]);
  assert.deepEqual(result.campaigns.map(promo => [promo.code, promo.product_name]), [
    ['ALL15', null],
    ['EDITOR10', 'Editor Premium'],
  ]);
  assert.ok(result.campaigns.every(promo => !('current_uses' in promo || 'max_uses' in promo)));
  assert.equal(result.campaign.code, 'EDITOR10');
  assert.equal(result.campaign.original_price, 80_000);
  assert.equal(result.campaign.final_price, 70_000);
});
