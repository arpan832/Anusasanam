import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] font-medium leading-none tracking-[-0.005em] border',
  {
    variants: {
      variant: {
        default: 'bg-primary/14 text-primary border-primary/25',
        secondary: 'bg-surface-elevated text-secondary-foreground border-border',
        outline: 'bg-transparent text-muted-foreground border-border',
        success: 'bg-emerald-500/12 text-emerald-400 border-emerald-500/25 light:text-emerald-700',
        warning: 'bg-amber-500/12 text-amber-400 border-amber-500/25',
        destructive: 'bg-destructive/12 text-destructive border-destructive/25',
        auto: 'bg-sky-500/10 text-sky-400 border-sky-500/25 border-dashed',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
