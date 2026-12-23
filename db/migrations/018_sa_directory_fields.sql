-- 018: Super Admin firma/do'kon boshqaruvi uchun qo'shimcha ma'lumot maydoni.
-- phone va address allaqachon 011 da bor. Mavjud ma'lumotlar o'zgarmaydi.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS extra_info text;
ALTER TABLE stores    ADD COLUMN IF NOT EXISTS extra_info text;
