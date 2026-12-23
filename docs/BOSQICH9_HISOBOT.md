# 9-bosqich hisoboti — Mahsulot va ombor

Manba: yakuniy audit §19 (mahsulotlarni boshqarish), §20 (ombor tizimi), §18.5 (firma qo'shimcha rasmi), §21 (savat narxlari — qayta tekshiruv, savat 10-bosqichda), §41.

## Nima qo'shildi

### Ma'lumotlar bazasi (migratsiya 007)
- `companies.inventory_enabled`: ombor firma darajasida yoqiladi/o'chiriladi (standart: o'chiq).
- `inventory.available`, `inventory.min_qty`: ombor o'chiq firmalar uchun mavjudlik va minimal qoldiq.
- `inventory_movements`: qoldiq harakatlari tarixi (kirim, chiqim, inventarizatsiya farqi, buyurtma chiqimi). Append-only: UPDATE va DELETE trigger bilan taqiqlangan.
- `company_products.can_add_images`: Super Admin firmaga qo'shimcha rasm yuklash huquqini beradi.
- `product_images.company_id`: rasm qaysi firma tomonidan yuklanganini bildiradi.

### Ombor (backend/src/inventory.ts)
- Qoldiq faqat `applyMovement` orqali o'zgaradi: qator qulflanadi (FOR UPDATE), manfiy qoldiq rad, har harakat tarixga yoziladi. Shu yo'l orqali parallel buyurtmalar ham qoldiqni manfiyga tushira olmaydi (tranzaksiya ichida).
- Ikki rejim:
  - **Qoldiq rejimi** (firma omborini yoqqan): katalogdagi mavjudlik qoldiqdan (qty > 0). Kirim, chiqim, inventarizatsiya, minimal qoldiq belgisi.
  - **Mavjudlik rejimi** (ombor o'chiq): qoldiq yo'q, har variant uchun qo'lda mavjud/tugagan.
- Buyurtma qabul qilinganda (store yoki firma yo'li, bir xil `deductForOrderAccept`): ombor yoqiq bo'lsa, har buyurtma elementi uchun chiqim. Yetarli bo'lmasa qabul rad, buyurtma "new" qoladi (tranzaksiya qaytadi).
- Super Admin: `PUT /admin/companies/:id/inventory`, `PUT /admin/companies/:id/products/:pid/images-permission`.

### Firma huquqi (§19)
- Firma mahsulot nomi, asosiy rasmi va kategoriyasini o'zgartira olmaydi (routelar yo'q, testlangan).
- Firma narxi va chegirmasi mustaqil: ikki firma bir variantga turli narx qo'yadi (testlangan).
- Firma qo'shimcha rasm yuklaydi (faqat SA ruxsat bergan, biriktirilgan mahsulot uchun), faqat o'z rasmini o'chiradi.

### Do'kon (katalog)
- Katalogdagi `inStock` rejimga qarab hisoblanadi.
- Do'kon ombor ekranida: rejim belgisi, qoldiq, kirim/chiqim (sabab majburiy), inventarizatsiya, minimal qoldiq, "kam qoldiq" belgisi, mavjudlik tugmasi.

## Qanday test qilindi
- Backend: 146/146 (130 eski + 16 yangi). Testlar: ikki rejim va ularning cheklovlari; mavjudlik katalogda; SA omborni yoqadi; kirim va chiqim; yetarli bo'lmagan chiqim rad, qoldiq o'zgarmaydi; inventarizatsiya 'adjust' sifatida; DB trigger tarixni o'zgartirishni va o'chirishni rad etadi; minimal qoldiq belgisi; buyurtma yetarli bo'lmasa qabul rad va buyurtma 'new'; yetarli bo'lganda qabul va chiqim (ikki yo'l: do'kon va firma); firma nom/kategoriyani o'zgartira olmaydi; ruxsatsiz rasm rad, ruxsat bilan qo'shiladi; firma faqat o'z rasmini o'chiradi; http rad; narx mustaqil.
- Miniapp: 26/26.

## Ochiq yoki chegaralangan (aniq)
- **Bekor qilish yo'q.** Buyurtma qabul qilingach qoldiq qaytarilmaydi, chunki hozir "accepted" holatdan rad o'tishi yo'q. Bekor qilish (savat/buyurtma bekor qilish) 10-bosqichda qaytarish bilan birga qo'shiladi.
- **Kam qoldiq ogohlantirishi faqat belgi.** Push yoki xabar yuborish §24 (xabarlar) tizimiga bog'liq, hozir yo'q.
- **Rasm yuklash yo'q**: faqat https URL. Obyekt saqlash (MinIO) keyingi bosqichda.
- **Mahsulot darajasida SKU yo'q**: faqat variant SKU. Identifikator (§19 "mahsulot identifikatori yoki SKU") variant orqali bajariladi.
- **Asosiy rasm** alohida belgi emas: tartib bo'yicha birinchi rasm asosiy hisoblanadi.
- **Super Admin mahsulot tahrir ekrani** miniappda yo'q, backend tayyor (product, variant, image, category).
- **Parallel yuklama sinovi** qilinmagan: qulflash va tranzaksiya asosiy himoya, lekin yuklamada tekshirilmagan.
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.
