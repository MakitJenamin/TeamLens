"use client";

import { MenuIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { LandingLogo } from "./shared";

export type LandingNavbarProps = {
  items: { id: string; label: string }[];
  labels: { nav: string; home: string; open: string; close: string; cta: string; account: string };
  /** Có cookie phiên: nút tài khoản dẫn về dashboard thay vì trang đăng nhập. */
  signedIn: boolean;
};

export function LandingNavbar({ items, labels, signedIn }: LandingNavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const accountHref = signedIn ? "/" : "/login";

  return (
    <header
      className={cn(
        "fixed z-50 text-white motion-safe:transition-all motion-safe:duration-300",
        scrolled
          ? "top-3 right-3 left-3 rounded-2xl border border-white/10 bg-[#0a0a0b]/90 py-3 shadow-2xl backdrop-blur-md md:right-4 md:left-4"
          : "top-0 right-0 left-0 py-5",
      )}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6">
        <a href="#home" className="flex items-center gap-2" aria-label={labels.home}>
          <LandingLogo />
          <span className="text-lg font-black tracking-tight">TeamLens</span>
        </a>

        <nav aria-label={labels.nav} className="hidden items-center gap-7 md:flex">
          {items.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="relative text-sm font-medium text-white/70 transition-colors after:absolute after:-bottom-1 after:left-0 after:h-0.5 after:w-0 after:rounded-full after:bg-indigo-400 after:transition-all hover:text-white hover:after:w-full"
            >
              {item.label}
            </a>
          ))}
          <Link
            href={accountHref}
            className="text-sm font-semibold text-white/90 underline-offset-4 hover:text-white hover:underline"
          >
            {labels.account}
          </Link>
          <a
            href="#start"
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-400"
          >
            {labels.cta}
          </a>
        </nav>

        <button
          type="button"
          className="md:hidden"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="landing-mobile-nav"
          aria-label={open ? labels.close : labels.open}
        >
          {open ? <XIcon className="size-6" /> : <MenuIcon className="size-6" />}
        </button>
      </div>

      {open && (
        <nav
          id="landing-mobile-nav"
          aria-label={labels.nav}
          className="absolute top-full right-3 left-3 mt-2 flex flex-col gap-1 rounded-2xl border border-white/10 bg-black/95 p-4 shadow-2xl md:hidden"
        >
          {items.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              onClick={() => setOpen(false)}
              className="rounded-lg px-2 py-2.5 text-white/80 hover:bg-white/5 hover:text-white"
            >
              {item.label}
            </a>
          ))}
          <Link
            href={accountHref}
            className="rounded-lg px-2 py-2.5 font-semibold text-white hover:bg-white/5"
          >
            {labels.account}
          </Link>
          <a
            href="#start"
            onClick={() => setOpen(false)}
            className="mt-2 rounded-lg bg-indigo-500 py-3 text-center font-semibold"
          >
            {labels.cta}
          </a>
        </nav>
      )}
    </header>
  );
}
