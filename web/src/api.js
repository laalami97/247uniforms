// Direct Lambda URL (faster than going through CloudFront /api).
// Self-hosted builds set VITE_API_URL=/api (see server.mjs).
const API_BASE = import.meta.env.VITE_API_URL || 'https://65ervaf6pytzu6ada6lh6vzlzq0foawo.lambda-url.eu-central-1.on.aws/';
const TOKEN_KEY = 'u247_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

// Identifies this browser tab, so live updates caused by our own actions are not announced back to us.
export const CLIENT_ID = Math.random().toString(36).slice(2, 12);

export class ApiError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

export async function api(action, params = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Client-Id': CLIENT_ID };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API_BASE, { method: 'POST', headers, body: JSON.stringify({ action, ...params }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && action !== 'login') {
      setToken(null);
      window.dispatchEvent(new Event('u247:logout'));
    }
    throw new ApiError(data.error || 'server_error', res.status);
  }
  return data;
}

export async function uploadFile(projectId, file, stage, extra = {}) {
  const { uploadUrl, key } = await api('files.uploadUrl', {
    project_id: projectId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size,
  });
  const put = await fetch(uploadUrl, {
    method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  });
  if (!put.ok) throw new ApiError('upload_failed', put.status);
  return api('files.register', {
    project_id: projectId, name: file.name, key, size: file.size, mime: file.type, stage, ...extra,
  });
}

// Signed URL for a project file; inline = viewable in the browser (PDF/image), otherwise a download.
export const fileUrl = (id, inline = false) => api('files.downloadUrl', { id, inline }).then((r) => r.url);

export async function downloadFile(id) {
  const { url } = await api('files.downloadUrl', { id });
  window.location.href = url;
}
