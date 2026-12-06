import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  BarChart3,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Circle,
  Flame,
  FolderKanban,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Play,
  Search,
  Settings,
  Sparkles,
  Timer,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { toast } from 'sonner';
import type { NavSection } from '../../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/controls';
import { Kbd } from '@/components/ui/empty-state';
import { api } from '@/lib/backend';
import {
  useActiveFocusQuery,
  useInvalidateRegain,
  useRuntimeInfoQuery,
  useSettingsQuery,
  useUserQuery,
} from '@/lib/queries';
import {
  applyThemeTokens,
  cn,
  computeElapsedSessionSec,
  formatDuration,
  formatTimerClock,
  getUtcDateString,
  minutesToHhmm,
} from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';
import { AchievementUnlockModal } from './AchievementUnlockModal';
import { CommandPalette } from './CommandPalette';
import { DistractionOverlay } from './DistractionOverlay';

export const NAV_ITEMS: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  shortcut: string;
}[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, shortcut: '1' },
  { id: 'focus', label: 'Focus', icon: Timer, shortcut: '2' },
  { id: 'routine', label: 'Routine', icon: CalendarClock, shortcut: '3' },
  { id: 'journal', label: 'Journal', icon: BookOpen, shortcut: '4' },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, shortcut: '5' },
  { id: 'projects', label: 'Projects', icon: FolderKanban, shortcut: '6' },
  { id: 'achievements', label: 'Achievements', icon: Award, shortcut: '7' },
  { id: 'ai', label: 'Anusasanam AI', icon: Sparkles, shortcut: '8' },
  { id: 'settings', label: 'Settings', icon: Settings, shortcut: '9' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const rightPanelOpen = useAppStore((s) => s.rightPanelOpen);
  const setRightPanelOpen = useAppStore((s) => s.setRightPanelOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setDistractionAlert = useAppStore((s) => s.setDistractionAlert);
  const handleReward = useAppStore((s) => s.handleRewardOutcome);

  const { data: settings } = useSettingsQuery();
  const { data: user } = useUserQuery();
  const { data: activeSession } = useActiveFocusQuery();
  const { data: runtimeInfo } = useRuntimeInfoQuery();
  const qc = useQueryClient();
  const invalidate = useInvalidateRegain();

  const initializedLayout = useRef(false);
  const lastAlertedKey = useRef<string>('');
  const lastReminderHour = useRef<number>(-1);

  const [miniClock, setMiniClock] = useState('00:00');
  const today = getUtcDateString();

  const { data: todayTasks = [] } = useQuery({
    queryKey: ['tasks', today],
    queryFn: () => api.listTasks({ date: today }),
    enabled: rightPanelOpen,
  });

  // Apply persisted theme, accent, density, and sidebar state
  useEffect(() => {
    if (!settings) return;
    applyThemeTokens(
      settings['appearance.theme'] ?? 'dark',
      settings['appearance.accent'] ?? 'mint',
      Boolean(settings['appearance.compactDensity']),
    );
    if (!initializedLayout.current) {
      initializedLayout.current = true;
      setSidebarCollapsed(Boolean(settings['appearance.sidebarCollapsed']));
      setRightPanelOpen(Boolean(settings['appearance.showRightPanel']));
    }
  }, [settings, setSidebarCollapsed, setRightPanelOpen]);

  // Live header mini focus timer tick (only runs when session exists)
  useEffect(() => {
    if (!activeSession) return;
    const update = () => {
      const elapsed = computeElapsedSessionSec(activeSession);
      if (activeSession.mode === 'countdown' && activeSession.planned_duration_sec > 0) {
        setMiniClock(formatTimerClock(Math.max(0, activeSession.planned_duration_sec - elapsed)));
      } else {
        setMiniClock(formatTimerClock(elapsed));
      }
    };
    update();
    if (activeSession.status !== 'running') return;
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  // Lightweight process monitoring loop (only polls during active focus if configured)
  useEffect(() => {
    if (!settings?.['monitoring.enabled']) return;
    const onlyDuringFocus = settings['monitoring.onlyDuringFocus'] !== false;
    if (onlyDuringFocus && activeSession?.status !== 'running') return;

    const intervalMs = Math.max(5, Number(settings['monitoring.pollIntervalSec'] ?? 5)) * 1000;
    let cancelled = false;
    const poll = async () => {
      try {
        const snap = await api.scanProcesses();
        if (cancelled) return;
        if (snap.detected_distractions.length > 0 && settings['monitoring.showOverlay'] !== false) {
          const key = snap.detected_distractions.map((p) => p.name).sort().join(',');
          if (key !== lastAlertedKey.current) {
            lastAlertedKey.current = key;
            setDistractionAlert({
              processes: snap.detected_distractions,
              canTerminate: snap.can_terminate,
              sessionId: activeSession?.id ?? null,
            });
          }
        } else {
          lastAlertedKey.current = '';
        }
      } catch {
        // silent fail during background scan
      }
    };
    const timer = window.setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [settings, activeSession, setDistractionAlert]);

  // Optional hourly journal reminder
  useEffect(() => {
    if (!settings?.['notifications.hourlyJournalReminder'] || !settings?.['notifications.enabled']) {
      return;
    }
    const check = () => {
      const now = new Date();
      const h = now.getHours();
      const startH = Number(settings['notifications.reminderStartHour'] ?? 8);
      const endH = Number(settings['notifications.reminderEndHour'] ?? 22);
      if (now.getMinutes() === 0 && h >= startH && h <= endH && lastReminderHour.current !== h) {
        lastReminderHour.current = h;
        toast('Hourly Journal Check-in', {
          description: 'Take 15 seconds to log what you worked on this past hour (optional).',
          action: {
            label: 'Open Journal',
            onClick: () => setActiveSection('journal'),
          },
        });
      }
    };
    const id = window.setInterval(check, 30_000);
    return () => window.clearInterval(id);
  }, [settings, setActiveSection]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!useAppStore.getState().commandPaletteOpen);
        return;
      }
      if (key === 'b') {
        e.preventDefault();
        const next = !useAppStore.getState().sidebarCollapsed;
        setSidebarCollapsed(next);
        void api.updateSettings({ 'appearance.sidebarCollapsed': next }).then(() =>
          qc.invalidateQueries({ queryKey: ['settings'] }),
        );
        return;
      }
      if (e.key === '.') {
        e.preventDefault();
        const next = !useAppStore.getState().rightPanelOpen;
        setRightPanelOpen(next);
        void api.updateSettings({ 'appearance.showRightPanel': next }).then(() =>
          qc.invalidateQueries({ queryKey: ['settings'] }),
        );
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= 9) {
        const target = NAV_ITEMS[num - 1];
        if (target) {
          e.preventDefault();
          setActiveSection(target.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qc, setActiveSection, setCommandPaletteOpen, setRightPanelOpen, setSidebarCollapsed]);

  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    void api.updateSettings({ 'appearance.sidebarCollapsed': next }).then(() =>
      qc.invalidateQueries({ queryKey: ['settings'] }),
    );
  };

  const toggleRightPanel = () => {
    const next = !rightPanelOpen;
    setRightPanelOpen(next);
    void api.updateSettings({ 'appearance.showRightPanel': next }).then(() =>
      qc.invalidateQueries({ queryKey: ['settings'] }),
    );
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeSection) ?? NAV_ITEMS[0];
  const reducedMotion = settings?.['appearance.reducedMotion'] ? 'always' : 'user';

  const quickToggleTask = async (id: string, currentStatus: string) => {
    try {
      const next = currentStatus === 'completed' ? 'planned' : 'completed';
      const res = await api.updateTask({ id, status: next });
      if (next === 'completed') {
        handleReward(res.reward, 'Task completed');
      }
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update task');
    }
  };

  return (
    <MotionConfig reducedMotion={reducedMotion}>
      <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
        {/* Persistent Sidebar */}
        <motion.aside
          initial={false}
          animate={{ width: sidebarCollapsed ? 62 : 228 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="flex h-full shrink-0 flex-col border-r border-border bg-surface select-none overflow-hidden"
        >
          {/* Brand Header */}
          <div className={cn('flex h-12 items-center border-b border-border/80', sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5')}>
            <button
              type="button"
              onClick={() => setActiveSection('overview')}
              className="flex items-center gap-2.5 text-left focus:outline-none"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/12">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
                  <circle cx="12" cy="12" r="8.5" stroke="currentColor" className="text-primary/30" strokeWidth="2.2" />
                  <path d="M12 3.5 A8.5 8.5 0 1 1 4.6 16.2" stroke="currentColor" className="text-primary" strokeWidth="2.2" strokeLinecap="round" />
                  <circle cx="12" cy="12" r="2.2" fill="currentColor" className="text-foreground" />
                </svg>
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-semibold tracking-[0.02em] text-foreground truncate">
                      Anusasanam
                    </span>
                    <span className="rounded bg-surface-recessed border border-border px-1 py-0.2 font-mono text-[9.5px] text-muted-foreground">
                      v0.1
                    </span>
                  </div>
                </div>
              )}
            </button>
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                className="rounded-md p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground transition-colors"
                title="Collapse sidebar (Ctrl+B)"
              >
                <PanelLeftClose className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Search / Command Trigger */}
          {!sidebarCollapsed && (
            <div className="px-2.5 pt-2.5 pb-1">
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="flex h-8 w-full items-center justify-between rounded-md border border-border bg-surface-recessed px-2.5 text-[12px] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <span className="flex items-center gap-2">
                  <Search className="h-3.5 w-3.5" />
                  Quick jump...
                </span>
                <Kbd>Ctrl K</Kbd>
              </button>
            </div>
          )}

          {/* Primary Navigation */}
          <nav className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.id === activeSection;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  title={sidebarCollapsed ? `${item.label} (Ctrl+${item.shortcut})` : undefined}
                  className={cn(
                    'group relative flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                    sidebarCollapsed && 'justify-center px-0',
                    active
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:bg-surface-hover/70 hover:text-foreground',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="anusasanam-sidebar-active"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-surface-elevated border border-border shadow-sm"
                    />
                  )}
                  {active && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-primary" />
                  )}
                  <Icon
                    className={cn(
                      'relative z-10 h-[16px] w-[16px] shrink-0 transition-colors',
                      active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground',
                    )}
                  />
                  {!sidebarCollapsed && (
                    <>
                      <span className="relative z-10 flex-1 truncate text-left">{item.label}</span>
                      {item.id === 'focus' && activeSession && (
                        <span className="relative z-10 h-1.5 w-1.5 rounded-full bg-primary animate-pulse-soft" />
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom User Level & Streak Strip */}
          <div className="border-t border-border/80 p-2.5">
            {sidebarCollapsed ? (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                  title="Expand sidebar (Ctrl+B)"
                >
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('achievements')}
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface-elevated font-mono text-[11px] font-semibold text-primary"
                  title={`Level ${user?.level ?? 1} · ${user?.xp_total ?? 0} XP`}
                >
                  {user?.level ?? 1}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveSection('achievements')}
                className="w-full rounded-lg border border-border bg-surface-recessed/70 p-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[12.5px] font-medium text-foreground">
                      {user?.display_name || 'Student'}
                    </p>
                    <p className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      Lv.{user?.level ?? 1} · {user?.xp_total ?? 0} XP
                    </p>
                  </div>
                  <div className="flex items-center gap-1 rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-foreground">
                    <Flame className={cn('h-3 w-3', (user?.current_streak ?? 0) > 0 ? 'text-primary' : 'text-muted-foreground')} />
                    {user?.current_streak ?? 0}d
                  </div>
                </div>
                <ProgressBar value={user?.level_progress_pct ?? 0} className="mt-2 h-1" />
              </button>
            )}
          </div>
        </motion.aside>

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Desktop Title / Context Header */}
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/75 px-5 backdrop-blur-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <currentNav.icon className="h-4 w-4 text-primary shrink-0" />
              <h1 className="truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                {currentNav.label}
              </h1>
              <span className="hidden sm:inline text-border-strong">/</span>
              <span className="hidden sm:inline truncate text-[12px] text-muted-foreground tabular-nums">
                {new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {activeSession && (
                <button
                  type="button"
                  onClick={() => setActiveSection('focus')}
                  className="inline-flex h-7 items-center gap-2 rounded-md border border-primary/35 bg-primary/12 px-2.5 text-[12px] font-medium text-primary transition-colors hover:bg-primary/20"
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full bg-primary',
                      activeSession.status === 'running' && 'animate-pulse-soft',
                    )}
                  />
                  <span className="max-w-[120px] truncate hidden md:inline">{activeSession.title}</span>
                  <span className="font-mono tabular-nums font-semibold">{miniClock}</span>
                </button>
              )}

              {runtimeInfo && (
                <Badge
                  variant="outline"
                  className="hidden lg:inline-flex font-mono text-[10px] text-muted-foreground"
                  title={`Local SQLite DB: ${runtimeInfo.db_path}`}
                >
                  {runtimeInfo.runtime === 'tauri' ? 'Tauri · SQLite' : 'Local SQLite'}
                </Badge>
              )}

              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setCommandPaletteOpen(true)}
                title="Command palette (Ctrl+K)"
              >
                <Search className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant={rightPanelOpen ? 'secondary' : 'ghost'}
                size="icon-sm"
                onClick={toggleRightPanel}
                title="Toggle today rail (Ctrl+.)"
              >
                <PanelRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </header>

          {/* Content + Optional Contextual Right Panel */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <main className="flex-1 overflow-y-auto overflow-x-hidden px-5 py-5 lg:px-7">
              <div className="mx-auto max-w-[1240px]">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={activeSection}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {children}
                  </motion.div>
                </AnimatePresence>
              </div>
            </main>

            <AnimatePresence initial={false}>
              {rightPanelOpen && (
                <motion.aside
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: 276, opacity: 1 }}
                  exit={{ width: 0, opacity: 0 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="hidden xl:flex h-full shrink-0 flex-col border-l border-border bg-surface/60 overflow-hidden"
                >
                  <div className="w-[276px] flex-1 overflow-y-auto p-4 space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Active Focus
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveSection('focus')}
                          className="text-[11px] text-primary hover:underline"
                        >
                          Open
                        </button>
                      </div>
                      {activeSession ? (
                        <div className="rounded-lg border border-primary/30 bg-primary/8 p-3">
                          <p className="text-[12.5px] font-medium text-foreground truncate">
                            {activeSession.title}
                          </p>
                          <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-primary">
                            {miniClock}
                          </p>
                          <p className="text-[11px] text-muted-foreground capitalize">
                            {activeSession.mode} · {activeSession.status}
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-border bg-surface-recessed/60 p-3">
                          <p className="text-[12px] text-muted-foreground">No session running.</p>
                          <Button
                            size="sm"
                            variant="subtle"
                            className="mt-2 w-full"
                            onClick={() => setActiveSection('focus')}
                          >
                            <Play className="h-3 w-3" /> Start Focus
                          </Button>
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Today’s Queue ({todayTasks.filter((t) => t.status === 'completed').length}/{todayTasks.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveSection('routine')}
                          className="text-[11px] text-primary hover:underline"
                        >
                          Planner
                        </button>
                      </div>
                      {todayTasks.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[12px] text-muted-foreground">
                          No tasks scheduled for today.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {todayTasks.slice(0, 8).map((t) => {
                            const done = t.status === 'completed';
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => void quickToggleTask(t.id, t.status)}
                                className="flex w-full items-start gap-2 rounded-md border border-border/80 bg-surface p-2 text-left transition-colors hover:border-border-strong"
                              >
                                {done ? (
                                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                                ) : (
                                  <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <p
                                    className={cn(
                                      'truncate text-[12px] font-medium',
                                      done && 'line-through text-muted-foreground',
                                    )}
                                  >
                                    {t.title}
                                  </p>
                                  <p className="text-[10.5px] font-mono text-muted-foreground tabular-nums">
                                    {t.start_minute !== null && t.end_minute !== null
                                      ? `${minutesToHhmm(t.start_minute)}–${minutesToHhmm(t.end_minute)}`
                                      : t.category}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-border bg-surface-recessed/50 p-3 space-y-1.5">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        Daily Target
                      </span>
                      <p className="text-[12px] text-foreground">
                        Focus goal:{' '}
                        <span className="font-mono font-medium tabular-nums">
                          {formatDuration((user?.daily_focus_goal_min ?? 240) * 60)}
                        </span>
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Shortcuts: <Kbd>Ctrl K</Kbd> palette · <Kbd>Ctrl B</Kbd> sidebar · <Kbd>Ctrl 1–9</Kbd> views
                      </p>
                    </div>
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <CommandPalette />
      <AchievementUnlockModal />
      <DistractionOverlay />
    </MotionConfig>
  );
}
