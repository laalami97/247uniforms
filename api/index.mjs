/**
 * 24·7 Uniforms — CRM, quotes and production orders API
 *
 * Single endpoint, action-based dispatch: POST { action, ...params }
 * Auth: Authorization: Bearer <token> (from `login` / `setup`).
 * Roles:
 *   admin       — everything, incl. fabric costs and settings
 *   sales       — customers, deals, order details, payments, portal invites
 *   service     — customer service: customers, deals, order details (no quotes, no payments)
 *   finance     — quote PDFs, tax invoices, payments
 *   production  — orders (no prices/payments), stages, measurements, fabric catalog, ready-for-delivery
 *   client      — own company's orders via the portal
 * Public: `link.*` { token } — the customer's project link: review, sign documents, comment,
 * edit measurements and follow progress. `track` is the old read-only view.
 *
 * Order flow (orders created with projects.create; quote_id IS NULL):
 *   brief → brief_sent → brief_signed → quoted → deposit → production → completed
 */
import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { q, one, tx, ensureSchema, STAGES } from './db.mjs';
import { PERMISSIONS, ROLE_PERMS, permsOf } from './perms.mjs';
import {
  hashPassword, verifyPassword, tempPassword, signToken, userFromToken, publicUser,
} from './auth.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Id',
};

// On OpenKBS the bucket is AWS S3 with the function's role. Self-hosted: any S3-compatible store
// (S3_ENDPOINT + S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY).
const s3 = new S3Client({
  region: process.env.S3_REGION || process.env.AWS_REGION || 'eu-central-1',
  ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
  ...(process.env.S3_ACCESS_KEY_ID ? { credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } } : {}),
});

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const fail = (status, message) => { throw new HttpError(status, message); };

function json(data, statusCode = 200) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...CORS },
    body: JSON.stringify(data),
  };
}

const STAFF_ROLES = ['admin', 'sales', 'service', 'finance', 'production'];
const isStaff = (u) => u && STAFF_ROLES.includes(u.role);
const can = (u, perm) => isStaff(u) && permsOf(u).includes(perm);
const isSales = (u) => can(u, 'sell');
const isAdmin = (u) => can(u, 'admin');
const isCrm = (u) => can(u, 'crm');
const isFinance = (u) => can(u, 'finance');
const canPay = (u) => can(u, 'payments');
const isOffice = (u) => can(u, 'customers');
const canProduce = (u) => can(u, 'production');
const seesMoney = (u) => u?.role === 'client' || can(u, 'prices');
const nil = (v) => (v === '' || v === undefined ? null : v);
const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
const round2 = (n) => Math.round(Number(n) * 100) / 100;

const requireStaff = (u) => { if (!isStaff(u)) fail(403, 'forbidden'); };
const requireSales = (u) => { if (!isSales(u)) fail(403, 'forbidden'); };
const requireAdmin = (u) => { if (!isAdmin(u)) fail(403, 'forbidden'); };
const requireCrm = (u) => { if (!isCrm(u)) fail(403, 'forbidden'); };
const requireFinance = (u) => { if (!isFinance(u)) fail(403, 'forbidden'); };
const requireOffice = (u) => { if (!isOffice(u)) fail(403, 'forbidden'); };
const requireProduce = (u) => { if (!canProduce(u)) fail(403, 'forbidden'); };

const SOURCES = ['website', 'walk_in', 'ads', 'referral'];
const DEAL_STAGES = ['new', 'requirements', 'quoted', 'won', 'lost'];
const ITEM_COLS = ['item', 'fabric', 'color', 'branding', 'qty', 'unit_price', 'position'];
const MEASURE_COLS = ['employee', 'department', 'gender', 'item', 'size', 'qty',
  'chest', 'waist', 'hip', 'shoulder', 'sleeve', 'length', 'notes', 'position'];
const MEASURE_NUM = ['chest', 'waist', 'hip', 'shoulder', 'sleeve', 'length'];

const NEXT_QUOTE_NO = `'Q-' || to_char(now(),'YY') || '-' || lpad(nextval('quote_seq')::text, 4, '0')`;
const NEXT_ORDER_NO = `'ORD-' || to_char(now(),'YY') || '-' || lpad(nextval('order_seq')::text, 4, '0')`;

// Shared SQL fragments for order rows.
const PAID_SQL = `(SELECT coalesce(sum(amount),0) FROM payments WHERE project_id = p.id)::float`;
const ORDER_COLS = `
  p.id, p.number, p.name, p.status, p.phase, (p.quote_id IS NULL) AS flow2, p.contact_id, ct.name AS contact_name,
  p.company_id, p.deal_id, p.quote_id, p.manager_id,
  p.start_date, p.due_date, p.notes, p.share_token, p.completed_at, p.created_at,
  p.subtotal::float, p.discount::float, p.vat_rate::float, p.total::float, p.deposit_percent::float,
  ${PAID_SQL} AS paid,
  (p.total - ${PAID_SQL})::float AS balance,
  c.name AS company_name, c.source AS company_source, c.credit_allowed, m.name AS manager_name,
  (SELECT s.stage FROM order_stages s WHERE s.project_id = p.id AND s.status <> 'done'
    ORDER BY s.position LIMIT 1) AS current_stage,
  (SELECT count(*)::int FROM order_stages s WHERE s.project_id = p.id AND s.status = 'done') AS done_count,
  (SELECT s.approval FROM order_stages s WHERE s.project_id = p.id AND s.stage = 'design') AS design_approval,
  (SELECT coalesce(sum(qty),0)::int FROM order_items WHERE project_id = p.id) AS total_qty,
  (SELECT coalesce(sum(qty),0)::int FROM deliveries WHERE project_id = p.id AND status = 'delivered') AS delivered_qty,
  (SELECT coalesce(sum(qty),0)::int FROM deliveries WHERE project_id = p.id AND status = 'ready') AS ready_qty,
  (SELECT count(*)::int FROM returns WHERE project_id = p.id AND status IN ('open','in_progress')) AS open_returns,
  (SELECT d.status FROM documents d WHERE d.project_id = p.id AND d.kind = 'quote' AND d.status <> 'superseded'
    ORDER BY d.id DESC LIMIT 1) AS quote_status`;
const ORDER_FROM = `FROM projects p
  LEFT JOIN companies c ON c.id = p.company_id
  LEFT JOIN users m ON m.id = p.manager_id
  LEFT JOIN contacts ct ON ct.id = p.contact_id`;

// Staff without the 'prices' permission never see prices or payment figures.
const MONEY_FIELDS = ['subtotal', 'discount', 'total', 'paid', 'balance', 'vat_rate', 'deposit_percent', 'credit_allowed'];
function shapeOrder(order, user) {
  if (!order) return order;
  if (!seesMoney(user)) for (const f of MONEY_FIELDS) delete order[f];
  if (user.role === 'client') delete order.credit_allowed;
  return order;
}

function quoteTotals(items, discount, vatRate) {
  const subtotal = round2(items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0));
  const taxable = Math.max(0, subtotal - Number(discount || 0));
  const vat = round2(taxable * Number(vatRate || 0) / 100);
  return { subtotal, vat, total: round2(taxable + vat) };
}

function cleanItems(items) {
  return (Array.isArray(items) ? items : [])
    .filter((i) => String(i.item || '').trim())
    .map((i, idx) => ({
      item: String(i.item).trim(),
      fabric: nil(i.fabric), color: nil(i.color), branding: nil(i.branding),
      qty: Math.max(0, Math.round(num(i.qty) ?? 1)),
      unit_price: Math.max(0, num(i.unit_price) ?? 0),
      position: idx,
      catalog_fabric_id: num(i.catalog_fabric_id),
      fabric_code: nil(i.fabric_code),
      notes: nil(typeof i.notes === 'string' ? i.notes.trim() : i.notes),
    }));
}

const ITEMS_INSERT = (table, fk) => `
  INSERT INTO ${table} (${fk}, item, fabric, color, branding, qty, unit_price, position)
  SELECT $1, r.item, r.fabric, r.color, r.branding, r.qty, r.unit_price, r.position
    FROM jsonb_to_recordset($2::jsonb)
      AS r(item text, fabric text, color text, branding text, qty int, unit_price numeric, position int)`;

const ORDER_ITEMS_INSERT = `
  INSERT INTO order_items (project_id, item, fabric, color, branding, qty, unit_price, position,
                           catalog_fabric_id, fabric_code, notes)
  SELECT $1, r.item, r.fabric, r.color, r.branding, r.qty, r.unit_price, r.position,
         r.catalog_fabric_id, r.fabric_code, r.notes
    FROM jsonb_to_recordset($2::jsonb)
      AS r(item text, fabric text, color text, branding text, qty int, unit_price numeric, position int,
           catalog_fabric_id int, fabric_code text, notes text)`;

// Recomputes subtotal/total of an order from its items.
async function recalcOrder(db, projectId) {
  touch(projectId);
  await db.q(
    `UPDATE projects p SET
       subtotal = s.sub,
       total = round((greatest(s.sub - p.discount, 0) * (1 + p.vat_rate / 100))::numeric, 2)
       FROM (SELECT coalesce(sum(qty * unit_price), 0) AS sub FROM order_items WHERE project_id = $1) s
      WHERE p.id = $1`,
    [projectId]
  );
}

async function loadOrder(user, projectId) {
  const order = await one(`SELECT ${ORDER_COLS} ${ORDER_FROM} WHERE p.id = $1`, [projectId]);
  if (!order) fail(404, 'not_found');
  if (!isStaff(user) && order.company_id !== user.company_id) fail(404, 'not_found');
  return order;
}

async function loadQuote(user, id) {
  const quote = await one(
    `SELECT qt.*, qt.discount::float, qt.vat_rate::float, qt.deposit_percent::float,
            c.name AS company_name, c.phone AS company_phone, c.email AS company_email,
            c.address AS company_address, c.trn AS company_trn,
            d.title AS deal_title, u.name AS created_by_name,
            (SELECT id FROM projects WHERE quote_id = qt.id LIMIT 1) AS project_id,
            (SELECT max(version) FROM quotes x WHERE x.number = qt.number) AS latest_version
       FROM quotes qt
       LEFT JOIN companies c ON c.id = qt.company_id
       LEFT JOIN deals d ON d.id = qt.deal_id
       LEFT JOIN users u ON u.id = qt.created_by
      WHERE qt.id = $1`,
    [id]
  );
  if (!quote) fail(404, 'not_found');
  if (!isSales(user)) {
    if (user.role !== 'client' || quote.company_id !== user.company_id
      || !['sent', 'accepted', 'rejected'].includes(quote.status)) fail(404, 'not_found');
  }
  const items = await q(`SELECT *, unit_price::float FROM quote_items WHERE quote_id = $1 ORDER BY position, id`, [id]);
  return { quote: { ...quote, ...quoteTotals(items, quote.discount, quote.vat_rate) }, items };
}

async function logActivity(db, companyId, dealId, userId, body) {
  await db.q(`INSERT INTO activities (company_id, deal_id, user_id, type, body) VALUES ($1,$2,$3,'note',$4)`,
    [companyId, dealId, userId, body]);
}

async function systemComment(db, projectId, userId, body) {
  touch(projectId);
  await db.q(`INSERT INTO comments (project_id, user_id, body) VALUES ($1,$2,$3)`, [projectId, userId, body]);
}

// Balance check used by both the delivery stage and delivery records.
async function assertPaid(db, projectId) {
  const row = await db.one(
    `SELECT (p.total - coalesce((SELECT sum(amount) FROM payments WHERE project_id = p.id),0))::float AS balance,
            c.credit_allowed
       FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = $1`,
    [projectId]
  );
  if (row && row.balance > 0.005 && !row.credit_allowed) fail(409, 'payment_required');
}

// ---------------------------------------------------------------- order flow (documents, phases, notifications)

const PHASES = ['brief', 'brief_sent', 'brief_signed', 'quoted', 'deposit', 'production', 'completed'];
const EDITABLE_PHASES = ['brief', 'brief_sent', 'brief_signed', 'quoted'];
const FILE_STAGES = [...STAGES, 'brief', 'quote', 'invoice', 'payment', 'return', 'client'];
const MONEY_STAGES = ['quote', 'invoice', 'payment'];
const MONEY_DOCS = ['quote', 'invoice'];
const OPEN_DOC = ['pending', 'discount_requested', 'changes_requested'];
const RETURN_REASONS = ['measurements', 'workmanship', 'damage', 'other'];
const RETURN_STATUSES = ['open', 'in_progress', 'resolved', 'rejected'];
const newToken = () => crypto.randomBytes(18).toString('base64url');
const DB = { q, one };

const DEFAULT_TERMS = {
  en: `1. Prices are in UAE Dirhams (AED) and subject to 5% VAT.
2. Production starts after the quote is signed and the agreed deposit is received.
3. Fabric is purchased only after the customer signs the design approval.
4. Measurements can be changed until cutting starts; later changes may be charged.
5. Delivery dates are estimates counted from the deposit and design approval.
6. Goods are handed over after full payment unless credit terms were agreed in writing.
7. Measurement or workmanship claims must be raised within 7 days of delivery.`,
  ar: `١. الأسعار بالدرهم الإماراتي وتخضع لضريبة القيمة المضافة ٥٪.
٢. يبدأ الإنتاج بعد توقيع عرض السعر واستلام الدفعة المقدمة المتفق عليها.
٣. لا يتم شراء القماش إلا بعد توقيع العميل على اعتماد التصميم.
٤. يمكن تعديل المقاسات حتى بدء القص، وقد تُحتسب رسوم على التعديلات بعد ذلك.
٥. مواعيد التسليم تقديرية وتُحسب من تاريخ الدفعة المقدمة واعتماد التصميم.
٦. تُسلَّم البضاعة بعد سداد كامل المبلغ ما لم يُتفق كتابياً على شروط ائتمان.
٧. يجب تقديم أي ملاحظة على المقاسات أو التنفيذ خلال ٧ أيام من الاستلام.`,
};

async function getTerms(db = DB) {
  const rows = await db.q(`SELECT key, value FROM app_settings WHERE key IN ('terms_en','terms_ar')`);
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { en: m.terms_en || DEFAULT_TERMS.en, ar: m.terms_ar || DEFAULT_TERMS.ar };
}

// In-app notifications for staff (bell). `roles` name the teams to reach (each maps to a permission);
// `users` are added on top. Clients are never notified here.
const ROLE_TO_PERM = { admin: 'admin', sales: 'sell', service: 'crm', finance: 'finance', production: 'production', meetings: 'meetings' };
async function notify(db, { roles = [], users = [], projectId = null, kind, data = {}, except = null }) {
  const wanted = roles.map((r) => ROLE_TO_PERM[r] || r);
  const staff = await db.q(`SELECT id, role, permissions FROM users WHERE role <> 'client'`);
  const extra = users.filter(Boolean).map(Number);
  const ids = staff.filter((u) => u.id !== except && (extra.includes(u.id) || permsOf(u).some((p) => wanted.includes(p))))
    .map((u) => u.id);
  if (!ids.length) return;
  await db.q(
    `INSERT INTO notifications (user_id, project_id, kind, data) SELECT unnest($1::int[]), $2, $3, $4::jsonb`,
    [ids, projectId, kind, JSON.stringify(data)]);
  for (const id of ids) live.users.add(id);
  if (projectId) live.projects.add(Number(projectId));
}

// ---- customer emails (quote ready / order moved to a new phase), sent after the request's transaction commits.
const SITE_URL = (process.env.SITE_URL || 'https://dmdm86obir8dw.cloudfront.net').replace(/\/$/, '');
let mailOutbox = new Map()
let lastDBError = null; // projectId -> { event, data }; the last event of a request wins

function queueCustomerMail(projectId, event, data = {}) {
  touch(projectId);
  mailOutbox.set(Number(projectId), { event, data });
}

