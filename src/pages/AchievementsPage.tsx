import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  Check,
  Flame,
  Heart,
  Lock,
  ScrollText,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ProgressBar } from '@/components/ui/controls';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { api } from '@/lib/backend';
import { useInvalidateRegain } from '@/lib/queries';
import { cn, formatLocalDateTime, getUtcDateString } from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const TIER_COLORS: Record<string, string> = {
  bronze: 'text-amber-500 border-amber-500/30 bg-amber-500/10',
  silver: 'text-zinc-300 border-zinc-400/30 bg-zinc-400/10',
  gold: 'text-yellow-400 border-yellow-400/35 bg-yellow-400/12',
  platinum: 'text-primary border-primary/40 bg-primary/14',
};

export function AchievementsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['gamification'],
    queryFn: api.getGamificationOverview,
  });
  const invalidate = useInvalidateRegain();
  const handleReward = useAppStore((s) => s.handleRewardOutcome);
  const [catFilter, setCatFilter] = useState('all');
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const claimQuest = async (id: string, title: string) => {
    setClaimingId(id);
    try {
      const res = await api.claimQuest(id);
      handleReward(res.reward, `Claimed: ${title}`);
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to claim reward');
    } finally {
      setClaimingId(null);
    }
  };

  const logRestDay = async () => {
    try {
      const res = await api.saveDailyReflection({
        reflection_date: getUtcDateString(),
        is_rest_day: true,
      });
      handleReward(res.reward, 'Today marked as an intentional rest day');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to mark rest day');
    }
  };

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
        </div>
      </div>
    );
  }

  const categories = ['all', 'focus', 'journal', 'routine', 'streak', 'projects', 'coding', 'balance'];
  const filteredAch = data.achievements.filter((a) => (catFilter === 'all' ? true : a.category === catFilter));

  return (
    <div className="space-y-5 pb-6">
      {/* Progression Hero */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-8 surface-subtle-glow">
          <CardContent className="p-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-primary/40 bg-primary/14 shadow-accent-glow">
                <span className="font-mono text-[22px] font-bold text-primary tabular-nums">
                  {data.user.level}
                </span>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-primary">
                  Current Progression · Zero Negative XP
                </p>
                <h2 className="text-[20px] font-semibold tracking-[-0.02em]">
                  Level {data.user.level} ·{' '}
                  <span className="font-mono tabular-nums">{data.user.xp_total} XP</span>
                </h2>
                <p className="text-[12px] text-muted-foreground tabular-nums">
                  {data.user.level_xp_next - data.user.xp_total} XP until Level {data.user.level + 1} ·{' '}
                  {data.unlocked_count}/{data.total_achievements} achievements unlocked
                </p>
              </div>
            </div>
            <div className="w-full sm:w-44 space-y-1.5">
              <div className="flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                <span>{data.user.xp_total - data.user.level_xp_start}</span>
                <span>{data.user.level_xp_next - data.user.level_xp_start} XP</span>
              </div>
              <ProgressBar value={data.user.level_progress_pct} className="h-2" />
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-4">
          <CardContent className="p-5 flex flex-col justify-between h-full gap-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[12px] text-muted-foreground">Consistency Streak</p>
                <p className="mt-0.5 font-mono text-[24px] font-semibold tabular-nums flex items-center gap-1.5">
                  <Flame className={cn('h-5 w-5', data.user.current_streak > 0 ? 'text-primary' : 'text-muted-foreground')} />
                  {data.user.current_streak}d
                  <span className="text-[12px] font-normal text-muted-foreground">
                    (best {data.user.longest_streak}d)
                  </span>
                </p>
              </div>
              <Badge variant="outline" className="font-mono">
                Rest: {data.rest_days_this_week}/{data.user.weekly_rest_allowance} wk
              </Badge>
            </div>
            <Button size="sm" variant="secondary" className="w-full" onClick={() => void logRestDay()}>
              <Heart className="h-3.5 w-3.5 text-primary" /> Mark Today as Rest Day
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Daily Quests & Weekly Missions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-1.5">
                <Target className="h-4 w-4 text-primary" /> Daily Quests
              </CardTitle>
              <CardDescription>Computed from today’s real SQLite records · idempotent claims</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.daily_quests.map((q) => (
              <div key={q.id} className="rounded-lg border border-border bg-surface-recessed/45 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-medium text-foreground">{q.title}</p>
                    <p className="text-[11.5px] text-muted-foreground">{q.description}</p>
                  </div>
                  {q.claimed_at ? (
                    <Badge variant="success" className="shrink-0">
                      <Check className="h-3 w-3" /> Claimed
                    </Badge>
                  ) : q.completed ? (
                    <Button
                      size="sm"
                      disabled={claimingId === q.id}
                      onClick={() => void claimQuest(q.id, q.title)}
                      className="shrink-0"
                    >
                      Claim +{q.xp_reward} XP
                    </Button>
                  ) : (
                    <Badge variant="outline" className="font-mono shrink-0">
                      +{q.xp_reward} XP
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <ProgressBar value={q.progress_pct} className="flex-1" />
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {Math.min(q.current_value, q.target_value)} / {q.target_value}
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-1.5">
                <Trophy className="h-4 w-4 text-primary" /> Weekly Missions
              </CardTitle>
              <CardDescription>Rewards sustainable consistency across the week</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.weekly_missions.map((q) => (
              <div key={q.id} className="rounded-lg border border-border bg-surface-recessed/45 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-medium text-foreground">{q.title}</p>
                    <p className="text-[11.5px] text-muted-foreground">{q.description}</p>
                  </div>
                  {q.claimed_at ? (
                    <Badge variant="success" className="shrink-0">
                      <Check className="h-3 w-3" /> Claimed
                    </Badge>
                  ) : q.completed ? (
                    <Button
                      size="sm"
                      disabled={claimingId === q.id}
                      onClick={() => void claimQuest(q.id, q.title)}
                      className="shrink-0"
                    >
                      Claim +{q.xp_reward} XP
                    </Button>
                  ) : (
                    <Badge variant="outline" className="font-mono shrink-0">
                      +{q.xp_reward} XP
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <ProgressBar value={q.progress_pct} className="flex-1" />
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {Math.min(q.current_value, q.target_value)} / {q.target_value}
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Achievements Showcase */}
      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-[14.5px] font-semibold">
              Achievements Collection ({data.unlocked_count}/{data.total_achievements})
            </h3>
            <p className="text-[12px] text-muted-foreground">
              Customize base XP reward rules anytime in Settings → Gamification.
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-[11.5px] capitalize transition-colors',
                  catFilter === c
                    ? 'border-primary/40 bg-primary/14 text-primary'
                    : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                )}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredAch.map((a) => (
            <motion.div
              key={a.id}
              whileHover={{ y: -1 }}
              transition={{ duration: 0.14 }}
              className={cn(
                'rounded-lg border p-4 transition-colors',
                a.unlocked
                  ? 'border-primary/35 bg-surface-elevated'
                  : 'border-border bg-surface/65 opacity-80',
              )}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
                    a.unlocked
                      ? TIER_COLORS[a.tier] ?? TIER_COLORS.bronze
                      : 'border-border bg-surface-recessed text-muted-foreground/60',
                  )}
                >
                  {a.unlocked ? <Award className="h-4.5 w-4.5" /> : <Lock className="h-4 w-4" />}
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className="capitalize text-[10px]">
                    {a.tier}
                  </Badge>
                  <Badge variant={a.unlocked ? 'default' : 'secondary'} className="font-mono text-[10px]">
                    +{a.xp_reward} XP
                  </Badge>
                </div>
              </div>
              <h4 className="mt-3 text-[13.5px] font-semibold text-foreground flex items-center gap-1.5">
                {a.title}
                {a.unlocked && <Sparkles className="h-3 w-3 text-primary" />}
              </h4>
              <p className="mt-0.5 text-[12px] text-muted-foreground">{a.description}</p>
              <div className="mt-3 space-y-1">
                <div className="flex justify-between font-mono text-[10.5px] text-muted-foreground tabular-nums">
                  <span>
                    {a.unlocked
                      ? `Unlocked ${formatLocalDateTime(a.unlocked_at)}`
                      : `${Math.min(a.current_value, a.condition_target)} / ${a.condition_target}`}
                  </span>
                  <span>{a.progress_pct}%</span>
                </div>
                <ProgressBar value={a.progress_pct} />
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      {/* XP Ledger */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-1.5">
              <ScrollText className="h-4 w-4 text-primary" /> Verified XP Ledger
            </CardTitle>
            <CardDescription>
              Every transaction is deduplicated via a unique SQLite idempotency key. No negative XP exists.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {data.recent_xp.length === 0 ? (
            <EmptyState
              compact
              icon={ScrollText}
              title="No XP transactions yet"
              description="Complete a task, focus session, journal entry, reflection, or project milestone to earn your first XP."
            />
          ) : (
            <div className="divide-y divide-border/70 rounded-md border border-border max-h-[260px] overflow-y-auto">
              {data.recent_xp.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between px-3.5 py-2 text-[12px]">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{tx.reason}</p>
                    <p className="font-mono text-[10.5px] text-muted-foreground">
                      {tx.source_type.replace('_', ' ')} · {formatLocalDateTime(tx.created_at)}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-primary tabular-nums shrink-0">
                    +{tx.amount} XP
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
