import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { ACCENT_PRESETS, type AccentKey, type ThemeMode } from '../../shared/types';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function getLocalDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getUtcDateString(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function shiftDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function formatReadableDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatLocalDateTime(utcIso: string | null | undefined): string {
  if (!utcIso) return '—';
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return utcIso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatLocalTime(utcIso: string | null | undefined): string {
  if (!utcIso) return '—';
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return utcIso;
  return dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function getTimeGreeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5) return 'Quiet night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 22) return 'Good evening';
  return 'Late evening';
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const totalMin = Math.floor(safe / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0 && m === 0 && safe > 0) return `${safe}s`;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function minutesToHhmm(mins: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(mins)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(1440, h * 60 + m));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function applyThemeTokens(
  theme: ThemeMode,
  accent: AccentKey,
  compactDensity: boolean,
): void {
  const root = document.documentElement;
  root.classList.remove('dark', 'light');
  root.classList.add(theme === 'light' ? 'light' : 'dark');
  root.classList.toggle('compact-density', Boolean(compactDensity));

  const preset = ACCENT_PRESETS[accent] ?? ACCENT_PRESETS.mint;
  const hsl = theme === 'light' ? preset.lightHsl : preset.darkHsl;
  root.style.setProperty('--primary', hsl);
  root.style.setProperty('--ring', hsl);
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function playSoftChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.65);
    });
  } catch {
    // ignore audio autoplay restrictions
  }
}

export function computeElapsedSessionSec(session: {
  status: string;
  started_at: string;
  paused_at: string | null;
  pause_duration_sec: number;
  actual_duration_sec: number;
}): number {
  if (session.status === 'completed' || session.status === 'aborted') {
    return session.actual_duration_sec;
  }
  const startMs = Date.parse(session.started_at);
  if (Number.isNaN(startMs)) return 0;
  const endMs = session.status === 'paused' && session.paused_at ? Date.parse(session.paused_at) : Date.now();
  return Math.max(0, Math.floor((endMs - startMs) / 1000) - (session.pause_duration_sec || 0));
}
