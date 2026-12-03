"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectPrompt } from "@teamlens/schema";
import {
  promptKey,
  readLedger,
  readView,
  readingKey,
  writeJson,
  type ReadingFilters,
} from "./reading-state";

export function useReadingState(viewerId: string, projectId: string) {
  const key = readingKey(viewerId, projectId);
  const [initial] = useState(() => readView(key));
  const [filters, setFilters] = useState(initial.filters);
  const [openSessions, setOpenSessions] = useState(initial.openSessions);
  const [expandedPrompts, setExpandedPrompts] = useState(
    initial.expandedPrompts,
  );
  const [read, setRead] = useState(() => readLedger(key));
  const restore = useRef({
    pages: initial.pages,
    scrollY: initial.scrollY,
    pending: true,
  });
  const snapshot = useRef(initial);

  const save = useCallback(() => {
    if (!restore.current.pending) snapshot.current.scrollY = window.scrollY;
    try {
      writeJson(sessionStorage, key, snapshot.current);
    } catch {
      /* Lưu trữ bị chặn. */
    }
  }, [key]);
  useEffect(() => {
    snapshot.current = {
      ...snapshot.current,
      filters,
      openSessions,
      expandedPrompts,
    };
    const url = new URL(window.location.href);
    url.searchParams.set("days", String(filters.days));
    for (const [name, value] of Object.entries({
      member: filters.member,
      q: filters.q,
      unread: filters.unread ? "1" : "",
    })) {
      if (value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
    save();
  }, [filters, openSessions, expandedPrompts, save]);
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(save);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === `${key}:read` || event.key === null)
        setRead(readLedger(key));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
      window.removeEventListener("storage", onStorage);
    };
  }, [key, save]);
  const markRead = (prompts: ProjectPrompt[]) => {
    const next = { ...readLedger(key), ...read };
    for (const prompt of prompts) next[promptKey(prompt)] = Date.now();
    const bounded = Object.fromEntries(
      Object.entries(next)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20000),
    );
    setRead(bounded);
    try {
      writeJson(localStorage, `${key}:read`, bounded);
    } catch {
      /* Chỉ nhớ trong lần mở này. */
    }
    save();
  };
  const changeFilters = (patch: Partial<ReadingFilters>) => {
    restore.current = { pages: 1, scrollY: 0, pending: false };
    snapshot.current = { ...snapshot.current, pages: 1, scrollY: 0 };
    setFilters((previous) => ({ ...previous, ...patch }));
    setOpenSessions([]);
    setExpandedPrompts([]);
  };
  const restorePosition = useCallback(
    (state: {
      ready: boolean;
      pages: number;
      hasNextPage: boolean;
      fetching: boolean;
      loadingConversations: number;
      fetchNextPage: () => unknown;
    }) => {
      if (!state.ready) return;
      if (
        restore.current.pending &&
        state.pages < restore.current.pages &&
        state.hasNextPage
      ) {
        if (!state.fetching) state.fetchNextPage();
        return;
      }
      if (restore.current.pending) {
        // Chờ mạch trao đổi đã mở tải xong để chiều cao trang đủ cho vị trí cũ.
        if (state.loadingConversations > 0) return;
        const frame = requestAnimationFrame(() => {
          window.scrollTo({
            top: restore.current.scrollY,
            behavior: "instant",
          });
          restore.current.pending = false;
          snapshot.current.pages = state.pages;
          save();
        });
        return () => cancelAnimationFrame(frame);
      }
      snapshot.current.pages = state.pages;
      save();
    },
    [save],
  );
  return {
    filters,
    changeFilters,
    openSessions,
    setOpenSessions,
    expandedPrompts,
    setExpandedPrompts,
    read,
    markRead,
    restorePosition,
    save,
  };
}
