import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permLabel, PERM_LABELS } from '../js/perm-labels.js';

test('ma\'lum kod o\'zbekcha nom + kod bilan chiqadi', () => {
  assert.equal(permLabel('price.consumer.override'), 'Iste\'molchi narxini qo\'lda o\'zgartirish (price.consumer.override)');
});

test('noma\'lum kod o\'zi bilan qoladi', () => {
  assert.equal(permLabel('unknown.code'), 'unknown.code');
});

test('spec ruxsat nomlari bor: narx, do\'kon, mahsulot', () => {
  for (const k of ['pricing.manage', 'store.manage', 'product.edit', 'product.price.update']) assert.ok(PERM_LABELS[k], k);
});
