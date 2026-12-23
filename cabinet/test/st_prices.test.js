import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterPrices } from '../js/pages/st-prices.js';

const rows = [
  { productName: 'Coca-Cola 1L', sku: 'COLA-1L' },
  { productName: 'Non', sku: 'BREAD-01' },
];

test('qidiruv: nom bo\'yicha, katta-kichik harf farqisiz', () => {
  assert.deepEqual(filterPrices(rows, 'cola').map((r) => r.sku), ['COLA-1L']);
});

test('qidiruv: SKU bo\'yicha', () => {
  assert.deepEqual(filterPrices(rows, 'bread').map((r) => r.sku), ['BREAD-01']);
});

test('bo\'sh qidiruv: hammasi qaytadi', () => {
  assert.equal(filterPrices(rows, '  ').length, 2);
});

test('kategoriya filtri: faqat tanlangan kategoriya', () => {
  const withCat = [
    { productName: 'Coca-Cola', sku: 'C1', categoryId: 1 },
    { productName: 'Non', sku: 'B1', categoryId: 2 },
  ];
  assert.deepEqual(filterPrices(withCat, '', '2').map((r) => r.sku), ['B1']);
  assert.equal(filterPrices(withCat, '', '').length, 2);
});

test('kategoriya va qidiruv birga ishlaydi', () => {
  const withCat = [
    { productName: 'Coca-Cola', sku: 'C1', categoryId: 1 },
    { productName: 'Fanta', sku: 'F1', categoryId: 1 },
  ];
  assert.deepEqual(filterPrices(withCat, 'fanta', '1').map((r) => r.sku), ['F1']);
});
