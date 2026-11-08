# 24·7 Uniforms — تشغيل المشروع على استضافتك الخاصة / Self-hosting guide

## العربية

### محتويات المجلد
| المسار | الوصف |
|---|---|
| `server.mjs` | خادم Node.js واحد يقدّم الموقع ويستقبل طلبات الـ API على `/api` |
| `api/` | كود الخادم (الطلبات، العملاء، الصلاحيات، الحجوزات…) |
| `public/` | الموقع مبنيّ وجاهز (لا يحتاج بناء) |
| `web/` | الكود المصدري للواجهة (React) — للتعديل فقط |
| `.env.example` | نموذج الإعدادات |

### المتطلبات
- **استضافة تدعم Node.js 20 أو أحدث**: VPS من Hostinger، أو خطة Hostinger التي فيها "Node.js Web App".
  ⚠️ الاستضافة المشتركة العادية (PHP فقط) **لا تكفي** لأن البرنامج يحتاج خادماً يعمل دائماً.
- **قاعدة بيانات PostgreSQL** (الإصدار 14 أو أحدث). تُنشأ الجداول تلقائياً عند أول تشغيل.
- **تخزين ملفات متوافق مع S3** (Cloudflare R2 أو AWS S3 أو Backblaze B2 أو MinIO…) للصور وملفات PDF والتصاميم.
  يجب تفعيل CORS على الـ bucket للسماح بـ `PUT` و`GET` من عنوان موقعك، لأن المتصفح يرفع الملفات إليه مباشرة.

### خطوات التشغيل (على VPS)
```bash
# 1) ارفع المجلد إلى الخادم ثم:
cd 247uniforms
cp .env.example .env      # ثم عدّل القيم داخل .env
npm install
npm start                 # يعمل على المنفذ PORT (افتراضياً 3000)
```
لإبقائه يعمل دائماً استخدم PM2:
```bash
npm i -g pm2 && pm2 start server.mjs --name uniforms && pm2 save && pm2 startup
```
ثم اربط النطاق بالمنفذ عن طريق Nginx (reverse proxy) وفعّل HTTPS (مثلاً باستخدام Certbot).

مثال Nginx:
```nginx
server {
  server_name crm.example.com;
  client_max_body_size 20m;
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; }
}
```

**على Hostinger Node.js Web App:** اختر ملف البدء `server.mjs` وأمر التشغيل `npm start`، ثم أضف متغيرات `.env` من لوحة التحكم.

### أول دخول
عند أول تشغيل تكون قاعدة البيانات فارغة. افتح الموقع وستظهر شاشة إنشاء أول حساب، وسيكون هو المدير (admin).
لنقل بياناتك الحالية (العملاء والطلبات والمستخدمين) اطلب نسخة من قاعدة البيانات واستوردها:
```bash
psql "$DATABASE_URL" < database.sql
```

### ميزات تعتمد على OpenKBS (اختيارية)
- **التحديث الفوري والتنبيه الصوتي:** بدون مفاتيح OpenKBS يفحص البرنامج التحديثات كل 30 ثانية، فتصل الإشعارات متأخرة قليلاً.
- **إرسال الإيميلات للعملاء:** يحتاج `OPENKBS_API_KEY` و`OPENKBS_PROJECT_ID`. بدونها لا تُرسل الإيميلات وباقي البرنامج يعمل.
  يمكن استبدالها لاحقاً بخدمة SMTP أخرى عبر تعديل الدالة `flushCustomerMail` في `api/index.mjs`.
- **الملفات المرفوعة سابقاً** موجودة في تخزين OpenKBS، ويجب نسخها إلى الـ bucket الجديد بنفس المسارات.

### تعديل الواجهة
```bash
npm run build:web     # يبني web/ إلى public/
```

---

## English

**Layout:** `server.mjs` (single Node server: static site plus `POST /api`), `api/` (backend), `public/` (prebuilt site), `web/` (React source), `.env.example`.

**Requirements**
- Node.js 20+. Use a VPS or a Node.js app host; plain shared hosting will not work.
- PostgreSQL 14+. The schema is created automatically on first start.
- S3-compatible storage (R2, S3, B2, MinIO). The bucket needs CORS allowing PUT and GET from your site origin, because browsers upload to it directly.

**Run**
1. `cp .env.example .env` and fill in the values.
2. `npm install`
3. `npm start`
4. For production, run it under PM2 (or systemd) behind Nginx with HTTPS.

**First login:** with an empty database, the site shows a setup screen and the first account created becomes admin. To bring over existing data, import a database dump with `psql "$DATABASE_URL" < database.sql`.

**Optional OpenKBS integration**
- Live updates: without `OPENKBS_API_KEY` / `OPENKBS_PROJECT_ID`, the UI polls every 30 seconds instead of updating instantly.
- Customer emails: without those keys, no emails are sent; everything else works. To use your own SMTP provider instead, replace `flushCustomerMail` in `api/index.mjs`.
- Existing files: files uploaded so far are stored in OpenKBS storage. Copy them to the new bucket, keeping the same keys.

**Rebuild the frontend:** `npm run build:web`
