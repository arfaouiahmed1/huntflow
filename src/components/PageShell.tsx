"use client";

import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { EASE_OUT } from "@/lib/motion";

export default function PageShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <motion.div
      key={pathname}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}
