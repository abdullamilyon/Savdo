# Telegram bot (3-bosqich, qo'shildi)
- bot.ts: /start → Mini App web_app tugmasi; webhook sirini vaqt-doimiy tekshirish. Biznes mantiq yo'q.
- telegram.ts: sendMessage (token faqat muhitdan).
- server.ts: POST /telegram/webhook. Har doim 200 (Telegram qayta yubormasin), sir noto'g'ri bo'lsa 401.
Ishga tushirish: TELEGRAM_BOT_TOKEN=... WEBHOOK_SECRET=... MINIAPP_URL=https://... npm start
Testlar: npm test (8/8). Haqiqiy Telegram ulanishi tekshirilmagan — token kerak.
Webhook o'rnatish: setWebhook?url=https://<domen>/telegram/webhook&secret_token=<WEBHOOK_SECRET>
