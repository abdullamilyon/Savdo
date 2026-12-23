# Mini App (3-bosqich, qo'shildi)

Build yo'q: index.html + src/*.js (ES modules). Telegram WebApp skripti telegram.org dan.

- lib.js: sof funksiyalar (URL, xato matni, validatsiya, xotira-sessiya). Testlar: npm test (45/45).
- api.js: backend chaqiruvlari. Token argument sifatida.
- app.js: ekranlar. Mijoz (do'kon katalogi, do'kon paroli) va Super Admin (parol → TOTP, xavfsizlik, ogohlantirishlar, sessiyalar, favqulodda bloklash, yordamchilar).

Sozlash: index.html dagi window.SAVDO_API ni haqiqiy API domeniga almashtiring. Backend'da CORS_ORIGINS ga shu Mini App originini qo'shing.
Xavfsizlik: tokenlar faqat xotirada (localStorage yo'q). Server matni textContent orqali chiqadi. Maxfiy kalit bu yerda yo'q.
SA ekranlari: xavfsizlik, favqulodda bloklash, ogohlantirishlar, sessiyalar, yordamchilar, limitlar, qurilmalar, foydalanuvchi va firma holati.
Ochiq: haqiqiy Telegram ichida va brauzerda sinov, ekranlarda xato holatlarini ko'rish (UI testlari yo'q, faqat sof funksiyalar testlangan).
