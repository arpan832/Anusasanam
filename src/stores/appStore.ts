import { create } from 'zustand';
import { toast } from 'sonner';
import type {
  NavSection,
  NewlyUnlockedAchievement,
  RewardOutcome,
  RunningProcess,
} from '../../shared/types';
import { getUtcDateString } from '@/lib/utils';

interface FocusPrefill {
  title?: string;
  category?: string;
  subject_id?: string | null;
  project_id?: string | null;
  task_id?: string | null;
  durationMin?: number;
  mode?: 'countdown' | 'stopwatch';
}

interface AppState {
  activeSection: NavSection;
  analyticsTab: 'overview' | 'study' | 'coding' | 'apps';
  selectedDate: string;
  sidebarCollapsed: boolean;
  rightPanelOpen: boolean;
  commandPaletteOpen: boolean;
  unlockedQueue: NewlyUnlockedAchievement[];
  distractionAlert: {
    processes: RunningProcess[];
    canTerminate: boolean;
    sessionId: string | null;
  } | null;
  focusPrefill: FocusPrefill | null;

  setActiveSection: (section: NavSection) => void;
  setAnalyticsTab: (tab: 'overview' | 'study' | 'coding' | 'apps') => void;
  setSelectedDate: (date: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  pushUnlockedAchievements: (items: NewlyUnlockedAchievement[]) => void;
  dismissCurrentAchievement: () => void;
  setDistractionAlert: (alert: AppState['distractionAlert']) => void;
  launchFocusWith: (prefill: FocusPrefill) => void;
  clearFocusPrefill: () => void;
  handleRewardOutcome: (reward: RewardOutcome | null | undefined, baseToast?: string) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeSection: 'overview',
  analyticsTab: 'overview',
  selectedDate: getUtcDateString(),
  sidebarCollapsed: false,
  rightPanelOpen: false,
  commandPaletteOpen: false,
  unlockedQueue: [],
  distractionAlert: null,
  focusPrefill: null,

  setActiveSection: (activeSection) => set({ activeSection }),
  setAnalyticsTab: (analyticsTab) => set({ analyticsTab }),
  setSelectedDate: (selectedDate) => set({ selectedDate }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setRightPanelOpen: (rightPanelOpen) => set({ rightPanelOpen }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  pushUnlockedAchievements: (items) =>
    set((s) => ({ unlockedQueue: [...s.unlockedQueue, ...items] })),
  dismissCurrentAchievement: () =>
    set((s) => ({ unlockedQueue: s.unlockedQueue.slice(1) })),
  setDistractionAlert: (distractionAlert) => set({ distractionAlert }),
  launchFocusWith: (prefill) =>
    set({ focusPrefill: prefill, activeSection: 'focus' }),
  clearFocusPrefill: () => set({ focusPrefill: null }),
  handleRewardOutcome: (reward, baseToast) => {
    if (!reward) {
      if (baseToast) toast.success(baseToast);
      return;
    }
    if (reward.xp_awarded > 0) {
      const msg = baseToast
        ? `${baseToast} · +${reward.xp_awarded} XP`
        : `+${reward.xp_awarded} XP earned`;
      toast.success(msg);
    } else if (baseToast) {
      toast.success(baseToast);
    }
    if (reward.leveled_up) {
      toast.success(`Level Up! You reached Level ${reward.new_level}.`, {
        duration: 5000,
      });
    }
    if (reward.unlocked_achievements?.length > 0) {
      get().pushUnlockedAchievements(reward.unlocked_achievements);
    }
  },
}));
