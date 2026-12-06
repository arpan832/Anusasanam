import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Code2,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { APP_CATEGORIES, type IntegrationConfig } from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ProgressBar, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { ActivityHeatmap } from '@/components/ui/heatmap';
import { Input, Label, NativeSelect } from '@/components/ui/input';
import { api } from '@/lib/backend';
import { useInvalidateRegain, useProjectsQuery, useSubjectsQuery } from '@/lib/queries';
import { cn, formatDuration, formatLocalDateTime, formatMinutes, getUtcDateString } from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const MONO_PALETTE = ['#2DD4BF', '#60A5FA', '#A78BFA', '#34D399', '#FBBF24', '#38BDF8', '#94A3B8', '#C084FC'];

const TOOLTIP_STYLE = {
  background: 'hsl(var(--popover))',
  border: '1px solid hsl(var(--border-strong))',
  borderRadius: '8px',
  fontSize: '12px',
  color: 'hsl(var(--foreground))',
};

const PROVIDER_META: Record<
  IntegrationConfig['provider'],
  { title: string; docs: string; subtitle: string; needsKey: boolean; needsUsername: boolean }
> = {
  hackatime: {
    title: 'Hackatime',
    docs: 'https://hackatime.hackclub.com',
    subtitle: 'WakaTime-compatible coding time API by Hack Club',
    needsKey: true,
    needsUsername: false,
  },
  wakatime: {
    title: 'WakaTime',
    docs: 'https://wakatime.com/developers',
    subtitle: 'Official WakaTime v1 user summaries API',
    needsKey: true,
    needsUsername: false,
  },
  github: {
    title: 'GitHub',
    docs: 'https://docs.github.com/en/rest',
    subtitle: 'Public push/commit events via official REST API (optional token)',
    needsKey: false,
    needsUsername: true,
  },
};

