"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard,
  KanbanSquare,
  Bot,
  Settings,
  Crosshair,
  WifiOff,
  Activity,
  Users,
  CalendarClock,
  MessagesSquare,
  Archive,
  Radar,
  FileSignature,
  PanelLeftClose,
  PanelLeftOpen,
  BookOpen,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/context/AppearanceContext";
import { useApp } from "@/context/AppContext";
import { selectDueItems } from "@/lib/dueItems";
import { isPathEnabled } from "@/lib/features";
import { useFeatures } from "@/lib/workspacePrefs";
import NotificationCenter from "./NotificationCenter";

const nav = [
  { href: "/", label: "Command Deck", short: "Home", icon: LayoutDashboard },
  { href: "/tracker", label: "Applications", short: "Tracker", icon: KanbanSquare },
  { href: "/resume", label: "Resume & CV Studio", short: "Studio", icon: FileSignature },
  { href: "/jobs", label: "Job Finder", short: "Jobs", icon: Radar },
  { href: "/agent", label: "Auto-Apply Agent", short: "Agent", icon: Bot },
  { href: "/automation", label: "Automation", short: "Auto", icon: Activity },
  { href: "/assistant", label: "Assistant", short: "Assistant", icon: MessagesSquare },
  { href: "/vault", label: "Profile & Evidence", short: "Vault", icon: Archive },
  { href: "/network", label: "People", short: "People", icon: Users },
  { href: "/interviews", label: "Interviews", short: "Interviews", icon: CalendarClock },
  { href: "/settings", label: "Settings", short: "Settings", icon: Settings },
];

const MOBILE_PRIMARY_HREFS = new Set(["/", "/jobs", "/tracker", "/resume"]);
const settingsSubNav = [{ href: "/guide", label: "Help", icon: BookOpen }];

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return isDesktop;
}

function AgentStatus({ collapsed = false }: { collapsed?: boolean }) {
  const [online, setOnline] = useState<boolean | null>(null);
  const router = useRouter();
  const features = useFeatures();

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetch("/api/agent/health", { cache: "no-store" })
        .then((r) => !cancelled && setOnline(r.ok))
        .catch(() => !cancelled && setOnline(false));
    };
    const onVisibility = () => {
      if (!document.hidden) check();
    };
    check();
    const t = setInterval(check, 15_000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!isPathEnabled(features, "/assistant")) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        router.push("/assistant");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [router, features]);

  const state = online === null ? "checking" : online ? "online" : "offline";

  return (
    <div className={cn("m-3 rounded-xl border border-line bg-white/[0.02]", collapsed ? "p-2.5" : "p-4")}>
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            state === "online" && "animate-pulse-dot bg-chartreuse",
            state === "offline" && "bg-coral",
            state === "checking" && "bg-dim"
          )}
        />
        <p className={cn("text-[11px] font-semibold uppercase tracking-[0.18em] text-dim", collapsed && "sr-only")}>
          {state === "online" ? "Agent Online" : state === "offline" ? "Agent Offline" : "Checking Agent…"}
        </p>
      </div>
      <p className={cn("mt-2 flex items-center gap-1.5 text-xs leading-relaxed text-dim", collapsed && "sr-only")}>
        {state === "online" ? (
          <>
            <Activity className="h-3 w-3 text-chartreuse" /> Scrapling connected — actions stay supervised.
          </>
        ) : state === "offline" ? (
          <>
            <WifiOff className="h-3 w-3 text-coral" /> Crawler sidecar is off. Start it with npm run dev.
          </>
        ) : (
          "Pinging the Scrapling engine…"
        )}
      </p>
    </div>
  );
}

