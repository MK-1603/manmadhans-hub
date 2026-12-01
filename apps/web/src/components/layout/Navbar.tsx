"use client";

import React, { useState, useEffect } from "react";
import Button3D from "../ui/Button3D";
import { LogIn, LayoutDashboard } from "lucide-react";
import { usePathname } from "next/navigation";

export default function Navbar() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("session_token");
    setIsLoggedIn(!!token);

    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (pathname === "/login" || params.get("login") === "true") {
      window.dispatchEvent(new Event("openLogin"));
    }
  }, [pathname]);

  return (
    <nav
      className={`fixed top-0 left-0 right-0 z-[100] px-[5%] flex items-end justify-between transition-all duration-350 ${
        scrolled
          ? "bg-[var(--glass2)] backdrop-blur-[20px] border-b border-[var(--border)]"
          : "bg-transparent border-b border-transparent"
      }`}
      style={{
        paddingTop: "env(safe-area-inset-top)",
        minHeight: "calc(64px + env(safe-area-inset-top))",
      }}
    >
      <div className="flex items-center justify-between w-full h-[64px] md:h-[72px]">
        <a href="#" className="flex items-end gap-2 no-underline shrink-0 cursor-pointer">
          <div className="w-8 h-8 md:w-9 md:h-9 flex items-end justify-center shrink-0">
            <img
              src="/logo.png"
              alt="ManMadhan's Hub Logo"
              width={36}
              height={36}
              className="w-full h-full object-contain"
            />
          </div>
          <span className="font-sans font-bold text-[13px] md:text-[15px] leading-none text-[var(--text)] tracking-[1px] md:tracking-[1.5px] uppercase whitespace-nowrap pb-[2px] md:pb-[3px]">
            MANMADHAN&apos;S HUB
          </span>
        </a>

        <div className="flex items-center gap-2 md:gap-2.5 shrink-0">
          {isLoggedIn ? (
            <Button3D
              variant="primary"
              style={{ padding: "7px", minWidth: "36px" }}
              className="md:!px-5 md:!py-2 md:!text-[13px]"
              onClick={() => (window.location.href = "/dashboard")}
            >
              <LayoutDashboard size={16} className="md:w-3.5 md:h-3.5" />
              <span className="hidden md:inline ml-1.5 font-bold uppercase tracking-wider">Dashboard</span>
            </Button3D>
          ) : (
            <Button3D
              variant="primary"
              style={{ padding: "7px", minWidth: "36px" }}
              className="md:!px-5 md:!py-2 md:!text-[13px]"
              onClick={() => window.dispatchEvent(new Event("openLogin"))}
            >
              <LogIn size={16} className="md:w-3.5 md:h-3.5" />
              <span className="hidden md:inline ml-1.5 font-bold uppercase tracking-wider">Login</span>
            </Button3D>
          )}
        </div>
      </div>
    </nav>
  );
}
