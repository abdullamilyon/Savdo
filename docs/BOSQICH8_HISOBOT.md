# 8-bosqich hisoboti — Iste'molchi interfeysi

Manba: yakuniy audit §14 (do'kon tanlash), §15 (asosiy ekran), §16 (katalog va kategoriyalar), §17 (universal variantlar), §18 (rasm galereyasi va modal), §41.4 (firma kategoriya qoidasi).

## Nima qo'shildi

### Ma'lumotlar bazasi (migratsiya 006)
- `products.unit`: o'lchov birligi (dona, kg, litr, ...).
- `categories`: tartib (`sort_order`), rang, ikonka va rasm (faqat https).
- `product_images`: mahsulot rasmlari, variant bo'yicha ixtiyoriy, tartib bilan. Faqat https URL.

### Backend
- `catalog.ts`: do'kon katalogi endi variantlar, narxlar, chegirmalar, rasmlar, birlik, kategoriya bilan qaytadi. Ko'rinish qoidalari o'zgarmagan: services.customerCatalog bir xil WHERE bilan ishlaydi, boyitish ustiga qo'yiladi.
- Narx: firma bazaviy narxi, chegirma (firma darajasi yoki shu do'kon uchun) ustiga hisoblanadi. `price` (chegirmali) va `oldPrice` (eski narx) alohida. Mahsulotning `fromPrice` — eng arzon narx.
- Qoldiq: variant bo'yicha `qty` va `inStock`.
- Filtr: kategoriya (avlodlari bilan) va qidiruv (registrga bog'liq emas).
- Parol: narx va katalog faqat to'g'ri do'kon paroli bilan. Boshqa do'kon paroli bu do'konni ochmaydi (testlangan).
- `GET /regions/:id/stores`: viloyatdagi faqat faol do'konlar (bloklangan va boshqa viloyat chiqmaydi), parolsiz.
- `GET /regions`, `PUT /me/region`: mijoz viloyatini tanlaydi va saqlaydi.
- `GET /categories`: faqat faol kategoriyalar, tartib bo'yicha.
- `PUT /companies/:id/categories/:catId`: firma kategoriyani ko'rsatadi/yashiradi. Standart yashirin (§41.4).
- Super Admin: `POST/PUT /admin/categories` (chuqurlik ≤ 3, tsikl rad, faollashtirish), `POST /admin/products/:id/variants` (universal xususiyatlar, 10 tadan ko'p emas), `POST/DELETE /admin/products/:id/images`, `PUT /admin/products/:id` (birlik, kategoriya).

### Miniapp
- Qora (grafit) dark mode, asosiy rang #FFB900. Narx yangi bo'lsa sariq, eski narx chizilgan.
- O'zbek va rus tillari (`I18N`, `tr`). Narx formati: "4 500 so'm" / "4 500 сум".
- Do'kon chiplari: viloyatdan, 3 tagacha tanlash. Chip bosilsa shu do'kon faol bo'ladi. Har do'konning paroli alohida, faqat xotirada.
- Kategoriyalar: yuqorida gorizontal, tanlangan sariq, ichki darajalar (drill-down) bilan.
- Mahsulot kartasi: ikki ustun, rasm galereyasi (surish), rasm bosilsa modal, matn qismi bosilsa variantlar oynasi (ko'p tanlash, jami).
- Pastki navigatsiya: qidiruv, savat, men (kabinetlar menyusi), umumiy summa.

## Qanday test qilindi
- Backend: 130/130 (oldingi 129 + viloyat tanlash). Katalog testlari: to'g'ri parolda birlik, chegirma (5000 → 4500, eski narx 5000), variant narxlari, rasmlar; qoldiq 0 → inStock false; narxsiz mahsulot kartochkada, narxsiz; kategoriya filtri avlodlari bilan; qidiruv registrsiz; firma kategoriyani yashirsa mahsulot chiqadi; noto'g'ri parol va boshqa do'kon paroli rad; viloyat va bloklangan do'kon ro'yxatda yo'q; kategoriya chuqurligi va tsikl rad; variant xususiyatlari validatsiyasi; rasm faqat https; variant boshqa mahsulotniki bo'lsa rasm rad; mijoz admin ishlay olmaydi.
- Miniapp: 24/24 (sof funksiyalar: narx formati, do'kon tanlash, tarjima kalitlari, tanlov summasi).

## Ochiq yoki chegaralangan (aniq)
- **Savat yo'q**: "Savatga" tugmasi hozir xabar ko'rsatadi. Savat va buyurtma yaratish 10-bosqich.
- **Bir vaqtda uchta do'kon narxi** bir ekranda ko'rsatilmaydi: hozir faol do'kon narxlari ko'rinadi, chip bilan almashtiriladi. Ko'p do'kon taqqoslash ekrani kelajakda.
- **Rasm yuklash yo'q**: rasm URL bilan qo'shiladi (https). Fayl yuklash va obyekt saqlash (MinIO) keyingi bosqichda.
- **Ikonka va kategoriya rasmi** ham URL. Super Admin tahrir ekrani miniappda yo'q (backend tayyor).
- **Uchinchi daraja kategoriya** daraxtda bor, lekin miniappda faqat ikki darajagacha tugmalar ko'rinadi. Chuqurroq ko'rsatish kerak bo'lsa keyin.
- **Viloyat**: mijoz ro'yxatdan birini tanlaydi, avtomatik aniqlash (geolokatsiya) yo'q.
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan. Dark mode va sariq rang vizual tekshiruvdan o'tmagan.