export default function Sidebar() {
  const pathname = usePathname();
  const features = useFeatures();
  const isDesktop = useIsDesktop();
  const [moreOpen, setMoreOpen] = useState(false);
  const visibleNav = nav.filter(({ href }) => isPathEnabled(features, href));
  const mobilePrimary = visibleNav.filter(({ href }) => MOBILE_PRIMARY_HREFS.has(href));
  const { appearance, toggleSidebar } = useAppearance();
  const { applications, reminders, interviews } = useApp();
  const dueCount = useMemo(
    () => selectDueItems(applications, reminders, undefined, interviews).length,
    [applications, reminders, interviews]
  );
  const sidebarCollapsed = appearance.sidebarCollapsed;

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-line bg-ink-soft/80 backdrop-blur-xl transition-[width] duration-200 lg:flex",
          sidebarCollapsed ? "w-[76px]" : "w-[236px]",
        )}
      >
        <div
          className={cn(
            "flex",
            sidebarCollapsed
              ? "flex-col items-center gap-3 px-3 pb-5 pt-5"
              : "items-center justify-between px-5 pb-8 pt-7",
          )}
        >
          <div className="flex items-center gap-3">
            <div className="relative grid h-10 w-10 place-items-center rounded-xl border border-[var(--chartreuse)]/40 bg-chartreuse/10">
              <Crosshair className="h-5 w-5 text-chartreuse" />
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-pulse-dot rounded-full bg-chartreuse" />
            </div>
            <div className={sidebarCollapsed ? "sr-only" : undefined}>
              <p className="font-display text-sm font-semibold tracking-wide">
                HUNT<span className="laser-text">FLOW</span>
              </p>
              <p className="text-[10px] uppercase tracking-[0.22em] text-dim">
                Job Search OS
              </p>
            </div>
          </div>
          <div className={cn("flex items-center gap-1", sidebarCollapsed && "flex-col gap-2")}>
            {isDesktop && <NotificationCenter />}
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
              aria-label={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-[var(--line)] text-dim transition-colors hover:border-[var(--chartreuse)]/40 hover:text-[var(--paper)]"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <nav aria-label="Primary navigation" className="flex flex-1 flex-col gap-1.5 px-3 overflow-y-auto">
          {visibleNav.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            const badge = href === "/tracker" && dueCount > 0 ? dueCount : 0;
            const linkLabel = badge > 0 ? `${label} (${badge} due)` : label;
            return (
              <Link key={href} href={href} aria-label={linkLabel} title={linkLabel}>
                <motion.div
                  whileHover={sidebarCollapsed ? undefined : { x: 3 }}
                  transition={{ type: "spring", stiffness: 400, damping: 26 }}
                  className={cn(
                    "group relative flex items-center rounded-xl py-2.5 text-sm font-medium transition-colors",
                    sidebarCollapsed ? "justify-center px-0" : "gap-3 px-3.5",
                    active
                      ? "bg-chartreuse/10 text-chartreuse"
                      : "text-dim hover:bg-white/[0.04] hover:text-paper"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active"
                      className="absolute inset-0 rounded-xl bg-chartreuse/10"
                      transition={{ type: "spring", stiffness: 350, damping: 30 }}
                    />
                  )}
                  <Icon className={cn("h-4 w-4 shrink-0 transition-colors", active ? "text-chartreuse" : "text-dim group-hover:text-paper")} />
                  <span className={sidebarCollapsed ? "sr-only" : "truncate"}>{label}</span>
                  {badge > 0 && (
                    <span
                      data-testid="sidebar-due-badge"
                      className={cn(
                        "font-mono font-bold leading-none",
                        sidebarCollapsed
                          ? "absolute right-1.5 top-1 rounded-full bg-[var(--amber)] px-1 py-0.5 text-[9px] text-ink"
                          : "relative ml-auto rounded-full border border-[var(--amber)]/35 bg-[var(--amber)]/15 px-1.5 py-0.5 text-[10px] text-[var(--amber)]"
                      )}
                    >
                      {sidebarCollapsed ? (badge > 9 ? "9+" : badge) : badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </motion.div>
              </Link>
            );
          })}
          <div
            className={cn(sidebarCollapsed ? "mt-1 flex flex-col gap-1.5" : "relative ml-5 border-l border-line/70 pl-2")}
            aria-label="Settings help"
          >
            {!sidebarCollapsed && (
              <span className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-dim">
                Learn
              </span>
            )}
            {settingsSubNav.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link key={href} href={href} aria-label={label} title={sidebarCollapsed ? `Settings — ${label}` : label}>
                  <span
                    className={cn(
                      "group relative flex items-center rounded-lg py-2 text-xs font-medium transition-colors",
                      sidebarCollapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
                      active ? "bg-chartreuse/10 text-chartreuse" : "text-dim hover:bg-white/[0.04] hover:text-paper"
                    )}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-chartreuse" : "text-dim group-hover:text-paper")} aria-hidden="true" />
                    <span className={sidebarCollapsed ? "sr-only" : "truncate"}>{label}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>

        <div className="mt-auto border-t border-line/60">
          <AgentStatus collapsed={sidebarCollapsed} />
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-40 border-b border-line bg-[var(--ink-soft)]/90 backdrop-blur-xl lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="relative grid h-8 w-8 place-items-center rounded-lg border border-[var(--chartreuse)]/40 bg-chartreuse/10">
              <Crosshair className="h-4 w-4 text-chartreuse" />
            </div>
            <p className="font-display text-sm font-semibold tracking-wide">
              HUNT<span className="laser-text">FLOW</span>
            </p>
          </Link>
          <div className="flex items-center gap-2">
            {!isDesktop && <NotificationCenter />}
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-label={moreOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={moreOpen}
              className="grid h-10 w-10 cursor-pointer place-items-center rounded-lg border border-[var(--line)] text-dim transition-colors hover:text-[var(--paper)]"
            >
              {moreOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile labeled bottom navigation bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-line bg-[var(--ink-soft)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
      >
        {mobilePrimary.map(({ href, short, label, icon: Icon }) => {
          const active = pathname === href;
          const badge = href === "/tracker" && dueCount > 0 ? dueCount : 0;
          return (
            <Link
              key={href}
              href={href}
              aria-label={badge > 0 ? `${label} (${badge} due)` : label}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                active ? "text-[var(--chartreuse)]" : "text-dim hover:text-[var(--paper)]"
              )}
            >
              <span className="relative">
                <Icon className="h-4 w-4" />
                {badge > 0 && (
                  <span className="absolute -right-2 -top-1.5 rounded-full bg-[var(--amber)] px-1 font-mono text-[9px] font-bold leading-tight text-ink">
                    {badge > 9 ? "9+" : badge}
                  </span>
                )}
              </span>
              <span>{short}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
          className={cn(
            "flex min-h-[52px] flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
            moreOpen ? "text-[var(--chartreuse)]" : "text-dim hover:text-[var(--paper)]"
          )}
        >
          <Menu className="h-4 w-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile "More" sheet */}
      <AnimatePresence>
        {moreOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="All navigation destinations"
            className="fixed inset-0 z-50 lg:hidden"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMoreOpen(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", stiffness: 320, damping: 32 }}
              className="absolute inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto rounded-t-3xl border-t border-line bg-[var(--ink-card)] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="mb-3 flex items-center justify-between px-2">
                <span className="text-xs font-bold uppercase tracking-wider text-dim">All Pages</span>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setMoreOpen(false)}
                  className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-dim hover:bg-white/[0.05] hover:text-[var(--paper)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[...visibleNav, ...settingsSubNav].map(({ href, label, icon: Icon }) => {
                  const active = pathname === href;
                  return (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        "flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors",
                        active
                          ? "border-[var(--chartreuse)]/40 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"
                          : "border-line bg-white/[0.02] text-[var(--paper)] hover:bg-white/[0.05]"
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{label}</span>
                    </Link>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
