import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  Coffee,
  History,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Square,
  Timer,
  Trash2,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { APP_CATEGORIES, type BlockActionMode, type FocusMode } from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label, NativeSelect, Textarea } from '@/components/ui/input';
import { api } from '@/lib/backend';
import {
  useActiveFocusQuery,
  useInvalidateRegain,
  useProjectsQuery,
  useSettingsQuery,
  useSubjectsQuery,
} from '@/lib/queries';
import {
  cn,
  computeElapsedSessionSec,
  formatDuration,
  formatLocalDateTime,
  formatTimerClock,
  getUtcDateString,
  playSoftChime,
} from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const DURATION_PRESETS = [15, 25, 45, 60, 90, 120];
const BREAK_PRESETS = [5, 10, 15, 20];

export function FocusPage() {
  const { data: settings } = useSettingsQuery();
  const { data: subjects = [] } = useSubjectsQuery();
  const { data: projects = [] } = useProjectsQuery();
  const { data: activeSession } = useActiveFocusQuery();
  const invalidate = useInvalidateRegain();

  const focusPrefill = useAppStore((s) => s.focusPrefill);
  const clearFocusPrefill = useAppStore((s) => s.clearFocusPrefill);
  const handleReward = useAppStore((s) => s.handleRewardOutcome);

  const today = getUtcDateString();
  const { data: todayTasks = [] } = useQuery({
    queryKey: ['tasks', today],
    queryFn: () => api.listTasks({ date: today }),
  });
  const { data: history = [] } = useQuery({
    queryKey: ['focus', 'history'],
    queryFn: () => api.listFocusSessions(50),
  });
  const { data: interruptions = [] } = useQuery({
    queryKey: ['interruptions'],
    queryFn: () => api.listInterruptions(50),
  });
  const { data: blockedApps = [] } = useQuery({
    queryKey: ['blocked-apps'],
    queryFn: api.listBlockedApps,
  });
  const { data: appUsage = [] } = useQuery({
    queryKey: ['app-usage', today],
    queryFn: () => api.listAppUsage(today),
  });

  // New session configuration
  const [mode, setMode] = useState<FocusMode>('countdown');
  const [durationMin, setDurationMin] = useState(45);
  const [breakMin, setBreakMin] = useState(10);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>('JEE Study');
  const [subjectId, setSubjectId] = useState<string>('');
  const [projectId, setProjectId] = useState<string>('');
  const [taskId, setTaskId] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Live timer state
  const [elapsedSec, setElapsedSec] = useState(0);
  const [breakRemainingSec, setBreakRemainingSec] = useState<number | null>(null);
  const chimePlayedRef = useRef<string | null>(null);

  // Complete session modal
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completeNotes, setCompleteNotes] = useState('');
  const [markTaskDone, setMarkTaskDone] = useState(true);

  // Interruption modal
  const [interOpen, setInterOpen] = useState(false);
  const [interProcess, setInterProcess] = useState('');
  const [interReason, setInterReason] = useState('');
  const [interNotes, setInterNotes] = useState('');

  // Blocked app form
  const [blockProc, setBlockProc] = useState('');
  const [blockLabel, setBlockLabel] = useState('');
  const [blockMode, setBlockMode] = useState<BlockActionMode>('overlay');
  const [scanResult, setScanResult] = useState<Awaited<ReturnType<typeof api.scanProcesses>> | null>(
    null,
  );
  const [scanning, setScanning] = useState(false);

  // Manual app usage form
  const [usageApp, setUsageApp] = useState('');
  const [usageMins, setUsageMins] = useState('30');
  const [usageCat, setUsageCat] = useState('Study');
  const [usageDist, setUsageDist] = useState(false);

  // Load defaults from settings once
  const loadedDefaults = useRef(false);
  useEffect(() => {
    if (!settings || loadedDefaults.current) return;
    loadedDefaults.current = true;
    setMode(settings['focus.defaultMode'] ?? 'countdown');
    setDurationMin(Number(settings['focus.defaultDurationMin'] ?? 45));
    setBreakMin(Number(settings['focus.defaultBreakMin'] ?? 10));
  }, [settings]);

  // Apply prefill if user launched focus from a Task or Project
  useEffect(() => {
    if (!focusPrefill) return;
    if (focusPrefill.mode) setMode(focusPrefill.mode);
    if (focusPrefill.durationMin) setDurationMin(focusPrefill.durationMin);
    if (focusPrefill.title) setTitle(focusPrefill.title);
    if (focusPrefill.category) setCategory(focusPrefill.category);
    if (focusPrefill.subject_id !== undefined) setSubjectId(focusPrefill.subject_id ?? '');
    if (focusPrefill.project_id !== undefined) setProjectId(focusPrefill.project_id ?? '');
    if (focusPrefill.task_id !== undefined) setTaskId(focusPrefill.task_id ?? '');
    clearFocusPrefill();
  }, [focusPrefill, clearFocusPrefill]);

  // Active session ticker
  useEffect(() => {
    if (!activeSession) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      const e = computeElapsedSessionSec(activeSession);
      setElapsedSec(e);
      if (
        activeSession.mode === 'countdown' &&
        activeSession.status === 'running' &&
        activeSession.planned_duration_sec > 0 &&
        e >= activeSession.planned_duration_sec &&
        chimePlayedRef.current !== activeSession.id
      ) {
        chimePlayedRef.current = activeSession.id;
        if (settings?.['focus.soundOnComplete'] !== false) playSoftChime();
        toast.success('Focus countdown target reached! Complete your session to record XP.');
      }
    };
    update();
    if (activeSession.status !== 'running') return;
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [activeSession, settings]);

  // Break countdown ticker
  useEffect(() => {
    if (breakRemainingSec === null) return;
    if (breakRemainingSec <= 0) {
      if (settings?.['focus.soundOnComplete'] !== false) playSoftChime();
      toast.info('Break finished — ready when you are.');
      setBreakRemainingSec(null);
      return;
    }
    const id = window.setInterval(() => setBreakRemainingSec((s) => (s !== null ? s - 1 : null)), 1000);
    return () => window.clearInterval(id);
  }, [breakRemainingSec, settings]);

  const stats = useMemo(() => {
    const completed = history.filter((s) => s.status === 'completed');
    const totalSec = completed.reduce((acc, s) => acc + s.actual_duration_sec, 0);
    const avgSec = completed.length > 0 ? Math.round(totalSec / completed.length) : 0;
    const todaySec = completed
      .filter((s) => s.started_at.slice(0, 10) === today)
      .reduce((acc, s) => acc + s.actual_duration_sec, 0);
    return {
      completedCount: completed.length,
      totalSec,
      avgSec,
      todaySec,
    };
  }, [history, today]);

  const startSession = async () => {
    setBusy(true);
    try {
      const subjName = subjects.find((s) => s.id === subjectId)?.name;
      const projName = projects.find((p) => p.id === projectId)?.name;
      const derivedTitle =
        title.trim() ||
        (subjName ? `${subjName} Focus` : projName ? `${projName} Deep Work` : `${category} Session`);
      await api.startFocusSession({
        client_token: crypto.randomUUID(),
        mode,
        planned_duration_sec: mode === 'countdown' ? Math.max(60, durationMin * 60) : 0,
        break_duration_sec: Math.max(0, breakMin * 60),
        subject_id: subjectId || null,
        project_id: projectId || null,
        task_id: taskId || null,
        category,
        title: derivedTitle,
      });
      setBreakRemainingSec(null);
      invalidate();
      toast.success(`Started: ${derivedTitle}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to start session');
    } finally {
      setBusy(false);
    }
  };

  const pauseOrResume = async () => {
    if (!activeSession) return;
    setBusy(true);
    try {
      if (activeSession.status === 'running') {
        await api.pauseFocusSession(activeSession.id);
      } else {
        await api.resumeFocusSession(activeSession.id);
      }
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update session');
    } finally {
      setBusy(false);
    }
  };

  const confirmComplete = async (startBreakAfter: boolean) => {
    if (!activeSession) return;
    setBusy(true);
    try {
      const plannedBreak = activeSession.break_duration_sec;
      const res = await api.completeFocusSession({
        id: activeSession.id,
        notes: completeNotes.trim(),
        mark_task_completed: Boolean(activeSession.task_id && markTaskDone),
      });
      handleReward(res.reward, `Saved ${formatDuration(res.session.actual_duration_sec)} focus session`);
      setCompleteOpen(false);
      setCompleteNotes('');
      setTitle('');
      if (startBreakAfter && plannedBreak > 0) {
        setBreakRemainingSec(plannedBreak);
        toast.info(`Break timer started (${Math.round(plannedBreak / 60)} min)`);
      }
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to complete session');
    } finally {
      setBusy(false);
    }
  };

  const abortSession = async () => {
    if (!activeSession) return;
    setBusy(true);
    try {
      await api.abortFocusSession(activeSession.id, 'Ended early by user');
      toast.info('Focus session ended without saving as completed');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to end session');
    } finally {
      setBusy(false);
    }
  };

  const submitInterruption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!interReason.trim()) {
      toast.error('Please enter what interrupted you');
      return;
    }
    try {
      await api.logInterruption({
        focus_session_id: activeSession?.id ?? null,
        process_name: interProcess.trim(),
        reason: interReason.trim(),
        action_taken: 'manual_log',
        notes: interNotes.trim(),
      });
      setInterOpen(false);
      setInterProcess('');
      setInterReason('');
      setInterNotes('');
      invalidate();
      toast.success('Interruption logged');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to log interruption');
    }
  };

  const addBlockedApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockProc.trim()) return;
    try {
      await api.upsertBlockedApp({
        process_name: blockProc.trim(),
        display_name: blockLabel.trim() || blockProc.trim(),
        action_mode: blockMode,
        is_enabled: true,
      });
      setBlockProc('');
      setBlockLabel('');
      invalidate();
      toast.success('Added distracting app rule');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add process rule');
    }
  };

  const runProcessScan = async () => {
    setScanning(true);
    try {
      const snap = await api.scanProcesses();
      setScanResult(snap);
      if (snap.detected_distractions.length > 0) {
        toast.warning(`Detected ${snap.detected_distractions.length} distracting app(s) running`);
      } else {
        toast.success(`Scanned ${snap.running_count} running processes — no blocked apps active`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Process scan failed');
    } finally {
      setScanning(false);
    }
  };

  const submitManualUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    const mins = Math.max(1, Number(usageMins) || 0);
    if (!usageApp.trim() || mins <= 0) return;
    try {
      await api.logAppUsage({
        process_name: usageApp.trim(),
        category: usageCat,
        is_distracting: usageDist,
        duration_sec: mins * 60,
        recorded_date: today,
      });
      setUsageApp('');
      invalidate();
      toast.success('Recorded application usage entry');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to log usage');
    }
  };

  // Focus ring progress math
  const radius = 114;
  const circumference = 2 * Math.PI * radius;
  const ringProgress = activeSession
    ? activeSession.mode === 'countdown' && activeSession.planned_duration_sec > 0
      ? Math.min(1, elapsedSec / activeSession.planned_duration_sec)
      : (elapsedSec % 3600) / 3600
    : breakRemainingSec !== null
      ? Math.max(0, Math.min(1, breakRemainingSec / Math.max(1, breakMin * 60)))
      : 0;
  const clockDisplay = activeSession
    ? activeSession.mode === 'countdown' && activeSession.planned_duration_sec > 0
      ? formatTimerClock(Math.max(0, activeSession.planned_duration_sec - elapsedSec))
      : formatTimerClock(elapsedSec)
    : breakRemainingSec !== null
      ? formatTimerClock(breakRemainingSec)
      : mode === 'countdown'
        ? formatTimerClock(durationMin * 60)
        : '00:00';
  const overtimeSec =
    activeSession &&
    activeSession.mode === 'countdown' &&
    activeSession.planned_duration_sec > 0 &&
    elapsedSec > activeSession.planned_duration_sec
      ? elapsedSec - activeSession.planned_duration_sec
      : 0;

  return (
    <div className="space-y-5 pb-6">
      {/* Top Focus Stats Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Today’s Focus</p>
            <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
              {formatDuration(stats.todaySec)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Completed Sessions</p>
            <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
              {stats.completedCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Average Length</p>
            <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
              {stats.completedCount > 0 ? formatDuration(stats.avgSec) : '—'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Logged Interruptions</p>
            <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
              {interruptions.length}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="timer" className="space-y-4">
        <TabsList>
          <TabsTrigger value="timer">
            <Timer className="h-3.5 w-3.5" /> Focus Timer
          </TabsTrigger>
          <TabsTrigger value="guard">
            <Shield className="h-3.5 w-3.5" /> Distraction Guard ({blockedApps.length})
          </TabsTrigger>
          <TabsTrigger value="history">
            <History className="h-3.5 w-3.5" /> History ({history.length})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: FOCUS TIMER */}
        <TabsContent value="timer">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Animated Ring Panel */}
            <Card className="lg:col-span-7 surface-subtle-glow flex flex-col items-center justify-center p-6 sm:p-8">
              {!activeSession && breakRemainingSec === null && (
                <div className="mb-6 inline-flex rounded-md border border-border bg-surface-recessed p-0.5">
                  {(['countdown', 'stopwatch'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={cn(
                        'rounded-[5px] px-3.5 py-1 text-[12px] font-medium capitalize transition-colors',
                        mode === m
                          ? 'bg-surface-elevated text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}

              {activeSession && (
                <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
                  <Badge variant="default" className="capitalize">
                    {activeSession.status} · {activeSession.mode}
                  </Badge>
                  <Badge variant="secondary">{activeSession.category}</Badge>
                  {activeSession.subject_name && (
                    <Badge variant="outline">{activeSession.subject_name}</Badge>
                  )}
                  {activeSession.project_name && (
                    <Badge variant="outline">{activeSession.project_name}</Badge>
                  )}
                </div>
              )}

              {breakRemainingSec !== null && !activeSession && (
                <Badge variant="default" className="mb-4 gap-1">
                  <Coffee className="h-3 w-3" /> Break in progress
                </Badge>
              )}

              {/* SVG Ring */}
              <div className="relative flex h-[264px] w-[264px] items-center justify-center">
                <svg className="h-full w-full -rotate-90" viewBox="0 0 260 260">
                  <circle
                    cx="130"
                    cy="130"
                    r={radius}
                    fill="none"
                    stroke="hsl(var(--border))"
                    strokeWidth="6"
                  />
                  <motion.circle
                    cx="130"
                    cy="130"
                    r={radius}
                    fill="none"
                    stroke="hsl(var(--primary))"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    animate={{ strokeDashoffset: circumference * (1 - ringProgress) }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    style={{
                      filter:
                        activeSession?.status === 'running'
                          ? 'drop-shadow(0 0 10px hsl(var(--primary) / 0.45))'
                          : 'none',
                    }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                  <span className="font-mono text-[46px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground">
                    {clockDisplay}
                  </span>
                  {overtimeSec > 0 && (
                    <span className="mt-1.5 font-mono text-[12px] text-primary tabular-nums">
                      +{formatTimerClock(overtimeSec)} overtime
                    </span>
                  )}
                  <span className="mt-2 max-w-[180px] truncate text-[12.5px] text-muted-foreground">
                    {activeSession
                      ? activeSession.title
                      : breakRemainingSec !== null
                        ? 'Step away & recharge'
                        : title.trim() || 'Ready to focus'}
                  </span>
                  {activeSession && (
                    <span className="mt-1 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      Elapsed: {formatTimerClock(elapsedSec)}
                    </span>
                  )}
                </div>
              </div>

              {/* Primary Controls */}
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                {!activeSession && breakRemainingSec === null && (
                  <Button size="lg" disabled={busy} onClick={() => void startSession()} className="px-7">
                    <Play className="h-4 w-4" /> Start Focus Session
                  </Button>
                )}

                {breakRemainingSec !== null && !activeSession && (
                  <Button variant="secondary" onClick={() => setBreakRemainingSec(null)}>
                    Skip Break
                  </Button>
                )}

                {activeSession && (
                  <>
                    <Button size="lg" variant="secondary" disabled={busy} onClick={() => void pauseOrResume()}>
                      {activeSession.status === 'running' ? (
                        <>
                          <Pause className="h-4 w-4" /> Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4" /> Resume
                        </>
                      )}
                    </Button>
                    <Button
                      size="lg"
                      disabled={busy}
                      onClick={() => setCompleteOpen(true)}
                    >
                      <Check className="h-4 w-4" /> Complete & Save
                    </Button>
                    <Button
                      size="default"
                      variant="outline"
                      onClick={() => setInterOpen(true)}
                    >
                      <AlertTriangle className="h-3.5 w-3.5" /> Log Interruption
                    </Button>
                    <Button
                      size="default"
                      variant="ghost"
                      className="text-destructive"
                      disabled={busy}
                      onClick={() => void abortSession()}
                    >
                      <Square className="h-3.5 w-3.5" /> Emergency End
                    </Button>
                  </>
                )}
              </div>

              <p className="mt-4 text-[11px] text-muted-foreground text-center">
                Active sessions persist directly to SQLite and recover safely if the app restarts.
                Sessions ≥ {settings?.['focus.minMinutesForXp'] ?? 10} min earn +{settings?.['gamification.xpFocusSession'] ?? 20} XP.
              </p>
            </Card>

            {/* Session Setup Panel */}
            <Card className="lg:col-span-5">
              <CardHeader>
                <div>
                  <CardTitle>Session Setup</CardTitle>
                  <CardDescription>
                    Bind your session to a subject, project, or scheduled task
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="space-y-3.5">
                <div className="space-y-1">
                  <Label htmlFor="focus-title">Session Title</Label>
                  <Input
                    id="focus-title"
                    placeholder="e.g. Rotational Mechanics PYQs"
                    value={activeSession ? activeSession.title : title}
                    disabled={Boolean(activeSession)}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>

                {mode === 'countdown' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label>Focus Duration (min)</Label>
                      <span className="font-mono text-[12px] text-primary tabular-nums">
                        {durationMin} min
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DURATION_PRESETS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          disabled={Boolean(activeSession)}
                          onClick={() => setDurationMin(m)}
                          className={cn(
                            'rounded-md border px-2.5 py-1 font-mono text-[11.5px] tabular-nums transition-colors disabled:opacity-50',
                            durationMin === m
                              ? 'border-primary/40 bg-primary/14 text-primary'
                              : 'border-border bg-surface-recessed text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {m}m
                        </button>
                      ))}
                      <Input
                        type="number"
                        min={1}
                        max={300}
                        disabled={Boolean(activeSession)}
                        value={durationMin}
                        onChange={(e) => setDurationMin(Math.max(1, Math.min(300, Number(e.target.value) || 1)))}
                        className="h-7 w-16 text-center font-mono text-[11.5px]"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Break Duration (min)</Label>
                    <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                      {breakMin} min
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {BREAK_PRESETS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={Boolean(activeSession)}
                        onClick={() => setBreakMin(m)}
                        className={cn(
                          'rounded-md border px-2.5 py-1 font-mono text-[11.5px] tabular-nums transition-colors disabled:opacity-50',
                          breakMin === m
                            ? 'border-primary/40 bg-primary/14 text-primary'
                            : 'border-border bg-surface-recessed text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label>Category</Label>
                    <NativeSelect
                      value={category}
                      disabled={Boolean(activeSession)}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      {APP_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <div className="space-y-1">
                    <Label>Subject (optional)</Label>
                    <NativeSelect
                      value={subjectId}
                      disabled={Boolean(activeSession)}
                      onChange={(e) => setSubjectId(e.target.value)}
                    >
                      <option value="">None</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label>Linked Project (optional)</Label>
                  <NativeSelect
                    value={projectId}
                    disabled={Boolean(activeSession)}
                    onChange={(e) => setProjectId(e.target.value)}
                  >
                    <option value="">None</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>

                <div className="space-y-1">
                  <Label>Today’s Task (optional)</Label>
                  <NativeSelect
                    value={taskId}
                    disabled={Boolean(activeSession)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTaskId(val);
                      const found = todayTasks.find((t) => t.id === val);
                      if (found) {
                        if (!title.trim()) setTitle(found.title);
                        setCategory(found.category);
                        setSubjectId(found.subject_id ?? '');
                        setProjectId(found.project_id ?? '');
                      }
                    }}
                  >
                    <option value="">None</option>
                    {todayTasks
                      .filter((t) => t.status !== 'completed')
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                  </NativeSelect>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: DISTRACTION GUARD & PROCESS MONITOR */}
        <TabsContent value="guard" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader>
                <div>
                  <CardTitle className="flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 text-primary" /> Distracting Applications
                  </CardTitle>
                  <CardDescription>
                    Transparent, reversible, user-controlled. Critical OS & system processes are protected and rejected.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={(e) => void addBlockedApp(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <Input
                    className="sm:col-span-4 font-mono text-[12px]"
                    placeholder="discord.exe"
                    value={blockProc}
                    onChange={(e) => setBlockProc(e.target.value)}
                  />
                  <Input
                    className="sm:col-span-3"
                    placeholder="Display name"
                    value={blockLabel}
                    onChange={(e) => setBlockLabel(e.target.value)}
                  />
                  <NativeSelect
                    className="sm:col-span-3"
                    value={blockMode}
                    onChange={(e) => setBlockMode(e.target.value as BlockActionMode)}
                  >
                    <option value="notify">Notify</option>
                    <option value="overlay">Overlay</option>
                    <option value="prompt_close">Prompt Close</option>
                  </NativeSelect>
                  <Button type="submit" className="sm:col-span-2">
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                </form>

                {blockedApps.length === 0 ? (
                  <EmptyState
                    compact
                    icon={Shield}
                    title="No distracting apps configured"
                    description="Add executable names like discord.exe, steam.exe, or spotify.exe to detect during focus sessions."
                  />
                ) : (
                  <div className="space-y-1.5">
                    {blockedApps.map((app) => (
                      <div
                        key={app.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed/50 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-foreground truncate">
                            {app.display_name}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {app.process_name} · mode: {app.action_mode.replace('_', ' ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Switch
                            checked={Boolean(app.is_enabled)}
                            onCheckedChange={async (checked) => {
                              await api.upsertBlockedApp({
                                id: app.id,
                                process_name: app.process_name,
                                display_name: app.display_name,
                                action_mode: app.action_mode,
                                is_enabled: checked,
                              });
                              invalidate();
                            }}
                          />
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={async () => {
                              await api.deleteBlockedApp(app.id);
                              invalidate();
                              toast.success(`Removed ${app.display_name}`);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader>
                <div>
                  <CardTitle>Live Process Monitor</CardTitle>
                  <CardDescription>
                    Inspect running applications without touching system processes
                  </CardDescription>
                </div>
                <Button size="sm" variant="secondary" disabled={scanning} onClick={() => void runProcessScan()}>
                  <RefreshCw className={cn('h-3.5 w-3.5', scanning && 'animate-spin')} />
                  Scan Now
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                {scanResult ? (
                  <>
                    <div className="rounded-md border border-border bg-surface-recessed px-3 py-2 text-[11.5px] text-muted-foreground">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <Badge variant="outline" className="font-mono capitalize">
                          {scanResult.platform}
                        </Badge>
                        <Badge variant={scanResult.can_terminate ? 'default' : 'secondary'}>
                          {scanResult.mode === 'native_tauri' ? 'Native Tauri Monitor' : 'Read-Only Preview Scan'}
                        </Badge>
                        <span className="font-mono tabular-nums">
                          {scanResult.running_count} processes inspected
                        </span>
                      </div>
                      <p>{scanResult.note}</p>
                    </div>
                    {scanResult.detected_distractions.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11.5px] font-medium text-amber-400">
                          Matched Distractions ({scanResult.detected_distractions.length})
                        </p>
                        {scanResult.detected_distractions.map((p) => (
                          <div
                            key={`${p.pid}-${p.name}`}
                            className="flex items-center justify-between rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5"
                          >
                            <span className="font-mono text-[12px]">
                              {p.name} (PID {p.pid})
                            </span>
                            {scanResult.can_terminate && (
                              <Button
                                size="sm"
                                variant="destructive"
                                className="h-6 text-[11px]"
                                onClick={async () => {
                                  try {
                                    await api.closeDistractingApp(p.name, activeSession?.id);
                                    void runProcessScan();
                                    invalidate();
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : 'Failed');
                                  }
                                }}
                              >
                                Close App
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="max-h-[190px] overflow-y-auto rounded-md border border-border divide-y divide-border/60">
                      {scanResult.sample_processes.length === 0 ? (
                        <p className="p-3 text-[12px] text-muted-foreground">No non-system processes returned.</p>
                      ) : (
                        scanResult.sample_processes.map((proc) => (
                          <div
                            key={`${proc.pid}-${proc.name}`}
                            className="flex items-center justify-between px-3 py-1.5 text-[12px]"
                          >
                            <span className="font-mono truncate">{proc.name}</span>
                            {proc.is_blocked ? (
                              <Badge variant="warning">Watched</Badge>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await api.upsertBlockedApp({
                                      process_name: proc.name,
                                      display_name: proc.name,
                                      action_mode: 'notify',
                                    });
                                    invalidate();
                                    toast.success(`Added ${proc.name} to watch list`);
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : 'Cannot add');
                                  }
                                }}
                                className="text-[11px] text-primary hover:underline"
                              >
                                + Watch
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </>
                ) : (
                  <EmptyState
                    compact
                    icon={RefreshCw}
                    title="Ready to inspect running processes"
                    description="Click Scan Now for an on-demand process snapshot. On Windows 10/11 via Tauri 2, src-tauri/src/monitor.rs supports optional user-confirmed app closing."
                  />
                )}
              </CardContent>
            </Card>
          </div>

          {/* Manual App Usage Log (populates real Analytics -> Apps & Distractions) */}
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Log Application Usage ({today})</CardTitle>
                <CardDescription>
                  Supplement automatic Windows tracking with manual screen-time notes when offline or in preview
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <form onSubmit={(e) => void submitManualUsage(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                <Input
                  className="sm:col-span-4"
                  placeholder="Application (e.g. VS Code, YouTube)"
                  value={usageApp}
                  onChange={(e) => setUsageApp(e.target.value)}
                />
                <Input
                  className="sm:col-span-2 font-mono"
                  type="number"
                  min={1}
                  max={720}
                  placeholder="Min"
                  value={usageMins}
                  onChange={(e) => setUsageMins(e.target.value)}
                />
                <Input
                  className="sm:col-span-2"
                  placeholder="Category"
                  value={usageCat}
                  onChange={(e) => setUsageCat(e.target.value)}
                />
                <label className="sm:col-span-2 flex items-center gap-2 text-[12px] text-muted-foreground">
                  <Switch checked={usageDist} onCheckedChange={setUsageDist} />
                  Distracting
                </label>
                <Button type="submit" variant="secondary" className="sm:col-span-2">
                  Record
                </Button>
              </form>
              {appUsage.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {appUsage.map((u) => (
                    <Badge key={u.id} variant={u.is_distracting ? 'warning' : 'secondary'} className="py-1 px-2 font-mono">
                      {u.process_name} · {formatDuration(u.duration_sec)}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: SESSION HISTORY & INTERRUPTIONS */}
        <TabsContent value="history" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <div>
                  <CardTitle>Focus Session History</CardTitle>
                  <CardDescription>Most recent recorded sessions stored in SQLite</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                {history.length === 0 ? (
                  <EmptyState
                    compact
                    icon={History}
                    title="No focus sessions recorded yet"
                    description="Start your first countdown or stopwatch block to build a real focus log."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                          <th className="py-2 pr-3 font-medium">Session</th>
                          <th className="py-2 pr-3 font-medium">Category</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 pr-3 font-medium">Duration</th>
                          <th className="py-2 pr-3 font-medium">XP</th>
                          <th className="py-2 font-medium text-right">Started</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {history.map((s) => (
                          <tr key={s.id} className="hover:bg-surface-hover/40">
                            <td className="py-2.5 pr-3">
                              <p className="font-medium text-foreground">{s.title}</p>
                              {(s.subject_name || s.project_name) && (
                                <p className="text-[11px] text-muted-foreground">
                                  {[s.subject_name, s.project_name].filter(Boolean).join(' · ')}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 text-muted-foreground">{s.category}</td>
                            <td className="py-2.5 pr-3">
                              <Badge
                                variant={
                                  s.status === 'completed'
                                    ? 'success'
                                    : s.status === 'aborted'
                                      ? 'destructive'
                                      : 'default'
                                }
                                className="capitalize"
                              >
                                {s.status}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums">
                              {formatDuration(s.actual_duration_sec)}
                            </td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-primary">
                              {s.xp_awarded > 0 ? `+${s.xp_awarded}` : '0'}
                            </td>
                            <td className="py-2.5 text-right font-mono text-[11.5px] text-muted-foreground tabular-nums">
                              {formatLocalDateTime(s.started_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Interruptions Log</CardTitle>
                  <CardDescription>Spot patterns without guilt</CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={() => setInterOpen(true)}>
                  <Plus className="h-3 w-3" /> Log
                </Button>
              </CardHeader>
              <CardContent>
                {interruptions.length === 0 ? (
                  <EmptyState
                    compact
                    icon={Zap}
                    title="No interruptions logged"
                    description="Log distractions during or outside focus sessions to inspect trends in Analytics."
                  />
                ) : (
                  <div className="space-y-2 max-h-[380px] overflow-y-auto">
                    {interruptions.map((it) => (
                      <div key={it.id} className="rounded-md border border-border bg-surface-recessed/50 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-medium text-foreground truncate">
                            {it.process_name || it.reason}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {it.action_taken.replace('_', ' ')}
                          </Badge>
                        </div>
                        {it.process_name && (
                          <p className="text-[11.5px] text-muted-foreground mt-0.5">{it.reason}</p>
                        )}
                        <p className="font-mono text-[10.5px] text-muted-foreground/80 mt-1 tabular-nums">
                          {formatLocalDateTime(it.occurred_at)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* Complete Session Dialog */}
      <Dialog open={completeOpen} onOpenChange={setCompleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete Focus Session</DialogTitle>
            <DialogDescription>
              Elapsed time: <span className="font-mono text-foreground">{formatDuration(elapsedSec)}</span>.
              {settings?.['focus.autoLogJournal'] !== false && elapsedSec >= 60
                ? ' An auto-tracked journal entry will also be added to your timeline.'
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Session notes (optional)</Label>
              <Textarea
                placeholder="What did you finish or get stuck on?"
                value={completeNotes}
                onChange={(e) => setCompleteNotes(e.target.value)}
              />
            </div>
            {activeSession?.task_id && (
              <label className="flex items-center gap-2 text-[12.5px] text-foreground">
                <Switch checked={markTaskDone} onCheckedChange={setMarkTaskDone} />
                Mark linked task as completed
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCompleteOpen(false)}>
              Cancel
            </Button>
            {activeSession && activeSession.break_duration_sec > 0 && (
              <Button variant="secondary" disabled={busy} onClick={() => void confirmComplete(true)}>
                <Coffee className="h-3.5 w-3.5" /> Save & Take {Math.round(activeSession.break_duration_sec / 60)}m Break
              </Button>
            )}
            <Button disabled={busy} onClick={() => void confirmComplete(false)}>
              Save Session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Log Interruption Dialog */}
      <Dialog open={interOpen} onOpenChange={setInterOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log Interruption</DialogTitle>
            <DialogDescription>
              Recording distractions helps Anusasanam AI identify your peak consistency windows.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitInterruption(e)} className="space-y-3">
            <div className="space-y-1">
              <Label>What interrupted you?</Label>
              <Input
                autoFocus
                placeholder="e.g. Checked phone notification, YouTube rabbit hole"
                value={interReason}
                onChange={(e) => setInterReason(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Application / Process (optional)</Label>
              <Input
                placeholder="e.g. chrome.exe, discord.exe"
                value={interProcess}
                onChange={(e) => setInterProcess(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Notes (optional)</Label>
              <Textarea
                placeholder="Any trigger or fix for next time..."
                value={interNotes}
                onChange={(e) => setInterNotes(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setInterOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save Interruption</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