const AED = (v) => `AED ${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MEETING_LABEL = {
  office: ['meeting at our office', 'الاجتماع في مكتبنا'],
  online: ['online meeting', 'الاجتماع عبر الإنترنت'],
  measure: ['measurement visit at your location', 'زيارة أخذ المقاسات في موقعكم'],
};
const whenText = (v, lang) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-AE' : 'en-GB',
  { timeZone: 'Asia/Dubai', dateStyle: 'full', timeStyle: 'short' }).format(new Date(v));
const MAIL_TEXT = {
  brief_sent: (d) => ({
    subject: ['Your order details are ready to sign', 'تفاصيل طلبك جاهزة للتوقيع'],
    en: 'We prepared the details of your order. Please review the items and the terms, then sign through your order link.',
    ar: 'جهّزنا تفاصيل طلبك. يرجى مراجعة الأصناف والشروط ثم التوقيع عبر رابط الطلب.' }),
  brief_signed: () => ({
    subject: ['We received your signed order details', 'استلمنا تفاصيل طلبك الموقّعة'],
    en: 'Thank you for signing. Our accounts team is preparing your quote.',
    ar: 'شكرًا لتوقيعك. فريق الحسابات يجهّز عرض السعر الخاص بك.' }),
  quoted: (d) => ({
    subject: ['Your quote is ready', 'عرض السعر جاهز'],
    en: `Your quote is ready: ${AED(d.total)} including VAT. You can accept and sign it, ask for a discount or discuss it through your order link.`,
    ar: `عرض السعر جاهز: ${AED(d.total)} شامل الضريبة. يمكنك قبوله وتوقيعه أو طلب خصم أو مناقشته عبر رابط الطلب.` }),
  deposit: (d) => ({
    subject: ['Quote accepted — deposit to start production', 'تم قبول العرض — الدفعة المقدمة لبدء الإنتاج'],
    en: `Thank you for accepting the quote. Production starts once the deposit of ${AED(d.deposit)} is received.`,
    ar: `شكرًا لقبول عرض السعر. يبدأ الإنتاج فور استلام الدفعة المقدمة بقيمة ${AED(d.deposit)}.` }),
  production: () => ({
    subject: ['Your order is in production', 'طلبك قيد الإنتاج'],
    en: 'We received your deposit and your order is now in production. You can follow every step through your order link.',
    ar: 'استلمنا الدفعة المقدمة وطلبك الآن قيد الإنتاج. يمكنك متابعة كل مرحلة عبر رابط الطلب.' }),
  completed: () => ({
    subject: ['Your order has been delivered', 'تم تسليم طلبك'],
    en: 'All pieces of your order have been delivered. Thank you for choosing 24·7 Uniforms.',
    ar: 'تم تسليم جميع قطع طلبك. شكرًا لاختيارك 24·7 للزي الموحد.' }),
  meeting_requested: (d) => ({
    subject: ['We received your booking request', 'استلمنا طلب الحجز'],
    en: `We received your request for ${MEETING_LABEL[d.kind]?.[0] || 'a meeting'} on ${whenText(d.when, 'en')}. Our team will confirm it shortly.`,
    ar: `استلمنا طلبك لـ${MEETING_LABEL[d.kind]?.[1] || 'اجتماع'} بتاريخ ${whenText(d.when, 'ar')}. سيؤكد فريقنا الموعد قريبًا.` }),
  meeting_confirmed: (d) => ({
    subject: ['Your appointment is confirmed', 'تم تأكيد موعدك'],
    en: `Your ${MEETING_LABEL[d.kind]?.[0] || 'meeting'} is confirmed for ${whenText(d.when, 'en')}.${d.location ? ` Location: ${d.location}.` : ''}`,
    ar: `تم تأكيد ${MEETING_LABEL[d.kind]?.[1] || 'الاجتماع'} بتاريخ ${whenText(d.when, 'ar')}.${d.location ? ` الموقع: ${d.location}.` : ''}` }),
  meeting_moved: (d) => ({
    subject: ['Your appointment time changed', 'تم تغيير موعدك'],
    en: `Your ${MEETING_LABEL[d.kind]?.[0] || 'meeting'} has been moved to ${whenText(d.when, 'en')}.`,
    ar: `تم نقل ${MEETING_LABEL[d.kind]?.[1] || 'الاجتماع'} إلى ${whenText(d.when, 'ar')}.` }),
  meeting_cancelled: (d) => ({
    subject: ['Your appointment was cancelled', 'تم إلغاء موعدك'],
    en: `Your ${MEETING_LABEL[d.kind]?.[0] || 'meeting'} on ${whenText(d.when, 'en')} was cancelled. You can book a new time through your order link.`,
    ar: `تم إلغاء ${MEETING_LABEL[d.kind]?.[1] || 'الاجتماع'} بتاريخ ${whenText(d.when, 'ar')}. يمكنك حجز موعد جديد عبر رابط الطلب.` }),
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function mailHtml(p, m, contact) {
  const link = `${SITE_URL}/p/${p.share_token}`;
  const unsub = `${SITE_URL}/unsubscribe/${contact.unsub_token}`;
  const btn = (label) => `<a href="${link}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${label}</a>`;
  return `<!doctype html><html><body style="margin:0;background:#f5f4f0;font-family:Tahoma,Arial,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <p style="font-weight:700;font-size:18px;margin:0 0 16px">24·7 Uniforms</p>
  <div dir="rtl" lang="ar" style="background:#fff;border-radius:12px;padding:20px;text-align:right;margin-bottom:12px">
    <p style="margin:0 0 4px;color:#666;font-size:13px">${esc(p.number)} · ${esc(p.name)}</p>
    <h2 style="margin:0 0 12px;font-size:18px">${esc(m.subject[1])}</h2>
    <p style="margin:0 0 16px;line-height:1.7">مرحبًا ${esc(contact.name)}،<br>${esc(m.ar)}</p>${btn('فتح رابط الطلب')}
  </div>
  <div dir="ltr" lang="en" style="background:#fff;border-radius:12px;padding:20px;text-align:left">
    <h2 style="margin:0 0 12px;font-size:18px">${esc(m.subject[0])}</h2>
    <p style="margin:0 0 16px;line-height:1.6">Hello ${esc(contact.name)},<br>${esc(m.en)}</p>${btn('Open your order')}
  </div>
  <p style="font-size:12px;color:#777;line-height:1.6;margin-top:16px">
    تصلك هذه الرسالة لأنك جهة اتصال في هذا الطلب. You receive this email because you are a contact on this order.<br>
    <a href="${unsub}" style="color:#777">إيقاف هذه الرسائل · Stop these emails</a></p>
</div></body></html>`;
}

async function flushCustomerMail() {
  const box = mailOutbox;
  mailOutbox = new Map();
  if (!box.size || !process.env.OPENKBS_API_KEY || !process.env.OPENKBS_PROJECT_ID) return;
  for (const [projectId, { event, data }] of box) {
    try {
      const p = await one(
        `SELECT p.id, p.number, p.name, p.share_token, p.quote_id, m.email AS manager_email
           FROM projects p LEFT JOIN users m ON m.id = p.manager_id WHERE p.id = $1`, [projectId]);
      if (!p || !isFlow2(p) || !p.share_token || !MAIL_TEXT[event]) continue;
      const contacts = await q(
        `SELECT DISTINCT c.id, c.name, lower(trim(c.email)) AS email, c.unsub_token FROM contacts c
          WHERE (c.id IN (SELECT contact_id FROM project_contacts WHERE project_id = $1)
                 OR c.id = (SELECT contact_id FROM projects WHERE id = $1))
            AND c.email ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' AND NOT c.email_optout`, [projectId]);
      const m = MAIL_TEXT[event](data);
      for (const c of contacts) {
        const res = await fetch(`https://project.openkbs.com/projects/${process.env.OPENKBS_PROJECT_ID}/email/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENKBS_API_KEY}` },
          body: JSON.stringify({
            to: c.email, fromName: '24·7 Uniforms', subject: `${m.subject[1]} · ${m.subject[0]} — ${p.number}`,
            html: mailHtml(p, m, c), ...(p.manager_email ? { replyTo: p.manager_email } : {}),
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) console.error('customer mail failed', p.number, event, res.status, (await res.text()).slice(0, 200));
      }
    } catch (err) {
      console.error('customer mail error', projectId, event, err.message);
    }
  }
}

// ---- bookings: meetings and measurement visits. Times are Asia/Dubai (UTC+4, no daylight saving).
const TZ_MIN = 240;
const MEETING_KINDS = ['office', 'online', 'measure'];
const MEETING_STATUSES = ['requested', 'confirmed', 'done', 'cancelled'];
const DEFAULT_BOOKING = {
  days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', minutes: 60, measureMinutes: 120,
  capacity: 1, leadHours: 24, horizonDays: 30, kinds: MEETING_KINDS, blocked: [], address: '',
};
const hm = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const ymd = (d) => d.toISOString().slice(0, 10);

function cleanBookingSettings(b = {}) {
  const d = DEFAULT_BOOKING;
  const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
  const start = hm(b.start) != null ? b.start : d.start;
  const end = hm(b.end) != null && hm(b.end) > hm(start) ? b.end : d.end;
  return {
    days: Array.isArray(b.days) ? [...new Set(b.days.map(Number).filter((x) => x >= 0 && x <= 6))].sort() : d.days,
    start, end,
    minutes: int(b.minutes, 15, 240, d.minutes),
    measureMinutes: int(b.measureMinutes, 15, 480, d.measureMinutes),
    capacity: int(b.capacity, 1, 20, d.capacity),
    leadHours: int(b.leadHours, 0, 720, d.leadHours),
    horizonDays: int(b.horizonDays, 1, 120, d.horizonDays),
    kinds: Array.isArray(b.kinds) ? MEETING_KINDS.filter((k) => b.kinds.includes(k)) : d.kinds,
    blocked: Array.isArray(b.blocked) ? b.blocked.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).slice(0, 200) : [],
    address: String(b.address || '').slice(0, 300),
  };
}

async function bookingSettings(db = DB) {
  const row = await db.one(`SELECT value FROM app_settings WHERE key = 'booking'`);
  let raw = {};
  try { raw = row ? JSON.parse(row.value) : {}; } catch { raw = {}; }
  return cleanBookingSettings({ ...DEFAULT_BOOKING, ...raw });
}

const meetingMinutes = (cfg, kind) => (kind === 'measure' ? cfg.measureMinutes : cfg.minutes);

// Free start times per day for the next horizonDays, honouring working days/hours, lead time and capacity.
async function freeSlots(kind, { excludeId = 0, db = DB } = {}) {
  const cfg = await bookingSettings(db);
  if (!cfg.kinds.includes(kind)) return { days: [], minutes: 0 };
  const dur = meetingMinutes(cfg, kind);
  const now = Date.now();
  const earliest = now + cfg.leadHours * 3600e3;
  const until = now + (cfg.horizonDays + 1) * 86400e3;
  const taken = (await db.q(
    `SELECT starts_at, minutes FROM meetings
      WHERE status IN ('requested','confirmed') AND id <> $3
        AND starts_at < $2 AND starts_at + minutes * interval '1 minute' > $1`,
    [new Date(now), new Date(until), Number(excludeId) || 0]))
    .map((m) => [new Date(m.starts_at).getTime(), new Date(m.starts_at).getTime() + m.minutes * 60000]);
  const local = new Date(now + TZ_MIN * 60000);
  const days = [];
  for (let i = 0; i <= cfg.horizonDays; i++) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i));
    const date = ymd(day);
    if (!cfg.days.includes(day.getUTCDay()) || cfg.blocked.includes(date)) continue;
    const slots = [];
    for (let t = hm(cfg.start); t + dur <= hm(cfg.end); t += cfg.minutes) {
      const a = day.getTime() + (t - TZ_MIN) * 60000;
      const b = a + dur * 60000;
      if (a < earliest) continue;
      if (taken.filter(([x, y]) => x < b && y > a).length >= cfg.capacity) continue;
      slots.push(new Date(a).toISOString());
    }
    if (slots.length) days.push({ date, slots });
  }
  return { days, minutes: dur };
}

// Run inside the booking transaction: the advisory lock serialises bookings so two customers cannot take the last place.
async function assertFreeSlot(db, kind, startsAt, excludeId = 0) {
  const t = new Date(startsAt).getTime();
  if (!Number.isFinite(t)) fail(400, 'slot_unavailable');
  await db.q(`SELECT pg_advisory_xact_lock(247001)`);
  const { days } = await freeSlots(kind, { excludeId, db });
  if (!days.some((d) => d.slots.some((x) => new Date(x).getTime() === t))) fail(409, 'slot_unavailable');
}

function cleanMeeting(b, { requireContact = true } = {}) {
  const kind = String(b.kind || '');
  if (!MEETING_KINDS.includes(kind)) fail(400, 'invalid_input');
  const text = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  const out = {
    kind,
    location: text(b.location, 500),
    contact_name: text(b.contact_name, 120),
    contact_phone: text(b.contact_phone, 40),
    people: num(b.people) != null ? Math.max(0, Math.min(100000, Math.round(num(b.people)))) : null,
    notes: text(b.notes, 2000),
  };
  if (kind === 'measure' && !out.location) fail(400, 'location_required');
  if (requireContact && (!out.contact_name || !out.contact_phone)) fail(400, 'contact_required');
  return out;
}

const MEETING_COLS = `mt.*, c.name AS company_name, p.number AS project_number, p.name AS project_name,
  a.name AS assigned_name, b.name AS booked_by_name`;
const MEETING_FROM = `FROM meetings mt JOIN companies c ON c.id = mt.company_id
  LEFT JOIN projects p ON p.id = mt.project_id
  LEFT JOIN users a ON a.id = mt.assigned_to LEFT JOIN users b ON b.id = mt.booked_by`;

// Customer view of a meeting: no internal notes or staff names beyond the assignee.
const publicMeeting = (m) => ({
  id: m.id, kind: m.kind, starts_at: m.starts_at, minutes: m.minutes, status: m.status, location: m.location,
  contact_name: m.contact_name, contact_phone: m.contact_phone, people: m.people, notes: m.notes,
  cancel_reason: m.cancel_reason, assigned_name: m.assigned_name || null, project_number: m.project_number || null,
  company_name: m.company_name, via: m.via,
});