export function AnalyticsPage() {
  const activeTab = useAppStore((s) => s.analyticsTab);
  const setActiveTab = useAppStore((s) => s.setAnalyticsTab);
  const { data: subjects = [] } = useSubjectsQuery();
  const { data: projects = [] } = useProjectsQuery();
  const invalidate = useInvalidateRegain();

  // Analytics filters
  const [days, setDays] = useState(14);
  const [subjectId, setSubjectId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [category, setCategory] = useState('');
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const { data: analytics, isLoading } = useQuery({
    queryKey: ['analytics', days, subjectId, projectId, category],
    queryFn: () =>
      api.getAnalytics({
        days,
        subject_id: subjectId || null,
        project_id: projectId || null,
        category: category || null,
      }),
  });

  const { data: coding } = useQuery({
    queryKey: ['coding'],
    queryFn: api.getCodingSummary,
  });

  const { data: testScores = [] } = useQuery({
    queryKey: ['test-scores'],
    queryFn: api.listTestScores,
  });

  // Manual coding entry state
  const [manualOpen, setManualOpen] = useState(false);
  const [cDate, setCDate] = useState(getUtcDateString());
  const [cProject, setCProject] = useState('');
  const [cProjectId, setCProjectId] = useState('');
  const [cLang, setCLang] = useState('TypeScript');
  const [cMins, setCMins] = useState('60');
  const [cCommits, setCCommits] = useState('0');
  const [cNotes, setCNotes] = useState('');

  // Integration config dialog
  const [configProvider, setConfigProvider] = useState<IntegrationConfig | null>(null);
  const [cfgUrl, setCfgUrl] = useState('');
  const [cfgUser, setCfgUser] = useState('');
  const [cfgKey, setCfgKey] = useState('');
  const [syncingProv, setSyncingProv] = useState<string | null>(null);

  // Test score form
  const [tsSubj, setTsSubj] = useState('subj-physics');
  const [tsTitle, setTsTitle] = useState('');
  const [tsScore, setTsScore] = useState('');
  const [tsMax, setTsMax] = useState('100');
  const [tsDate, setTsDate] = useState(getUtcDateString());

  const saveManualCoding = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.addManualCodingActivity({
        activity_date: cDate,
        project_name: cProject.trim() || projects.find((p) => p.id === cProjectId)?.name || 'General',
        project_id: cProjectId || null,
        language: cLang.trim() || 'Unknown',
        duration_sec: Math.max(0, Math.round((Number(cMins) || 0) * 60)),
        commits_count: Math.max(0, Math.round(Number(cCommits) || 0)),
        notes: cNotes.trim(),
      });
      setManualOpen(false);
      setCProject('');
      setCNotes('');
      invalidate();
      toast.success('Manual coding activity recorded');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save entry');
    }
  };

  const openConfigModal = (cfg: IntegrationConfig) => {
    setConfigProvider(cfg);
    setCfgUrl(cfg.base_url);
    setCfgUser(cfg.username);
    setCfgKey('');
  };

  const saveIntegration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configProvider) return;
    try {
      await api.saveIntegrationConfig({
        provider: configProvider.provider,
        base_url: cfgUrl.trim(),
        username: cfgUser.trim(),
        api_key: cfgKey.trim() || undefined,
        is_enabled: true,
      });
      setConfigProvider(null);
      setCfgKey('');
      invalidate();
      toast.success(`Saved ${PROVIDER_META[configProvider.provider].title} configuration`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save configuration');
    }
  };

  const syncProvider = async (provider: IntegrationConfig['provider']) => {
    setSyncingProv(provider);
    try {
      const res = await api.syncCodingIntegration(provider);
      invalidate();
      toast.success(`Synced ${res.synced_rows} record(s) from ${PROVIDER_META[provider].title}`);
    } catch (err) {
      invalidate();
      toast.error(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncingProv(null);
    }
  };

  const addTestScore = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createTestScore({
        subject_id: tsSubj || subjects[0]?.id || '',
        title: tsTitle.trim(),
        score: Number(tsScore),
        max_score: Number(tsMax),
        test_date: tsDate,
      });
      setTsTitle('');
      setTsScore('');
      invalidate();
      toast.success('Test score logged');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid test score');
    }
  };

  const deltaBadge = (delta: number | null) => {
    if (delta === null) {
      return <span className="text-[11px] text-muted-foreground">No prior baseline</span>;
    }
    const up = delta >= 0;
    return (
      <span className={cn('inline-flex items-center gap-0.5 font-mono text-[11px]', up ? 'text-primary' : 'text-amber-400')}>
        {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
        {up ? '+' : ''}{delta}% vs prev 7d
      </span>
    );
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Global Filter Bar */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
          <TabsList>
            <TabsTrigger value="overview">
              <BarChart3 className="h-3.5 w-3.5" /> Focus & Routine
            </TabsTrigger>
            <TabsTrigger value="study">
              <GraduationCap className="h-3.5 w-3.5" /> Study & Scores
            </TabsTrigger>
            <TabsTrigger value="coding">
              <Code2 className="h-3.5 w-3.5" /> Coding Activity
            </TabsTrigger>
            <TabsTrigger value="apps">
              <ShieldAlert className="h-3.5 w-3.5" /> Apps & Distractions
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {activeTab !== 'coding' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-md border border-border bg-surface-recessed p-0.5">
              {[7, 14, 30, 90, 365].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={cn(
                    'rounded-[4px] px-2 py-1 font-mono text-[11px] transition-colors',
                    days === d
                      ? 'bg-surface-elevated text-foreground font-medium'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {d === 365 ? '1y' : `${d}d`}
                </button>
              ))}
            </div>
            <NativeSelect
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="h-8 w-[126px] text-[12px]"
            >
              <option value="">All subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </NativeSelect>
            <NativeSelect
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="h-8 w-[126px] text-[12px]"
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </NativeSelect>
            <NativeSelect
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-8 w-[128px] text-[12px]"
            >
              <option value="">All categories</option>
              {APP_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </NativeSelect>
          </div>
        )}
      </div>

      {/* TAB 1: OVERVIEW & FOCUS */}
      {activeTab === 'overview' && (
        isLoading || !analytics ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11.5px] text-muted-foreground">Total Focus ({days}d)</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
                    {formatDuration(analytics.totals.focus_seconds)}
                  </p>
                  <div className="mt-1">{deltaBadge(analytics.weekly_comparison.focus_delta_pct)}</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11.5px] text-muted-foreground">Daily Average Focus</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
                    {formatDuration(analytics.totals.avg_daily_focus_seconds)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                    {analytics.totals.focus_sessions} completed session(s)
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11.5px] text-muted-foreground">Routine Completion</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
                    {analytics.totals.routine_completion_rate !== null
                      ? `${analytics.totals.routine_completion_rate}%`
                      : '—'}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                    {analytics.totals.tasks_completed} / {analytics.totals.tasks_planned} tasks
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11.5px] text-muted-foreground">Journal Consistency</p>
                  <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
                    {analytics.totals.journal_consistency_rate}%
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                    {analytics.totals.journal_days} / {days} day(s) logged
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Focus Hours Trend (Daily / Weekly / Monthly) */}
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Focus & Coding Hours Trend</CardTitle>
                  <CardDescription>
                    {analytics.range_start} → {analytics.range_end} · strictly from stored SQLite records
                  </CardDescription>
                </div>
                <div className="inline-flex rounded-md border border-border bg-surface-recessed p-0.5">
                  {(['daily', 'weekly', 'monthly'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGranularity(g)}
                      className={cn(
                        'rounded-[4px] px-2.5 py-0.5 text-[11px] font-medium capitalize',
                        granularity === g ? 'bg-surface-elevated text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </CardHeader>
              <CardContent>
                {!analytics.has_data ? (
                  <EmptyState
                    compact
                    icon={Activity}
                    title="No records inside this filter window"
                    description="Complete a focus session, schedule routine tasks, or add coding activity to populate real charts."
                    className="h-[230px]"
                  />
                ) : (
                  <div className="h-[245px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={
                          granularity === 'daily'
                            ? analytics.daily_series
                            : granularity === 'weekly'
                              ? analytics.weekly_series
                              : analytics.monthly_series
                        }
                        margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="focusGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis
                          dataKey={granularity === 'daily' ? 'date' : granularity === 'weekly' ? 'week' : 'month'}
                          tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10.5 }}
                          tickFormatter={(v: string) => (granularity === 'daily' ? v.slice(5) : v)}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          unit="h"
                        />
                        <Tooltip contentStyle={TOOLTIP_STYLE} />
                        <Area
                          type="monotone"
                          dataKey="focus_hours"
                          name="Focus (h)"
                          stroke="hsl(var(--primary))"
                          strokeWidth={2}
                          fill="url(#focusGrad)"
                        />
                        <Area
                          type="monotone"
                          dataKey="coding_hours"
                          name="Coding (h)"
                          stroke="#60A5FA"
                          strokeWidth={1.75}
                          fillOpacity={0}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Planned vs Actual + Donut Distributions */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Planned vs Actual Hours</CardTitle>
                    <CardDescription>
                      Planned: {formatMinutes(analytics.totals.planned_minutes)} · Actual:{' '}
                      {formatMinutes(analytics.totals.actual_minutes)}
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  {analytics.totals.planned_minutes === 0 && analytics.totals.actual_minutes === 0 ? (
                    <EmptyState compact icon={BarChart3} title="Insufficient data" description="Log planned blocks or journal entries to compare." className="h-[200px]" />
                  ) : (
                    <div className="h-[210px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={analytics.daily_series.slice(-14)} margin={{ top: 6, right: 6, left: -20, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                          <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(8)} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                          <Bar dataKey="planned_hours" name="Planned (h)" fill="hsl(var(--border-strong))" radius={[3, 3, 0, 0]} />
                          <Bar dataKey="actual_hours" name="Actual (h)" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Category Distribution</CardTitle>
                    <CardDescription>Focus + manual journal share</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  {analytics.category_distribution.length === 0 ? (
                    <EmptyState compact icon={BookOpen} title="No category hours" description="Recorded sessions and journal blocks will appear here." className="h-[200px]" />
                  ) : (
                    <div className="space-y-3">
                      <div className="h-[140px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={analytics.category_distribution}
                              dataKey="minutes"
                              nameKey="category"
                              innerRadius={38}
                              outerRadius={60}
                              paddingAngle={2}
                            >
                              {analytics.category_distribution.map((c, idx) => (
                                <Cell key={c.category} fill={c.color || MONO_PALETTE[idx % MONO_PALETTE.length]} />
                              ))}
                            </Pie>
                            <Tooltip contentStyle={TOOLTIP_STYLE} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="space-y-1 max-h-[85px] overflow-y-auto">
                        {analytics.category_distribution.map((c) => (
                          <div key={c.category} className="flex items-center justify-between text-[11.5px]">
                            <span className="flex items-center gap-1.5 truncate">
                              <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                              {c.category}
                            </span>
                            <span className="font-mono text-muted-foreground tabular-nums">
                              {c.hours}h ({c.percentage}%)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Subject Distribution</CardTitle>
                    <CardDescription>Academic focus + journal time</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  {analytics.subject_distribution.length === 0 ? (
                    <EmptyState compact icon={GraduationCap} title="No subject hours" description="Tag a focus session or journal block with a subject." className="h-[200px]" />
                  ) : (
                    <div className="space-y-2.5">
                      {analytics.subject_distribution.map((s) => (
                        <div key={s.name} className="space-y-1">
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="font-medium text-foreground">{s.name}</span>
                            <span className="font-mono text-muted-foreground tabular-nums">
                              {s.hours}h ({s.percentage}%)
                            </span>
                          </div>
                          <ProgressBar value={s.percentage} color={s.color} />
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Weekly Comparison Card */}
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>This Week vs Previous Week</CardTitle>
                  <CardDescription>Rolling 7-day comparison without extrapolation</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-md border border-border bg-surface-recessed/45 p-3">
                  <p className="text-[11px] text-muted-foreground">Focus Time</p>
                  <p className="mt-1 font-mono text-[15px] font-semibold tabular-nums">
                    {formatDuration(analytics.weekly_comparison.current_focus_seconds)}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Prev: {formatDuration(analytics.weekly_comparison.previous_focus_seconds)}
                  </p>
                </div>
                <div className="rounded-md border border-border bg-surface-recessed/45 p-3">
                  <p className="text-[11px] text-muted-foreground">Tasks Completed</p>
                  <p className="mt-1 font-mono text-[15px] font-semibold tabular-nums">
                    {analytics.weekly_comparison.current_tasks_completed}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Prev: {analytics.weekly_comparison.previous_tasks_completed}
                  </p>
                </div>
                <div className="rounded-md border border-border bg-surface-recessed/45 p-3">
                  <p className="text-[11px] text-muted-foreground">Coding Time</p>
                  <p className="mt-1 font-mono text-[15px] font-semibold tabular-nums">
                    {formatDuration(analytics.weekly_comparison.current_coding_seconds)}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Prev: {formatDuration(analytics.weekly_comparison.previous_coding_seconds)}
                  </p>
                </div>
                <div className="rounded-md border border-border bg-surface-recessed/45 p-3">
                  <p className="text-[11px] text-muted-foreground">Interruptions</p>
                  <p className="mt-1 font-mono text-[15px] font-semibold tabular-nums">
                    {analytics.weekly_comparison.current_interruptions}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Prev: {analytics.weekly_comparison.previous_interruptions}
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* Full Consistency Heatmap */}
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Activity Consistency Heatmap</CardTitle>
                  <CardDescription>Combined focus and manual journal minutes across the past 32 weeks</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                <ActivityHeatmap data={analytics.heatmap} weeks={32} unitLabel="min" />
              </CardContent>
            </Card>
          </div>
        )
      )}

      {/* TAB 2: STUDY TIME VS TEST SCORES (Honest Academic Mastery Separation) */}
      {activeTab === 'study' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-primary/25 bg-primary/[0.04] px-4 py-3 text-[12.5px] text-muted-foreground">
            <span className="font-medium text-foreground">Honest academic measurement:</span> Study
            hours and active days measure <span className="text-foreground">time & consistency</span>—not
            exam mastery. Recorded mock/exam test scores are kept strictly separate below.
          </div>

          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-4">
            {(analytics?.study_vs_scores ?? []).map((s) => (
              <Card key={s.subject_id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                      <span className="text-[13.5px] font-semibold">{s.name}</span>
                    </div>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {s.code}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-surface-recessed/50 p-2.5">
                    <div>
                      <p className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Effort ({days}d)</p>
                      <p className="font-mono text-[15px] font-semibold tabular-nums">{s.study_hours}h</p>
                      <p className="text-[10.5px] text-muted-foreground">{s.active_days} active day(s)</p>
                    </div>
                    <div className="border-l border-border pl-2.5">
                      <p className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Test Avg</p>
                      <p className="font-mono text-[15px] font-semibold tabular-nums text-primary">
                        {s.avg_score_pct !== null ? `${s.avg_score_pct}%` : 'No data'}
                      </p>
                      <p className="text-[10.5px] text-muted-foreground">
                        {s.test_count} test{s.test_count === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Log Mock / Exam Test Score</CardTitle>
                <CardDescription>
                  Optional mastery evidence used by Analytics & Anusasanam AI Study Analysis
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={(e) => void addTestScore(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <NativeSelect className="sm:col-span-2" value={tsSubj} onChange={(e) => setTsSubj(e.target.value)}>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </NativeSelect>
                <Input
                  className="sm:col-span-4"
                  placeholder="e.g. JEE Main Mock Test #4"
                  value={tsTitle}
                  onChange={(e) => setTsTitle(e.target.value)}
                />
                <Input
                  className="sm:col-span-1 font-mono"
                  type="number"
                  step="0.5"
                  placeholder="Score"
                  value={tsScore}
                  onChange={(e) => setTsScore(e.target.value)}
                />
                <Input
                  className="sm:col-span-1 font-mono"
                  type="number"
                  step="0.5"
                  placeholder="Max"
                  value={tsMax}
                  onChange={(e) => setTsMax(e.target.value)}
                />
                <Input
                  className="sm:col-span-2 font-mono text-[12px]"
                  type="date"
                  value={tsDate}
                  onChange={(e) => setTsDate(e.target.value)}
                />
                <Button type="submit" className="sm:col-span-2">
                  <Plus className="h-3.5 w-3.5" /> Add Score
                </Button>
              </form>

              {testScores.length === 0 ? (
                <EmptyState
                  compact
                  icon={GraduationCap}
                  title="No test scores recorded"
                  description="Anusasanam will never claim to know your examination performance until you log real mock or exam scores."
                />
              ) : (
                <div className="divide-y divide-border/70 rounded-md border border-border">
                  {testScores.map((sc) => (
                    <div key={sc.id} className="flex items-center justify-between px-3.5 py-2 text-[12.5px]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Badge variant="outline">{sc.subject_name}</Badge>
                        <span className="truncate font-medium">{sc.title}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{sc.test_date}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono font-semibold text-primary tabular-nums">
                          {sc.score}/{sc.max_score} ({sc.percentage}%)
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteTestScore(sc.id);
                            invalidate();
                          }}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 3: DEDICATED CODING ACTIVITY INTEGRATION */}
      {activeTab === 'coding' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-[14.5px] font-semibold">Developer Activity & Integrations</h3>
              <p className="text-[12px] text-muted-foreground">
                Official API sync for Hackatime, WakaTime, and GitHub, with manual project time fallback.
              </p>
            </div>
            <Button size="sm" onClick={() => setManualOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Log Coding Time
            </Button>
          </div>

          {/* 4 Coding KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card>
              <CardContent className="p-3.5">
                <p className="text-[11.5px] text-muted-foreground">Total Coding Time</p>
                <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
                  {formatDuration(coding?.total_seconds ?? 0)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <p className="text-[11.5px] text-muted-foreground">Today</p>
                <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-primary">
                  {formatDuration(coding?.today_seconds ?? 0)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <p className="text-[11.5px] text-muted-foreground">Last 7 Days</p>
                <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
                  {formatDuration(coding?.week_seconds ?? 0)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <p className="text-[11.5px] text-muted-foreground">Last 30 Days / Commits</p>
                <p className="mt-1 font-mono text-[20px] font-semibold tabular-nums">
                  {formatDuration(coding?.month_seconds ?? 0)}
                  <span className="ml-1.5 text-[12px] text-muted-foreground">
                    · {coding?.total_commits ?? 0}c
                  </span>
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Integration Connection Cards */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {(coding?.integrations ?? []).map((cfg) => {
              const meta = PROVIDER_META[cfg.provider];
              const isSyncing = syncingProv === cfg.provider;
              return (
                <Card key={cfg.provider}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[13.5px] font-semibold text-foreground">{meta.title}</p>
                        <p className="text-[11.5px] text-muted-foreground">{meta.subtitle}</p>
                      </div>
                      <Badge
                        variant={
                          cfg.last_status === 'connected'
                            ? 'success'
                            : cfg.last_status === 'error'
                              ? 'destructive'
                              : 'outline'
                        }
                        className="capitalize shrink-0"
                      >
                        {cfg.last_status}
                      </Badge>
                    </div>
                    <div className="rounded-md border border-border bg-surface-recessed/50 px-2.5 py-2 text-[11px] font-mono text-muted-foreground space-y-0.5">
                      <p className="truncate">
                        Credential:{' '}
                        {cfg.has_credential ? (
                          <span className="text-primary">{cfg.credential_hint}</span>
                        ) : (
                          'Not saved'
                        )}
                      </p>
                      {cfg.username && <p className="truncate">User: {cfg.username}</p>}
                      <p>Last sync: {formatLocalDateTime(cfg.last_synced_at)}</p>
                    </div>
                    {cfg.last_error && (
                      <p className="text-[11px] text-destructive flex items-start gap-1">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span className="line-clamp-2">{cfg.last_error}</span>
                      </p>
                    )}
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="secondary" className="flex-1" onClick={() => openConfigModal(cfg)}>
                        <KeyRound className="h-3 w-3" /> Configure
                      </Button>
                      <Button
                        size="sm"
                        variant="subtle"
                        disabled={isSyncing}
                        onClick={() => void syncProvider(cfg.provider)}
                      >
                        <RefreshCw className={cn('h-3 w-3', isSyncing && 'animate-spin')} /> Sync
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Language & Project Breakdown + 30d Trend */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <div>
                  <CardTitle>30-Day Coding Hours</CardTitle>
                  <CardDescription>Synced API rows + manual coding entries</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                {(coding?.total_seconds ?? 0) === 0 ? (
                  <EmptyState
                    compact
                    icon={Code2}
                    title="No coding hours recorded yet"
                    description="Connect Hackatime, WakaTime, or GitHub above—or log coding time manually offline."
                    className="h-[200px]"
                  />
                ) : (
                  <div className="h-[210px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={coding?.daily_series ?? []} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(5)} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }} axisLine={false} tickLine={false} unit="h" />
                        <Tooltip contentStyle={TOOLTIP_STYLE} />
                        <Bar dataKey="hours" name="Coding (h)" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Languages & Projects</CardTitle>
                  <CardDescription>Time share across stack</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {(coding?.languages.length ?? 0) === 0 ? (
                  <p className="py-8 text-center text-[12px] text-muted-foreground">
                    No language breakdown yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {coding!.languages.slice(0, 6).map((l, idx) => (
                      <div key={l.language} className="space-y-1">
                        <div className="flex justify-between text-[12px]">
                          <span className="font-medium">{l.language}</span>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            {formatDuration(l.seconds)} ({l.percentage}%)
                          </span>
                        </div>
                        <ProgressBar value={l.percentage} color={MONO_PALETTE[idx % MONO_PALETTE.length]} />
                      </div>
                    ))}
                  </div>
                )}
                {(coding?.projects.length ?? 0) > 0 && (
                  <div className="border-t border-border pt-3 space-y-1.5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Top Repositories / Projects
                    </p>
                    {coding!.projects.slice(0, 5).map((pr) => (
                      <div key={pr.project_name} className="flex justify-between text-[12px]">
                        <span className="truncate font-mono">{pr.project_name}</span>
                        <span className="font-mono text-muted-foreground tabular-nums shrink-0">
                          {formatDuration(pr.seconds)}
                          {pr.commits > 0 ? ` · ${pr.commits}c` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Coding Activity Heatmap</CardTitle>
                <CardDescription>Minutes coded (+ commit weight) over the past 32 weeks</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <ActivityHeatmap data={coding?.heatmap ?? []} weeks={32} unitLabel="pts" />
            </CardContent>
          </Card>

          {(coding?.records.length ?? 0) > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Recent Coding Records</CardTitle>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-border/70">
                {coding!.records.slice(0, 20).map((r) => (
                  <div key={r.id} className="flex items-center justify-between px-4 py-2 text-[12px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-muted-foreground">{r.activity_date}</span>
                      <Badge variant="outline" className="capitalize">{r.provider}</Badge>
                      <span className="font-medium truncate">{r.project_name}</span>
                      <Badge variant="secondary">{r.language}</Badge>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono tabular-nums text-primary">
                        {r.duration_sec > 0 ? formatDuration(r.duration_sec) : ''}
                        {r.commits_count > 0 ? `${r.duration_sec > 0 ? ' · ' : ''}${r.commits_count} commit(s)` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteCodingActivity(r.id);
                          invalidate();
                        }}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* TAB 4: APPLICATION USAGE & DISTRACTION FREQUENCY */}
      {activeTab === 'apps' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Application Usage ({days}d)</CardTitle>
                <CardDescription>
                  Total tracked: {formatDuration(analytics?.totals.app_usage_seconds ?? 0)}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {(analytics?.app_usage_breakdown.length ?? 0) === 0 ? (
                <EmptyState
                  compact
                  icon={Activity}
                  title="No application usage logged"
                  description="Record application time from Focus → Distraction Guard or via the Windows desktop tracker."
                />
              ) : (
                <div className="space-y-2.5">
                  {analytics!.app_usage_breakdown.map((a) => {
                    const tot = Math.max(1, analytics!.totals.app_usage_seconds);
                    const pct = Math.round((a.seconds / tot) * 100);
                    return (
                      <div key={a.process_name} className="space-y-1">
                        <div className="flex items-center justify-between text-[12.5px]">
                          <span className="flex items-center gap-2 font-mono">
                            {a.process_name}
                            {a.is_distracting && <Badge variant="warning">Distracting</Badge>}
                          </span>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            {formatDuration(a.seconds)} ({pct}%)
                          </span>
                        </div>
                        <ProgressBar value={pct} color={a.is_distracting ? '#FBBF24' : undefined} />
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
                <CardTitle>Distraction Frequency ({days}d)</CardTitle>
                <CardDescription>
                  {analytics?.totals.interruptions_count ?? 0} total interruption(s) recorded
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {(analytics?.distraction_frequency.length ?? 0) === 0 ? (
                <EmptyState
                  compact
                  icon={ShieldAlert}
                  title="Zero distractions recorded"
                  description="Interruptions triggered during Focus sessions or logged manually appear here."
                />
              ) : (
                <div className="h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analytics!.distraction_frequency}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="process_name" width={110} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Bar dataKey="count" name="Interruptions" fill="#FBBF24" radius={[0, 4, 4, 0]} maxBarSize={22} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Manual Coding Dialog */}
      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log Manual Coding Time</DialogTitle>
            <DialogDescription>
              Works completely offline as a fallback whenever external APIs aren’t connected.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void saveManualCoding(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" value={cDate} onChange={(e) => setCDate(e.target.value)} className="font-mono text-[12px]" />
              </div>
              <div className="space-y-1">
                <Label>Language</Label>
                <Input value={cLang} onChange={(e) => setCLang(e.target.value)} placeholder="TypeScript, Rust, Python" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Project / Repo Name</Label>
                <Input value={cProject} onChange={(e) => setCProject(e.target.value)} placeholder="e.g. Anusasanam" />
              </div>
              <div className="space-y-1">
                <Label>Link to Anusasanam Project</Label>
                <NativeSelect value={cProjectId} onChange={(e) => setCProjectId(e.target.value)}>
                  <option value="">None</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Duration (minutes)</Label>
                <Input type="number" min={0} max={960} value={cMins} onChange={(e) => setCMins(e.target.value)} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>Commits (optional)</Label>
                <Input type="number" min={0} max={500} value={cCommits} onChange={(e) => setCCommits(e.target.value)} className="font-mono" />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Notes (optional)</Label>
              <Input value={cNotes} onChange={(e) => setCNotes(e.target.value)} placeholder="Built timeline drag-and-drop" />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setManualOpen(false)}>Cancel</Button>
              <Button type="submit">Save Entry</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Configure Integration Dialog */}
      <Dialog open={Boolean(configProvider)} onOpenChange={(o) => !o && setConfigProvider(null)}>
        <DialogContent>
          {configProvider && (
            <>
              <DialogHeader>
                <DialogTitle>Configure {PROVIDER_META[configProvider.provider].title}</DialogTitle>
                <DialogDescription>
                  Credentials are stored securely on disk (Windows Credential Manager in Tauri desktop; AES-256-GCM local store in web preview) and never exposed back to React.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={(e) => void saveIntegration(e)} className="space-y-3">
                <div className="space-y-1">
                  <Label>API Base URL</Label>
                  <Input value={cfgUrl} onChange={(e) => setCfgUrl(e.target.value)} className="font-mono text-[12px]" />
                </div>
                {PROVIDER_META[configProvider.provider].needsUsername && (
                  <div className="space-y-1">
                    <Label>Username</Label>
                    <Input value={cfgUser} onChange={(e) => setCfgUser(e.target.value)} placeholder="your-github-username" />
                  </div>
                )}
                <div className="space-y-1">
                  <Label>
                    {configProvider.provider === 'github' ? 'Personal Access Token (optional)' : 'API Key'}
                  </Label>
                  <Input
                    type="password"
                    value={cfgKey}
                    onChange={(e) => setCfgKey(e.target.value)}
                    placeholder={
                      configProvider.has_credential
                        ? `Saved (${configProvider.credential_hint}) — leave blank to keep`
                        : 'Paste API key'
                    }
                  />
                </div>
                <a
                  href={PROVIDER_META[configProvider.provider].docs}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11.5px] text-primary hover:underline"
                >
                  API documentation <ExternalLink className="h-3 w-3" />
                </a>
                <DialogFooter>
                  {configProvider.has_credential && (
                    <Button
                      type="button"
                      variant="destructive"
                      className="mr-auto"
                      onClick={async () => {
                        await api.saveIntegrationConfig({
                          provider: configProvider.provider,
                          clear_credential: true,
                        });
                        setConfigProvider(null);
                        invalidate();
                        toast.success('Credential removed');
                      }}
                    >
                      Clear Key
                    </Button>
                  )}
                  <Button type="button" variant="ghost" onClick={() => setConfigProvider(null)}>Cancel</Button>
                  <Button type="submit">Save Config</Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
