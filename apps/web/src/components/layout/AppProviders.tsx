"use client";

import React from "react";
import OfflineProvider from "@/components/OfflineProvider";
import { BootProvider } from "@/components/providers/BootProvider";

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <OfflineProvider>
      <BootProvider>
        {children}
      </BootProvider>
    </OfflineProvider>
  );
}
