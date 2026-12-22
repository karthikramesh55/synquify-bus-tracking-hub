import { useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type MobileSheetSnap = "peek" | "half" | "full";

interface MobileBottomSheetProps {
  snap: MobileSheetSnap;
  onSnapChange: (snap: MobileSheetSnap) => void;
  /** Compact summary shown in the mobile grab bar / minimized peek state */
  mobileHeader: ReactNode;
  desktopWidthClass?: string;
  testId?: string;
  onClose: () => void;
  className?: string;
  /** Scrollable body content */
  children: ReactNode;
  /** Optional footer (e.g. desktop Close button) */
  footer?: ReactNode;
}

const SNAP_HEIGHT_CLASS: Record<MobileSheetSnap, string> = {
  peek: "max-h-[124px]",
  half: "h-[42dvh] min-h-[210px] max-h-[46dvh]",
  full: "h-[76dvh] max-h-[calc(100dvh-72px)]",
};

export function MobileBottomSheet({
  snap,
  onSnapChange,
  mobileHeader,
  desktopWidthClass = "md:w-[400px]",
  testId,
  onClose,
  className,
  children,
  footer,
}: MobileBottomSheetProps) {
  const dragStartYRef = useRef<number | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    dragStartYRef.current = e.touches[0].clientY;
    setDragOffsetPx(0);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartYRef.current === null || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - dragStartYRef.current;
    // Clamp visual drag feedback so the sheet feels anchored
    setDragOffsetPx(Math.max(-90, Math.min(90, dy)));
  };

  const handleTouchEnd = () => {
    if (dragStartYRef.current === null) return;
    const dy = dragOffsetPx;
    dragStartYRef.current = null;
    setDragOffsetPx(0);

    // Dragged downward (> 32px): step down toward peek
    if (dy > 32) {
      if (snap === "full") onSnapChange("half");
      else if (snap === "half") onSnapChange("peek");
      return;
    }
    // Dragged upward (< -32px): step up toward full
    if (dy < -32) {
      if (snap === "peek") onSnapChange("half");
      else if (snap === "half") onSnapChange("full");
    }
  };

  const cycleSnap = () => {
    if (snap === "peek") onSnapChange("half");
    else if (snap === "half") onSnapChange("full");
    else onSnapChange("peek");
  };

  const isDragging = dragOffsetPx !== 0;

  return (
    <aside
      data-testid={testId}
      data-mobile-snap={snap}
      style={
        isDragging
          ? { transform: `translateY(${Math.max(0, dragOffsetPx * 0.45)}px)` }
          : undefined
      }
      className={cn(
        "fixed inset-x-0 bottom-0 z-[1100] flex flex-col rounded-t-2xl border-t border-foreground bg-background shadow-[0_-18px_38px_-16px_rgba(0,0,0,.32)]",
        !isDragging && "transition-[height,max-height] duration-200 ease-out",
        SNAP_HEIGHT_CLASS[snap],
        "md:static md:h-auto md:min-h-0 md:max-h-[calc(100dvh-56px)] md:rounded-none md:border-l md:border-t-0 md:shadow-none",
        desktopWidthClass,
        className,
      )}
    >
      {/* Mobile-only interactive grab bar & compact summary header */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className={cn(
          "shrink-0 select-none touch-none px-3.5 pt-2 md:hidden",
          snap === "peek"
            ? "pb-[max(0.65rem,env(safe-area-inset-bottom))]"
            : "border-b border-foreground/10 pb-2.5",
        )}
        data-testid="mobile-sheet-handle"
      >
        <button
          type="button"
          onClick={cycleSnap}
          aria-label={
            snap === "peek"
              ? "Expand panel"
              : snap === "half"
                ? "Expand panel to full height"
                : "Minimize panel to see live map"
          }
          className="mx-auto mb-2 flex w-16 items-center justify-center py-0.5"
        >
          <span className="h-1 w-10 rounded-full bg-foreground/25" />
        </button>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSnapChange(snap === "peek" ? "half" : "peek")}
            className="min-w-0 flex-1 text-left"
            aria-label={snap === "peek" ? "Show details" : "Minimize to view map"}
          >
            {mobileHeader}
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {snap !== "full" && (
              <button
                type="button"
                onClick={() => onSnapChange(snap === "peek" ? "half" : "full")}
                aria-label="Expand details"
                data-testid="button-sheet-expand"
                className="grid h-8 w-8 place-items-center rounded-full border border-foreground/20 bg-background text-foreground active:bg-foreground active:text-background"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
            )}
            {snap !== "peek" && (
              <button
                type="button"
                onClick={() => onSnapChange("peek")}
                aria-label="Minimize to see map"
                data-testid="button-sheet-minimize"
                className="grid h-8 w-8 place-items-center rounded-full border border-foreground/20 bg-background text-foreground active:bg-foreground active:text-background"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              data-testid="button-sheet-close-mobile"
              className="grid h-8 w-8 place-items-center rounded-full border border-foreground/20 bg-background text-foreground active:bg-foreground active:text-background"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable body — hidden on mobile when minimized to `peek`, always visible on desktop */}
      <div
        className={cn(
          "flex-1 overflow-y-auto overscroll-contain bg-background pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-0",
          snap === "peek" ? "hidden md:block" : "block",
        )}
      >
        {children}
      </div>

      {/* Desktop footer — hidden on mobile because the mobile sheet header already provides a dedicated Close (×) button, freeing 56px of space */}
      {footer && (
        <div className="hidden shrink-0 border-t border-foreground/15 bg-background px-5 py-3 md:block">
          {footer}
        </div>
      )}
    </aside>
  );
}
