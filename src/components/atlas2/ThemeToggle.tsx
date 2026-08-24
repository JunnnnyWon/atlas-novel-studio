"use client";

import { useEffect, useState } from "react";
import {
  applyStudioTheme,
  parseStudioTheme,
  STUDIO_THEME_KEY,
  type StudioTheme,
} from "@/lib/atlas2/studio-copy";

export function ThemeToggle({
  theme: controlledTheme,
  onThemeChange,
  className = "btn btn-sm theme-toggle",
}: {
  theme?: StudioTheme;
  onThemeChange?: (theme: StudioTheme) => void;
  className?: string;
}) {
  const [uncontrolled, setUncontrolled] = useState<StudioTheme>("light");
  const theme = controlledTheme ?? uncontrolled;

  useEffect(() => {
    if (controlledTheme !== undefined) {
      applyStudioTheme(controlledTheme);
      return;
    }
    const next = parseStudioTheme(window.localStorage.getItem(STUDIO_THEME_KEY));
    setUncontrolled(next);
    applyStudioTheme(next);
  }, [controlledTheme]);

  const toggle = () => {
    const next: StudioTheme = theme === "light" ? "dark" : "light";
    window.localStorage.setItem(STUDIO_THEME_KEY, next);
    applyStudioTheme(next);
    if (controlledTheme === undefined) setUncontrolled(next);
    onThemeChange?.(next);
  };

  return (
    <button type="button" className={className} aria-pressed={theme === "dark"} onClick={toggle}>
      {theme === "light" ? "어두운 화면" : "밝은 화면"}
    </button>
  );
}
