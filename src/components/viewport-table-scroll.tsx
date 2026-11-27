'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type FooterBounds = { left: number; width: number; bottom: number; contentWidth: number };

export function ViewportTableScroll({ table, children }: { table: ReactNode; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const scrollbar = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState<FooterBounds | null>(null);

  useEffect(() => {
    const target = viewport.current;
    const inlineFooter = footer.current;
    if (!target || !inlineFooter) return;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const rect = target.getBoundingClientRect();
      const footerRect = inlineFooter.getBoundingClientRect();
      const visual = window.visualViewport;
      const bottom = visual ? visual.offsetTop + visual.height : window.innerHeight;
      const left = Math.max(0, rect.left);
      const width = Math.min(document.documentElement.clientWidth, rect.right) - left;
      const contentWidth = target.scrollWidth > target.clientWidth + 1 ? target.scrollWidth : 0;
      const gap = 4;
      const dockedHeight = footerRect.height + (contentWidth ? 16 : 0);
      const shouldDock = rect.top < bottom - gap - dockedHeight &&
        footerRect.bottom > bottom - gap && width > 0;
      const next = shouldDock ? { left, width, bottom: window.innerHeight - bottom + gap, contentWidth } : null;
      setBounds(previous => previous?.left === next?.left && previous?.width === next?.width &&
        previous?.bottom === next?.bottom && previous?.contentWidth === next?.contentWidth ? previous : next);
      if (scrollbar.current && Math.abs(scrollbar.current.scrollLeft - target.scrollLeft) > 1) {
        scrollbar.current.scrollLeft = target.scrollLeft;
      }
    };

    function scheduleMeasure() {
      if (!frame) frame = requestAnimationFrame(measure);
    }

    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(target);
    observer.observe(inlineFooter);
    if (target.firstElementChild) observer.observe(target.firstElementChild);
    window.addEventListener('scroll', scheduleMeasure, true);
    window.addEventListener('resize', scheduleMeasure);
    window.visualViewport?.addEventListener('resize', scheduleMeasure);
    window.visualViewport?.addEventListener('scroll', scheduleMeasure);
    scheduleMeasure();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', scheduleMeasure, true);
      window.removeEventListener('resize', scheduleMeasure);
      window.visualViewport?.removeEventListener('resize', scheduleMeasure);
      window.visualViewport?.removeEventListener('scroll', scheduleMeasure);
    };
  }, []);

  return (
    <>
      <div ref={viewport} className="orders-horizontal-scroll overflow-x-auto">
        {table}
      </div>
      <div ref={footer} className={bounds ? 'invisible' : undefined}>
        {children}
      </div>
      {bounds && createPortal(
        <div
          className="fixed z-30 rounded-lg bg-[var(--card)] shadow-lg ring-1 ring-[var(--border)]"
          style={{ left: bounds.left, width: bounds.width, bottom: bounds.bottom }}
        >
          {bounds.contentWidth > 0 && (
            <div
              ref={element => {
                scrollbar.current = element;
                if (element && viewport.current) element.scrollLeft = viewport.current.scrollLeft;
              }}
              role="region"
              aria-label="Cuộn ngang bảng đơn hàng"
              tabIndex={0}
              className="orders-horizontal-scroll h-4 overflow-x-scroll overflow-y-hidden rounded-t-lg focus-visible:outline-2 focus-visible:outline-indigo-400"
              onScroll={event => {
                if (viewport.current) viewport.current.scrollLeft = event.currentTarget.scrollLeft;
              }}
            >
              <div style={{ width: bounds.contentWidth, height: 1 }} />
            </div>
          )}
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
