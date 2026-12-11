// WAQR-1: one failed background promise must not take the whole server down.
//
// The server is one Node process for every account. Node exits on an unhandled promise rejection, and the WhatsApp QR
// library (Baileys) starts some work it never awaits or catches (messages-recv.js: `retryMutex.mutex(async () => { await
// sendRetryRequest(...) })`). When WhatsApp answers "bad-request" there, the rejection is unhandled and the process dies.
//
// This file logs such a rejection (one redacted line, visible in Settings > Logs) and keeps running. It does NOT touch
// `uncaughtException`: after a truly uncaught exception the process state is unknown, so Node's default (exit) stays.
// Imported first by server.js. Safe to import twice.
import { redactSecrets } from './channels.js';

const WINDOW_MS = 10 * 60 * 1000; // at most MAX_LINES detailed lines per window, then one "N more" line
const MAX_LINES = 20;
const FLAG = Symbol.for('aaas.crashGuard');
const stats = { total: 0, logged: 0, suppressed: 0, baileys: 0 };
let windowAt = 0, windowLogged = 0, summaryTimer = null;

export const crashGuardStats = () => ({ ...stats });
const clean = (s, n) => redactSecrets(s).replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-[redacted]').replace(/\s+/g, ' ').trim().slice(0, n);
const show = (v) => { if (typeof v === 'string') return v; try { return JSON.stringify(v); } catch { return String(v); } };

function flushSummary() {
  summaryTimer = null;
  const n = stats.suppressed;
  if (n > 0) { stats.suppressed = 0; console.error(`Unhandled rejections: ${n} more not shown (limit ${MAX_LINES} lines per ${WINDOW_MS / 60000} minutes). The server keeps running.`); }
}

function onRejection(reason) {
  stats.total++;
  const err = reason instanceof Error ? reason : null;
  const stack = String((err && err.stack) || '');
  const baileys = /@whiskeysockets[\\/]baileys/.test(stack);
  if (baileys) stats.baileys++;
  const now = Date.now();
  if (now - windowAt > WINDOW_MS) { windowAt = now; windowLogged = 0; }
  if (windowLogged >= MAX_LINES) {
    stats.suppressed++;
    if (!summaryTimer) { summaryTimer = setTimeout(flushSummary, 250); if (summaryTimer.unref) summaryTimer.unref(); }
    return;
  }
  windowLogged++; stats.logged++;
  const msg = clean(err ? err.message : show(reason), 300) || 'unknown error';
  if (baileys) {
    const code = err && err.data != null ? ` (code ${clean(show(err.data), 20)})` : '';
    console.error(`Unhandled rejection (WhatsApp / Baileys): ${msg}${code}. The server keeps running. If it repeats for one number, link that number again.`);
  } else {
    const frame = (stack.split('\n').find((l) => /^\s+at /.test(l)) || '').trim();
    console.error(`Unhandled rejection: ${msg}${frame ? ' ' + clean(frame, 200) : ''}. The server keeps running.`);
  }
}

export function installCrashGuard() {
  if (globalThis[FLAG]) return false;
  globalThis[FLAG] = true;
  process.on('unhandledRejection', onRejection);
  return true;
}

installCrashGuard();
