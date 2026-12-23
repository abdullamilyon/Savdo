# 7-bosqich hisoboti — Menejer va yordamchi xodimlar kabineti

Manba: yakuniy audit §12 (menejer va yordamchi xodimlar), §41.7–§41.8 (xodim limiti va standart ruxsatlar).

## Nima qo'shildi

### Backend (backend/src/staff-cabinet.ts)
- `GET /me/workplaces`: xodim o'z ish joylari (firma yoki do'kon), rol huquqlari va faol individual huquqlar ro'yxati. Yopiq firma/do'kon ish joylari chiqarilmaydi.
- Egasi xodimga individual huquq beradi: `POST /companies/:id/staff/:urId/grants` va `/stores/:id/staff/:urId/grants`. Bekor qilish: `DELETE .../grants/:permission` (yumshoq, `revoked_at`). Ro'yxat: `GET .../grants`.
- Ruxsat etilgan huquqlar (§12 ro'yxati, 10 ta): buyurtma ko'rish/qabul/rad/holat, mahsulot ko'rish/tahrirlash/narx, ombor, hisobot, xodim boshqarish. Admin, backup, region, obuna huquqlari bu yo'lda berilmaydi.
- Xavfsizlik: huquq berish `staff.manage` talab qiladi — menejer va yordamchida bu yo'q, shuning uchun xodim o'ziga huquq bera olmaydi. Egasi (firma yoki do'kon) uchun alohida huquq berilmaydi (409). Xodim topilmasa 404. Faol bir xil huquq ikki marta berilmaydi (409).
- Egasi maxfiy do'kon parolini: menejer uni o'rnata olmaydi (store_password.manage yo'q). Parolni o'qish endpointi umuman yo'q.

### Miniapp
- "Ish joylarim" ekrani: har ish joyi, roli, samarali huquqlari.
- Firma xodimlari ro'yxatida egasi uchun huquq berish/bekor qilish tugmalari.

## Qanday test qilindi
- Backend: 109/109 (92 eski + 17 yangi xodim testlari).
- Xodim testlari: menejer ish joyi va rol huquqlari; do'kon yordamchisi do'kon ish joyi; mijozda ish joyi yo'q; menejer qabul qila oladi; yordamchi ko'radi lekin qabul qila olmaydi; xodim o'ziga huquq bera olmaydi (yordamchi va menejer); egasi berganda qabul qila oladi; takroriy berish 409; bekor qilingach yo'qoladi va qayta berish mumkin; narx huquqi berilsa narx qo'yiladi; admin/backup/region/obuna kodlari rad; egasiga huquq 409; noto'g'ri xodim 404; menejer maxfiy parolni o'rnata olmaydi; firma egasi do'kon xodimiga do'kon huquqi bera olmaydi; do'kon egasi hisobot huquqini beradi va u darhol ishlaydi; do'kon yordamchisi do'kon huquqini o'zi bera olmaydi.
- Miniapp: 19/19.

## Ochiq yoki chegaralangan (aniq)
- **Telefon orqali taklif yo'q.** §12 telefon taklifini so'raydi, lekin `users.phone` hech qachon to'ldirilmaydi va taklif oqimi (kod, tasdiq) yo'q. Hozir xodim Telegram ID orqali qo'shiladi va u avval botga kirgan bo'lishi kerak.
- **`staff.manage` berilgan xodim boshqa xodim qo'sha oladi.** Bu §12 ro'yxatiga mos (xodimlarni boshqarish), lekin xavf: huquq zanjiri egasining ish joyi doirasida qoladi, lekin egasi buni bilishi kerak. Ogohlantirish yoki ikki bosqichli tasdiq kerakmi, kelishib olish kerak.
- **Do'kon xodimi huquqlari** miniappda ko'rinadi, lekin do'kon xodimlari ro'yxatida huquq berish tugmalari yo'q (backend tayyor).
- **Huquq muddati** (`valid_until`) qo'yish UI da yo'q, backend `can()` uni tekshiradi, lekin berish endpointi hozir muddatsiz huquq beradi.
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.
