"use client";

import { useEffect, useState } from "react";
import {
  applyStudioTheme,
  parseStudioTheme,
  STUDIO_THEME_KEY,
  type StudioTheme,
} from "@/lib/atlas2/studio-copy";
import { Icon } from "./Icon";

/** The theme lives on <html data-theme>; layout.tsx writes it before paint. */
export function readDocumentTheme(): StudioTheme {
  if (typeof document === "undefined") return "light";
  return parseStudioTheme(document.documentElement.dataset.theme);
}

export function writeTheme(theme: StudioTheme) {
  window.localStorage.setItem(STUDIO_THEME_KEY, theme);
  applyStudioTheme(theme);
}

export function ThemeToggle({
  theme: controlledTheme,
  onThemeChange,
  className = "btn btn-sm btn-ghost theme-toggle",
  compact = false,
}: {
  theme?: StudioTheme;
  onThemeChange?: (theme: StudioTheme) => void;
  className?: string;
  compact?: boolean;
}) {
  const [uncontrolled, setUncontrolled] = useState<StudioTheme>("light");
  const theme = controlledTheme ?? uncontrolled;

  useEffect(() => {
    if (controlledTheme === undefined) setUncontrolled(readDocumentTheme());
  }, [controlledTheme]);

  const toggle = () => {
    const next: StudioTheme = theme === "light" ? "dark" : "light";
    writeTheme(next);
    if (controlledTheme === undefined) setUncontrolled(next);
    onThemeChange?.(next);
  };

  const label = theme === "light" ? "어두운 화면" : "밝은 화면";
  return (
    <button
      type="button"
      className={className}
      aria-pressed={theme === "dark"}
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
      onClick={toggle}
    >
      <Icon name={theme === "light" ? "moon" : "sun"} />
      {!compact && <span>{label}</span>}
    </button>
  );
}
