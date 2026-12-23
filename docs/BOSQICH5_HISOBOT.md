# 5-bosqich hisoboti — Firma egasi kabineti

Manba: yakuniy audit §10 (firma egasi kabineti), §12 (xodimlar), §19/§43 (narx va chegirma), §23 (buyurtmalar), §33 (hisobot).

## Nima qo'shildi

### Backend (backend/src)
- `company-cabinet.ts`: firma doirasidagi route'lar. Har bir route `requireCan(..., {companyId})` bilan tekshiriladi, shuning uchun egasi boshqa firmaga kira olmaydi.
- `order-state.ts`: buyurtma holatlari va ruxsat etilgan o'tishlar (`new → accepted|rejected`, `accepted → preparing → shipped → delivered`). Terminal holatdan chiqib bo'lmaydi. Har o'tish uchun alohida ruxsat: qabul, rad etish, boshqa.
- Narx tarixi: yangi bazaviy narx eski narxni yopadi (`valid_to`), tarix saqlanadi. Narx faqat firmaga Super Admin tomonidan biriktirilgan mahsulot variantiga qo'yiladi.
- Chegirmalar: foiz 0–100, faqat biriktirilgan mahsulotga, tugatish (`ends_at`) bilan.
- Xodimlar: ro'yxat, huquqni bekor qilish. Firma egasini olib tashlab bo'lmaydi.
- Umumiy hisobot: `/me/companies/summary` — faqat ruxsat berilgan firmalar kesimida.

### Miniapp (miniapp/)
- Firmalar ro'yxati, firma kartasi (summary), buyurtmalar (holat tugmalari), mahsulotlar (ko'rsatish/yashirish, narx), xodimlar (menejer qo'shish, olib tashlash).

## Topilgan va tuzatilgan muammolar (muhim)

1. **Bigint id matn sifatida qaytardi.** `pg` bigint ni string qiladi, shuning uchun API id larni `"1"` deb yuborardi. Stage-3 testlari buni ushlamagan, chunki faqat status kodni tekshirgan. Tuzatish: `db.ts` da int8 uchun global parser (id lar 2^53 dan kichik; `numeric` pul qiymatlari o'zgarmaydi).
2. **`createCompany` id ni string qaytarardi.** Yuqoridagi sababdan. Tuzatildi.
3. **Narx parseri vergulni o'chirardi.** `15 000,50` → `1500050` bo'lib qolardi, bu jiddiy xato edi. Tuzatildi: bo'shliq minglik, vergul o'nlik ajratgich, `16,000` kabi noaniq kiritish rad etiladi.

## Qanday test qilindi
- Backend: 71/71 (47 eski + 24 yangi firma testlari). Testlar: izolyatsiya (A egasi B firmasiga kira olmaydi, tasdiqlanmagan mahsulot ko'rinmaydi), narx tarixi (2 yozuv, 1 ochiq), biriktirilmagan mahsulot narxlanmaydi, manfiy narx rad, chegirma 0–100, buyurtma o'tishlari va terminal holat, boshqa egasi buyurtmani o'zgartira olmaydi, menejer narx qo'ya olmaydi, olib tashlangan xodim kira olmaydi, egasi olib tashlanmaydi.
- Miniapp: 14/14 (yordamchi funksiyalar: holat o'tishlari backend bilan bir xil, narx parseri).
- Migratsiyalar: bu bosqichda yangi migratsiya yo'q. Narx va chegirma mavjud jadvallarda (001 va 002), 005 oxirgi.

## Ochiq yoki chegaralangan (aniq)
- **Do'kon darajasidagi xodim** (`storeId` bilan) firma kabinetiga kira olmaydi. Bu xato emas, chegara: bunday xodimlar do'kon kabinetida (6-bosqich) ishlaydi. Firma kabinetidagi menejer qo'shish hozir firma darajasida.
- **Variant CRUD yo'q** (9-bosqich). Testlar variantlarni to'g'ridan-to'g'ri SQL orqali yaratadi.
- **Buyurtma yaratish yo'q** (10-bosqich, savat). Testlar buyurtmalarni to'g'ridan-to'g'ri yozadi.
- **Chegirma UI yo'q**: backend tayyor, ekran qo'shilmagan.
- **Xodim qo'shish telefon orqali emas**, Telegram ID orqali. Xodim avval botga kirgan bo'lishi kerak (§12 telefon taklifi hali yo'q).
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.
- **Kutilayotgan (pending) firma** kabinetda ko'rinadi, lekin narx va chegirma bloklangan (faol bo'lishi shart).
