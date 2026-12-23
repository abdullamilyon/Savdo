# 14-bosqich (§37 bo'yicha): hisobot va statistika (§33)

## Qarorlar
- Sotuv: accepted, preparing, shipped, delivered buyurtmalar. new, rejected, cancelled hisobga kirmaydi.
- Pul summalari valyuta bo'yicha alohida (§43.2). Turli valyutalar qo'shilmaydi.
- Davr: kun, hafta, oy (date_trunc). Oraliq standart 30 kun, maksimal 366 kun.
- CSV: Excel uchun BOM, formula injection qochiriladi (=, +, -, @).

## Yangi endpointlar
- GET /admin/reports/overview (Super Admin / yordamchi stats.view): valyuta jami, hudud, eng faol do'konlar/firmalar, mahsulotlar.
- GET /companies/:id/reports/sales?period= (report.view): davr seriyasi, mahsulotlar.
- GET /stores/:id/reports/sales?period= (report.view): xuddi shu, do'kon uchun.
- GET /stores/:id/reports/inventory (report.view): qoldiq, tugagan belgisi.
- GET /companies/:id/reports/export?kind=series|products (report.export): CSV.
- GET /stores/:id/reports/export?kind=series|products|inventory (report.export): CSV.

## Cabinet
- sa-reports (Super Admin va stats.view yordamchisi), co-reports (report.view): davr tanlash, jadval, CSV tugmasi.

## Testlar
- backend reports.test.ts: 7/7 (PGlite, haqiqiy SQL): sana oralig'i, sotuv holatlari, valyuta ajratish, scope izolyatsiyasi, mahsulot, qoldiq, overview, CSV.
- umumiy: backend 21/21 (route_policy, role_architecture, reports), cabinet 13/13.

## Chegara (ochiq)
- .xlsx va PDF eksport yo'q. hozir CSV (Excel ochadi). PDF/XLSX keyingi qadam.
- do'kon uchun sotuv sahifasi cabinet da yo'q (API bor).
- min qoldiq ogohlantirishi (§20) hisobotda yo'q: inventory jadvalida min ustuni yo'q.
- oylik/haftalik avtomatik hisobot (bot orqali) yo'q.

## 13-bosqich (§27, §28) holati
- Xarita (/admin/map): filtrlar bor (hudud, firma, do'kon, holat, tur, qidiruv). tumanga ko'ra firma filtri yo'q.
- Xabar yuborish: qabul qiluvchi turlari, oldindan hisoblash, partiyali yuborish, rate limit, o'qildi tasdig'i bor.
- Kod o'qildi va talablar bilan solishtirildi. Mavjud map_broadcast.test.ts PostgreSQL talab qiladi, bu muhitda ishga tushmadi.