async function insertMeeting(db, row) {
  const m = await db.one(
    `INSERT INTO meetings (company_id, project_id, kind, starts_at, minutes, status, location, contact_name, contact_phone,
                           people, notes, via, assigned_to, booked_by, staff_note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [row.company_id, row.project_id || null, row.kind, row.starts_at, row.minutes, row.status, row.location, row.contact_name,
      row.contact_phone, row.people, row.notes, row.via, row.assigned_to || null, row.booked_by || null, row.staff_note || null]);
  live.companies.add(m.company_id);
  touch(m.project_id);
  live.staff = true;
  return m;
}

async function notifyMeeting(db, m, kind, { except = null, extra = [] } = {}) {
  const p = m.project_id ? await db.one(`SELECT number, manager_id FROM projects WHERE id = $1`, [m.project_id]) : null;
  const c = await db.one(`SELECT name FROM companies WHERE id = $1`, [m.company_id]);
  await notify(db, {
    roles: ['meetings'], users: [p?.manager_id, m.assigned_to, ...extra], projectId: m.project_id || null, kind, except,
    data: { number: p?.number || '', name: c?.name || '', mkind: m.kind, when: m.starts_at, meeting_id: m.id },
  });
}

// ---- live updates (MQTT). Every successful write is pushed to open screens after the request:
// staff (all staff screens refresh), customers watching the order link, the customer's portal users,
// and a "notify" ping (sound + toast) to each staff member who got a bell notification.
const live = { projects: new Set(), companies: new Set(), users: new Set(), staff: false };
const resetLive = () => { live.projects.clear(); live.companies.clear(); live.users.clear(); live.staff = false; };
const touch = (projectId) => { if (projectId) live.projects.add(Number(projectId)); };
const READ_ACTION = /(^me$|^dashboard$|\.(list|get|options|mine|slots|meetings|summary|downloadUrl|fileUrl|uploadUrl|realtime|search|terms|catalog|print)$)/;

const OKBS = () => `https://project.openkbs.com/projects/${process.env.OPENKBS_PROJECT_ID}`;
async function mqttCall(path, body) {
  const res = await fetch(`${OKBS()}/mqtt/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENKBS_API_KEY}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`mqtt ${path} ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// Short-lived, read-only token limited to the given channels.
async function liveToken(clientId, channels) {
  if (!process.env.OPENKBS_API_KEY) fail(503, 'live_unavailable');
  const r = await mqttCall('token', { userId: String(clientId), subscribe: channels, publish: [], presence: false });
  return { ...r, channels };
}

async function flushLive(action, origin) {
  if (!process.env.OPENKBS_API_KEY || !process.env.OPENKBS_PROJECT_ID) return resetLive();
  const projects = [...live.projects];
  const msgs = [];
  try {
    if (projects.length) {
      const rows = await q(`SELECT id, company_id FROM projects WHERE id = ANY($1::int[])`, [projects]);
      for (const r of rows) if (r.company_id) live.companies.add(r.company_id);
    }
    const data = { action, projects, origin: origin || null, at: Date.now() };
    msgs.push({ channel: 'staff', event: 'changed', data });
    for (const id of projects) msgs.push({ channel: `link:${id}`, event: 'changed', data: { action, origin: origin || null } });
    for (const id of live.companies) msgs.push({ channel: `company:${id}`, event: 'changed', data: { action, projects, origin: origin || null } });
    for (const id of live.users) msgs.push({ channel: `user:${id}`, event: 'notify', data: { action, projects } });
    await Promise.all(msgs.map((m) => mqttCall('publish', m).catch((err) => console.error('live publish', m.channel, err.message))));
  } catch (err) {
    console.error('live error', err.message);
  } finally {
    resetLive();
  }
}

async function lockProject(db, id) {
  const p = await db.one(
    `SELECT p.*, p.total::float, p.subtotal::float, p.vat_rate::float, p.deposit_percent::float, c.credit_allowed,
            (SELECT coalesce(sum(amount),0) FROM payments WHERE project_id = p.id)::float AS paid
       FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = $1 FOR UPDATE OF p`, [id]);
  if (!p) fail(404, 'not_found');
  touch(p.id);
  return p;
}

const isFlow2 = (p) => p.quote_id === null || p.quote_id === undefined;
const requirePhase = (p, phases, code = 'wrong_phase') => { if (!phases.includes(p.phase)) fail(409, code); };
const depositDue = (p) => round2(Number(p.total) * Number(p.deposit_percent) / 100);

async function beginProduction(db, p, userId) {
  await db.q(`UPDATE projects SET phase = 'production', start_date = coalesce(start_date, current_date) WHERE id = $1`, [p.id]);
  await systemComment(db, p.id, userId, 'phase:production');
  queueCustomerMail(p.id, 'production');
  await notify(db, { roles: ['production', 'admin'], users: [p.manager_id], projectId: p.id,
    kind: 'production_started', data: { number: p.number }, except: userId });
}

// A project waiting for its deposit moves to production as soon as enough has been paid.
async function checkDeposit(db, projectId, userId) {
  const p = await lockProject(db, projectId);
  if (p.phase === 'deposit' && p.total > 0 && p.paid + 0.005 >= depositDue(p)) await beginProduction(db, p, userId);
}

async function supersede(db, projectId, kinds, statuses = OPEN_DOC) {
  await db.q(
    `UPDATE documents SET status = 'superseded'
      WHERE project_id = $1 AND kind = ANY($2::text[]) AND status = ANY($3::text[])`, [projectId, kinds, statuses]);
}

async function createDoc(db, projectId, kind, fields, userId) {
  const { n } = await db.one(
    `SELECT coalesce(max(version),0) + 1 AS n FROM documents WHERE project_id = $1 AND kind = $2`, [projectId, kind]);
  const cols = ['project_id', 'kind', 'version', 'created_by', ...Object.keys(fields)];
  const vals = [projectId, kind, n, userId,
    ...Object.values(fields).map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v))];
  return db.one(
    `INSERT INTO documents (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, vals);
}

async function assertProjectFile(db, projectId, fileId) {
  if (!fileId) return null;
  const f = await db.one(`SELECT id FROM files WHERE id = $1 AND project_id = $2`, [fileId, projectId]);
  if (!f) fail(400, 'invalid_file');
  return f.id;
}

async function measurementRows(db, projectId) {
  return db.q(
    `SELECT employee, department, gender, item, size, qty, chest::float, waist::float, hip::float,
            shoulder::float, sleeve::float, length::float, notes
       FROM measurements WHERE project_id = $1 ORDER BY position, id`, [projectId]);
}

// Any edit to the measurements invalidates the measurement sheet that was sent or signed.
async function measurementsChanged(db, projectId) {
  await supersede(db, projectId, ['measurements'], [...OPEN_DOC, 'signed']);
}

function cleanSignature(name, signature) {
  const n = String(name || '').trim();
  if (n.length < 2) fail(400, 'signer_name_required');
  const s = String(signature || '');
  if (!s.startsWith('data:image/png;base64,') || s.length < 200) fail(400, 'signature_required');
  if (s.length > 400000) fail(400, 'signature_too_large');
  return { name: n.slice(0, 120), signature: s };
}

async function completeDelivery(db, p, deliveryId, userId) {
  const d = await db.one(
    `UPDATE deliveries SET status = 'delivered', delivered_on = current_date
      WHERE id = $1 AND project_id = $2 RETURNING qty`, [deliveryId, p.id]);
  if (!d) fail(404, 'not_found');
  await systemComment(db, p.id, userId, `delivery:${d.qty}`);
  const r = await db.one(
    `SELECT (SELECT coalesce(sum(qty),0) FROM order_items WHERE project_id = $1)::int AS total,
            (SELECT coalesce(sum(qty),0) FROM deliveries WHERE project_id = $1 AND status = 'delivered')::int AS done`,
    [p.id]);
  if (r.total > 0 && r.done >= r.total) {
    await db.q(
      `UPDATE order_stages SET status = 'done', started_at = coalesce(started_at, now()),
              completed_at = coalesce(completed_at, now())
        WHERE project_id = $1 AND stage = 'delivery'`, [p.id]);
    await db.q(
      `UPDATE projects SET phase = 'completed', status = 'completed', completed_at = coalesce(completed_at, now())
        WHERE id = $1 AND status <> 'cancelled'`, [p.id]);
    if (p.phase !== 'completed') queueCustomerMail(p.id, 'completed');
  }
}

// Customer signature (through the link, the portal, or on a staff device) and its effect on the order.
async function signDocument(db, projectId, docId, sig, userId) {
  const doc = await db.one(`SELECT * FROM documents WHERE id = $1 AND project_id = $2 FOR UPDATE`, [docId, projectId]);
  if (!doc) fail(404, 'not_found');
  const open = doc.kind === 'quote' ? ['pending', 'discount_requested'] : ['pending'];
  if (!open.includes(doc.status)) fail(409, 'document_not_open');
  const { name, signature } = cleanSignature(sig.name, sig.signature);
  const p = await lockProject(db, projectId);
  if (doc.kind === 'receipt' && !p.credit_allowed && p.total - p.paid > 0.005) fail(409, 'payment_required');
  await db.q(
    `UPDATE documents SET status = 'signed', signer_name = $2, signature = $3, signed_at = now(), signed_via = $4,
            signer_ip = $5, signer_ua = $6, responded_at = now() WHERE id = $1`,
    [doc.id, name, signature, sig.via, nil(sig.ip), nil(String(sig.ua || '').slice(0, 300))]);
  await systemComment(db, projectId, userId, `doc:${doc.kind}:signed:${name}`);
  const data = { number: p.number, kind: doc.kind, name };
  switch (doc.kind) {
    case 'brief':
      if (p.phase === 'brief_sent') {
        await db.q(`UPDATE projects SET phase = 'brief_signed' WHERE id = $1`, [projectId]);
        queueCustomerMail(projectId, 'brief_signed');
      }
      await notify(db, { roles: ['finance', 'admin'], users: [p.manager_id], projectId, kind: 'brief_signed', data });
      break;
    case 'quote':
      await db.q(
        `UPDATE projects SET subtotal = $2, discount = 0, vat_rate = $3, total = $4, deposit_percent = $5, phase = 'deposit'
          WHERE id = $1`, [projectId, doc.subtotal, doc.vat_rate, doc.total, doc.deposit_percent]);
      queueCustomerMail(projectId, 'deposit', {
        deposit: round2(Math.max(0, Number(doc.total) * Number(doc.deposit_percent) / 100 - p.paid)) });
      if (p.deal_id) {
        await db.q(`UPDATE deals SET stage = 'won', closed_at = coalesce(closed_at, now()), value = $2 WHERE id = $1`,
          [p.deal_id, doc.total]);
      }
      await logActivity(db, p.company_id, p.deal_id, userId, `Quote v${doc.version} for ${p.number} signed by ${name}`);
      await notify(db, { roles: ['sales', 'admin', 'finance'], users: [p.manager_id], projectId, kind: 'quote_accepted',
        data: { ...data, total: Number(doc.total) } });
      await checkDeposit(db, projectId, userId);
      break;
    case 'design':
      await db.q(
        `UPDATE order_stages SET approval = 'approved', client_feedback = NULL, reviewed_at = now(), status = 'done',
                started_at = coalesce(started_at, now()), completed_at = coalesce(completed_at, now())
          WHERE project_id = $1 AND stage = 'design'`, [projectId]);
      await notify(db, { roles: ['production', 'admin'], users: [p.manager_id], projectId, kind: 'design_approved', data });
      break;
    case 'measurements':
      await notify(db, { roles: ['production'], users: [p.manager_id], projectId, kind: 'measurements_signed', data });
      break;
    case 'invoice':
      await notify(db, { roles: ['finance'], users: [p.manager_id], projectId, kind: 'invoice_signed', data });
      break;
    case 'receipt':
      await completeDelivery(db, p, doc.delivery_id, userId);
      await notify(db, { roles: ['sales', 'service', 'admin'], users: [p.manager_id], projectId, kind: 'delivered', data });
      break;
    default:
  }
  return { ok: true };
}

// Customer asks for a discount (quote) or for changes (any other document).
async function respondDocument(db, projectId, docId, { decision, note, name }, userId) {
  const text = String(note || '').trim();
  if (!text) fail(400, 'note_required');
  const doc = await db.one(`SELECT * FROM documents WHERE id = $1 AND project_id = $2 FOR UPDATE`, [docId, projectId]);
  if (!doc) fail(404, 'not_found');
  if (doc.status !== 'pending') fail(409, 'document_not_open');
  const status = decision === 'discount' && doc.kind === 'quote' ? 'discount_requested' : 'changes_requested';
  const p = await lockProject(db, projectId);
  await db.q(
    `UPDATE documents SET status = $2, client_note = $3, responded_at = now(), signer_name = coalesce($4, signer_name)
      WHERE id = $1`, [doc.id, status, text.slice(0, 2000), nil(String(name || '').trim().slice(0, 120))]);
  await systemComment(db, projectId, userId, `doc:${doc.kind}:${status}:${text}`);
  if (doc.kind === 'design') {
    await db.q(
      `UPDATE order_stages SET approval = 'changes_requested', client_feedback = $2, reviewed_at = now()
        WHERE project_id = $1 AND stage = 'design'`, [projectId, text]);
  }
  if (doc.kind === 'brief' && p.phase === 'brief_sent') await db.q(`UPDATE projects SET phase = 'brief' WHERE id = $1`, [projectId]);
  const roles = {
    quote: ['sales', 'finance', 'admin'], design: ['production'], brief: ['service', 'sales'],
    measurements: ['production'], invoice: ['finance'], receipt: ['production', 'sales'],
  }[doc.kind] || [];
  await notify(db, { roles, users: [p.manager_id], projectId, kind: status,
    data: { number: p.number, kind: doc.kind, note: text.slice(0, 300) } });
  return { ok: true };
}

// download: save as a file; inline: shown in the browser (PDF/image viewer) with its real content type.
async function signedGet(key, { download, inline, name, mime, expiresIn = 3600 } = {}) {
  if (!key) return null;
  const fname = `filename*=UTF-8''${encodeURIComponent(name || 'file')}`;
  return getSignedUrl(s3, new GetObjectCommand({
    Bucket: process.env.STORAGE_BUCKET, Key: key,
    ...(download ? { ResponseContentDisposition: `attachment; ${fname}` } : {}),
    ...(inline ? { ResponseContentDisposition: `inline; ${fname}`, ...(viewableMime(mime, name) ? { ResponseContentType: viewableMime(mime, name) } : {}) } : {}),
  }), { expiresIn });
}

// Only PDFs and raster images are served inline with a forced type (never HTML/SVG, which could run script).
function viewableMime(mime, name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  const byExt = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
  const ok = ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  return ok.includes(mime) ? mime : byExt || null;
}

async function withImages(items) {
  await Promise.all(items.map(async (i) => {
    i.image_url = await signedGet(i.image_key);
    delete i.image_key;
  }));
  return items;
}

async function orderItems(db, projectId) {
  return withImages(await db.q(
    `SELECT i.*, i.unit_price::float, cf.image_key, cf.composition, fc.name AS catalog_name
       FROM order_items i
       LEFT JOIN catalog_fabrics cf ON cf.id = i.catalog_fabric_id
       LEFT JOIN fabric_catalogs fc ON fc.id = cf.catalog_id
      WHERE i.project_id = $1 ORDER BY i.position, i.id`, [projectId]));
}

// Fills fabric name/code from the catalog and replaces the order's item list.
async function saveItems(db, projectId, raw) {
  const items = cleanItems(raw);
  const ids = items.map((i) => i.catalog_fabric_id).filter(Boolean);
  if (ids.length) {
    const fabs = await db.q(`SELECT id, code, name FROM catalog_fabrics WHERE id = ANY($1::int[])`, [ids]);
    for (const i of items) {
      const f = fabs.find((x) => x.id === i.catalog_fabric_id);
      if (f) { i.fabric = f.name; i.fabric_code = f.code; } else i.catalog_fabric_id = null;
    }
  }
  await db.q(`DELETE FROM order_items WHERE project_id = $1`, [projectId]);
  if (items.length) await db.q(ORDER_ITEMS_INSERT, [projectId, JSON.stringify(items)]);
  return items;
}

const itemKey = (list) => JSON.stringify(cleanItems(list).map((i) =>
  [i.item, i.catalog_fabric_id ? '' : i.fabric, i.catalog_fabric_id, i.color, i.branding, i.qty, i.notes]));

async function createProject(db, user, { companyId, dealId, contactId, name, dueDate, notes, items, sourceId }) {
  const p = await db.one(
    `INSERT INTO projects (number, name, company_id, deal_id, contact_id, manager_id, created_by, status, phase,
                           due_date, notes, share_token, vat_rate, subtotal, total, discount)
     VALUES (${NEXT_ORDER_NO}, $1,$2,$3,$4,$5,$5,'active','brief',$6,$7,$8,5,0,0,0) RETURNING *`,
    [name, companyId, dealId, contactId, user.id, dueDate, notes, newToken()]);
  await saveItems(db, p.id, items);
  await db.q(
    `INSERT INTO order_stages (project_id, stage, position)
     SELECT $1, s, i FROM unnest($2::text[]) WITH ORDINALITY AS t(s, i)`, [p.id, STAGES]);
  if (sourceId) {
    await db.q(
      `INSERT INTO measurements (project_id, ${MEASURE_COLS.join(', ')})
       SELECT $1, ${MEASURE_COLS.join(', ')} FROM measurements WHERE project_id = $2`, [p.id, sourceId]);
  }
  if (contactId) await db.q(`INSERT INTO project_contacts VALUES ($1,$2) ON CONFLICT DO NOTHING`, [p.id, contactId]);
  if (dealId) await db.q(`UPDATE deals SET stage = 'requirements' WHERE id = $1 AND stage = 'new'`, [dealId]);
  await systemComment(db, p.id, user.id, 'phase:brief');
  return p;
}

// Measurements writer shared by staff, the portal and the customer link.
async function writeMeasurements(db, projectId, b) {
  const rows = (Array.isArray(b.rows) ? b.rows : [b]).filter((r) => String(r.employee || '').trim());
  if (!rows.length) fail(400, 'employee_required');
  if (b.replace) await db.q(`DELETE FROM measurements WHERE project_id = $1`, [projectId]);
  const base = (await db.one(`SELECT coalesce(max(position), -1) + 1 AS n FROM measurements WHERE project_id = $1`,
    [projectId])).n;
  for (const [i, r] of rows.entries()) {
    const vals = MEASURE_COLS.map((c) => {
      if (c === 'position') return r.id ? num(r.position) ?? 0 : base + i;
      if (c === 'qty') return Math.max(1, Math.round(num(r.qty) ?? 1));
      if (MEASURE_NUM.includes(c)) return num(r[c]);
      return nil(typeof r[c] === 'string' ? r[c].trim() : r[c]);
    });
    if (r.id && !b.replace) {
      await db.q(
        `UPDATE measurements SET ${MEASURE_COLS.map((c, k) => `${c} = $${k + 1}`).join(', ')}
          WHERE id = $${MEASURE_COLS.length + 1} AND project_id = $${MEASURE_COLS.length + 2}`,
        [...vals, r.id, projectId]);
    } else {
      await db.q(
        `INSERT INTO measurements (project_id, ${MEASURE_COLS.join(', ')})
         VALUES ($1, ${MEASURE_COLS.map((_, k) => `$${k + 2}`).join(', ')})`, [projectId, ...vals]);
    }
  }
  await measurementsChanged(db, projectId);
}

async function cuttingStarted(db, projectId) {
  const cutting = await db.one(`SELECT status FROM order_stages WHERE project_id = $1 AND stage = 'cutting'`, [projectId]);
  return !!cutting && cutting.status !== 'pending';
}

async function deliveriesWithItems(db, projectId) {
  const rows = await db.q(
    `SELECT d.*, u.name AS created_by_name, qc.name AS qc_by_name,
            (SELECT id FROM documents WHERE delivery_id = d.id AND kind = 'receipt' ORDER BY id DESC LIMIT 1) AS receipt_id,
            coalesce((SELECT json_agg(json_build_object('order_item_id', di.order_item_id, 'item', di.item, 'qty', di.qty)
                                ORDER BY di.id) FROM delivery_items di WHERE di.delivery_id = d.id), '[]') AS items
       FROM deliveries d LEFT JOIN users u ON u.id = d.created_by LEFT JOIN users qc ON qc.id = d.qc_by
      WHERE d.project_id = $1 ORDER BY d.created_at, d.id`, [projectId]);
  return rows;
}

// Remaining quantity per order item that is neither ready nor delivered.
async function remainingItems(db, projectId) {
  return db.q(
    `SELECT i.id, i.item, i.color, i.qty,
            i.qty - coalesce((SELECT sum(di.qty) FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
                               WHERE di.order_item_id = i.id), 0)::int AS remaining
       FROM order_items i WHERE i.project_id = $1 ORDER BY i.position, i.id`, [projectId]);
}

// Files the customer can see through the link.
const LINK_FILES = `(f.stage IN ('brief','design','client')
  OR f.id IN (SELECT file_id FROM documents WHERE project_id = $1 AND file_id IS NOT NULL AND status <> 'superseded'))`;

async function linkProject(token) {
  if (!token || String(token).length < 16) fail(404, 'not_found');
  const p = await one(
    `SELECT p.*, p.total::float, p.subtotal::float, p.vat_rate::float, p.deposit_percent::float,
            c.name AS company_name, c.credit_allowed, ct.name AS contact_name, m.name AS manager_name,
            (SELECT coalesce(sum(amount),0) FROM payments WHERE project_id = p.id)::float AS paid
       FROM projects p JOIN companies c ON c.id = p.company_id
       LEFT JOIN contacts ct ON ct.id = p.contact_id LEFT JOIN users m ON m.id = p.manager_id
      WHERE p.share_token = $1`, [String(token)]);
  if (!p) fail(404, 'not_found');
  touch(p.id);
  return p;
}

// ---------------------------------------------------------------- public

const publicActions = {
  async debugS3() {
    // TEMPORARY diagnostic: presign + ACTUAL server-side PUT to validate the real credentials on this instance.
    try {
      const url = await getSignedUrl(s3, new PutObjectCommand({
        Bucket: process.env.STORAGE_BUCKET, Key: 'private/diag/probe.txt', ContentType: 'text/plain',
      }), { expiresIn: 60 });
      try {
        await s3.send(new PutObjectCommand({
          Bucket: process.env.STORAGE_BUCKET, Key: 'private/diag/probe.txt', Body: 'ok', ContentType: 'text/plain',
        }));
        return { ok: true, keyIdLen: (process.env.S3_ACCESS_KEY_ID || '').length, put: 'success', presigned: String(url).slice(0, 60) + '...' };
      } catch (putErr) {
        return { ok: false, keyIdLen: (process.env.S3_ACCESS_KEY_ID || '').length, put: 'failed',
                 code: putErr.code || putErr.name, message: String(putErr.message).slice(0, 250) };
      }
    } catch (err) {
      return { ok: false, stage: 'presign', code: err.code || err.name, message: String(err.message).slice(0, 300) };
    }
  },

  async debugDB() {
    // TEMPORARY diagnostic: returns the DB driver error message (no secrets).
    if (lastDBError) { const e = lastDBError; lastDBError = null; return { ok: false, from: 'ensureSchema', ...e }; }
    try {
      const r = await one(`SELECT count(*)::int AS n FROM users`);
      return { ok: true, users: r.n };
    } catch (err) {
      return { ok: false, code: err.code, message: String(err.message).slice(0, 300) };
    }
  },

async setupStatus() {
    const row = await one(`SELECT count(*)::int AS n FROM users`);
    return { needsSetup: row.n === 0 };
  },

  async setup({ name, email, password }) {
    if (!name || !email || !password || password.length < 8) fail(400, 'invalid_input');
    const row = await one(`SELECT count(*)::int AS n FROM users`);
    if (row.n > 0) fail(409, 'already_setup');
    const user = await one(
      `INSERT INTO users (email, name, password_hash, role) VALUES (lower($1), $2, $3, 'admin') RETURNING *`,
      [email.trim(), name.trim(), hashPassword(password)]
    );
    return { token: await signToken(user), user: publicUser(user) };
  },

  async login({ email, password }) {
    const user = await one(
      `SELECT u.*, c.name AS company_name FROM users u
         LEFT JOIN companies c ON c.id = u.company_id WHERE u.email = lower($1)`,
      [String(email || '').trim()]
    );
    if (!user || !verifyPassword(String(password || ''), user.password_hash)) fail(401, 'invalid_credentials');
    await q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
    return { token: await signToken(user), user: publicUser(user) };
  },

  // Share-link view: progress only, never prices or internal data.
  async track({ token }) {
    if (!token || String(token).length < 16) fail(404, 'not_found');
    const order = await one(
      `SELECT p.id, p.number, p.name, p.status, p.start_date, p.due_date, p.completed_at, c.name AS company_name,
              (SELECT coalesce(sum(qty),0)::int FROM order_items WHERE project_id = p.id) AS total_qty,
              (SELECT coalesce(sum(qty),0)::int FROM deliveries WHERE project_id = p.id AND status = 'delivered') AS delivered_qty
         FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.share_token = $1`,
      [token]
    );
    if (!order) fail(404, 'not_found');
    const stages = await q(
      `SELECT stage, status, started_at, completed_at, due_date, note, approval
         FROM order_stages WHERE project_id = $1 ORDER BY position`, [order.id]);
    const deliveries = await q(
      `SELECT delivered_on, qty FROM deliveries WHERE project_id = $1 AND status = 'delivered' ORDER BY delivered_on`, [order.id]);
    delete order.id;
    return { order, stages, deliveries };
  },
  // One-click stop for order emails (link in every customer email).
  async 'email.unsubscribe'({ token }) {
    if (!token || String(token).length < 16) fail(404, 'not_found');
    const c = await one(`UPDATE contacts SET email_optout = true WHERE unsub_token = $1 RETURNING name`, [String(token)]);
    if (!c) fail(404, 'not_found');
    return { ok: true, name: c.name };
  },

  // ---- customer project link (no login; the token is the key)
  async 'link.get'({ token }) {
    const p = await linkProject(token);
    const [items, stages, documents, deliveries, measurements, comments, files, terms, locked] = await Promise.all([
      orderItems(DB, p.id),
      q(`SELECT stage, status, started_at, completed_at, due_date, approval, client_feedback
           FROM order_stages WHERE project_id = $1 ORDER BY position`, [p.id]),
      q(`SELECT d.id, d.kind, d.version, d.file_id, d.delivery_id, d.reference, d.subtotal::float, d.vat_rate::float,
                d.total::float, d.deposit_percent::float, d.snapshot, d.terms, d.note, d.status, d.signer_name,
                d.signature, d.signed_at, d.signed_via, d.client_note, d.responded_at, d.created_at,
                f.name AS file_name, f.mime AS file_mime
           FROM documents d LEFT JOIN files f ON f.id = d.file_id
          WHERE d.project_id = $1 AND d.status <> 'superseded' ORDER BY d.created_at, d.id`, [p.id]),
      deliveriesWithItems(DB, p.id),
      q(`SELECT id, ${MEASURE_COLS.join(', ')}, chest::float, waist::float, hip::float, shoulder::float,
                sleeve::float, length::float
           FROM measurements WHERE project_id = $1 ORDER BY position, id`, [p.id]),
      q(`SELECT cm.id, cm.body, cm.created_at, coalesce(u.name, cm.author_name) AS user_name,
                coalesce(u.role, 'guest') AS user_role
           FROM comments cm LEFT JOIN users u ON u.id = cm.user_id
          WHERE cm.project_id = $1 AND NOT cm.internal ORDER BY cm.created_at`, [p.id]),
      q(`SELECT f.id, f.name, f.mime, f.size, f.stage, f.key, f.created_at FROM files f
          WHERE f.project_id = $1 AND ${LINK_FILES} ORDER BY f.created_at`, [p.id]),
      getTerms(),
      cuttingStarted(DB, p.id),
    ]);
    for (const i of items) delete i.unit_price;
    await Promise.all(files.map(async (f) => {
      if (/^image\//.test(f.mime || '')) f.url = await signedGet(f.key);
      delete f.key;
    }));
    for (const d of deliveries) { delete d.created_by; delete d.qc_by; }
    const showMoney = !isFlow2(p) || ['deposit', 'production', 'completed'].includes(p.phase);
    return {
      project: {
        number: p.number, name: p.name, company_name: p.company_name, contact_name: p.contact_name,
        manager_name: p.manager_name, phase: isFlow2(p) ? p.phase : 'production', status: p.status,
        flow2: isFlow2(p), start_date: p.start_date, due_date: p.due_date, completed_at: p.completed_at,
        created_at: p.created_at,
      },
      money: showMoney ? {
        subtotal: p.subtotal, vat_rate: p.vat_rate, total: p.total, paid: p.paid,
        balance: round2(p.total - p.paid), deposit_percent: p.deposit_percent, deposit_due: depositDue(p),
        credit_allowed: p.credit_allowed,
      } : null,
      items, stages, documents, deliveries, measurements, measurementsLocked: locked, comments, files, terms,
    };
  },

  async 'link.sign'({ token, document_id, name, signature }, ctx) {
    const p = await linkProject(token);
    return tx((db) => signDocument(db, p.id, num(document_id), { name, signature, via: 'link', ...ctx }, null));
  },

  async 'link.respond'({ token, document_id, decision, note, name }) {
    const p = await linkProject(token);
    return tx((db) => respondDocument(db, p.id, num(document_id), { decision, note, name }, null));
  },

  async 'link.comment'({ token, name, body }) {
    const p = await linkProject(token);
    const text = String(body || '').trim();
    const author = String(name || '').trim();
    if (!text) fail(400, 'body_required');
    if (author.length < 2) fail(400, 'signer_name_required');
    await tx(async (db) => {
      await db.q(`INSERT INTO comments (project_id, user_id, body, author_name) VALUES ($1, NULL, $2, $3)`,
        [p.id, text.slice(0, 4000), author.slice(0, 120)]);
      await notify(db, { roles: ['service'], users: [p.manager_id], projectId: p.id, kind: 'client_comment',
        data: { number: p.number, name: author, note: text.slice(0, 200) } });
    });
    return { ok: true };
  },

  // The customer edits the measurement table until cutting starts; a fresh sheet is then ready to sign.
  async 'link.measurements'({ token, rows, replace }) {
    const p = await linkProject(token);
    if (await cuttingStarted(DB, p.id)) fail(409, 'measurements_locked');
    await tx(async (db) => {
      await writeMeasurements(db, p.id, { rows, replace: replace === true });
      await createDoc(db, p.id, 'measurements', { snapshot: { rows: await measurementRows(db, p.id) } }, null);
      await notify(db, { roles: ['production'], users: [p.manager_id], projectId: p.id, kind: 'measurements_updated',
        data: { number: p.number } });
    });
    return { ok: true };
  },

  async 'link.fileUrl'({ token, file_id, inline }) {
    const p = await linkProject(token);
    const f = await one(`SELECT f.* FROM files f WHERE f.id = $2 AND f.project_id = $1 AND ${LINK_FILES}`, [p.id, num(file_id)]);
    if (!f) fail(404, 'not_found');
    const view = inline === true && !!viewableMime(f.mime, f.name);
    return { url: await signedGet(f.key, { download: !view, inline: view, name: f.name, mime: f.mime, expiresIn: 300 }) };
  },

  // ---- bookings from the customer link
  async 'link.meetings'({ token }) {
    const p = await linkProject(token);
    const [rows, cfg] = await Promise.all([
      q(`SELECT ${MEETING_COLS} ${MEETING_FROM} WHERE mt.company_id = $1 AND (mt.project_id = $2 OR mt.project_id IS NULL)
          ORDER BY mt.starts_at DESC LIMIT 50`, [p.company_id, p.id]),
      bookingSettings(),
    ]);
    return { meetings: rows.map(publicMeeting), booking: { kinds: cfg.kinds, address: cfg.address, minutes: cfg.minutes, measureMinutes: cfg.measureMinutes } };
  },

  async 'link.slots'({ token, kind, exclude_id }) {
    await linkProject(token);
    return freeSlots(String(kind || ''), { excludeId: exclude_id });
  },

  async 'link.book'({ token, starts_at, ...b }) {
    const p = await linkProject(token);
    const m = cleanMeeting(b);
    const cfg = await bookingSettings();
    return tx(async (db) => {
      await assertFreeSlot(db, m.kind, starts_at);
      const row = await insertMeeting(db, {
        ...m, company_id: p.company_id, project_id: p.id, starts_at: new Date(starts_at),
        minutes: meetingMinutes(cfg, m.kind), status: 'requested', via: 'link', assigned_to: p.manager_id,
      });
      await notifyMeeting(db, row, 'meeting_requested');
      queueCustomerMail(p.id, 'meeting_requested', { kind: row.kind, when: row.starts_at });
      return { meeting: publicMeeting(row) };
    });
  },

  async 'link.cancelMeeting'({ token, id, reason }) {
    const p = await linkProject(token);
    return tx(async (db) => {
      const m = await db.one(`SELECT * FROM meetings WHERE id = $1 AND company_id = $2 AND (project_id = $3 OR project_id IS NULL) FOR UPDATE`,
        [num(id), p.company_id, p.id]);
      if (!m) fail(404, 'not_found');
      if (!['requested', 'confirmed'].includes(m.status) || new Date(m.starts_at) < new Date()) fail(409, 'meeting_locked');
      const row = await db.one(`UPDATE meetings SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [m.id, typeof reason === 'string' ? reason.trim().slice(0, 500) || null : null]);
      live.companies.add(row.company_id);
      await notifyMeeting(db, row, 'meeting_cancelled_client');
      return { ok: true };
    });
  },

  async 'link.realtime'({ token }) {
    const p = await linkProject(token);
    return liveToken(`l${p.id}-`, [`link:${p.id}`]);
  },

  async 'link.uploadUrl'({ token, name, mime, size }) {
    const p = await linkProject(token);
    if (!name) fail(400, 'name_required');
    if (size > 25 * 1024 * 1024) fail(400, 'file_too_large');
    const safe = String(name).replace(/[^\w.\-]+/g, '_').slice(-120);
    const key = `private/projects/${p.id}/${crypto.randomUUID()}-${safe}`;
    const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({
      Bucket: process.env.STORAGE_BUCKET, Key: key, ContentType: mime || 'application/octet-stream',
    }), { expiresIn: 900 });
    return { uploadUrl, key };
  },

  async 'link.registerFile'({ token, name, key, size, mime }) {
    const p = await linkProject(token);
    if (!String(key).startsWith(`private/projects/${p.id}/`)) fail(400, 'invalid_key');
    await q(`INSERT INTO files (project_id, uploaded_by, name, key, size, mime, stage) VALUES ($1,NULL,$2,$3,$4,$5,'client')`,
      [p.id, String(name || 'file').slice(0, 200), key, num(size), nil(mime)]);
    await notify(DB, { roles: [], users: [p.manager_id], projectId: p.id, kind: 'client_file', data: { number: p.number, name } });
    return { ok: true };
  },
};


