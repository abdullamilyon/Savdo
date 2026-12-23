# To'lov webhook: protokol (016), imzo, replay, idempotentlik

## Shartnoma (YANGI, 016 dan)
- Sarlavhalar:
  - `X-Payment-Timestamp`: unix soniya (butun son).
  - `X-Payment-Signature`: HMAC-SHA256 hex (kichik harf) — `"<timestamp>.<kanonik JSON>"`, kalit PAYMENT_WEBHOOK_SECRET.
- Kanonik JSON: kalitlar tartiblangan. kalit tartibi imzoga ta'sir qilmaydi.
- Tana: `{ paymentId, externalId, amount, status: 'paid' | 'failed', nonce }`.
  - `nonce`: 8..100 belgi, HAR yuborishda yangi (qayta urinishda ham).
- Vaqt oynasi: |now - timestamp| <= 300 soniya.
- Eski protokol (imzo faqat tanada, ts yo'q) endi qabul qilinmaydi: 401. provayderga shu shartnoma yuboriladi.

## Javoblar
- 503: PAYMENT_WEBHOOK_SECRET yo'q (provayder ulanmagan).
- 401: ts yo'q/raqam emas; oyna tashqarida; imzo noto'g'ri (yoki katta harf, yoki tana/ts o'zgargan).
- 400: sxema (masalan nonce qisqa).
- 409: takroriy nonce (replay); summa mos emas (security_alert); holat ziddiyati (paid -> failed); external_id boshqa to'lovga band.
- 404: noma'lum paymentId.
- 200 `{ok:true, duplicate:false}`: qabul qilindi. `duplicate:true`: shu to'lov allaqachon shu holatda (yangi nonce, lekin natija o'zgarmaydi).

## Himoya qatlamlari
1. Vaqt oynasi: eski yoki kelajak xabar rad.
2. Imzo: vaqt va tana birga; vaqtni o'zgartirib bo'lmaydi.
3. Nonce: replay (ushlangan xabarni qayta yuborish) 409. nonce jadvali 2 kundan keyin tozalanadi.
4. Holat mashinasi va idempotentlik: yangi nonce bilan takror kelgan hodisa natijani o'zgartirmaydi.
5. external_id global unique (015): ikki to'lovga bir provayder ID si biriktirilmaydi.
6. Moliya yozuvi bir marta (finance_ledger, payment_id).

## Testlar
- payments_webhook.test.ts: 15/15 (ts yo'q/eski/kelajak, imzo variantlari, nonce, replay, idempotentlik, holat, summa, external_id, kanonik JSON).
- payments.test.ts: 22/22 (yangi protokol bilan).
- migration_015.test.ts: 3/3.
- backend: 472/472 (real PostgreSQL 16).

## Ochiq
- Haqiqiy provayder (sandbox) bilan end-to-end yo'q: shartnoma ichki. provayderning ts/nonce formati haqiqiy hujjat bilan solishtirilishi kerak.
- nonce jadvali yagona nusxa uchun. bir nechta backend nusxasi bo'lsa ham ishlaydi (PostgreSQL unique), lekin tozalash har handler da — yuk bo'lsa alohida cron.
