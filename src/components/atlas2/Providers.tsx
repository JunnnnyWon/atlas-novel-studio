"use client";

import type { ReactNode } from "react";
import { AnalyticsRoot } from "./AnalyticsRoot";
import { ConfirmProvider } from "./Confirm";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConfirmProvider>
      {children}
      <AnalyticsRoot />
    </ConfirmProvider>
  );
}
