import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import { CLIENT_ID } from '../api.js';
import { cx } from './ui.jsx';

// ---- MQTT SDK, loaded on first use so it stays out of the main bundle.
const SDK = ['https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js', 'https://openkbs.com/sdk/mqtt.js'];
let sdk;
const loadScript = (src) => new Promise((resolve, reject) => {
  const el = document.createElement('script');
  el.src = src; el.async = false; el.onload = resolve; el.onerror = () => reject(new Error(`load ${src}`));
  document.head.appendChild(el);
});
const loadSdk = () => (sdk ||= SDK.reduce((p, src) => p.then(() => loadScript(src)), Promise.resolve()).catch((e) => { sdk = null; throw e; }));

// Connects with a scoped token from getToken() and re-broadcasts every message as a `u247:live` window event:
// { name: 'changed' | 'notify', data, channel, mine }. `mine` = caused by this tab.
export function useLive(getToken, key) {
  useEffect(() => {
    if (!key) return undefined;
    let rt; let refresh; let dead = false;
    (async () => {
      try {
        await loadSdk();
        const tk = await getToken();
        if (dead) return;
        rt = new window.MQTT.Realtime({
          credentials: tk.credentials, iotEndpoint: tk.iotEndpoint, region: tk.region, topicPrefix: tk.topicPrefix,
          clientIdPrefix: tk.clientIdPrefix, presence: tk.presence, clientId: CLIENT_ID,
        });
        for (const channel of tk.channels) {
          rt.channels.get(channel).subscribe((msg) => {
            const mine = !!msg.data?.origin && msg.data.origin === CLIENT_ID;
            window.dispatchEvent(new CustomEvent('u247:live', { detail: { name: msg.name, data: msg.data, channel, mine } }));
          });
        }
        // Credentials last 15 minutes; the next reconnect picks up the fresh ones.
        refresh = setInterval(() => { getToken().then((n) => { if (rt) rt.credentials = n.credentials; }).catch(() => {}); }, 12 * 60000);
      } catch (err) {
        // No real-time service (e.g. self-hosted without MQTT): check for changes every 30 s instead.
        console.warn('live updates unavailable, polling', err);
        if (dead) return;
        refresh = setInterval(() => {
          if (document.hidden) return;
          window.dispatchEvent(new CustomEvent('u247:live', { detail: { name: 'notify', data: {}, mine: false } }));
          window.dispatchEvent(new CustomEvent('u247:live', { detail: { name: 'changed', data: {}, mine: false } }));
        }, 30000);
      }
    })();
    // After the tab was in the background (laptop asleep, socket dropped) refresh what is on screen.
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 60000) {
        window.dispatchEvent(new CustomEvent('u247:live', { detail: { name: 'changed', data: {}, mine: false } }));
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { dead = true; clearInterval(refresh); document.removeEventListener('visibilitychange', onVis); rt?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export function useLiveEvent(handler, deps = []) {
  useEffect(() => {
    const on = (e) => handler(e.detail || {});
    window.addEventListener('u247:live', on);
    return () => window.removeEventListener('u247:live', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// ---- sound
const SOUND_KEY = 'u247_sound';
export const soundOn = () => localStorage.getItem(SOUND_KEY) !== 'off';
export const setSound = (on) => localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
let audio;
// Browsers allow audio only after the user has interacted with the page once.
if (typeof window !== 'undefined') {
  const unlock = () => {
    try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { /* no audio */ }
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}
export function chime() {
  if (!soundOn()) return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audio.currentTime;
    [[880, 0], [1320, 0.16]].forEach(([freq, at]) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.5);
    });
  } catch { /* audio blocked */ }
}

// ---- toasts: announce({ title, body, onClick }) shows a card on top of the page, plays the chime,
// and when the tab is in the background also shows a system notification (if the user allowed them).
export function announce(toast) {
  window.dispatchEvent(new CustomEvent('u247:toast', { detail: { id: Math.random(), ...toast } }));
  chime();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(toast.title, { body: toast.body || '', icon: '/favicon.png', tag: 'u247' });
      n.onclick = () => { window.focus(); toast.onClick?.(); n.close(); };
    } catch { /* not supported */ }
  }
}

export function Toaster() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const on = (e) => {
      const toast = e.detail;
      setItems((xs) => [...xs.slice(-3), toast]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== toast.id)), 9000);
    };
    window.addEventListener('u247:toast', on);
    return () => window.removeEventListener('u247:toast', on);
  }, []);
  const close = (id) => setItems((xs) => xs.filter((x) => x.id !== id));
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
      {items.map((x) => (
        <div key={x.id} role="status"
          className="rise pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border border-peri/40 bg-card p-4 shadow-[0_18px_50px_-15px_rgba(23,24,28,.5)] ring-4 ring-peri/15">
          <span className="brand-gradient flex size-9 shrink-0 items-center justify-center rounded-full text-white"><Bell className="size-4" /></span>
          <button className={cx('min-w-0 flex-1 text-start', x.onClick && 'cursor-pointer')} onClick={() => { x.onClick?.(); close(x.id); }}>
            <span className="block font-semibold">{x.title}</span>
            {x.body && <span className="mt-0.5 block text-sm text-ink-2">{x.body}</span>}
          </button>
          <button onClick={() => close(x.id)} className="rounded-md p-1 text-muted hover:bg-paper-2" aria-label="close"><X className="size-4" /></button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
