/**
 * Long lists (thousands of customers or items) render in pages: the first
 * `page` rows at once, then the next page each time the bottom comes near.
 * The screen opens fast and scrolls smoothly; nothing is cut off. A new
 * list (search, filter, sort) starts again from the top.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export function useGrowingList<T>(items: T[], page = 60): { shown: T[]; more: boolean; sentinel: (el: HTMLElement | null) => void } {
  const [count, setCount] = useState(page);
  const observer = useRef<IntersectionObserver | null>(null);

  useEffect(() => setCount(page), [items, page]);

  const sentinel = useCallback(
    (el: HTMLElement | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!el) return;
      if (typeof IntersectionObserver === "undefined") {
        setCount(Number.MAX_SAFE_INTEGER);
        return;
      }
      observer.current = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) setCount((c) => c + page);
        },
        { rootMargin: "800px 0px" },
      );
      observer.current.observe(el);
    },
    [page],
  );

  useEffect(() => () => observer.current?.disconnect(), []);
  return { shown: items.length > count ? items.slice(0, count) : items, more: items.length > count, sentinel };
}
