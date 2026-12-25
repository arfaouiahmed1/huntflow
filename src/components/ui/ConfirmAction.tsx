"use client";

import { forwardRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Two-control inline confirmation primitive for destructive actions.
 * Renders distinct Confirm and Cancel buttons after arming so an accidental
 * double-click on the trigger button cannot confirm the action.
 */
export interface ConfirmActionProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onError"> {
  label: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  prompt?: string;
  onConfirm: () => void | Promise<void>;
  triggerClassName?: string;
  triggerAriaLabel?: string;
  disabled?: boolean;
}

export const ConfirmAction = forwardRef<HTMLDivElement, ConfirmActionProps>(
  (
    {
      label,
      confirmLabel = "Confirm",
      cancelLabel = "Cancel",
      prompt,
      onConfirm,
      className,
      triggerClassName,
      triggerAriaLabel,
      disabled = false,
      ...props
    },
    ref
  ) => {
    const [armed, setArmed] = useState(false);

    if (!armed) {
      return (
        <div ref={ref} className={cn("inline-flex items-center", className)} {...props}>
          <button
            type="button"
            disabled={disabled}
            aria-label={triggerAriaLabel}
            onClick={(e) => {
              e.stopPropagation();
              setArmed(true);
            }}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-dim transition-colors hover:bg-white/[0.05] hover:text-[var(--coral)] disabled:pointer-events-none disabled:opacity-50",
              triggerClassName
            )}
          >
            {label}
          </button>
        </div>
      );
    }

    return (
      <div
        ref={ref}
        role="group"
        aria-label={prompt || "Confirm action"}
        className={cn("inline-flex items-center gap-1.5", className)}
        onClick={(e) => e.stopPropagation()}
        {...props}
      >
        {prompt && <span className="text-[11px] text-dim">{prompt}</span>}
        <button
          type="button"
          onClick={() => setArmed(false)}
          className="cursor-pointer rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-dim transition-colors hover:text-[var(--paper)]"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={() => {
            setArmed(false);
            void onConfirm();
          }}
          className="cursor-pointer rounded-lg bg-[var(--coral)] px-2.5 py-1 text-[11px] font-bold text-[var(--ink)] transition-opacity hover:opacity-90"
        >
          {confirmLabel}
        </button>
      </div>
    );
  }
);

ConfirmAction.displayName = "ConfirmAction";
