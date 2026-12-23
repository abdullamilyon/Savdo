# 17-bosqich (audit §33): hisobot eksporti

## Qilingan
- XLSX eksport: 4 ta jadval marshrutida `format=xlsx` (standart `csv`):
  - GET /companies/:id/reports/export?kind=series|products&format=xlsx
  - GET /stores/:id/reports/export?kind=series|products|inventory&format=xlsx
  - Javob: content-type application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, attachment.
- XLSX xavfsizligi: faqat yozish (foydalanuvchi faylini o'qimaymiz). qatorlar matn sifatida (t=s), '=', '+', '-', '@' bilan boshlangan qiymat formula bo'lmaydi. varaq nomi taqiqlangan belgilarsiz, 31 belgidan oshmaydi.
- Ombor (§20): inventoryReport endi minQty va belowMin (qoldiq < minimal) qaytaradi. CSV inventar jadvaliga 'min_qoldiq' va 'kam' ustunlari qo'shildi. (Eslatma: CSV ustunlari o'zgardi — eski import skriptlari buni hisobga olsin.)
- Testlar: reports_xlsx.test.ts 5/5; reports.test.ts (CSV regressiya) o'tadi. backend umumiy: yuqoridagi natija.

## Ochiq
- PDF eksport yo'q. shu bosqichda qilinmadi (kutubxona va shablon qarorini talab qiladi).
- HTTP darajasidagi xlsx route testi yo'q: route wiring typecheck va marshrut kodi bilan tekshirilgan, to'liq HTTP sinovi qo'shilmagan.
- xlsx paketi (SheetJS 0.18.5): faqat yozish uchun ishlatiladi. npm nashridagi eski versiyada o'qish bilan bog'liq ma'lum zaifliklar bor; kelajakda versiyani yangilash yoki exceljs ga o'tish ko'rib chiqilsin.
- miniapp/cabinet UI da "Excel" tugmasi yo'q (faqat API). CSV tugmasi bor.