// ---------------------------------------------------------------- authenticated

const actions = {
  // ---- account
  async me(_, user) {
    return { user: publicUser(user) };
  },

  async changePassword({ currentPassword, newPassword }, user) {
    if (!newPassword || newPassword.length < 8) fail(400, 'password_too_short');
    const row = await one(`SELECT password_hash FROM users WHERE id = $1`, [user.id]);
    if (!verifyPassword(String(currentPassword || ''), row.password_hash)) fail(400, 'wrong_password');
    await q(`UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2`,
      [hashPassword(newPassword), user.id]);
    return { ok: true };
  },

  async setLang({ lang }, user) {
    if (!['en', 'ar'].includes(lang)) fail(400, 'invalid_lang');
    await q(`UPDATE users SET lang = $1 WHERE id = $2`, [lang, user.id]);
    return { ok: true };
  },

  // ---- dashboard (sales/admin)
  async dashboard(_, user) {
    requireOffice(user);
    const [kpis, bySource, byStage, collections, dueSoon, reviews, unpaid] = await Promise.all([
      one(`SELECT
             (SELECT coalesce(sum(value),0)::float FROM deals WHERE stage NOT IN ('won','lost')) AS pipeline_value,
             (SELECT count(*)::int FROM deals WHERE stage NOT IN ('won','lost')) AS pipeline_count,
             (SELECT count(*)::int FROM projects WHERE status = 'active' AND quote_id IS NULL AND phase = 'quoted') AS quotes_sent,
             (SELECT count(*)::int FROM projects WHERE status = 'active' AND quote_id IS NULL
                 AND phase IN ('brief','brief_sent','brief_signed')) AS briefs_open,
             (SELECT count(*)::int FROM projects WHERE status = 'active' AND quote_id IS NULL AND phase = 'deposit') AS awaiting_deposit,
             (SELECT count(*)::int FROM returns WHERE status IN ('open','in_progress')) AS open_returns,
             (SELECT count(*)::int FROM projects WHERE status = 'active') AS orders_active,
             (SELECT coalesce(sum(greatest(p.total - ${PAID_SQL}, 0)),0)::float
                FROM projects p WHERE p.status <> 'cancelled') AS outstanding,
             (SELECT coalesce(sum(amount),0)::float FROM payments
               WHERE paid_on >= date_trunc('month', current_date)) AS collected_month,
             (SELECT count(*)::int FROM companies) AS customers`),
      q(`SELECT s.source,
                (SELECT count(*)::int FROM companies c WHERE c.source = s.source) AS customers,
                (SELECT coalesce(sum(p.total),0)::float FROM projects p JOIN companies c ON c.id = p.company_id
                  WHERE c.source = s.source AND p.status <> 'cancelled') AS value
           FROM unnest($1::text[]) AS s(source)`, [SOURCES]),
      q(`SELECT cs AS stage, count(*)::int AS count FROM (
           SELECT (SELECT s.stage FROM order_stages s WHERE s.project_id = p.id AND s.status <> 'done'
                    ORDER BY s.position LIMIT 1) AS cs
             FROM projects p WHERE p.status = 'active' AND (p.quote_id IS NOT NULL OR p.phase = 'production')) x
          WHERE cs IS NOT NULL GROUP BY cs`),
      q(`SELECT to_char(m, 'YYYY-MM') AS month, coalesce(sum(pm.amount),0)::float AS amount
           FROM generate_series(date_trunc('month', current_date) - interval '5 months',
                                date_trunc('month', current_date), interval '1 month') m
           LEFT JOIN payments pm ON date_trunc('month', pm.paid_on) = m
          GROUP BY m ORDER BY m`),
      q(`SELECT ${ORDER_COLS} ${ORDER_FROM}
          WHERE p.status = 'active' AND p.due_date IS NOT NULL ORDER BY p.due_date LIMIT 8`),
      q(`SELECT s.id, s.approval, s.reviewed_at, s.client_feedback, p.id AS project_id, p.number, p.name,
                c.name AS company_name
           FROM order_stages s JOIN projects p ON p.id = s.project_id JOIN companies c ON c.id = p.company_id
          WHERE s.stage = 'design' AND s.approval IN ('in_review','changes_requested') AND p.status = 'active'
          ORDER BY s.reviewed_at DESC NULLS LAST LIMIT 6`),
      q(`SELECT * FROM (SELECT ${ORDER_COLS} ${ORDER_FROM} WHERE p.status <> 'cancelled') o
          WHERE balance > 0.005 ORDER BY balance DESC LIMIT 6`),
    ]);
    const stageCounts = STAGES.map((s) => ({ stage: s, count: byStage.find((r) => r.stage === s)?.count || 0 }));
    return { kpis, bySource, byStage: stageCounts, collections, dueSoon, reviews, unpaid };
  },

  // ---- customers (companies)
  async 'companies.list'({ search, source }, user) {
    requireOffice(user);
    return {
      companies: await q(
        `SELECT c.*,
                (SELECT count(*)::int FROM projects WHERE company_id = c.id) AS order_count,
                (SELECT coalesce(sum(total),0)::float FROM projects WHERE company_id = c.id AND status <> 'cancelled') AS ordered_value,
                (SELECT coalesce(sum(p.total - ${PAID_SQL}),0)::float FROM projects p
                  WHERE p.company_id = c.id AND p.status <> 'cancelled') AS balance,
                (SELECT max(created_at) FROM projects WHERE company_id = c.id) AS last_order_at,
                u.name AS owner_name
           FROM companies c LEFT JOIN users u ON u.id = c.owner_id
          WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.phone ILIKE '%' || $1 || '%')
            AND ($2::text IS NULL OR c.source = $2)
          ORDER BY c.name`,
        [nil(search), nil(source)]
      ),
    };
  },

  async 'companies.options'(_, user) {
    requireOffice(user);
    return { companies: await q(`SELECT id, name FROM companies ORDER BY name`) };
  },

  async 'companies.get'({ id }, user) {
    requireOffice(user);
    const company = await one(
      `SELECT c.*, u.name AS owner_name FROM companies c LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = $1`, [id]);
    if (!company) fail(404, 'not_found');
    const [contacts, deals, quotes, orders, activities, portalUsers] = await Promise.all([
      q(`SELECT ct.*, (SELECT count(*)::int FROM project_contacts pc WHERE pc.contact_id = ct.id) AS project_count
           FROM contacts ct WHERE company_id = $1 ORDER BY name`, [id]),
      q(`SELECT d.*, d.value::float FROM deals d WHERE company_id = $1 ORDER BY created_at DESC`, [id]),
      q(`SELECT qt.id, qt.number, qt.version, qt.title, qt.status, qt.created_at, qt.sent_at, qt.valid_until,
                (SELECT coalesce(sum(qty*unit_price),0) FROM quote_items WHERE quote_id = qt.id)::float AS subtotal,
                qt.discount::float, qt.vat_rate::float
           FROM quotes qt WHERE qt.company_id = $1 AND qt.status <> 'superseded' ORDER BY qt.created_at DESC`, [id]),
      q(`SELECT ${ORDER_COLS} ${ORDER_FROM} WHERE p.company_id = $1 ORDER BY p.created_at DESC`, [id]),
      q(`SELECT a.*, u.name AS user_name, d.title AS deal_title FROM activities a
           LEFT JOIN users u ON u.id = a.user_id LEFT JOIN deals d ON d.id = a.deal_id
          WHERE a.company_id = $1 ORDER BY a.created_at DESC LIMIT 100`, [id]),
      q(`SELECT id, name, email, contact_id, last_login_at, must_change_password FROM users
          WHERE company_id = $1 AND role = 'client' ORDER BY name`, [id]),
    ]);
    for (const qt of quotes) Object.assign(qt, quoteTotals([{ qty: 1, unit_price: qt.subtotal }], qt.discount, qt.vat_rate));
    const live = orders.filter((o) => o.status !== 'cancelled');
    const stats = {
      orders: orders.length,
      ordered: round2(live.reduce((s, o) => s + o.total, 0)),
      paid: round2(live.reduce((s, o) => s + o.paid, 0)),
      balance: round2(live.reduce((s, o) => s + o.balance, 0)),
    };
    return { company, contacts, deals, quotes, orders, activities, portalUsers, stats };
  },

  async 'companies.save'(b, user) {
    requireCrm(user);
    if (!b.name?.trim()) fail(400, 'name_required');
    if (!SOURCES.includes(b.source)) fail(400, 'source_required');
    if (b.source === 'referral' && !b.referred_by?.trim()) fail(400, 'referrer_required');
    const vals = [
      b.name.trim(), nil(b.industry), nil(b.phone), nil(b.email), nil(b.address), nil(b.trn), b.source,
      b.source === 'ads' ? nil(b.source_detail) : null,
      b.source === 'referral' ? b.referred_by.trim() : null,
      isAdmin(user) ? b.credit_allowed === true : null,
      num(b.owner_id) ?? user.id, nil(b.notes),
    ];
    const company = b.id
      ? await one(
        `UPDATE companies SET name=$1, industry=$2, phone=$3, email=$4, address=$5, trn=$6, source=$7,
                source_detail=$8, referred_by=$9, credit_allowed=coalesce($10, credit_allowed), owner_id=$11, notes=$12
          WHERE id=$13 RETURNING *`, [...vals, b.id])
      : await one(
        `INSERT INTO companies (name, industry, phone, email, address, trn, source, source_detail, referred_by,
                                credit_allowed, owner_id, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10,false),$11,$12) RETURNING *`, vals);
    return { company };
  },

  async 'companies.delete'({ id }, user) {
    requireAdmin(user);
    await q(`DELETE FROM companies WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- contacts (people at a customer)
  async 'contacts.save'(b, user) {
    requireCrm(user);
    if (!b.name?.trim()) fail(400, 'name_required');
    const vals = [num(b.company_id), b.name.trim(), nil(b.email), nil(b.phone), nil(b.title), nil(b.notes)];
    const contact = b.id
      ? await one(`UPDATE contacts SET company_id=$1, name=$2, email=$3, phone=$4, title=$5, notes=$6
                    WHERE id=$7 RETURNING *`, [...vals, b.id])
      : await one(`INSERT INTO contacts (company_id, name, email, phone, title, notes)
                   VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, vals);
    return { contact };
  },

  async 'contacts.delete'({ id }, user) {
    requireCrm(user);
    await q(`DELETE FROM contacts WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- deals (sales opportunities)
  async 'deals.list'(_, user) {
    requireCrm(user);
    return {
      deals: await q(
        `SELECT d.*, d.value::float, c.name AS company_name, c.source AS company_source,
                ct.name AS contact_name, u.name AS owner_name,
                (SELECT id FROM projects WHERE deal_id = d.id ORDER BY id DESC LIMIT 1) AS project_id,
                (SELECT row_to_json(x) FROM (SELECT id, number, phase, status, (quote_id IS NULL) AS flow2 FROM projects
                   WHERE deal_id = d.id ORDER BY id DESC LIMIT 1) x) AS project,
                (SELECT row_to_json(x) FROM (SELECT id, number, version, status FROM quotes
                   WHERE deal_id = d.id AND status <> 'superseded' ORDER BY id DESC LIMIT 1) x) AS quote
           FROM deals d
           LEFT JOIN companies c ON c.id = d.company_id
           LEFT JOIN contacts ct ON ct.id = d.contact_id
           LEFT JOIN users u ON u.id = d.owner_id
          ORDER BY d.position, d.created_at DESC`
      ),
    };
  },

  async 'deals.save'(b, user) {
    requireCrm(user);
    if (!b.title?.trim()) fail(400, 'title_required');
    if (!num(b.company_id)) fail(400, 'company_required');
    const stage = DEAL_STAGES.includes(b.stage) ? b.stage : 'new';
    const vals = [b.title.trim(), num(b.company_id), num(b.contact_id), num(b.owner_id) ?? user.id,
      num(b.value) ?? 0, stage, nil(b.expected_close), nil(b.notes), nil(b.requirements)];
    const deal = b.id
      ? await one(
        `UPDATE deals SET title=$1, company_id=$2, contact_id=$3, owner_id=$4, value=$5, stage=$6,
                expected_close=$7, notes=$8, requirements=$9,
                closed_at = CASE WHEN $6 IN ('won','lost') THEN coalesce(closed_at, now()) ELSE NULL END
          WHERE id=$10 RETURNING *`, [...vals, b.id])
      : await one(
        `INSERT INTO deals (title, company_id, contact_id, owner_id, value, stage, expected_close, notes,
                            requirements, closed_at, position)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $6 IN ('won','lost') THEN now() END,
                 (SELECT coalesce(min(position),0) - 1 FROM deals))
         RETURNING *`, vals);
    return { deal };
  },

  async 'deals.move'({ id, stage, position }, user) {
    requireCrm(user);
    if (!DEAL_STAGES.includes(stage)) fail(400, 'invalid_stage');
    const deal = await one(
      `UPDATE deals SET stage = $2, position = coalesce($3, position),
              closed_at = CASE WHEN $2 IN ('won','lost') THEN coalesce(closed_at, now()) ELSE NULL END
        WHERE id = $1 RETURNING *`,
      [id, stage, num(position)]
    );
    if (!deal) fail(404, 'not_found');
    if (stage === 'won' || stage === 'lost') {
      await logActivity({ q }, deal.company_id, deal.id, user.id, `Deal marked as ${stage}: ${deal.title}`);
    }
    return { deal };
  },

  async 'deals.delete'({ id }, user) {
    requireCrm(user);
    await q(`DELETE FROM deals WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- activities
  async 'activities.add'(b, user) {
    requireCrm(user);
    if (!b.body?.trim()) fail(400, 'body_required');
    const activity = await one(
      `INSERT INTO activities (company_id, deal_id, user_id, type, body) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [num(b.company_id), num(b.deal_id), user.id, b.type || 'note', b.body.trim()]
    );
    return { activity };
  },

  async 'activities.delete'({ id }, user) {
    requireCrm(user);
    await q(`DELETE FROM activities WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- quotes
  async 'quotes.list'({ status, company_id }, user) {
    if (!isSales(user) && user.role !== 'client') fail(403, 'forbidden');
    const client = user.role === 'client';
    const rows = await q(
      `SELECT qt.id, qt.number, qt.version, qt.title, qt.status, qt.company_id, qt.deal_id, qt.valid_until,
              qt.created_at, qt.sent_at, qt.decided_at, qt.discount::float, qt.vat_rate::float,
              c.name AS company_name, u.name AS created_by_name,
              (SELECT coalesce(sum(qty*unit_price),0) FROM quote_items WHERE quote_id = qt.id)::float AS subtotal,
              (SELECT coalesce(sum(qty),0)::int FROM quote_items WHERE quote_id = qt.id) AS total_qty,
              (SELECT id FROM projects WHERE quote_id = qt.id LIMIT 1) AS project_id
         FROM quotes qt
         LEFT JOIN companies c ON c.id = qt.company_id
         LEFT JOIN users u ON u.id = qt.created_by
        WHERE ($1::text IS NULL OR qt.status = $1)
          AND ($2::int IS NULL OR qt.company_id = $2)
          AND (NOT $3 OR qt.status IN ('sent','accepted','rejected'))
          AND ($3 OR qt.status <> 'superseded' OR $1 = 'superseded')
        ORDER BY qt.created_at DESC`,
      [nil(status), client ? user.company_id : num(company_id), client]
    );
    for (const r of rows) Object.assign(r, quoteTotals([{ qty: 1, unit_price: r.subtotal }], r.discount, r.vat_rate));
    return { quotes: rows };
  },

  async 'quotes.get'({ id }, user) {
    const { quote, items } = await loadQuote(user, id);
    const versions = isSales(user)
      ? await q(`SELECT id, version, status, created_at FROM quotes WHERE number = $1 ORDER BY version`, [quote.number])
      : [];
    return { quote, items, versions };
  },

  // Create or edit a draft quote (header + full item list).
  async 'quotes.save'(b, user) {
    requireSales(user);
    const items = cleanItems(b.items);
    let companyId = num(b.company_id);
    const dealId = num(b.deal_id);
    if (!companyId && dealId) companyId = (await one(`SELECT company_id FROM deals WHERE id = $1`, [dealId]))?.company_id;
    if (!companyId) fail(400, 'company_required');
    if (!b.title?.trim()) fail(400, 'title_required');
    const vals = [b.title.trim(), companyId, dealId, nil(b.valid_until), num(b.discount) ?? 0,
      num(b.vat_rate) ?? 5, num(b.deposit_percent) ?? 50, num(b.delivery_days), nil(b.notes), nil(b.terms)];
    const quote = await tx(async (db) => {
      let row;
      if (b.id) {
        const cur = await db.one(`SELECT status FROM quotes WHERE id = $1 FOR UPDATE`, [b.id]);
        if (!cur) fail(404, 'not_found');
        if (cur.status !== 'draft') fail(409, 'quote_locked');
        row = await db.one(
          `UPDATE quotes SET title=$1, company_id=$2, deal_id=$3, valid_until=$4, discount=$5, vat_rate=$6,
                  deposit_percent=$7, delivery_days=$8, notes=$9, terms=$10 WHERE id=$11 RETURNING *`,
          [...vals, b.id]);
        await db.q(`DELETE FROM quote_items WHERE quote_id = $1`, [row.id]);
      } else {
        row = await db.one(
          `INSERT INTO quotes (number, title, company_id, deal_id, valid_until, discount, vat_rate, deposit_percent,
                               delivery_days, notes, terms, source_project_id, created_by)
           VALUES (${NEXT_QUOTE_NO}, $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [...vals, num(b.source_project_id), user.id]);
        if (dealId) await db.q(`UPDATE deals SET stage = 'requirements' WHERE id = $1 AND stage = 'new'`, [dealId]);
      }
      if (items.length) await db.q(ITEMS_INSERT('quote_items', 'quote_id'), [row.id, JSON.stringify(items)]);
      return row;
    });
    return { quote };
  },

  async 'quotes.send'({ id }, user) {
    requireSales(user);
    const { quote, items } = await loadQuote(user, id);
    if (quote.status !== 'draft') fail(409, 'quote_locked');
    if (!items.length) fail(400, 'items_required');
    await tx(async (db) => {
      await db.q(`UPDATE quotes SET status = 'sent', sent_at = now() WHERE id = $1`, [id]);
      if (quote.deal_id) {
        await db.q(`UPDATE deals SET stage = 'quoted', value = $2 WHERE id = $1 AND stage NOT IN ('won','lost')`,
          [quote.deal_id, quote.total]);
      }
      await logActivity(db, quote.company_id, quote.deal_id, user.id,
        `Quote ${quote.number} v${quote.version} sent — ${quote.total.toFixed(2)} AED`);
    });
    return { ok: true };
  },

  // New draft version from a sent/rejected quote; the old one is superseded.
  async 'quotes.revise'({ id }, user) {
    requireSales(user);
    const { quote, items } = await loadQuote(user, id);
    if (!['sent', 'rejected'].includes(quote.status)) fail(409, 'cannot_revise');
    if (quote.version !== quote.latest_version) fail(409, 'not_latest_version');
    const created = await tx(async (db) => {
      await db.q(`UPDATE quotes SET status = 'superseded' WHERE id = $1`, [id]);
      const row = await db.one(
        `INSERT INTO quotes (number, version, title, company_id, deal_id, valid_until, discount, vat_rate,
                             deposit_percent, delivery_days, notes, terms, source_project_id, created_by)
         SELECT number, version + 1, title, company_id, deal_id, valid_until, discount, vat_rate,
                deposit_percent, delivery_days, notes, terms, source_project_id, $2
           FROM quotes WHERE id = $1 RETURNING *`, [id, user.id]);
      await db.q(ITEMS_INSERT('quote_items', 'quote_id'), [row.id, JSON.stringify(cleanItems(items))]);
      return row;
    });
    return { quote: created };
  },

  async 'quotes.delete'({ id }, user) {
    requireSales(user);
    const cur = await one(`SELECT status FROM quotes WHERE id = $1`, [id]);
    if (cur && cur.status !== 'draft') fail(409, 'quote_locked');
    await q(`DELETE FROM quotes WHERE id = $1`, [id]);
    return { ok: true };
  },

  async 'quotes.reject'({ id, note }, user) {
    const { quote } = await loadQuote(user, id);
    if (quote.status !== 'sent') fail(409, 'quote_not_open');
    await q(`UPDATE quotes SET status = 'rejected', decided_at = now(), client_note = $2 WHERE id = $1`,
      [id, nil(note?.trim())]);
    await logActivity({ q }, quote.company_id, quote.deal_id, user.id,
      `Quote ${quote.number} v${quote.version} rejected${note?.trim() ? `: ${note.trim()}` : ''}`);
    return { ok: true };
  },

  // Accepting a quote turns it into a production order.
  async 'quotes.accept'({ id, note }, user) {
    const { quote, items } = await loadQuote(user, id);
    const allowed = isSales(user) ? ['draft', 'sent'] : ['sent'];
    if (!allowed.includes(quote.status)) fail(409, 'quote_not_open');
    if (!items.length) fail(400, 'items_required');
    const project = await tx(async (db) => {
      const deal = quote.deal_id ? await db.one(`SELECT owner_id FROM deals WHERE id = $1`, [quote.deal_id]) : null;
      const p = await db.one(
        `INSERT INTO projects (number, name, company_id, deal_id, quote_id, manager_id, status, start_date, due_date,
                               discount, vat_rate, deposit_percent, notes, share_token)
         VALUES (${NEXT_ORDER_NO}, $1,$2,$3,$4,$5,'active', current_date,
                 CASE WHEN $6::int IS NOT NULL THEN current_date + $6::int END, $7,$8,$9,$10,$11)
         RETURNING *`,
        [quote.title, quote.company_id, quote.deal_id, quote.id,
          deal?.owner_id ?? (isStaff(user) ? user.id : quote.created_by), quote.delivery_days,
          quote.discount, quote.vat_rate, quote.deposit_percent, quote.notes, crypto.randomBytes(18).toString('base64url')]);
      await db.q(ORDER_ITEMS_INSERT, [p.id, JSON.stringify(cleanItems(items))]);
      await recalcOrder(db, p.id);
      await db.q(
        `INSERT INTO order_stages (project_id, stage, position)
         SELECT $1, s, i FROM unnest($2::text[]) WITH ORDINALITY AS t(s, i)`, [p.id, STAGES]);
      if (quote.source_project_id) {
        await db.q(
          `INSERT INTO measurements (project_id, ${MEASURE_COLS.join(', ')})
           SELECT $1, ${MEASURE_COLS.join(', ')} FROM measurements WHERE project_id = $2`,
          [p.id, quote.source_project_id]);
      }
      await db.q(`UPDATE quotes SET status = 'accepted', decided_at = now(), client_note = coalesce($2, client_note)
                   WHERE id = $1`, [quote.id, nil(note?.trim())]);
      if (quote.deal_id) {
        await db.q(`UPDATE deals SET stage = 'won', closed_at = coalesce(closed_at, now()), value = $2 WHERE id = $1`,
          [quote.deal_id, quote.total]);
      }
      await logActivity(db, quote.company_id, quote.deal_id, user.id,
        `Quote ${quote.number} v${quote.version} accepted → order ${p.number}`);
      await systemComment(db, p.id, user.id, `created:${quote.number} v${quote.version}`);
      return p;
    });
    return { project };
  },

  // ---- orders (projects)
  async 'projects.list'({ status, company_id }, user) {
    const staff = isStaff(user);
    const rows = await q(
      `SELECT ${ORDER_COLS} ${ORDER_FROM}
        WHERE ($1 OR p.company_id = $2)
          AND ($3::text IS NULL OR p.status = $3)
          AND ($4::int IS NULL OR p.company_id = $4)
        ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'on_hold' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
                 p.due_date NULLS LAST, p.created_at DESC`,
      [staff, user.company_id, nil(status), num(company_id)]
    );
    return { projects: rows.map((r) => shapeOrder(r, user)) };
  },

  async 'projects.get'({ id }, user) {
    const order = shapeOrder(await loadOrder(user, id), user);
    const staff = isStaff(user);
    const money = seesMoney(user);
    const [items, stages, measurements, fabrics, payments, deliveries, comments, files, documents, returns,
      contacts, remaining, locked] = await Promise.all([
      orderItems(DB, id),
      q(`SELECT s.*, u.name AS assignee_name FROM order_stages s LEFT JOIN users u ON u.id = s.assignee_id
          WHERE s.project_id = $1 ORDER BY s.position`, [id]),
      q(`SELECT *, chest::float, waist::float, hip::float, shoulder::float, sleeve::float, length::float
           FROM measurements WHERE project_id = $1 ORDER BY position, id`, [id]),
      q(`SELECT f.*, f.meters::float, f.cost_per_meter::float FROM fabrics f WHERE project_id = $1 ORDER BY id`, [id]),
      money ? q(`SELECT pm.*, pm.amount::float, u.name AS created_by_name, f.name AS file_name FROM payments pm
                  LEFT JOIN users u ON u.id = pm.created_by LEFT JOIN files f ON f.id = pm.file_id
                 WHERE pm.project_id = $1 ORDER BY paid_on, pm.id`, [id]) : [],
      deliveriesWithItems(DB, id),
      q(`SELECT cm.*, coalesce(u.name, cm.author_name) AS user_name, coalesce(u.role, 'guest') AS user_role FROM comments cm
           LEFT JOIN users u ON u.id = cm.user_id
          WHERE cm.project_id = $1 AND ($2 OR NOT cm.internal) ORDER BY cm.created_at`, [id, staff]),
      q(`SELECT f.*, coalesce(u.name, '—') AS uploader_name, coalesce(u.role, 'guest') AS uploader_role FROM files f
           LEFT JOIN users u ON u.id = f.uploaded_by
          WHERE f.project_id = $1 AND ($2 OR f.stage IS NULL OR f.stage <> ALL($3::text[]))
          ORDER BY f.created_at DESC`, [id, money, MONEY_STAGES]),
      staff ? q(`SELECT d.id, d.kind, d.version, d.file_id, d.delivery_id, d.reference, d.subtotal::float, d.vat_rate::float,
                       d.total::float, d.deposit_percent::float, d.snapshot, d.note, d.status, d.signer_name, d.signature,
                       d.signed_at, d.signed_via, d.signer_ip, d.client_note, d.responded_at, d.created_at,
                       f.name AS file_name, u.name AS created_by_name
                  FROM documents d LEFT JOIN files f ON f.id = d.file_id LEFT JOIN users u ON u.id = d.created_by
                 WHERE d.project_id = $1 AND ($2 OR d.kind <> ALL($3::text[])) ORDER BY d.created_at, d.id`,
      [id, money, MONEY_DOCS]) : [],
      staff ? q(`SELECT r.*, a.name AS assigned_name, cb.name AS created_by_name,
                       coalesce((SELECT json_agg(json_build_object('id', f.id, 'name', f.name) ORDER BY f.id)
                                   FROM files f WHERE f.return_id = r.id), '[]') AS files
                  FROM returns r LEFT JOIN users a ON a.id = r.assigned_to LEFT JOIN users cb ON cb.id = r.created_by
                 WHERE r.project_id = $1 ORDER BY r.created_at DESC`, [id]) : [],
      staff ? q(`SELECT ct.id, ct.name, ct.title, ct.email, ct.phone FROM project_contacts pc
                  JOIN contacts ct ON ct.id = pc.contact_id WHERE pc.project_id = $1 ORDER BY ct.name`, [id]) : [],
      remainingItems(DB, id),
      cuttingStarted(DB, id),
    ]);
    if (!money) for (const i of items) delete i.unit_price;
    for (const f of fabrics) {
      if (!isAdmin(user)) delete f.cost_per_meter;
      if (!staff) { delete f.supplier; delete f.notes; }
    }
    if (!money) for (const d of documents) { delete d.subtotal; delete d.total; delete d.vat_rate; delete d.deposit_percent; }
    const companyContacts = staff
      ? await q(`SELECT id, name, title FROM contacts WHERE company_id = $1 ORDER BY name`, [order.company_id]) : [];
    if (money && order.total !== undefined) order.deposit_due = depositDue(order);
    return {
      project: order, items, stages, measurements, fabrics, payments, deliveries, comments, files, documents, returns,
      contacts, companyContacts, remaining, measurementsLocked: locked,
    };
  },

  // New order (order-details request) from a customer or a deal. Customer service, sales and admin.
  async 'projects.create'(b, user) {
    requireCrm(user);
    let companyId = num(b.company_id);
    const dealId = num(b.deal_id);
    const deal = dealId ? await one(`SELECT * FROM deals WHERE id = $1`, [dealId]) : null;
    if (dealId && !deal) fail(404, 'not_found');
    companyId = companyId || deal?.company_id;
    if (!companyId) fail(400, 'company_required');
    const name = String(b.name || deal?.title || '').trim();
    if (!name) fail(400, 'name_required');
    const project = await tx((db) => createProject(db, user, {
      companyId, dealId, contactId: num(b.contact_id) ?? deal?.contact_id ?? null, name,
      dueDate: nil(b.due_date), notes: nil(b.notes), items: b.items || [],
    }));
    return { project };
  },

  async 'projects.save'(b, user) {
    if (!b.id) fail(400, 'use_create');
    const cur = await one(`SELECT * FROM projects WHERE id = $1`, [b.id]);
    if (!cur) fail(404, 'not_found');
    const flow2 = isFlow2(cur);
    if (flow2) requireCrm(user); else requireSales(user);
    if (!b.name?.trim()) fail(400, 'name_required');
    const status = ['active', 'on_hold', 'completed', 'cancelled'].includes(b.status) ? b.status : cur.status;
    const project = await tx(async (db) => {
      const p = await db.one(
        `UPDATE projects SET name=$1, manager_id=$2, status=$3, start_date=$4, due_date=$5, notes=$6,
                discount = CASE WHEN $11 THEN discount ELSE coalesce($7, discount) END,
                vat_rate = CASE WHEN $11 THEN vat_rate ELSE coalesce($8, vat_rate) END,
                deposit_percent = CASE WHEN $11 THEN deposit_percent ELSE coalesce($9, deposit_percent) END,
                contact_id = CASE WHEN $12 THEN $13 ELSE contact_id END,
                completed_at = CASE WHEN $3 = 'completed' THEN coalesce(completed_at, now()) ELSE NULL END
          WHERE id=$10 RETURNING *`,
        [b.name.trim(), num(b.manager_id), status, nil(b.start_date), nil(b.due_date), nil(b.notes),
          num(b.discount), num(b.vat_rate), num(b.deposit_percent), b.id, flow2, 'contact_id' in b, num(b.contact_id)]);
      if (Array.isArray(b.contact_ids)) {
        await db.q(`DELETE FROM project_contacts WHERE project_id = $1`, [b.id]);
        await db.q(
          `INSERT INTO project_contacts (project_id, contact_id)
           SELECT $1, id FROM contacts WHERE id = ANY($2::int[]) AND company_id = $3 ON CONFLICT DO NOTHING`,
          [b.id, b.contact_ids.map(Number).filter(Boolean), p.company_id]);
      }
      if (p.contact_id) await db.q(`INSERT INTO project_contacts VALUES ($1,$2) ON CONFLICT DO NOTHING`, [b.id, p.contact_id]);
      if (Array.isArray(b.items)) {
        if (flow2) {
          const existing = await db.q(`SELECT * FROM order_items WHERE project_id = $1 ORDER BY position, id`, [b.id]);
          if (itemKey(existing) !== itemKey(b.items)) {
            requirePhase(cur, EDITABLE_PHASES, 'items_locked');
            await saveItems(db, b.id, b.items);
            // Changed details invalidate what the customer signed and the quote priced.
            await supersede(db, b.id, ['brief', 'quote'], [...OPEN_DOC, 'signed']);
            if (cur.phase !== 'brief') {
              await db.q(`UPDATE projects SET phase = 'brief' WHERE id = $1`, [b.id]);
              await systemComment(db, b.id, user.id, 'phase:brief');
            }
          }
        } else {
          await db.q(`DELETE FROM order_items WHERE project_id = $1`, [b.id]);
          const items = cleanItems(b.items);
          if (items.length) await db.q(ORDER_ITEMS_INSERT, [b.id, JSON.stringify(items)]);
        }
      }
      if (!flow2) await recalcOrder(db, b.id);
      return p;
    });
    return { project };
  },

  async 'projects.delete'({ id }, user) {
    requireAdmin(user);
    const files = await q(`SELECT key FROM files WHERE project_id = $1`, [id]);
    await Promise.all(files.map((f) =>
      s3.send(new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: f.key })).catch(() => {})));
    await q(`DELETE FROM projects WHERE id = $1`, [id]);
    return { ok: true };
  },

  // Every order keeps one customer link; staff can only replace it with a new one.
  async 'projects.share'({ id }, user) {
    requireOffice(user);
    const row = await one(`UPDATE projects SET share_token = $2 WHERE id = $1 RETURNING share_token`, [id, newToken()]);
    if (!row) fail(404, 'not_found');
    return { share_token: row.share_token };
  },

  // Repeat order: new deal + a new order-details request with the same items and measurements.
  async 'projects.reorder'({ id }, user) {
    requireCrm(user);
    const order = await loadOrder(user, id);
    const items = await q(`SELECT * FROM order_items WHERE project_id = $1 ORDER BY position, id`, [id]);
    const project = await tx(async (db) => {
      const deal = await db.one(
        `INSERT INTO deals (title, company_id, contact_id, owner_id, stage, value, requirements, position)
         VALUES ($1,$2,$3,$4,'requirements',$5,$6,(SELECT coalesce(min(position),0) - 1 FROM deals)) RETURNING *`,
        [order.name, order.company_id, order.contact_id, user.id, order.total, `Repeat of ${order.number}`]);
      const p = await createProject(db, user, {
        companyId: order.company_id, dealId: deal.id, contactId: order.contact_id, name: order.name,
        dueDate: null, notes: `Repeat of ${order.number}`, items: items.map((i) => ({ ...i, unit_price: 0 })), sourceId: order.id,
      });
      await logActivity(db, order.company_id, deal.id, user.id, `Repeat order ${p.number} started from ${order.number}`);
      return p;
    });
    return { project };
  },

  // Deposit received (or customer on credit): production can start.
  async 'projects.startProduction'({ id }, user) {
    if (!canPay(user)) fail(403, 'forbidden');
    await tx(async (db) => {
      const p = await lockProject(db, id);
      requirePhase(p, ['deposit']);
      if (!p.credit_allowed && p.paid + 0.005 < depositDue(p)) fail(409, 'deposit_required');
      await beginProduction(db, p, user.id);
    });
    return { ok: true };
  },

  // ---- documents the customer signs through the link
  async 'documents.sendBrief'({ project_id }, user) {
    requireCrm(user);
    const doc = await tx(async (db) => {
      const p = await lockProject(db, project_id);
      if (!isFlow2(p)) fail(409, 'wrong_phase');
      requirePhase(p, ['brief', 'brief_sent'], 'items_locked');
      const items = await db.q(
        `SELECT i.id, i.item, i.fabric, i.fabric_code, i.color, i.branding, i.qty, i.notes, i.catalog_fabric_id
           FROM order_items i WHERE i.project_id = $1 ORDER BY i.position, i.id`, [p.id]);
      if (!items.length) fail(400, 'items_required');
      const files = await db.q(`SELECT id, name, mime FROM files WHERE project_id = $1 AND stage = 'brief' ORDER BY id`, [p.id]);
      await supersede(db, p.id, ['brief']);
      const d = await createDoc(db, p.id, 'brief', { snapshot: { items, files }, terms: await getTerms(db) }, user.id);
      await db.q(`UPDATE projects SET phase = 'brief_sent' WHERE id = $1`, [p.id]);
      queueCustomerMail(p.id, 'brief_sent');
      await systemComment(db, p.id, user.id, 'doc:brief:sent');
      return d;
    });
    return { document: doc };
  },

  // Finance attaches the quote PDF with its amounts; the customer accepts (signs), asks for a discount or discusses.
  async 'documents.uploadQuote'(b, user) {
    requireFinance(user);
    const subtotal = num(b.subtotal);
    if (!subtotal || subtotal <= 0) fail(400, 'amount_required');
    const vatRate = num(b.vat_rate) ?? 5;
    const deposit = Math.min(100, Math.max(0, num(b.deposit_percent) ?? 50));
    const doc = await tx(async (db) => {
      const p = await lockProject(db, b.project_id);
      if (!isFlow2(p)) fail(409, 'wrong_phase');
      requirePhase(p, ['brief_signed', 'quoted'], 'brief_not_signed');
      const fileId = await assertProjectFile(db, p.id, num(b.file_id));
      if (!fileId) fail(400, 'file_required');
      await supersede(db, p.id, ['quote']);
      const total = round2(subtotal * (1 + vatRate / 100));
      const d = await createDoc(db, p.id, 'quote', {
        file_id: fileId, reference: nil(b.reference), subtotal, vat_rate: vatRate, total,
        deposit_percent: deposit, note: nil(b.note),
      }, user.id);
      await db.q(`UPDATE projects SET phase = 'quoted' WHERE id = $1`, [p.id]);
      queueCustomerMail(p.id, 'quoted', { total });
      if (p.deal_id) {
        await db.q(`UPDATE deals SET stage = 'quoted', value = $2 WHERE id = $1 AND stage NOT IN ('won','lost')`, [p.deal_id, total]);
      }
      await systemComment(db, p.id, user.id, `doc:quote:sent:${d.version}`);
      await notify(db, { roles: ['sales', 'service'], users: [p.manager_id], projectId: p.id, kind: 'quote_uploaded',
        data: { number: p.number, total }, except: user.id });
      return d;
    });
    return { document: doc };
  },

  async 'documents.sendDesign'(b, user) {
    requireProduce(user);
    const doc = await tx(async (db) => {
      const p = await lockProject(db, b.project_id);
      if (isFlow2(p)) requirePhase(p, ['production'], 'production_not_started');
      const fileId = await assertProjectFile(db, p.id, num(b.file_id));
      if (!fileId) fail(400, 'file_required');
      await db.q(`UPDATE files SET stage = 'design' WHERE id = $1`, [fileId]);
      await supersede(db, p.id, ['design']);
      const d = await createDoc(db, p.id, 'design', { file_id: fileId, note: nil(b.note) }, user.id);
      await db.q(
        `UPDATE order_stages SET approval = 'in_review', client_feedback = NULL,
                status = CASE WHEN status = 'pending' THEN 'in_progress' ELSE status END,
                started_at = coalesce(started_at, now())
          WHERE project_id = $1 AND stage = 'design'`, [p.id]);
      await systemComment(db, p.id, user.id, 'design:in_review');
      return d;
    });
    return { document: doc };
  },

  async 'documents.sendMeasurements'({ project_id }, user) {
    requireStaff(user);
    const doc = await tx(async (db) => {
      const p = await lockProject(db, project_id);
      const rows = await measurementRows(db, p.id);
      if (!rows.length) fail(400, 'employee_required');
      await supersede(db, p.id, ['measurements']);
      const d = await createDoc(db, p.id, 'measurements', { snapshot: { rows } }, user.id);
      await systemComment(db, p.id, user.id, 'doc:measurements:sent');
      return d;
    });
    return { document: doc };
  },

  // One tax invoice per order (issued by the accounting software); a new upload replaces the previous one.
  async 'documents.uploadInvoice'(b, user) {
    requireFinance(user);
    const doc = await tx(async (db) => {
      const p = await lockProject(db, b.project_id);
      if (isFlow2(p)) requirePhase(p, ['deposit', 'production', 'completed'], 'quote_not_accepted');
      const fileId = await assertProjectFile(db, p.id, num(b.file_id));
      if (!fileId) fail(400, 'file_required');
      await supersede(db, p.id, ['invoice'], [...OPEN_DOC, 'signed']);
      const d = await createDoc(db, p.id, 'invoice', {
        file_id: fileId, reference: nil(b.reference), total: num(b.total) ?? p.total, note: nil(b.note),
      }, user.id);
      await systemComment(db, p.id, user.id, 'doc:invoice:sent');
      return d;
    });
    return { document: doc };
  },

  // Customer signs in front of staff (tablet/phone of the employee).
  async 'documents.signOnDevice'({ id, name, signature }, user) {
    requireStaff(user);
    const doc = await one(`SELECT project_id FROM documents WHERE id = $1`, [id]);
    if (!doc) fail(404, 'not_found');
    return tx((db) => signDocument(db, doc.project_id, num(id), { name, signature, via: 'device' }, user.id));
  },

  // Staff records a customer's answer received by phone/email (discount request or changes).
  async 'documents.respond'({ id, decision, note }, user) {
    requireStaff(user);
    const doc = await one(`SELECT project_id FROM documents WHERE id = $1`, [id]);
    if (!doc) fail(404, 'not_found');
    return tx((db) => respondDocument(db, doc.project_id, num(id), { decision, note }, user.id));
  },

  async 'documents.withdraw'({ id }, user) {
    requireStaff(user);
    const doc = await one(`SELECT * FROM documents WHERE id = $1`, [id]);
    if (!doc) fail(404, 'not_found');
    if (MONEY_DOCS.includes(doc.kind)) requireFinance(user);
    if (doc.kind === 'receipt') fail(409, 'use_delivery_cancel');
    if (!OPEN_DOC.includes(doc.status)) fail(409, 'document_not_open');
    await q(`UPDATE documents SET status = 'superseded' WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- production stages
  async 'stages.update'(b, user) {
    requireProduce(user);
    const st = await one(`SELECT * FROM order_stages WHERE id = $1`, [b.id]);
    if (!st) fail(404, 'not_found');
    const status = ['pending', 'in_progress', 'done'].includes(b.status) ? b.status : st.status;
    const result = await tx(async (db) => {
      const p = await db.one(`SELECT quote_id, phase FROM projects WHERE id = $1`, [st.project_id]);
      if (isFlow2(p) && status !== st.status) {
        requirePhase(p, ['production', 'completed'], 'production_not_started');
        // Cutting needs the customer's signature on the current measurement sheet.
        if (st.stage === 'cutting' && status !== 'pending') {
          const rows = await db.one(`SELECT count(*)::int AS n FROM measurements WHERE project_id = $1`, [st.project_id]);
          const sheet = await db.one(
            `SELECT status FROM documents WHERE project_id = $1 AND kind = 'measurements' AND status <> 'superseded'
              ORDER BY id DESC LIMIT 1`, [st.project_id]);
          if (rows.n > 0 && sheet?.status !== 'signed') fail(409, 'measurements_not_signed');
        }
      }
      if (status !== 'pending' && st.stage !== 'design') {
        const design = await db.one(`SELECT approval FROM order_stages WHERE project_id = $1 AND stage = 'design'`,
          [st.project_id]);
        if (design?.approval !== 'approved') fail(409, 'design_not_approved');
      }
      if (st.stage === 'design' && status === 'done' && st.approval !== 'approved') fail(409, 'design_not_approved');
      if (st.stage === 'delivery' && status === 'done' && st.status !== 'done') await assertPaid(db, st.project_id);
      const row = await db.one(
        `UPDATE order_stages SET status = $2, assignee_id = $3, due_date = $4, note = $5,
                started_at = CASE WHEN $2 <> 'pending' THEN coalesce(started_at, now()) ELSE NULL END,
                completed_at = CASE WHEN $2 = 'done' THEN coalesce(completed_at, now()) ELSE NULL END
          WHERE id = $1 RETURNING *`,
        [b.id, status, 'assignee_id' in b ? num(b.assignee_id) : st.assignee_id,
          'due_date' in b ? nil(b.due_date) : st.due_date, 'note' in b ? nil(b.note) : st.note]);
      if (st.stage === 'delivery') {
        await db.q(
          `UPDATE projects SET status = CASE WHEN $2 THEN 'completed' WHEN status = 'completed' THEN 'active' ELSE status END,
                  completed_at = CASE WHEN $2 THEN coalesce(completed_at, now()) ELSE NULL END
            WHERE id = $1 AND status <> 'cancelled'`, [st.project_id, status === 'done']);
      }
      if (status !== st.status) {
        await systemComment(db, st.project_id, user.id, `stage:${st.stage}:${status}`);
      }
      return row;
    });
    return { stage: result };
  },

  // Staff sends the design to the client for approval.
  async 'stages.submitDesign'({ id }, user) {
    requireProduce(user);
    const st = await one(`SELECT * FROM order_stages WHERE id = $1 AND stage = 'design'`, [id]);
    if (!st) fail(404, 'not_found');
    await q(`UPDATE order_stages SET approval = 'in_review', client_feedback = NULL,
                    status = CASE WHEN status = 'pending' THEN 'in_progress' ELSE status END,
                    started_at = coalesce(started_at, now())
              WHERE id = $1`, [id]);
    await systemComment({ q }, st.project_id, user.id, 'design:in_review');
    return { ok: true };
  },

  // Client (or staff on their behalf) approves or requests changes on the design.
  async 'stages.review'({ id, decision, feedback }, user) {
    if (!['approved', 'changes_requested'].includes(decision)) fail(400, 'invalid_decision');
    const st = await one(`SELECT * FROM order_stages WHERE id = $1 AND stage = 'design'`, [id]);
    if (!st) fail(404, 'not_found');
    await loadOrder(user, st.project_id);
    if (st.approval !== 'in_review' && !isStaff(user)) fail(409, 'not_in_review');
    if (decision === 'changes_requested' && !feedback?.trim()) fail(400, 'feedback_required');
    await q(
      `UPDATE order_stages SET approval = $2, client_feedback = $3, reviewed_at = now(),
              status = CASE WHEN $2 = 'approved' THEN 'done' ELSE 'in_progress' END,
              completed_at = CASE WHEN $2 = 'approved' THEN now() ELSE NULL END
        WHERE id = $1`,
      [id, decision, nil(feedback?.trim())]);
    await systemComment({ q }, st.project_id, user.id,
      `design:${decision}${feedback?.trim() ? `:${feedback.trim()}` : ''}`);
    return { ok: true };
  },

  // ---- measurements
  async 'measurements.save'(b, user) {
    const projectId = num(b.project_id);
    await loadOrder(user, projectId);
    await assertMeasurementsEditable(user, projectId);
    await tx((db) => writeMeasurements(db, projectId, b));
    return { ok: true };
  },

  async 'measurements.delete'({ id }, user) {
    const m = await one(`SELECT project_id FROM measurements WHERE id = $1`, [id]);
    if (!m) return { ok: true };
    await loadOrder(user, m.project_id);
    await assertMeasurementsEditable(user, m.project_id);
    await tx(async (db) => {
      await db.q(`DELETE FROM measurements WHERE id = $1`, [id]);
      await measurementsChanged(db, m.project_id);
    });
    return { ok: true };
  },

  // ---- fabric purchasing
  async 'fabrics.save'(b, user) {
    requireStaff(user);
    if (!b.fabric?.trim()) fail(400, 'fabric_required');
    const status = ['needed', 'ordered', 'received'].includes(b.status) ? b.status : 'needed';
    const cost = isAdmin(user) ? num(b.cost_per_meter) : undefined;
    const vals = [b.fabric.trim(), nil(b.code), nil(b.color), nil(b.supplier), num(b.meters), status, nil(b.notes)];
    const fabric = b.id
      ? await one(
        `UPDATE fabrics SET fabric=$1, code=$2, color=$3, supplier=$4, meters=$5, status=$6, notes=$7,
                cost_per_meter = CASE WHEN $8 THEN $9 ELSE cost_per_meter END
          WHERE id=$10 RETURNING id`, [...vals, cost !== undefined, cost ?? null, b.id])
      : await one(
        `INSERT INTO fabrics (fabric, code, color, supplier, meters, status, notes, cost_per_meter, project_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [...vals, cost ?? null, num(b.project_id)]);
    return { fabric };
  },

  async 'fabrics.delete'({ id }, user) {
    requireStaff(user);
    await q(`DELETE FROM fabrics WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- payments (sales/finance attach the proof: receipt file or bank reference)
  async 'payments.save'(b, user) {
    if (!canPay(user)) fail(403, 'forbidden');
    const amount = num(b.amount);
    if (!amount || amount <= 0) fail(400, 'amount_required');
    const method = ['cash', 'transfer', 'card', 'cheque'].includes(b.method) ? b.method : 'transfer';
    const payment = await tx(async (db) => {
      const projectId = b.id ? (await db.one(`SELECT project_id FROM payments WHERE id = $1`, [b.id]))?.project_id
        : num(b.project_id);
      if (!projectId) fail(404, 'not_found');
      const p = await lockProject(db, projectId);
      const fileId = await assertProjectFile(db, projectId, num(b.file_id));
      if (isFlow2(p) && !fileId && !nil(b.reference?.trim?.())) fail(400, 'payment_proof_required');
      const vals = [amount, method, nil(b.paid_on) || new Date().toISOString().slice(0, 10), nil(b.reference), nil(b.notes), fileId];
      const row = b.id
        ? await db.one(`UPDATE payments SET amount=$1, method=$2, paid_on=$3, reference=$4, notes=$5, file_id=$6
                         WHERE id=$7 RETURNING *`, [...vals, b.id])
        : await db.one(`INSERT INTO payments (amount, method, paid_on, reference, notes, file_id, project_id, created_by)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [...vals, projectId, user.id]);
      if (fileId) await db.q(`UPDATE files SET stage = 'payment' WHERE id = $1`, [fileId]);
      if (!b.id) {
        await notify(db, { roles: ['finance'], users: [p.manager_id], projectId, kind: 'payment_added',
          data: { number: p.number, amount }, except: user.id });
      }
      await checkDeposit(db, projectId, user.id);
      return row;
    });
    return { payment };
  },

  async 'payments.delete'({ id }, user) {
    if (!canPay(user)) fail(403, 'forbidden');
    await q(`DELETE FROM payments WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- deliveries
  // Old flow: record a delivered quantity directly.
  async 'deliveries.add'(b, user) {
    requireStaff(user);
    const qty = Math.round(num(b.qty) ?? 0);
    if (qty <= 0) fail(400, 'qty_required');
    const projectId = num(b.project_id);
    const delivery = await tx(async (db) => {
      const p = await lockProject(db, projectId);
      if (isFlow2(p)) fail(409, 'use_ready');
      await assertPaid(db, projectId);
      const row = await db.one(
        `INSERT INTO deliveries (project_id, delivered_on, qty, notes, created_by)
         VALUES ($1, coalesce($2::date, current_date), $3, $4, $5) RETURNING *`,
        [projectId, nil(b.delivered_on), qty, nil(b.notes), user.id]);
      await systemComment(db, projectId, user.id, `delivery:${qty}`);
      return row;
    });
    return { delivery };
  },

  // Production manager marks items ready (partial or everything) after confirming QC.
  // A delivery receipt is created for the customer to sign at handover.
  async 'deliveries.ready'(b, user) {
    requireProduce(user);
    if (b.qc_confirmed !== true) fail(400, 'qc_required');
    const delivery = await tx(async (db) => {
      const p = await lockProject(db, b.project_id);
      if (isFlow2(p)) requirePhase(p, ['production'], 'production_not_started');
      const remaining = await remainingItems(db, p.id);
      let lines;
      if (b.all_ready === true) {
        lines = remaining.filter((r) => r.remaining > 0).map((r) => ({ ...r, take: r.remaining }));
      } else {
        const want = new Map((Array.isArray(b.items) ? b.items : []).map((i) => [Number(i.order_item_id), Math.round(num(i.qty) ?? 0)]));
        lines = remaining.filter((r) => want.get(r.id) > 0).map((r) => {
          if (want.get(r.id) > r.remaining) fail(400, 'qty_exceeds_remaining');
          return { ...r, take: want.get(r.id) };
        });
      }
      const qty = lines.reduce((sum, l) => sum + l.take, 0);
      if (qty <= 0) fail(400, 'qty_required');
      const allReady = remaining.every((r) => r.remaining === (lines.find((l) => l.id === r.id)?.take || 0));
      const d = await db.one(
        `INSERT INTO deliveries (project_id, delivered_on, qty, notes, created_by, status, all_ready, qc_by, qc_at)
         VALUES ($1, current_date, $2, $3, $4, 'ready', $5, $4, now()) RETURNING *`,
        [p.id, qty, nil(b.notes), user.id, allReady]);
      await db.q(
        `INSERT INTO delivery_items (delivery_id, order_item_id, item, qty)
         SELECT $1, r.id, r.item, r.qty FROM jsonb_to_recordset($2::jsonb) AS r(id int, item text, qty int)`,
        [d.id, JSON.stringify(lines.map((l) => ({ id: l.id, item: l.color ? `${l.item} — ${l.color}` : l.item, qty: l.take })))]);
      await createDoc(db, p.id, 'receipt', {
        delivery_id: d.id,
        snapshot: { items: lines.map((l) => ({ item: l.item, color: l.color, qty: l.take })), qty, all_ready: allReady },
      }, user.id);
      await db.q(
        `UPDATE order_stages SET status = CASE WHEN status = 'pending' THEN 'in_progress' ELSE status END,
                started_at = coalesce(started_at, now())
          WHERE project_id = $1 AND stage = 'delivery'`, [p.id]);
      await systemComment(db, p.id, user.id, `ready:${qty}`);
      await notify(db, { roles: ['sales', 'service', 'admin'], users: [p.manager_id], projectId: p.id,
        kind: 'ready_for_delivery', data: { number: p.number, qty, all: allReady }, except: user.id });
      return d;
    });
    return { delivery };
  },

  async 'deliveries.delete'({ id }, user) {
    requireStaff(user);
    const d = await one(`SELECT status FROM deliveries WHERE id = $1`, [id]);
    if (!d) return { ok: true };
    if (d.status === 'delivered' && !isAdmin(user)) {
      const signed = await one(`SELECT id FROM documents WHERE delivery_id = $1 AND status = 'signed'`, [id]);
      if (signed) fail(409, 'receipt_signed');
    }
    await q(`DELETE FROM deliveries WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- returns (rework of measurements/workmanship), routed to a responsible person
  async 'returns.save'(b, user) {
    requireStaff(user);
    const projectId = num(b.project_id);
    if (!b.description?.trim()) fail(400, 'body_required');
    const reason = RETURN_REASONS.includes(b.reason) ? b.reason : 'other';
    const assignee = num(b.assigned_to);
    const items = (Array.isArray(b.items) ? b.items : [])
      .filter((i) => String(i.item || '').trim())
      .map((i) => ({ item: String(i.item).trim(), qty: Math.max(1, Math.round(num(i.qty) ?? 1)), note: nil(i.note) }));
    const row = await tx(async (db) => {
      const p = await lockProject(db, projectId);
      let r;
      if (b.id) {
        const cur = await db.one(`SELECT * FROM returns WHERE id = $1 AND project_id = $2`, [b.id, projectId]);
        if (!cur) fail(404, 'not_found');
        r = await db.one(
          `UPDATE returns SET reason=$2, description=$3, items=$4::jsonb, assigned_to=$5, due_date=$6 WHERE id=$1 RETURNING *`,
          [b.id, reason, b.description.trim(), JSON.stringify(items), assignee, nil(b.due_date)]);
        if (assignee && assignee !== cur.assigned_to) {
          await notify(db, { users: [assignee], projectId, kind: 'return_assigned', data: { number: p.number, reason }, except: user.id });
        }
      } else {
        r = await db.one(
          `INSERT INTO returns (project_id, reason, description, items, assigned_to, due_date, created_by)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING *`,
          [projectId, reason, b.description.trim(), JSON.stringify(items), assignee, nil(b.due_date), user.id]);
        await systemComment(db, projectId, user.id, `return:open:${reason}`);
        await notify(db, { roles: assignee ? [] : ['production'], users: [assignee, p.manager_id], projectId,
          kind: 'return_assigned', data: { number: p.number, reason }, except: user.id });
      }
      return r;
    });
    return { return: row };
  },

  async 'returns.update'({ id, status, action_taken }, user) {
    requireStaff(user);
    if (!RETURN_STATUSES.includes(status)) fail(400, 'invalid_status');
    const row = await tx(async (db) => {
      const cur = await db.one(`SELECT * FROM returns WHERE id = $1 FOR UPDATE`, [id]);
      if (!cur) fail(404, 'not_found');
      if (['resolved', 'rejected'].includes(status) && !String(action_taken || '').trim()) fail(400, 'action_required');
      const r = await db.one(
        `UPDATE returns SET status = $2, action_taken = coalesce($3, action_taken),
                resolved_at = CASE WHEN $2 IN ('resolved','rejected') THEN coalesce(resolved_at, now()) ELSE NULL END
          WHERE id = $1 RETURNING *`, [id, status, nil(String(action_taken || '').trim())]);
      if (status !== cur.status) {
        await systemComment(db, cur.project_id, user.id, `return:${status}`);
        if (['resolved', 'rejected'].includes(status)) {
          const p = await db.one(`SELECT number, manager_id FROM projects WHERE id = $1`, [cur.project_id]);
          await notify(db, { users: [cur.created_by, p.manager_id], projectId: cur.project_id, kind: `return_${status}`,
            data: { number: p.number }, except: user.id });
        }
      }
      return r;
    });
    return { return: row };
  },

  async 'returns.mine'(_, user) {
    requireStaff(user);
    return {
      returns: await q(
        `SELECT r.*, p.number, p.name AS project_name, c.name AS company_name, a.name AS assigned_name
           FROM returns r JOIN projects p ON p.id = r.project_id JOIN companies c ON c.id = p.company_id
           LEFT JOIN users a ON a.id = r.assigned_to
          WHERE r.status IN ('open','in_progress') AND ($1 OR r.assigned_to = $2)
          ORDER BY r.created_at DESC LIMIT 50`, [isCrm(user) || canProduce(user), user.id]),
    };
  },

  // ---- comments
  async 'comments.add'({ project_id, body, internal }, user) {
    await loadOrder(user, project_id);
    if (!body?.trim()) fail(400, 'body_required');
    const comment = await one(
      `INSERT INTO comments (project_id, user_id, body, internal) VALUES ($1,$2,$3,$4) RETURNING *`,
      [project_id, user.id, body.trim(), isStaff(user) && internal === true]
    );
    return { comment: { ...comment, user_name: user.name, user_role: user.role } };
  },

  async 'comments.delete'({ id }, user) {
    const c = await one(`SELECT * FROM comments WHERE id = $1`, [id]);
    if (!c) return { ok: true };
    if (!isStaff(user) && c.user_id !== user.id) fail(403, 'forbidden');
    await q(`DELETE FROM comments WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- files (private S3 objects, presigned upload/download)
  async 'files.uploadUrl'({ project_id, name, mime, size }, user) {
    await loadOrder(user, project_id);
    if (!name) fail(400, 'name_required');
    if (size > 100 * 1024 * 1024) fail(400, 'file_too_large');
    const safe = String(name).replace(/[^\w.\-]+/g, '_').slice(-120);
    const key = `private/projects/${project_id}/${crypto.randomUUID()}-${safe}`;
    const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({
      Bucket: process.env.STORAGE_BUCKET, Key: key, ContentType: mime || 'application/octet-stream',
    }), { expiresIn: 900 });
    return { uploadUrl, key };
  },

  async 'files.register'({ project_id, name, key, size, mime, stage, return_id }, user) {
    await loadOrder(user, project_id);
    if (!String(key).startsWith(`private/projects/${project_id}/`)) fail(400, 'invalid_key');
    const st = FILE_STAGES.includes(stage) ? stage : null;
    if (st && MONEY_STAGES.includes(st) && !canPay(user)) fail(403, 'forbidden');
    const file = await one(
      `INSERT INTO files (project_id, uploaded_by, name, key, size, mime, stage, return_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,
               (SELECT id FROM returns WHERE id = $8::int AND project_id = $1)) RETURNING *`,
      [project_id, user.id, name, key, num(size), nil(mime), isStaff(user) ? st : 'client', num(return_id)]
    );
    return { file };
  },

  async 'files.downloadUrl'({ id, inline }, user) {
    const file = await one(`SELECT * FROM files WHERE id = $1`, [id]);
    if (!file) fail(404, 'not_found');
    await loadOrder(user, file.project_id);
    if (!seesMoney(user) && MONEY_STAGES.includes(file.stage)) fail(404, 'not_found');
    const view = inline === true && !!viewableMime(file.mime, file.name);
    const url = await signedGet(file.key, { download: !view, inline: view, name: file.name, mime: file.mime, expiresIn: 300 });
    return { url };
  },

  async 'files.delete'({ id }, user) {
    const file = await one(`SELECT * FROM files WHERE id = $1`, [id]);
    if (!file) return { ok: true };
    await loadOrder(user, file.project_id);
    if (!isStaff(user) && file.uploaded_by !== user.id) fail(403, 'forbidden');
    await s3.send(new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: file.key })).catch(() => {});
    await q(`DELETE FROM files WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- users (team + client portal accounts)
  async 'users.list'(_, user) {
    requireStaff(user);
    return {
      users: (await q(
        `SELECT u.id, u.email, u.name, u.role, u.company_id, c.name AS company_name, u.created_at,
                u.last_login_at, u.must_change_password, u.permissions
           FROM users u LEFT JOIN companies c ON c.id = u.company_id
          WHERE $1 OR u.role <> 'client'
          ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'sales' THEN 1 WHEN 'service' THEN 2 WHEN 'finance' THEN 3
                   WHEN 'production' THEN 4 ELSE 5 END, u.name`,
        [isCrm(user)]
      )).map((u) => ({ ...u, perms: permsOf(u), custom_perms: Array.isArray(u.permissions) })),
      permissions: PERMISSIONS,
      role_perms: ROLE_PERMS,
    };
  },

  async 'users.invite'({ name, email, role, company_id, contact_id }, user) {
    requireCrm(user);
    if (!name?.trim() || !email?.trim()) fail(400, 'invalid_input');
    if (![...STAFF_ROLES, 'client'].includes(role)) fail(400, 'invalid_role');
    if (role !== 'client') requireAdmin(user);
    if (role === 'client' && !company_id) fail(400, 'company_required');
    const exists = await one(`SELECT id FROM users WHERE email = lower($1)`, [email.trim()]);
    if (exists) fail(409, 'email_taken');
    const password = tempPassword();
    const created = await one(
      `INSERT INTO users (email, name, password_hash, role, company_id, contact_id, must_change_password)
       VALUES (lower($1),$2,$3,$4,$5,$6,true) RETURNING id, email, name, role, company_id, contact_id`,
      [email.trim(), name.trim(), hashPassword(password), role, role === 'client' ? num(company_id) : null,
        role === 'client' ? num(contact_id) : null]
    );
    return { user: created, tempPassword: password };
  },

  async 'users.setRole'({ id, role }, user) {
    requireAdmin(user);
    if (!STAFF_ROLES.includes(role)) fail(400, 'invalid_role');
    if (Number(id) === user.id) fail(400, 'cannot_change_self');
    await q(`UPDATE users SET role = $2 WHERE id = $1 AND role <> 'client'`, [id, role]);
    return { ok: true };
  },

  async 'users.resetPassword'({ id }, user) {
    requireCrm(user);
    const target = await one(`SELECT role FROM users WHERE id = $1`, [id]);
    if (!target) fail(404, 'not_found');
    if (target.role !== 'client') requireAdmin(user);
    const password = tempPassword();
    await q(`UPDATE users SET password_hash=$1, must_change_password=true WHERE id=$2`, [hashPassword(password), id]);
    return { tempPassword: password };
  },

  async 'users.delete'({ id }, user) {
    requireCrm(user);
    if (Number(id) === user.id) fail(400, 'cannot_delete_self');
    const target = await one(`SELECT role FROM users WHERE id = $1`, [id]);
    if (!target) return { ok: true };
    if (target.role !== 'client') requireAdmin(user);
    await q(`DELETE FROM users WHERE id = $1`, [id]);
    return { ok: true };
  },

  // ---- fabric catalogs (library used when writing order details)
  async 'catalog.list'({ all }, user) {
    requireStaff(user);
    const [catalogs, fabrics] = await Promise.all([
      q(`SELECT fc.*, (SELECT count(*)::int FROM catalog_fabrics WHERE catalog_id = fc.id) AS fabric_count
           FROM fabric_catalogs fc WHERE ($1 OR fc.active) ORDER BY fc.name`, [all === true]),
      q(`SELECT cf.*, cf.cost::float FROM catalog_fabrics cf JOIN fabric_catalogs fc ON fc.id = cf.catalog_id
          WHERE ($1 OR (cf.active AND fc.active)) ORDER BY cf.code, cf.name`, [all === true]),
    ]);
    if (!isAdmin(user)) for (const f of fabrics) delete f.cost;
    await Promise.all(fabrics.map(async (f) => { f.image_url = await signedGet(f.image_key); }));
    return { catalogs, fabrics };
  },

  async 'catalog.saveCatalog'(b, user) {
    requireStaff(user);
    if (!b.name?.trim()) fail(400, 'name_required');
    const vals = [b.name.trim(), nil(b.supplier), nil(b.notes), b.active !== false];
    const catalog = b.id
      ? await one(`UPDATE fabric_catalogs SET name=$1, supplier=$2, notes=$3, active=$4 WHERE id=$5 RETURNING *`, [...vals, b.id])
      : await one(`INSERT INTO fabric_catalogs (name, supplier, notes, active) VALUES ($1,$2,$3,$4) RETURNING *`, vals);
    return { catalog };
  },

  async 'catalog.deleteCatalog'({ id }, user) {
    requireAdmin(user);
    const keys = await q(`SELECT image_key FROM catalog_fabrics WHERE catalog_id = $1 AND image_key IS NOT NULL`, [id]);
    await q(`DELETE FROM fabric_catalogs WHERE id = $1`, [id]);
    await Promise.all(keys.map((k) =>
      s3.send(new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: k.image_key })).catch(() => {})));
    return { ok: true };
  },

  async 'catalog.saveFabric'(b, user) {
    requireStaff(user);
    if (!b.code?.trim()) fail(400, 'code_required');
    if (!b.name?.trim()) fail(400, 'name_required');
    if (!num(b.catalog_id)) fail(400, 'catalog_required');
    const imageKey = nil(b.image_key);
    if (imageKey && !imageKey.startsWith('private/catalog/')) fail(400, 'invalid_key');
    const cost = isAdmin(user) ? num(b.cost) : undefined;
    const vals = [num(b.catalog_id), b.code.trim(), b.name.trim(), nil(b.composition), nil(b.colors), imageKey,
      nil(b.notes), b.active !== false];
    const fabric = b.id
      ? await one(
        `UPDATE catalog_fabrics SET catalog_id=$1, code=$2, name=$3, composition=$4, colors=$5, image_key=$6, notes=$7,
                active=$8, cost = CASE WHEN $9 THEN $10 ELSE cost END
          WHERE id=$11 RETURNING id`, [...vals, cost !== undefined, cost ?? null, b.id])
      : await one(
        `INSERT INTO catalog_fabrics (catalog_id, code, name, composition, colors, image_key, notes, active, cost)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [...vals, cost ?? null]);
    return { fabric };
  },

  async 'catalog.deleteFabric'({ id }, user) {
    requireStaff(user);
    const f = await one(`DELETE FROM catalog_fabrics WHERE id = $1 RETURNING image_key`, [id]);
    if (f?.image_key) {
      await s3.send(new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: f.image_key })).catch(() => {});
    }
    return { ok: true };
  },

  async 'catalog.imageUploadUrl'({ name, mime, size }, user) {
    requireStaff(user);
    if (!/^image\//.test(mime || '')) fail(400, 'image_required');
    if (size > 10 * 1024 * 1024) fail(400, 'file_too_large');
    const safe = String(name || 'image').replace(/[^\w.\-]+/g, '_').slice(-80);
    const key = `private/catalog/${crypto.randomUUID()}-${safe}`;
    const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({
      Bucket: process.env.STORAGE_BUCKET, Key: key, ContentType: mime,
    }), { expiresIn: 900 });
    return { uploadUrl, key };
  },

  // ---- settings (terms & conditions shown with the order details)
  async 'settings.get'(_, user) {
    requireStaff(user);
    const [terms, booking] = await Promise.all([getTerms(), bookingSettings()]);
    return { terms_en: terms.en, terms_ar: terms.ar, booking };
  },

  async 'settings.save'({ terms_en, terms_ar, booking }, user) {
    requireAdmin(user);
    if (booking && typeof booking === 'object') {
      await q(`INSERT INTO app_settings (key, value) VALUES ('booking',$1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify(cleanBookingSettings(booking))]);
    }
    for (const [key, value] of [['terms_en', terms_en], ['terms_ar', terms_ar]]) {
      if (typeof value !== 'string') continue;
      await q(`INSERT INTO app_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value.trim()]);
    }
    return { ok: true };
  },

  // ---- live updates: read-only token for this user's channels
  async 'live.realtime'(_, user) {
    if (isStaff(user)) return liveToken(`u${user.id}-`, [`user:${user.id}`, 'staff']);
    if (!user.company_id) fail(403, 'forbidden');
    return liveToken(`u${user.id}-`, [`user:${user.id}`, `company:${user.company_id}`]);
  },

  // ---- bookings (meetings and measurement visits)
  async 'meetings.list'({ from, to, status, company_id, project_id }, user) {
    const where = ['TRUE'];
    const args = [];
    const add = (sql, v) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
    if (user.role === 'client') {
      if (!user.company_id) fail(403, 'forbidden');
      add('mt.company_id = ?', user.company_id);
    } else {
      requireStaff(user);
      if (!can(user, 'meetings')) add('mt.assigned_to = ?', user.id);
      if (num(company_id)) add('mt.company_id = ?', num(company_id));
    }
    if (num(project_id)) add('mt.project_id = ?', num(project_id));
    if (from) add('mt.starts_at >= ?', new Date(from));
    if (to) add('mt.starts_at < ?', new Date(to));
    if (MEETING_STATUSES.includes(status)) add('mt.status = ?', status);
    const [rows, cfg] = await Promise.all([
      q(`SELECT ${MEETING_COLS} ${MEETING_FROM} WHERE ${where.join(' AND ')} ORDER BY mt.starts_at LIMIT 500`, args),
      bookingSettings(),
    ]);
    const meetings = user.role === 'client' ? rows.map(publicMeeting) : rows;
    return { meetings, booking: cfg };
  },

  async 'meetings.slots'({ kind, exclude_id }, user) {
    if (!isStaff(user) && user.role !== 'client') fail(403, 'forbidden');
    return freeSlots(String(kind || ''), { excludeId: exclude_id });
  },

  async 'meetings.create'({ company_id, project_id, starts_at, minutes, assigned_to, staff_note, ...b }, user) {
    const cfg = await bookingSettings();
    if (user.role === 'client') {
      if (!user.company_id) fail(403, 'forbidden');
      const m = cleanMeeting(b);
      const pid = num(project_id);
      if (pid && !(await one(`SELECT 1 FROM projects WHERE id = $1 AND company_id = $2`, [pid, user.company_id]))) fail(404, 'not_found');
      return tx(async (db) => {
        await assertFreeSlot(db, m.kind, starts_at);
        const pm = pid ? await db.one(`SELECT manager_id FROM projects WHERE id = $1`, [pid]) : null;
        const row = await insertMeeting(db, {
          ...m, company_id: user.company_id, project_id: pid, starts_at: new Date(starts_at),
          minutes: meetingMinutes(cfg, m.kind), status: 'requested', via: 'portal', booked_by: user.id, assigned_to: pm?.manager_id,
        });
        await notifyMeeting(db, row, 'meeting_requested');
        if (pid) queueCustomerMail(pid, 'meeting_requested', { kind: row.kind, when: row.starts_at });
        return { meeting: publicMeeting(row) };
      });
    }
    if (!can(user, 'meetings')) fail(403, 'forbidden');
    const m = cleanMeeting(b, { requireContact: false });
    const cid = num(company_id);
    if (!cid) fail(400, 'company_required');
    const pid = num(project_id);
    if (pid && !(await one(`SELECT 1 FROM projects WHERE id = $1 AND company_id = $2`, [pid, cid]))) fail(400, 'invalid_input');
    const at = new Date(starts_at);
    if (!Number.isFinite(at.getTime())) fail(400, 'slot_unavailable');
    return tx(async (db) => {
      const row = await insertMeeting(db, {
        ...m, company_id: cid, project_id: pid, starts_at: at,
        minutes: Math.max(15, Math.min(600, num(minutes) || meetingMinutes(cfg, m.kind))),
        status: 'confirmed', via: 'staff', booked_by: user.id, assigned_to: num(assigned_to),
        staff_note: typeof staff_note === 'string' ? staff_note.trim().slice(0, 2000) || null : null,
      });
      if (row.assigned_to && row.assigned_to !== user.id) await notifyMeeting(db, row, 'meeting_assigned', { except: user.id });
      if (pid) queueCustomerMail(pid, 'meeting_confirmed', { kind: row.kind, when: row.starts_at, location: row.kind === 'office' ? cfg.address : row.location });
      return { meeting: row };
    });
  },

  async 'meetings.update'({ id, ...b }, user) {
    if (!can(user, 'meetings')) fail(403, 'forbidden');
    const cfg = await bookingSettings();
    return tx(async (db) => {
      const cur = await db.one(`SELECT * FROM meetings WHERE id = $1 FOR UPDATE`, [num(id)]);
      if (!cur) fail(404, 'not_found');
      const next = { ...cur };
      if (b.status !== undefined) {
        if (!MEETING_STATUSES.includes(b.status)) fail(400, 'invalid_input');
        next.status = b.status;
      }
      if (b.starts_at !== undefined) {
        const at = new Date(b.starts_at);
        if (!Number.isFinite(at.getTime())) fail(400, 'slot_unavailable');
        next.starts_at = at;
      }
      if (b.kind !== undefined) { if (!MEETING_KINDS.includes(b.kind)) fail(400, 'invalid_input'); next.kind = b.kind; }
      if (b.minutes !== undefined) next.minutes = Math.max(15, Math.min(600, num(b.minutes) || cur.minutes));
      if (b.assigned_to !== undefined) next.assigned_to = num(b.assigned_to);
      for (const f of ['location', 'staff_note', 'notes', 'cancel_reason', 'contact_name', 'contact_phone']) {
        if (b[f] !== undefined) next[f] = typeof b[f] === 'string' ? b[f].trim().slice(0, 2000) || null : null;
      }
      if (b.people !== undefined) next.people = num(b.people);
      if (next.kind === 'measure' && !next.location) fail(400, 'location_required');
      const row = await db.one(
        `UPDATE meetings SET status=$2, starts_at=$3, kind=$4, minutes=$5, assigned_to=$6, location=$7, staff_note=$8, notes=$9,
                cancel_reason=$10, contact_name=$11, contact_phone=$12, people=$13, updated_at=now()
          WHERE id = $1 RETURNING *`,
        [cur.id, next.status, next.starts_at, next.kind, next.minutes, next.assigned_to, next.location, next.staff_note, next.notes,
          next.cancel_reason, next.contact_name, next.contact_phone, next.people]);
      live.companies.add(row.company_id);
      touch(row.project_id);
      live.staff = true;
      if (row.assigned_to && row.assigned_to !== cur.assigned_to && row.assigned_to !== user.id) {
        await notify(db, { users: [row.assigned_to], projectId: row.project_id, kind: 'meeting_assigned',
          data: { name: (await db.one(`SELECT name FROM companies WHERE id = $1`, [row.company_id]))?.name || '', mkind: row.kind, when: row.starts_at } });
      }
      if (row.project_id) {
        const mail = { kind: row.kind, when: row.starts_at, location: row.kind === 'office' ? cfg.address : row.location };
        const moved = new Date(row.starts_at).getTime() !== new Date(cur.starts_at).getTime();
        if (row.status === 'cancelled' && cur.status !== 'cancelled') queueCustomerMail(row.project_id, 'meeting_cancelled', mail);
        else if (row.status === 'confirmed' && cur.status !== 'confirmed') queueCustomerMail(row.project_id, 'meeting_confirmed', mail);
        else if (moved && ['requested', 'confirmed'].includes(row.status)) queueCustomerMail(row.project_id, 'meeting_moved', mail);
      }
      return { meeting: row };
    });
  },

  async 'meetings.cancel'({ id, reason }, user) {
    if (user.role !== 'client' || !user.company_id) fail(403, 'forbidden');
    return tx(async (db) => {
      const m = await db.one(`SELECT * FROM meetings WHERE id = $1 AND company_id = $2 FOR UPDATE`, [num(id), user.company_id]);
      if (!m) fail(404, 'not_found');
      if (!['requested', 'confirmed'].includes(m.status) || new Date(m.starts_at) < new Date()) fail(409, 'meeting_locked');
      const row = await db.one(`UPDATE meetings SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [m.id, typeof reason === 'string' ? reason.trim().slice(0, 500) || null : null]);
      live.companies.add(row.company_id);
      await notifyMeeting(db, row, 'meeting_cancelled_client');
      return { ok: true };
    });
  },

  async 'users.setPermissions'({ id, role, permissions }, user) {
    requireAdmin(user);
    const target = await one(`SELECT id, role FROM users WHERE id = $1`, [num(id)]);
    if (!target || target.role === 'client') fail(404, 'not_found');
    if (target.id === user.id) fail(400, 'cannot_change_self');
    const nextRole = role === undefined ? target.role : role;
    if (!STAFF_ROLES.includes(nextRole)) fail(400, 'invalid_role');
    const list = Array.isArray(permissions) ? PERMISSIONS.filter((p) => permissions.includes(p)) : null;
    await q(`UPDATE users SET role = $2, permissions = $3 WHERE id = $1`, [target.id, nextRole, list]);
    live.staff = true;
    return { ok: true };
  },

  // ---- notifications (bell)
  async 'notifications.list'(_, user) {
    if (!isStaff(user)) return { notifications: [], unread: 0 };
    const [rows, count] = await Promise.all([
      q(`SELECT n.*, p.number, p.name AS project_name FROM notifications n LEFT JOIN projects p ON p.id = n.project_id
          WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 40`, [user.id]),
      one(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [user.id]),
    ]);
    return { notifications: rows, unread: count.n };
  },

  async 'notifications.read'({ ids }, user) {
    await q(`UPDATE notifications SET read_at = now()
              WHERE user_id = $1 AND read_at IS NULL AND ($2::int[] IS NULL OR id = ANY($2::int[]))`,
      [user.id, Array.isArray(ids) ? ids.map(Number) : null]);
    return { ok: true };
  },
};

// Clients may edit their team's measurements only until cutting starts.
async function assertMeasurementsEditable(user, projectId) {
  if (isStaff(user)) return;
  const cutting = await one(`SELECT status FROM order_stages WHERE project_id = $1 AND stage = 'cutting'`, [projectId]);
  if (cutting && cutting.status !== 'pending') fail(409, 'measurements_locked');
}

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod || 'POST';
  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

  try {
    let body = {};
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body;
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    const { action, ...params } = body;
    mailOutbox = new Map();
    resetLive();
    const origin = String(event.headers?.['x-client-id'] || event.headers?.['X-Client-Id'] || '').slice(0, 64);
    const afterWrite = async () => {
      await flushCustomerMail();
      if (READ_ACTION.test(action)) return resetLive();
      if (publicActions[action] && !live.projects.size) return resetLive();
      await flushLive(action, origin);
    };

    try { await ensureSchema(); } catch (dbErr) {
      if (action !== 'debugDB') throw dbErr;
      lastDBError = { code: dbErr.code, message: String(dbErr.message).slice(0, 300) };
    }

    if (publicActions[action]) {
      const ctx = {
        ip: event.requestContext?.http?.sourceIp || null,
        ua: event.headers?.['user-agent'] || event.headers?.['User-Agent'] || null,
      };
      const out = await publicActions[action](params, ctx);
      await afterWrite();
      return json(out);
    }

    const fn = actions[action];
    if (!fn) return json({ error: 'unknown_action' }, 400);

    const auth = event.headers?.authorization || event.headers?.Authorization || '';
    const user = await userFromToken(auth.replace(/^Bearer\s+/i, ''));
    if (!user) return json({ error: 'unauthorized' }, 401);

    const out = await fn(params, user);
    touch(num(params.project_id) ?? (/^(projects|orders)\./.test(action) ? num(params.id) : null));
    await afterWrite();
    return json(out);
  } catch (err) {
    if (err instanceof HttpError) {
      // 404 via CloudFront would be swallowed by the SPA fallback; use 410 for "not found".
      return json({ error: err.message }, err.status === 404 ? 410 : err.status);
    }
    console.error(err);
    return json({ error: 'server_error' }, 500);
  }
}
