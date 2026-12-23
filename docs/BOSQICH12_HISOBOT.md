# 12-bosqich hisoboti — Yetkazib berish

Manba: yakuniy audit §26 (yetkazib berish tizimi): hudud, narx, muddat, buyurtmani tayyorlash, kuryerga topshirish, yetkazilganlikni tasdiqlash. Firma va do'kon o'z shartlarini belgilaydi. Tashqi kuryer — kelajak.

## Nima qo'shildi

### Ma'lumotlar bazasi (migratsiya 010)
- `stores`: yetkazish yoqilgan/o'chiq, olib ketish yoqilgan/o'chiq, yetkazish narxi, muddat (5–1440 daqiqa), bepul chegara.
- `deliveries`: usul (yetkazish/olib ketish), narx, muddat, hudud, kuryer, vaqt belgilari (tayinlandi, olib ketildi, yetkazildi), muvaffaqiyatsizlik sababi, yaratilgan vaqt. Bir buyurtmaga bitta yozuv (unikal indeks).
- Ruxsatlar: `delivery.manage` (tayyorlash, tayinlash, rad, bekor) va `delivery.handle` (kuryer: olib ketish, yetkazish). Do'kon egasi va menejerda `manage`; `handle` kuryerga beriladi (xodimlar orqali, 7-bosqich grant mexanizmi).

### Narx va hudud
- Yetkazish narxi do'kon belgilaydi. Tovarlar summasi bepul chegaradan oshsa — 0.
- Buyurtma jami = tovarlar + yetkazish narxi. Yetkazish yozuvi buyurtma bilan **bir tranzaksiyada** yaratiladi.
- Manzil va tuman majburiy. Tuman faqat do'konning faol hududida bo'lishi kerak (§5/§11 qoidasi, avvalgi jadval).
- Olib ketish: yetkazish narxi yo'q, kuryer kerak emas.
- Xaridor do'kon hududi va narxini ochiq ma'lumotda ko'radi (`/stores/:id/delivery-info`), bu katalog narxi emas.

### Holat zanjiri (buyurtma bilan sinxron)
- Yetkazish: `pending → assigned → picked_up → delivered`; `pending → ready → delivered` (olib ketish); `assigned|ready|picked_up → failed` (sabab majburiy); `pending|assigned → cancelled` (xaridor bekor qilsa).
- Kuryer tayinlash: buyurtma `accepted` yoki `preparing` bo'lishi shart, kuryerda `delivery.handle` bo'lishi shart. Buyurtma `preparing` ga o'tadi.
- Olib ketildi → buyurtma `shipped`. Yetkazildi → buyurtma `delivered`.
- Buyurtma holati `order-state` zanjiri bo'ylab o'tadi (`advanceOrderTo`), shuning uchun buyurtma hech qachon bosqichni o'tkazib yubormaydi.
- Ruxsat avval, validatsiya keyin tekshiriladi (kuryer `failed` ni boshqara olmaydi).

### Xaridor
- Savatda olib ketish yoki yetkazish tanlanadi; yetkazishda manzil va tuman; narx va muddat ko'rsatiladi.
- `GET /me/orders/:id/delivery`: o'z yetkazish holati.
- Buyurtmani bekor qilish yetkazishni ham bekor qiladi.

### Miniapp
- Do'kon: yetkazish narxi, muddat, bepul chegara sozlamalari. Yetkazishlar ro'yxati: kuryer ID si, rad sababi (maydon), tugmalar.
- Savat: olib ketish/yetkazish, manzil, tuman.

## Qanday test qilindi
- Backend: 203/203. Yetkazish suite 18/18: shartlarni faqat egasi belgilaydi; ochiq ma'lumot faqat hudud va narx; manzil majburiy; hududdan tashqari tuman rad; yetkazish jami = tovar + narx; bepul chegara; yetkazish o'chiq bo'lsa rad; qabul qilinmagan buyurtmaga kuryer yo'q; qabul va tayinlash, buyurtma `preparing`; ruxsatsiz odam va kuryer boshqa yetkazishni tayinlay olmaydi; kuryer olib ketadi/yetkazadi, buyurtma `shipped`/`delivered`; terminal holatdan qaytilmaydi; `assigned` dan to'g'ridan `delivered` yo'q; sabab majburiy, kuryer rad eta olmaydi; olib ketish: kuryer kerak emas, tayyor → topshirildi; olib ketish o'chiq bo'lsa rad; bekor qilish yetkazishni bekor qiladi; boshqa do'kon egasi ko'ra olmaydi; bir buyurtmaga bitta yetkazish.
- Miniapp: 37/37.

## Ochiq yoki chegaralangan (aniq)
- **Tashqi kuryer xizmatlari yo'q.** `method` faqat 'delivery' va 'pickup'. Tashqi kuryer uchun provayder integratsiyasi kerak (§26 kelajak talabi).
- **Yetkazish narxi tovar summasiga bog'liq**, masofaga emas. Masofa (lat/lng) saqlanadi, lekin hisobga olinmaydi.
- **Kuryer yo'lda kuzatuvi** (jonli joylashuv) yo'q.
- **Naqd pulni kuryer qabul qiladi**: to'lov xodim tomonidan 11-bosqichdagi yozuv orqali qayd etiladi. Kuryer→do'kon topshirish alohida jurnal yo'q.
- **Yetkazish muddati** faqat ko'rsatiladi (`eta_minutes`), kechikish ogohlantirishi yo'q.
- **Bepul chegarani UI da o'chirib bo'lmaydi** (bo'sh maydon "o'zgarmaydi"). Backend `freeThreshold: null` ni qabul qiladi. UI ga o'chirish tugmasi qo'shish kerak.
- **Miniapp kuryer ekrani** yo'q: kuryer do'kon xodimi sifatida umumiy yetkazishlar ro'yxatini ko'rmaydi (faqat boshqaruv ko'rinishi). Kuryerga alohida ekran keyingi ish.
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.
