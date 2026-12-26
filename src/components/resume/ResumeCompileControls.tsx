"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface Props {
  pdfState: "idle" | "compiling" | "ready" | "no-tex" | "error";
  onCompilePreview: () => void;
}

export default function ResumeCompileControls({ pdfState, onCompilePreview }: Props) {
  const busy = pdfState === "compiling";
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        data-testid="compile-preview"
        onClick={() => onCompilePreview()}
        loading={busy}
        disabled={pdfState === "no-tex"}
        className="w-full"
      >
        <Download className="h-3.5 w-3.5" /> {busy ? "Compiling…" : "Refresh preview"}
      </Button>
      {pdfState === "no-tex" && (
        <p data-testid="tex-unavailable" className="text-[11px] leading-relaxed text-[var(--amber)]">
          LaTeX needs a local TeX install. The preview shows an approximation.
        </p>
      )}
    </div>
  );
}
