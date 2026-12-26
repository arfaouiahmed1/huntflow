"use client";

import { useEffect, useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useApp } from "@/context/AppContext";
import JobDetailView from "@/components/JobDetailView";

export default function JobDetailDrawer({
  jobId,
  onClose,
}: {
  jobId: string | null;
  onClose: () => void;
}) {
  const { applications } = useApp();

  const job = useMemo(
    () => (jobId ? applications.find((a) => a.id === jobId) || null : null),
    [applications, jobId]
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (jobId) window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [jobId, onClose]);

  return (
    <AnimatePresence>
      {job && (
        <>
          <motion.div
            key="job-drawer-backdrop"
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            key="job-drawer-panel"
            role="dialog"
            aria-modal="true"
            aria-label={`Details for ${job.title} at ${job.company}`}
            data-testid="job-drawer"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 260, damping: 30 }}
            className="fixed inset-y-0 right-0 z-[60] flex w-full max-w-[560px] flex-col border-l border-[var(--line)] bg-[var(--ink-soft)] shadow-2xl overflow-hidden"
          >
            <JobDetailView
              job={job}
              mode="drawer"
              onClose={onClose}
              onDelete={onClose}
            />
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
