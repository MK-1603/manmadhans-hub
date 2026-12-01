'use client';

import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Navbar from "@/components/layout/Navbar";
import Hero from "@/components/sections/home/Hero";
import LoginModal from '@/components/auth/LoginModal';
import NewtonLoader from '@/components/ui/NewtonLoader';

export default function HomeContent() {
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [showRefreshLoader, setShowRefreshLoader] = useState(true);

  useEffect(() => {
    const loaderTimer = window.setTimeout(() => {
      setShowRefreshLoader(false);
    }, 1100);

    const handleOpenLogin = () => setIsLoginOpen(true);
    window.addEventListener('openLogin', handleOpenLogin);

    // PWA Launch check & Session check
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone;
    const isSessionActive = sessionStorage.getItem("session_active") === "true";
    const isLocalSessionActive = localStorage.getItem("session_active_flag") === "true";
    const hasToken = !!localStorage.getItem("session_token");

    if (hasToken || isLocalSessionActive) {
      setShowRefreshLoader(false);
      window.location.replace('/dashboard');
      return;
    }

    let standaloneTimer: number | undefined;
    if (isStandalone && !isSessionActive && !isLocalSessionActive && !hasToken) {
      standaloneTimer = window.setTimeout(() => setIsLoginOpen(true), 2500);
    } else if (isStandalone && (isLocalSessionActive || hasToken) && !isSessionActive) {
      sessionStorage.setItem("session_active", "true");
    }

    return () => {
      window.clearTimeout(loaderTimer);
      window.removeEventListener('openLogin', handleOpenLogin);
      if (standaloneTimer) window.clearTimeout(standaloneTimer);
    };
  }, []);

  return (
    <div className="relative h-screen overflow-hidden flex flex-col bg-gradient-to-b from-slate-50 via-white to-slate-50 text-text-primary selection:bg-blue-500/15 selection:text-slate-900">
      <AnimatePresence>
        {showRefreshLoader && (
          <motion.div
            key="home-refresh-loader"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            className="fixed inset-0 z-[200] flex items-center justify-center bg-white/95 backdrop-blur-sm"
          >
            <NewtonLoader />
          </motion.div>
        )}
      </AnimatePresence>

      <Navbar />

      {/* Hero Section */}
      <main
        className="relative z-10 w-full flex-1 flex items-center"
        style={{ paddingTop: "calc(64px + env(safe-area-inset-top))" }}
      >
        <div className="w-full">
          <Hero />
        </div>
      </main>

      {/* Login Modal */}
      <LoginModal isOpen={isLoginOpen} onClose={() => setIsLoginOpen(false)} />
    </div>
  );
}
