"use client";

import Sidebar from "@/components/Sidebar";
import PageShell from "@/components/PageShell";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { useAppearance } from "@/context/AppearanceContext";
import { EXPERIMENTAL_SETTINGS_HREF, featureForPath, isPathEnabled } from "@/lib/features";
import { useFeatures } from "@/lib/workspacePrefs";
import { cn } from "@/lib/utils";

function FeatureOffNotice({ label }: { label: string }) {
  return (
    <div role="status" className="mx-auto mt-16 max-w-md rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/70 p-6 text-center">
      <h1 className="font-display text-lg font-bold text-[var(--paper)]">{label}</h1>
      <p className="mt-2 text-sm text-dim">This feature is turned off — enable it in Settings → Experimental.</p>
      <Link
        href={EXPERIMENTAL_SETTINGS_HREF}
        className="mt-4 inline-flex rounded-lg border border-[var(--chartreuse)]/40 px-4 py-2 text-xs font-bold text-[var(--chartreuse)] hover:bg-[var(--chartreuse)]/10"
      >
        Open Experimental settings
      </Link>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { appearance } = useAppearance();
  const pathname = usePathname();
  const features = useFeatures();
  const parked = isPathEnabled(features, pathname) ? undefined : featureForPath(pathname);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-full">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[120] focus:rounded-lg focus:bg-[var(--chartreuse)] focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-[var(--ink)] focus:shadow-lg"
        >
          Skip to main content
        </a>
        <Sidebar />
        <main
          id="main-content"
          tabIndex={-1}
          className={cn(
            "pb-24 outline-none transition-[padding] duration-200 lg:pb-6",
            appearance.sidebarCollapsed ? "lg:pl-[76px]" : "lg:pl-[236px]",
          )}
        >
          <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
            <PageShell>{parked ? <FeatureOffNotice label={parked.label} /> : children}</PageShell>
          </div>
        </main>
      </div>
    </MotionConfig>
  );
}
