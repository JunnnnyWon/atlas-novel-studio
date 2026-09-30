"use client";

import type { ReactNode } from "react";
import { ConfirmProvider } from "./Confirm";

export function Providers({ children }: { children: ReactNode }) {
  return <ConfirmProvider>{children}</ConfirmProvider>;
}
