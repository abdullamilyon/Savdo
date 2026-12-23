# 6-bosqich hisoboti — Do'kon egasi kabineti

Manba: yakuniy audit §11 (do'kon egasi kabineti), §12 (xodimlar), §20 (ombor), §22 (minimal summa), §23 (buyurtmalar), §25 (moliya), §26 (yetkazib berish hududi), §27 (lokatsiya).

## Nima qo'shildi

### Backend (backend/src/store-cabinet.ts)
- Bir akkaunt bir nechta do'konni boshqaradi (`/me/stores`). Do'kon roli Super Admin tomonidan `store_owner` (scope=store) sifatida beriladi.
- Har route `requireCan(..., {storeId})` bilan tekshiriladi. Do'kon egasi boshqa do'konga kira olmaydi. Firma egasi do'kon kabinetiga kirmaydi: do'kon huquqi firma huquqidan alohida.
- Buyurtmalar: do'konning buyurtmalari, holat o'tishlari (`order-state.ts` bilan bir xil qoidalar).
- Ombor: faqat firmaga biriktirilgan va tasdiqlangan mahsulot variantlariga qoldiq. Qoldiq 0..1000000.
- Sozlamalar: nom va minimal buyurtma summasi (§22), manfiy rad.
- Lokatsiya (§27): kenglik −90..90, uzunlik −180..180, 6 raqam aniqlik.
- Yetkazib berish hududi (§26): faqat do'kon viloyatidagi faol tumanlar. Boshqa viloyat yoki faol bo'lmagan tuman rad. Ro'yxat almashtiriladi (tranzaksiyada).
- Moliya (§25): oxirgi 30 kunning kunlik to'langan, muvaffaqiyatsiz va qaytarilgan summalari.
- Xodimlar: do'kon xodimlari ro'yxati, olib tashlash. Do'kon egasini olib tashlab bo'lmaydi.

### Miniapp
- Do'konlar ro'yxati, do'kon kartasi (summary), buyurtmalar (holat tugmalari), ombor (qoldiq), sozlamalar, lokatsiya, hudud (belgilash), moliya.

## Qanday test qilindi
- Backend: 92/92 (71 eski + 21 yangi do'kon testlari).
- Do'kon testlari: izolyatsiya (do'kon A egasi B ga kira olmaydi, firma egasi do'konga kira olmaydi), buyurtma o'tishlari va o'tkazib yuborish rad, boshqa do'kon buyurtmasi 404, biriktirilmagan variantga qoldiq rad, manfiy qoldiq rad, out_of_stock hisobi, minimal summa va manfiy rad, lokatsiya diapazoni, faol bo'lmagan va boshqa viloyat tumani rad, tuman almashtirish, to'langan va muvaffaqiyatsiz to'lovlar ajratilgan, boshqa do'kon moliyasi yopiq, menejer buyurtmani ko'radi lekin sozlamani o'zgartira olmaydi, olib tashlangan menejer kira olmaydi.
- Miniapp: 17/17.

## Ochiq yoki chegaralangan (aniq)
- **Do'kon egasiga rol berish faqat Super Admin orqali** (admin route). Miniappda rol berish ekrani yo'q.
- **Do'kon xodimini qo'shish** UI da yo'q: backend endpointi (`/companies/:id/staff` storeId bilan) ishlaydi, ekran hali yo'q.
- **Firmadan do'konga buyurtma** (§11 "firmalardan mahsulot buyurtma qiladi", §23) yo'q: bu B2B buyurtma turi uchun alohida jadval kerak. Hozir faqat iste'molchi buyurtmalari.
- **Buyurtma elementlari** (`order_items`) ko'rsatilmaydi: savat oqimi 10-bosqichda.
- **To'lov holati 'paid'** kelishuvi: payments.status qiymatlari (paid/failed/refunded) bu yerda ishlatiladi. Haqiqiy to'lov provayderi (§25) hali ulanmagan, testlar to'g'ridan-to'g'ri yozadi.
- **Moliyaviy hisob** faqat ko'rish. Hisob-kitob va xarajat yozuvlari yo'q (§25 to'liq emas).
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.
