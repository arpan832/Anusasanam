import { Award, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/backend';
import { useAppStore } from '@/stores/appStore';

const TIER_STYLES: Record<string, string> = {
  bronze: 'text-amber-500 border-amber-500/30 bg-amber-500/10',
  silver: 'text-zinc-300 border-zinc-400/30 bg-zinc-400/10',
  gold: 'text-yellow-400 border-yellow-400/35 bg-yellow-400/12',
  platinum: 'text-primary border-primary/40 bg-primary/14',
};

export function AchievementUnlockModal() {
  const queue = useAppStore((s) => s.unlockedQueue);
  const dismiss = useAppStore((s) => s.dismissCurrentAchievement);
  const current = queue[0] ?? null;

  const handleClose = () => {
    void api.markAchievementsNotified().catch(() => {});
    dismiss();
  };

  return (
    <AnimatePresence>
      {current && (
        <motion.div
          key={current.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 backdrop-blur-[3px] p-4"
          onClick={handleClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 8 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-primary/35 bg-popover p-6 text-center shadow-desktop-lg"
          >
            <motion.div
              initial={{ scale: 0.6, rotate: -12 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 20, delay: 0.06 }}
              className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border ${TIER_STYLES[current.tier] ?? TIER_STYLES.bronze} shadow-accent-glow`}
            >
              <Award className="h-7 w-7" />
            </motion.div>
            <div className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-primary">
              <Sparkles className="h-3 w-3" /> Achievement Unlocked
            </div>
            <h3 className="mt-1.5 text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {current.title}
            </h3>
            <p className="mt-1 text-[13px] text-muted-foreground">{current.description}</p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <Badge variant="outline" className="capitalize">
                {current.tier} tier
              </Badge>
              <Badge variant="default" className="font-mono tabular-nums">
                +{current.xp_reward} XP
              </Badge>
            </div>
            <Button className="mt-5 w-full" onClick={handleClose}>
              {queue.length > 1 ? `Continue (${queue.length - 1} more)` : 'Continue'}
            </Button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
