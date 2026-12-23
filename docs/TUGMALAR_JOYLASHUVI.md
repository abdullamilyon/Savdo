# Tugmalar joylashuvi

Manba: `miniapp/index.html` (statik joylashuv) va `miniapp/src/app.js` (JS yaratadigan tugmalar).

Uslublar: **asosiy** (standart ko'k), **secondary** (konturli), **danger** (qizil), **cta**, **addbtn** (sariq).

---

## 1. Mijoz ekrani (`#customer`)

### Tepa panel (sticky)

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#shopTitle` | Savdo | sarlavha (tugma emas) | tepa panelning chap tomonida |
| `#lang` | O'zbek / Русский | select | tepa panelning o'ng tomonida, sarlavha bilan bir qatorda |
| `#storeChips` | do'kon chiplari | chip (tugma emas) | sarlavha qatori ostida, gorizontal |
| `#btnUnlock` | Ochish | asosiy | parol maydonidan keyin. faqat do'kon paroli kerak bo'lganda ko'rinadi (`#storeGate`) |
| `#catBar` | kategoriyalar (JS) | cat | gorizontal, bir qatorda; kerak bo'lsa yonlama suriladi |
| `#searchBox` | Qidiruv | maydon | kategoriya qatori ostida, to'liq kenglikda |

### Asosiy qism

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#grid` | mahsulot kartochkalari (JS) | | ikki ustunli panjara |
| "Savatga" (JS) | Savatga | addbtn | kartochka ichida, to'liq kenglik |

### Pastki navigatsiya (fixed)

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#navSearch` | Qidiruv | secondary | chapda |
| `#navCart` | Savat | secondary | o'rtada |
| `#navMe` | Men | secondary | o'ngda |
| `#navTotal` | 0 so'm | (tugma emas) | eng o'ngda |

### Ustki qatlamlar (yashirin)

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#modal` / `#sheet` | mahsulot varaqi (JS) | | ekran pastidan chiqadi |
| "Savatga qo'shish" (JS) | Savatga qo'shish | addbtn | mahsulot varag'ida, asosiy amallar qatorida |
| "Yopish" (JS) | Yopish | secondary | mahsulot varag'ida, yopish amali uchun ajratilgan joyda |
| `#toast` | xabar (tugma emas) | | pastki navigatsiyadan 70px yuqorida, markazda |

### "Men" bosilganda ochiladigan karta (eng pastda)

| Element | Matn | Uslub | Ko'rinish | Joylashuv |
|---|---|---|---|---|
| "Buyurtmalarim" (JS, `app.js:226-230`) | Buyurtmalarim / Мои заказы | secondary | doim | kartaning birinchi tugmasi, to'liq kenglik |
| `#btnCompany` | Firma kabineti | secondary | foydalanuvchida kamida bitta firma bo'lsa | "Buyurtmalarim" dan keyin |
| `#btnWorkplace` | Ish joylarim | secondary | foydalanuvchida kamida bitta ish joyi bo'lsa | `#btnCompany` dan keyin |
| `#btnStore` | Do'kon kabineti | secondary | foydalanuvchida kamida bitta do'kon bo'lsa | `#btnWorkplace` dan keyin |
| `#btnAdmin` | Super Admin kirish | secondary | faqat `me.isSuperAdmin` rost bo'lsa | `#btnStore` dan keyin |

Eslatma: to'rtala rol tugmasi bitta `div.card` ichida, ketma-ket joylashgan. ular qatorga sig'sa bir qatorda, sig'masa keyingi qatorga o'tadi. alohida qator majburlanmagan.

---

## 2. Firma kabineti (`#company`)

### Firmalar ro'yxati

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnCompanyBack` | Orqaga | secondary | sarlavha qatorida, o'ngda |
| "Ochish" (JS) | Ochish | cta | har bir firma qatorida, o'ng tomonda |

### Firma tafsiloti (`#companyDetail`)

| Element | Tavsif | Joylashuv |
|---|---|---|
| `#orders` (JS holat tugmalari) | buyurtmalar | buyurtmalar kartasida, ro'yxat ko'rinishida |
| `#products` (JS) | ko'rsatish/yashirish, narx saqlash, Berish, Bekor, Olib tashlash | mahsulotlar kartasida, har mahsulot qatorida amallar yonma-yon |
| `#staffTg` | Menejer Telegram ID (maydon) | xodimlar ro'yxatidan keyin, to'liq kenglik |
| `#btnAddManager` | Menejer qo'shish | asosiy | `#staffTg` dan keyin |

---

## 3. Do'kon kabineti (`#store`)

### Do'konlar ro'yxati

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnStoreBack` | Orqaga | secondary | sarlavha qatorida, o'ngda |

### Do'kon tafsiloti (`#storeDetail`)

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#storeOrders` (JS) | | | buyurtmalar kartasida, vertikal ro'yxat |
| `#inventory` (JS) | | | ombor kartasida, vertikal ro'yxat |
| `#btnSaveSettings` | Saqlash | asosiy | `#setMin` dan keyin |
| `#btnSaveLocation` | Lokatsiyani saqlash | asosiy | `#setLng` dan keyin |
| `#btnSaveDistricts` | Hududni saqlash | asosiy | `#districts` ro'yxatidan keyin |
| `#btnSaveDelivery` | Shartlarni saqlash | asosiy | `#dFree` dan keyin |
| `#deliveries` (JS) | | | yetkazishlar kartasida, vertikal ro'yxat |
| `#dCourier`, `#dReason` | maydonlar | | yetkazishlar ro'yxatidan keyin, ustun bo'ylab |
| `#finance` | | | moliya kartasida, vertikal ro'yxat |

Eslatma: `#btnSaveSettings` natijasi (muvaffaqiyat yoki xato) `#storeOk` / `#storeErr` ga chiqadi. bu elementlar `#storeDetail` ning eng pastida, barcha kartalardan keyin turadi. do'kon holati ostida emas.

---

## 4. Ish joylarim (`#workplace`)

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnWorkplaceBack` | Orqaga | secondary | sarlavha qatorida, o'ngda |
| `#workplaces` (JS) | | | asosiy karta ichida, vertikal ro'yxat |

---

## 5. Super Admin kirish (`#adminLogin`)

### 1-bosqich (`#stepPw`, dastlab ko'rinadi)

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnSaPw` | Davom etish | asosiy | `#saPw` dan keyin, pastda |

### 2-bosqich (`#stepTotp`, yashirin)

| Element | Matn | Uslub | Ko'rinish | Joylashuv |
|---|---|---|---|---|
| `#btnSaTotp` | Kirish | asosiy | 1-bosqichdan keyin | `#saCode` dan keyin |

### Umumiy

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnSaBack` | Orqaga | secondary | karta pastida, odatiy kenglikda |

---

## 6. Super Admin panel (`#adminPanel`)

### Xavfsizlik

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnSaOut` | Chiqish | secondary | sarlavha qatorida, o'ngda |
| `#btnRevokeAdmins` | Boshqa admin sessiyalarini bekor qilish | danger | to'liq kenglikda |

### Favqulodda bloklash

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnLockOn` | Bloklash | danger | `#lockReason` dan keyin |
| `#btnLockOff` | Blokdan chiqarish | secondary | `#btnLockOn` bilan bir qatorda |

### Xarita va ro'yxat

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnMap` | Ko'rsatish | asosiy | filtr maydonlaridan keyin |

### Xabar yuborish

| Element | Matn | Uslub | Holat | Joylashuv |
|---|---|---|---|---|
| `#btnBPreview` | Qabul qiluvchilar sonini ko'rish | asosiy | doim | auditoriya maydonlaridan keyin |
| `#btnBSend` | Tasdiqlab yuborish | danger | dastlab o'chiq | `#bCount` natijasidan keyin |

`#btnBSend` holati: qabul qiluvchilar soni ko'rilgach, 0 dan katta bo'lsa yoqiladi. auditoriya o'zgarsa qayta o'chadi.

### Faol sessiyalar

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| "Bekor" (JS) | Bekor | danger | har bir faol sessiya qatorida |

### Yordamchilar

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `.perm` checkbox (6 ta) | stats.view, companies.view, companies.edit, stores.view, users.manage, orders.view | | vertikal ro'yxatda |
| `#btnAddHelper` | Yordamchi qo'shish | asosiy | barcha ruxsat checkboxlaridan keyin |

### Limitlar

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnLimits` | Saqlash | asosiy | `#limSt` dan keyin |

### Foydalanuvchi

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| `#btnUserSearch` | Qidirish | asosiy | `#uq` dan keyin |
| "Bloklash" / "Faollashtirish" (JS) | | | tegishli foydalanuvchi qatorida |

### Firmalar

| Element | Matn | Uslub | Joylashuv |
|---|---|---|---|
| "Bloklash" / "Faollashtirish" (JS) | | | tegishli firma qatorida |

---

## Umumiy qoidalar

- Asosiy amallar standart ko'k. secondary tugmalar konturli, danger qizil, addbtn sariq.
- Faqat alohida ko'rsatilgan joylarda to'liq kenglik. qolgan tugmalar kontent kengligida.
- Mobil: mahsulotlar ikki ustunda, pastki navigatsiya ekranga fixed, chip va kategoriyalar gorizontal suriladi.
- Desktop: kontent kengroq ekranda qoladi, mahsulotlar panjarasi o'sha ikki ustunli CSS bo'yicha. pastki navigatsiya baribir fixed.
