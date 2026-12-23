# 11-bosqich hisoboti — To'lov va moliya

Manba: yakuniy audit §25 (to'lov va moliyaviy tizim). Asosiy talab: "to'lov provayderi integratsiya qilinmagan bo'lsa, ularning ishlashi haqida yolg'on demo ko'rsatma."

## Nima qo'shildi

### Ma'lumotlar bazasi (migratsiya 009)
- `payment.manage` ruxsati: do'kon egasi va menejerda bor, yordamchida yo'q.
- `payments`: `method` (naqd, karta, onlayn), `paid_at`; holat va summa uchun CHECK; bir provayder hodisasi bir marta (unikal indeks).
- `refunds`: qaytarishlar (sabab majburiy, actor bilan).
- `finance_ledger`: moliyaviy daftar. Har sotuv (`sale`, +) va qaytarish (`refund`, −) yozuvi. UPDATE va DELETE trigger bilan taqiqlangan. Har yozuvda firma va do'kon bor — hisoblar alohida.

### To'lov turlari
- **Naqd va karta**: do'kon xodimi qayd etadi (`payment.manage`), darhol 'paid'. Qisman mumkin; qolgan summadan ortiq to'lov rad (409).
- **Onlayn**: faqat imzolangan webhook orqali tasdiqlanadi (`POST /payments/webhook`). Imzo: `X-Payment-Signature` = HMAC-SHA256 (kanonik JSON, `PAYMENT_WEBHOOK_SECRET`). Provayder ulanmagan bo'lsa (sir yo'q) — 503 "onlayn to'lov provayderi ulanmagan". Yozuv yaratilmaydi.
- **Webhook xavfsizligi**: imzo noto'g'ri → 401. Summa mos kelmasa → 409 va **kritik** ogohlantirish (tranzaksiya qaytsa ham saqlanadi). Takroriy hodisa → `duplicate: true`, ikki marta yozilmaydi. Qarama-qarshi holat (paid → failed) → 409.

### Qaytarish
- Faqat 'paid' to'lov. Umumiy qaytarish to'langan summadan oshmaydi (chegara to'lov bo'yicha). Sabab kamida 3 belgi.
- **Onlayn to'lovni qaytarish rad (409)**: provayder orqali pul qaytmaydi, shuning uchun faqat daftarga yozish yolg'on bo'lardi.
- To'liq qaytarilganda to'lov holati 'refunded'.

### Holat
- Buyurtma to'lov holati hisoblanadi: `unpaid`, `partial`, `paid`, `refunded` (sof summalardan: to'langan − qaytarilgan).
- `GET /stores/:id/orders/:oid/payments`, `GET /me/orders/:id/payments` (faqat egasi), `GET /stores/:id/ledger` (qoldiq + yozuvlar), `GET /companies/:id/ledger` (do'konlar bo'yicha alohida).

### Miniapp
- Do'kon buyurtmasida "To'lov" oynasi: holat, to'lovlar, naqd/karta bilan qabul qilish (qolgan summa oldindan), qaytarish (summa va sabab maydonlarida).
- Mijozda "Onlayn to'lash": provayder ulanmagan bo'lsa shu xabarni ko'rsatadi.
- Telegram WebView da `prompt()` ishlamasligi sababli qaytarish sahifada, inline maydonlarda.

## Qanday test qilindi
- Backend: 185/185 (184 eski va yangi to'lov testlari; to'lov suite 22/22). Testlar: qisman naqd, ortiqcha rad, karta bilan yopish, xodim/mijoz/boshqa do'kon chegarasi, bekor buyurtmaga to'lov yo'q; qisman va umumiy qaytarish, chegara, sabab uzunligi; onlayn 503 (sir yo'q, yozuv yo'q); imzo noto'g'ri → 401 va holat o'zgarmaydi; summa mos kelmasa → 409 va kritik ogohlantirish saqlanadi; to'g'ri webhook → to'landi; takroriy → duplicate, daftarda bitta yozuv; paid → failed rad; unikal provayder ID; muvaffaqiyatsiz to'lovni qaytarib bo'lmaydi; onlayn to'lovni qaytarish rad; daftar qoldig'i (22000 — hisob bilan tekshirilgan); firma daftari do'konlar bo'yicha; daftar o'zgartirilmaydi; boshqa do'kon daftarini ko'ra olmaydi.
- Miniapp: 33/33.

## Ochiq yoki chegaralangan (aniq)
- **Haqiqiy provayder integratsiyasi yo'q** (Click, Payme va boshqalar). Webhook shartnomasi umumiy. Provayder ulanganda uning imzo sxemasi, to'lov yaratish va holat protokoli bilan adapter yoziladi. Hozirgi kanonik JSON imzo — provayderniki emas.
- **Onlayn qaytarish** provayder API sini talab qiladi: hozir rad etiladi.
- **Komissiya va hisob-kitob yo'q**: daftar yalpi savdo ko'rsatadi. Platforma ulushi va firmaga to'lovlar (payout) alohida bosqich.
- **Fiskal chek (kassa/soliq)** yo'q.
- **Kuryer orqali naqd pul** modeli yo'q: naqd xodim tomonidan qayd etiladi, yetkazib berish holati (§26) bilan bog'lanmagan.
- **Eski do'kon moliya ekrani** (`/stores/:id/finance`) payments jadvalidan hisoblaydi. Yangi daftar bilan bir xil bo'lishi kerak, ikkalasini birlashtirish keyingi ish.
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.
