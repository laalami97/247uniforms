import { useEffect, useState } from 'react';
import { Download, ExternalLink, Eye, FileText } from 'lucide-react';
import { useI18n } from '../i18n.jsx';
import { Button, ErrorText, Modal, Spinner } from './ui.jsx';

const ext = (f) => String(f?.name || '').toLowerCase().split('.').pop();
export const isPdf = (f) => f?.mime === 'application/pdf' || ext(f) === 'pdf';
export const isImage = (f) => ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(f?.mime) || ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext(f));
export const canPreview = (f) => isPdf(f) || isImage(f);

// getUrl(inline) -> signed URL; inline = shown in the browser, otherwise a download.
async function download(getUrl) {
  window.location.href = await getUrl(false);
}

// In-page viewer for PDFs and images, with download and open-in-new-tab.
export function FileViewer({ file, getUrl, onClose }) {
  const { t } = useI18n();
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!file) return;
    let live = true;
    setUrl(null); setError(null);
    getUrl(true).then((u) => live && setUrl(u)).catch((err) => live && setError(err.code || 'error'));
    return () => { live = false; };
  }, [file?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!file) return null;
  return (
    <Modal open title={<span dir="auto" className="block max-w-[60vw] truncate">{file.name}</span>} width="max-w-5xl" onClose={onClose}>
      <div className="space-y-3">
        <ErrorText code={error} />
        <div className="flex min-h-[50vh] items-center justify-center overflow-hidden rounded-lg border border-line bg-paper-2">
          {!url && !error && <Spinner />}
          {url && isPdf(file) && <iframe src={url} title={file.name} className="h-[72vh] w-full bg-white" />}
          {url && !isPdf(file) && <img src={url} alt={file.name} className="max-h-[72vh] w-auto max-w-full object-contain" />}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {url && (
            <a href={url} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-ink-2 hover:bg-paper-2">
              <ExternalLink className="size-4" />{t('openNewTab')}
            </a>
          )}
          <Button variant="outline" loading={busy}
            onClick={async () => { setBusy(true); try { await download(getUrl); } finally { setBusy(false); } }}>
            <Download className="size-4" />{t('download')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// open(file): previewable files open in the viewer, anything else downloads. Render `viewer` once in the component.
export function useFileViewer(urlFor) {
  const [file, setFile] = useState(null);
  const open = (f) => (canPreview(f) ? setFile(f) : download((inline) => urlFor(f, inline)));
  const viewer = file && <FileViewer file={file} getUrl={(inline) => urlFor(file, inline)} onClose={() => setFile(null)} />;
  return { open, viewer };
}

// "View" + "Download" pair for one file.
export function FileActions({ file, urlFor, label, size = 'sm' }) {
  const { t } = useI18n();
  const { open, viewer } = useFileViewer(urlFor);
  const [busy, setBusy] = useState(false);
  const dl = async () => { setBusy(true); try { await download((inline) => urlFor(file, inline)); } finally { setBusy(false); } };
  return (
    <div className="inline-flex max-w-full items-center gap-1">
      {canPreview(file) ? (
        <Button variant="outline" size={size} onClick={() => open(file)}>
          <Eye className="size-4" /><span className="max-w-56 truncate">{label || file.name}</span>
        </Button>
      ) : (
        <Button variant="outline" size={size} onClick={dl} loading={busy}>
          <FileText className="size-4" /><span className="max-w-56 truncate">{label || file.name}</span>
        </Button>
      )}
      {canPreview(file) && (
        <Button variant="ghost" size="icon" onClick={dl} loading={busy} aria-label={t('download')} title={t('download')}>
          {!busy && <Download className="size-4" />}
        </Button>
      )}
      {viewer}
    </div>
  );
}
