"use client";

import { useEffect, useRef, useState } from "react";

export function TaglineReveal() {
  const containerRef = useRef<HTMLDivElement>(null);
  const lines = [
    "Say what you can't eat.",
    "Genie checks before anything is ordered.",
  ];
  const words = lines.flatMap((line, lineIndex) =>
    line.split(" ").map((word, wordIndex) => ({
      word,
      lineIndex,
      isLastInLine: wordIndex === line.split(" ").length - 1,
    })),
  );

  const [activeCount, setActiveCount] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setActiveCount(words.length);
      return;
    }

    let rafId = 0;
    const update = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const progress = Math.min(
        1,
        Math.max(0, (vh * 0.78 - rect.top) / Math.max(1, rect.height * 0.9)),
      );
      setActiveCount(Math.round(progress * words.length));
    };

    const onScroll = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(rafId);
    };
  }, [words.length]);

  return (
    <section
      ref={containerRef}
      aria-label="Core promise"
      className="mx-auto max-w-[680px] px-4 py-24"
    >
      <p className="heading-2">
        {words.map((item, idx) => (
          <span key={idx}>
            <span
              className="transition-opacity duration-500 ease-genie"
              style={{
                opacity: idx < activeCount ? 1 : 0.28,
              }}
            >
              {item.word}
            </span>
            {item.isLastInLine ? <br /> : " "}
          </span>
        ))}
      </p>
    </section>
  );
}
