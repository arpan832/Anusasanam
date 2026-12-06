import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Circle,
  Code2,
  Flame,
  FolderKanban,
  Heart,
  Play,
  Plus,
  Sparkles,
  Timer,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { CATEGORY_COLORS } from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ProgressBar } from '@/components/ui/controls';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { MarkdownView } from '@/components/ui/markdown-view';
import { api } from '@/lib/backend';
import { useInvalidateRegain } from '@/lib/queries';
import {
  cn,
  computeElapsedSessionSec,
  formatDuration,
  formatLocalDateTime,
  formatMinutes,
  formatReadableDate,
  formatTimerClock,
  getTimeGreeting,
  getUtcDateString,
  minutesToHhmm,
} from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

function DailyRing({ pct }: { pct: number }) {
  const r = 27;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = c - (clamped / 100) * c;
  return (
    <div className="relative flex h-[68px] w-[68px] shrink-0 items-center justify-center">
      <svg className="h-full w-full -rotate-90" viewBox="0 0 64 64">
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke="hsl(var(--border-strong))"
          strokeWidth="4.5"
        />
        <motion.circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <span className="absolute font-mono text-[13px] font-semibold tabular-nums text-foreground">
        {clamped}%
      </span>
    </div>
  );
}

export function OverviewPage() {
  const today = getUtcDateString();
  const setSection = useAppStore((s) => s.setActiveSection);
  const setAnalyticsTab = useAppStore((s) => s.setAnalyticsTab);
  const launchFocusWith = useAppStore((s) => s.launchFocusWith);
  const handleReward = useAppStore((s) => s.handleRewardOutcome);
  const invalidate = useInvalidateRegain();

  const { data, isLoading, error } = useQuery({
    queryKey: ['overview', today],
    queryFn: () => api.getOverview(today),
  });

  const [liveClock, setLiveClock] = useState('00:00');
  const [generatingInsight, setGeneratingInsight] = useState(false);

  useEffect(() => {
    const sess = data?.active_session;
    if (!sess) return;
    const tick = () => {
      const elapsed = computeElapsedSessionSec(sess);
      if (sess.mode === 'countdown' && sess.planned_duration_sec > 0) {
        setLiveClock(formatTimerClock(Math.max(0, sess.planned_duration_sec - elapsed)));
      } else {
        setLiveClock(formatTimerClock(elapsed));
      }
    };
    tick();
    if (sess.status !== 'running') return;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [data?.active_session]);

  const toggleTask = async (id: string, status: string) => {
    try {
      const next = status === 'completed' ? 'planned' : 'completed';
      const res = await api.updateTask({ id, status: next });
      if (next === 'completed') handleReward(res.reward, 'Task completed');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update task');
    }
  };

  const generateDailyInsight = async () => {
    setGeneratingInsight(true);
    try {
      await api.runAiFeature({ feature_type: 'daily_review' });
      invalidate();
      toast.success('Daily insight refreshed from your real records');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate daily insight');
    } finally {
      setGeneratingInsight(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-16 w-full" />
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <EmptyState
        icon={Timer}
        title="Could not load overview data"
        description={error instanceof Error ? error.message : 'Local SQLite database did not respond.'}
        action={<Button onClick={() => invalidate()}>Retry</Button>}
      />
    );
  }

  const goalSec = data.user.daily_focus_goal_min * 60;
  const focusGoalPct = Math.min(100, Math.round((data.today_focus_seconds / Math.max(1, goalSec)) * 100));
  const hasWeeklyBars = data.weekly_focus_series.some(
    (d) => d.focus_minutes > 0 || d.planned_minutes > 0 || d.coding_minutes > 0,
  );

  return (
    <div className="space-y-5 pb-6">
      {/* Greeting Hero Strip */}
      <div className="flex flex-col gap-4 rounded-xl border border-border surface-subtle-glow p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <DailyRing pct={data.daily_progress_pct} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-foreground">
                {getTimeGreeting()}, {data.user.display_name || 'Student'}
              </h2>
              {data.is_rest_day && (
                <Badge variant="default" className="gap-1">
                  <Heart className="h-3 w-3" /> Rest Day
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">
              {formatReadableDate(today)}
              {data.user.exam_target ? ` · Target: ${data.user.exam_target}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSection('journal')}
          >
            <BookOpen className="h-3.5 w-3.5" /> Log Hour
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSection('routine')}
          >
            <Plus className="h-3.5 w-3.5" /> Plan Task
          </Button>
          <Button size="sm" onClick={() => setSection('focus')}>
            <Play className="h-3.5 w-3.5" />
            {data.active_session ? 'Resume Focus' : 'Start Focus'}
          </Button>
        </div>
      </div>

      {/* Fresh Installation Welcoming State (strictly zero fake stats) */}
      {!data.has_any_data && (
        <Card className="border-primary/25 bg-primary/[0.03]">
          <CardContent className="p-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="max-w-xl">
                <Badge variant="default" className="mb-2">Clean local database · 0 fabricated stats</Badge>
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                  Welcome to Anusasanam — your local-first command center
                </h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
                  Every chart, streak, XP total, and AI review starts at zero and updates strictly from
                  your verified SQLite activity. Pick your first step below:
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <Button size="sm" onClick={() => setSection('focus')}>
                  <Timer className="h-3.5 w-3.5" /> First Focus
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setSection('routine')}>
                  <CalendarClock className="h-3.5 w-3.5" /> Build Routine
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setSection('projects')}>
                  <FolderKanban className="h-3.5 w-3.5" /> Add Project
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setAnalyticsTab('coding');
                    setSection('analytics');
                  }}
                >
                  <Code2 className="h-3.5 w-3.5" /> Coding Sync
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active Focus Banner when running/paused */}
      {data.active_session && (
        <Card className="border-primary/35 bg-primary/[0.06]">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={cn(
                  'h-2.5 w-2.5 shrink-0 rounded-full bg-primary',
                  data.active_session.status === 'running' && 'animate-pulse-soft',
                )}
              />
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-primary">
                  Active Focus · {data.active_session.status}
                </p>
                <p className="truncate text-[14px] font-semibold text-foreground">
                  {data.active_session.title}
                  <span className="ml-2 text-[12px] font-normal text-muted-foreground">
                    {data.active_session.category}
                    {data.active_session.subject_name ? ` · ${data.active_session.subject_name}` : ''}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[22px] font-semibold tabular-nums text-primary">
                {liveClock}
              </span>
              <Button size="sm" onClick={() => setSection('focus')}>
                Open Timer <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4 Core KPI Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[12px] font-medium">Today’s Focus</span>
              <Timer className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-[24px] font-semibold tracking-tight tabular-nums text-foreground">
                {formatDuration(data.today_focus_seconds)}
              </span>
              <span className="text-[11.5px] text-muted-foreground tabular-nums">
                / {formatDuration(goalSec)}
              </span>
            </div>
            <ProgressBar value={focusGoalPct} className="mt-2.5" />
            <p className="mt-1.5 text-[11px] text-muted-foreground tabular-nums">
              {data.today_focus_sessions} completed session{data.today_focus_sessions === 1 ? '' : 's'}
              {data.today_interruptions > 0 ? ` · ${data.today_interruptions} interruption(s)` : ''}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[12px] font-medium">Planned vs Done</span>
              <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-[24px] font-semibold tracking-tight tabular-nums text-foreground">
                {data.today_completed_tasks}
              </span>
              <span className="text-[13px] text-muted-foreground tabular-nums">
                / {data.today_planned_tasks} tasks
              </span>
            </div>
            <ProgressBar
              value={
                data.today_planned_tasks > 0
                  ? Math.round((data.today_completed_tasks / data.today_planned_tasks) * 100)
                  : 0
              }
              className="mt-2.5"
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground tabular-nums">
              {data.today_planned_tasks === 0
                ? 'No tasks scheduled today'
                : data.today_missed_tasks > 0
                  ? `${data.today_missed_tasks} ready to reschedule`
                  : `${data.today_planned_tasks - data.today_completed_tasks} remaining`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[12px] font-medium">Consistency Streak</span>
              <Flame className={cn('h-3.5 w-3.5', data.user.current_streak > 0 ? 'text-primary' : 'text-muted-foreground')} />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-[24px] font-semibold tracking-tight tabular-nums text-foreground">
                {data.user.current_streak}
              </span>
              <span className="text-[12.5px] text-muted-foreground">
                day{data.user.current_streak === 1 ? '' : 's'}
              </span>
            </div>
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Badge variant="outline" className="font-mono tabular-nums">
                Best: {data.user.longest_streak}d
              </Badge>
              <span className="truncate">Rest days honored</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[12px] font-medium">Level & XP</span>
              <Award className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-[24px] font-semibold tracking-tight tabular-nums text-foreground">
                Lv.{data.user.level}
              </span>
              <span className="font-mono text-[12px] text-primary tabular-nums">
                {data.user.xp_total} XP
              </span>
            </div>
            <ProgressBar value={data.user.level_progress_pct} className="mt-2.5" />
            <p className="mt-1.5 text-[11px] font-mono text-muted-foreground tabular-nums">
              {data.user.level_xp_next - data.user.xp_total} XP to Lv.{data.user.level + 1}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Bento Grid: Weekly Focus Chart + AI Daily Insight */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>7-Day Planned vs Focus Minutes</CardTitle>
              <CardDescription>
                Real daily totals queried from focus sessions and scheduled time blocks
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setSection('analytics')}>
              Analytics <ArrowRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent className="pt-2">
            {!hasWeeklyBars ? (
              <EmptyState
                compact
                icon={Timer}
                title="No 7-day trend data yet"
                description="Complete a focus session or schedule routine time blocks to see real daily bars here."
                className="h-[210px]"
              />
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.weekly_focus_series}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    barGap={4}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      unit="m"
                    />
                    <Tooltip
                      cursor={{ fill: 'hsl(var(--surface-hover) / 0.45)' }}
                      contentStyle={{
                        background: 'hsl(var(--popover))',
                        border: '1px solid hsl(var(--border-strong))',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: 'hsl(var(--foreground))',
                      }}
                    />
                    <Bar
                      dataKey="planned_minutes"
                      name="Planned (min)"
                      fill="hsl(var(--border-strong))"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={26}
                    />
                    <Bar
                      dataKey="focus_minutes"
                      name="Focus (min)"
                      fill="hsl(var(--primary))"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={26}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary" /> Daily Insight
              </CardTitle>
              <CardDescription>
                {data.latest_ai_insight
                  ? `${data.latest_ai_insight.provider === 'offline' ? 'Offline Summary' : data.latest_ai_insight.provider} · ${formatLocalDateTime(data.latest_ai_insight.created_at)}`
                  : 'Authorized local analysis'}
              </CardDescription>
            </div>
            <Button
              variant="subtle"
              size="sm"
              disabled={generatingInsight}
              onClick={() => void generateDailyInsight()}
            >
              {generatingInsight ? 'Running...' : 'Refresh'}
            </Button>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-3">
            {data.latest_ai_insight ? (
              <div className="max-h-[175px] overflow-y-auto pr-1 text-[12.5px]">
                <MarkdownView content={data.latest_ai_insight.content.slice(0, 620)} />
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center rounded-md border border-dashed border-border bg-surface-recessed/40 p-4 text-center">
                <p className="text-[12.5px] font-medium text-foreground">No review generated yet</p>
                <p className="mt-1 text-[11.5px] text-muted-foreground">
                  Run an offline rule-based review now, or connect OpenAI / local Ollama in Settings.
                </p>
              </div>
            )}
            <Button variant="outline" size="sm" className="w-full" onClick={() => setSection('ai')}>
              Open Anusasanam AI Analyst <ArrowRight className="h-3 w-3" />
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Bottom Grid: Today's Schedule + Recent Journal Entries */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Today’s Schedule</CardTitle>
              <CardDescription>
                {data.today_tasks.length} block{data.today_tasks.length === 1 ? '' : 's'} planned for {today}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setSection('routine')}>
              Open Routine <ArrowRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent>
            {data.today_tasks.length === 0 ? (
              <EmptyState
                compact
                icon={CalendarClock}
                title="Clear schedule today"
                description="Add a task or apply one of your recurring routine templates in the Routine Builder."
                action={
                  <Button size="sm" variant="secondary" onClick={() => setSection('routine')}>
                    <Plus className="h-3.5 w-3.5" /> Add Task
                  </Button>
                }
              />
            ) : (
              <div className="space-y-1.5">
                {data.today_tasks.slice(0, 7).map((t) => {
                  const done = t.status === 'completed';
                  const catColor = CATEGORY_COLORS[t.category] ?? '#2DD4BF';
                  return (
                    <div
                      key={t.id}
                      className="group flex items-center justify-between gap-3 rounded-md border border-border bg-surface-recessed/50 px-3 py-2 transition-colors hover:border-border-strong"
                    >
                      <button
                        type="button"
                        onClick={() => void toggleTask(t.id, t.status)}
                        className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                      >
                        {done ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <Circle className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
                        )}
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: catColor }}
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={cn(
                              'truncate text-[13px] font-medium',
                              done && 'line-through text-muted-foreground',
                            )}
                          >
                            {t.title}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {t.category}
                            {t.subject_name ? ` · ${t.subject_name}` : ''}
                          </p>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        {t.start_minute !== null && t.end_minute !== null && (
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {minutesToHhmm(t.start_minute)}–{minutesToHhmm(t.end_minute)}
                          </span>
                        )}
                        {!done && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            title="Focus on this task"
                            onClick={() =>
                              launchFocusWith({
                                title: t.title,
                                category: t.category,
                                subject_id: t.subject_id,
                                project_id: t.project_id,
                                task_id: t.id,
                                durationMin:
                                  t.start_minute !== null && t.end_minute !== null
                                    ? Math.min(180, Math.max(15, t.end_minute - t.start_minute))
                                    : 45,
                              })
                            }
                          >
                            <Play className="h-3 w-3 text-primary" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent Journal Entries</CardTitle>
              <CardDescription>
                {formatMinutes(data.today_journal_minutes)} logged today across {data.today_journal_entries} block{data.today_journal_entries === 1 ? '' : 's'}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setSection('journal')}>
              Open Journal <ArrowRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardContent>
            {data.recent_journal.length === 0 ? (
              <EmptyState
                compact
                icon={BookOpen}
                title="Your hourly journal is empty"
                description="Log activities manually or complete a focus session with auto-logging enabled."
                action={
                  <Button size="sm" variant="secondary" onClick={() => setSection('journal')}>
                    <Plus className="h-3.5 w-3.5" /> New Entry
                  </Button>
                }
              />
            ) : (
              <div className="space-y-1.5">
                {data.recent_journal.map((j) => (
                  <div
                    key={j.id}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-md border px-3 py-2',
                      j.source === 'manual'
                        ? 'border-border bg-surface-recessed/50'
                        : 'border-dashed border-sky-500/30 bg-sky-500/[0.03]',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-[13px] font-medium text-foreground">{j.title}</p>
                        {j.source !== 'manual' && <Badge variant="auto">Auto</Badge>}
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {j.entry_date} · {j.category}
                        {j.subject_name ? ` · ${j.subject_name}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-[11px] tabular-nums text-foreground">
                        {j.start_time}–{j.end_time}
                      </p>
                      <p className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                        {formatMinutes(j.end_minute - j.start_minute)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
