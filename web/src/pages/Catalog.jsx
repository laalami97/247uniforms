import { useEffect, useState } from 'react';
import { BookOpen, ImagePlus, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api, ApiError } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n.jsx';
import {
  Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, cx, useLoad,
} from '../components/ui.jsx';

export async function uploadCatalogImage(file) {
  const mime = file.type || 'application/octet-stream';
  const { uploadUrl, key } = await api('catalog.imageUploadUrl', { name: file.name, mime, size: file.size });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': mime }, body: file });
  if (!put.ok) throw new ApiError('upload_failed', put.status);
  return key;
}

// Fabric libraries: several catalogs (one per supplier/collection), each with coded fabrics.
export default function Catalog() {
  const { t, num } = useI18n();
  const { isAdmin } = useAuth();
  const { data, loading, error, reload } = useLoad(() => api('catalog.list', { all: true }), []);
  const [catalogId, setCatalogId] = useState(null);
  const [query, setQuery] = useState('');
  const [editCatalog, setEditCatalog] = useState(null);
  const [editFabric, setEditFabric] = useState(null);

  const catalogs = data?.catalogs || [];
  useEffect(() => {
    if (catalogs.length && !catalogs.some((c) => c.id === catalogId)) setCatalogId(catalogs[0].id);
  }, [catalogs, catalogId]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorText code={error.code} />;

  const current = catalogs.find((c) => c.id === catalogId);
  const ql = query.trim().toLowerCase();
  const fabrics = (data.fabrics || []).filter((f) => f.catalog_id === catalogId)
    .filter((f) => !ql || [f.code, f.name, f.composition, f.colors].some((v) => v?.toLowerCase().includes(ql)));

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t('catalogEyebrow')} title={t('fabricCatalogs')}
        actions={<Button variant="outline" onClick={() => setEditCatalog({ active: true })}><Plus className="size-4" />{t('newCatalog')}</Button>}>
        {t('catalogHint')}
      </PageHeader>

      {catalogs.length === 0 ? (
        <Empty><BookOpen className="mx-auto mb-2 size-8 text-muted" />{t('noCatalogs')}</Empty>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <aside className="space-y-1.5">
            {catalogs.map((c) => (
              <button key={c.id} onClick={() => setCatalogId(c.id)}
                className={cx('flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-start text-sm',
                  c.id === catalogId ? 'bg-ink text-white' : 'hover:bg-paper-2')}>
                <span className="min-w-0">
                  <span className={cx('block truncate font-medium', !c.active && 'line-through opacity-60')}>{c.name}</span>
                  {c.supplier && <span className={cx('block truncate text-xs', c.id === catalogId ? 'text-white/60' : 'text-muted')}>{c.supplier}</span>}
                </span>
                <span className="num text-xs opacity-70">{num(c.fabric_count)}</span>
              </button>
            ))}
          </aside>

          {current && (
            <section className="space-y-4">
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <div className="font-display text-lg font-bold">{current.name} {!current.active && <Badge>{t('inactive')}</Badge>}</div>
                  {current.notes && <p className="muted text-sm">{current.notes}</p>}
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setEditCatalog(current)}><Pencil className="size-4" />{t('edit')}</Button>
                  <Button variant="brand" size="sm" onClick={() => setEditFabric({ catalog_id: current.id, active: true })}><Plus className="size-4" />{t('newFabric')}</Button>
                </div>
              </Card>

              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('searchFabrics')} className="ps-9" />
              </div>

              {fabrics.length === 0 ? <Empty>{t('noFabrics')}</Empty> : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {fabrics.map((f) => (
                    <Card key={f.id} className={cx('overflow-hidden', !f.active && 'opacity-60')}>
                      <button className="block w-full text-start" onClick={() => setEditFabric(f)}>
                        <div className="aspect-[4/3] bg-paper-2">
                          {f.image_url
                            ? <img src={f.image_url} alt={f.name} className="size-full object-cover" />
                            : <div className="flex size-full items-center justify-center text-muted"><ImagePlus className="size-7" /></div>}
                        </div>
                        <div className="space-y-1 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="num ltr rounded bg-ink px-1.5 py-0.5 text-xs font-bold text-white">{f.code}</span>
                            {isAdmin && f.cost != null && <span className="num muted text-xs">{f.cost}</span>}
                          </div>
                          <div className="font-semibold">{f.name}</div>
                          {f.composition && <div className="muted text-xs">{f.composition}</div>}
                          {f.colors && <div className="text-xs">{t('colors')}: {f.colors}</div>}
                        </div>
                      </button>
                    </Card>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      <CatalogModal value={editCatalog} onClose={() => setEditCatalog(null)} isAdmin={isAdmin}
        onSaved={(c) => { setEditCatalog(null); if (c) setCatalogId(c.id); reload(); }} />
      <FabricModal value={editFabric} catalogs={catalogs} isAdmin={isAdmin} onClose={() => setEditFabric(null)}
        onSaved={() => { setEditFabric(null); reload(); }} />
    </div>
  );
}

function CatalogModal({ value, onClose, onSaved, isAdmin }) {
  const { t } = useI18n();
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (value) { setF(value); setError(null); } }, [value]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { const { catalog } = await api('catalog.saveCatalog', f); onSaved(catalog); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  async function remove() {
    if (!confirm(t('confirmDeleteCatalog'))) return;
    setBusy(true);
    try { await api('catalog.deleteCatalog', { id: f.id }); onSaved(null); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <Modal open={!!value} onClose={onClose} title={f.id ? t('editCatalog') : t('newCatalog')}>
      <form onSubmit={save} className="space-y-4">
        <Field label={t('name')}><Input value={f.name || ''} onChange={set('name')} required /></Field>
        <Field label={t('supplier')}><Input value={f.supplier || ''} onChange={set('supplier')} /></Field>
        <Field label={t('notes')}><Textarea value={f.notes || ''} onChange={set('notes')} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active !== false} onChange={set('active')} className="size-4 accent-brand" />{t('activeCatalog')}</label>
        <ErrorText code={error} />
        <div className="flex justify-between gap-2">
          {f.id && isAdmin ? <Button type="button" variant="danger" onClick={remove} disabled={busy}><Trash2 className="size-4" />{t('delete')}</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" loading={busy}>{t('save')}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function FabricModal({ value, catalogs, isAdmin, onClose, onSaved }) {
  const { t } = useI18n();
  const [f, setF] = useState({});
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (value) { setF(value); setPreview(value.image_url || null); setError(null); } }, [value]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function pickImage(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true); setError(null);
    try {
      const key = await uploadCatalogImage(file);
      setF((x) => ({ ...x, image_key: key }));
      setPreview(URL.createObjectURL(file));
    } catch (err) { setError(err.code || 'upload_failed'); } finally { setUploading(false); }
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const { image_url, ...body } = f;
      await api('catalog.saveFabric', body); onSaved();
    } catch (err) { setError(err.code); } finally { setBusy(false); }
  }
  async function remove() {
    if (!confirm(t('confirmDelete'))) return;
    setBusy(true);
    try { await api('catalog.deleteFabric', { id: f.id }); onSaved(); }
    catch (err) { setError(err.code); } finally { setBusy(false); }
  }

  return (
    <Modal open={!!value} onClose={onClose} title={f.id ? t('editFabric') : t('newFabric')} width="max-w-2xl">
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <label className={cx('relative flex aspect-square cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-line bg-paper-2 hover:border-peri', uploading && 'opacity-60')}>
          {preview ? <img src={preview} alt="" className="size-full object-cover" />
            : <span className="flex flex-col items-center gap-1 text-xs text-muted"><ImagePlus className="size-7" />{t('fabricPhoto')}</span>}
          <input type="file" accept="image/*" className="hidden" onChange={pickImage} />
        </label>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('fabricCode')}><Input value={f.code || ''} onChange={set('code')} required className="ltr" /></Field>
            <Field label={t('catalog')}>
              <Select value={f.catalog_id || ''} onChange={(e) => setF({ ...f, catalog_id: Number(e.target.value) })}>
                {catalogs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label={t('name')}><Input value={f.name || ''} onChange={set('name')} required /></Field>
          <Field label={t('composition')}><Input value={f.composition || ''} onChange={set('composition')} placeholder="65% polyester / 35% cotton" /></Field>
          <Field label={t('colors')} hint={t('colorsHint')}><Input value={f.colors || ''} onChange={set('colors')} /></Field>
          {isAdmin && <Field label={t('costPerMeter')}><Input type="number" step="0.01" value={f.cost ?? ''} onChange={set('cost')} className="num" /></Field>}
          <Field label={t('notes')}><Textarea value={f.notes || ''} onChange={set('notes')} className="min-h-16" /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active !== false} onChange={set('active')} className="size-4 accent-brand" />{t('activeFabric')}</label>
        </div>
        <ErrorText code={error} />
        <div className="flex justify-between gap-2 sm:col-span-2">
          {f.id ? <Button type="button" variant="danger" onClick={remove} disabled={busy}><Trash2 className="size-4" />{t('delete')}</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" loading={busy} disabled={uploading}>{t('save')}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
