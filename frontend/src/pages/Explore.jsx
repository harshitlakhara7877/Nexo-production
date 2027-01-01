import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/context/AuthContext";
import { useFeed } from "@/hooks/useFeed";
import Reel from "@/components/reels/Reel";

// How many reels before the end to start loading the next ones.
const LOAD_AHEAD = 4;

export default function Explore() {
  const { user } = useAuth();
  const {
    posts,
    loading,
    error,
    reload,
    hasMore,
    loadingMore,
    moreError,
    loadMore,
  } = useFeed({ addNewTo: "end" });

  const scrollerRef = useRef(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(!document.hidden);

  // After a failure this waits for "Try again".
  useEffect(() => {
    if (loading || !hasMore || loadingMore || moreError) return;

    if (activeIndex >= posts.length - LOAD_AHEAD) loadMore();
  }, [
    activeIndex,
    posts.length,
    loading,
    hasMore,
    loadingMore,
    moreError,
    loadMore,
  ]);

  // One observer picks the active reel. A reel is as tall as the scroller, so
  // two of them can never both be 60% visible.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveIndex(Number(entry.target.dataset.reelIndex));
          }
        });
      },
      { root: scroller, threshold: 0.6 },
    );

    scroller
      .querySelectorAll("[data-reel-index]")
      .forEach((reel) => observer.observe(reel));

    return () => observer.disconnect();
  }, [posts.length, loading, error]);

  // Browsers keep playing video in background tabs, so pause it ourselves.
  useEffect(() => {
    const handleVisibility = () => setIsPageVisible(!document.hidden);

    document.addEventListener("visibilitychange", handleVisibility);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  if (loading && !posts.length) {
    return (
      <main className="flex h-[100dvh] items-center justify-center bg-white dark:bg-black">
        <p className="text-sm text-[#686A72] dark:text-neutral-400">Loading posts...</p>
      </main>
    );
  }

  if (error && !posts.length) {
    return (
      <main className="flex h-[100dvh] items-center justify-center bg-white dark:bg-black px-6">
        <div className="text-center">
          <p className="mb-4 text-sm text-red-600">{error}</p>
          <button
            type="button"
            onClick={reload}
            className="rounded-full bg-[#FF4D00] px-5 py-2 text-sm font-semibold text-white"
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  if (!posts.length && !hasMore) {
    return (
      <main className="flex h-[100dvh] items-center justify-center bg-white dark:bg-black px-6">
        <div className="text-center">
          <h2 className="mb-2 text-xl font-semibold text-[#1B1C20] dark:text-white">
            Nothing to explore yet
          </h2>
          <p className="text-sm text-[#686A72] dark:text-neutral-400">
            Posts will appear here when they are available in your feed.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main
      ref={scrollerRef}
      tabIndex={0}
      className="h-[100dvh] w-full snap-y snap-mandatory overflow-x-hidden overflow-y-auto overscroll-y-contain bg-white outline-none [scrollbar-width:none] dark:bg-black"
      aria-label="Explore feed"
    >
      {posts.map((post, index) => (
        <Reel
          key={post._id}
          post={post}
          user={user}
          index={index}
          isActive={index === activeIndex}
          shouldLoad={Math.abs(index - activeIndex) <= 1}
          isPageVisible={isPageVisible}
          isMuted={isMuted}
          onMutedChange={setIsMuted}
        />
      ))}

      {/* Only reached when scrolling is faster than loading */}
      {hasMore && (loadingMore || moreError) && (
        <section
          aria-live="polite"
          className="flex h-full w-full snap-start snap-always flex-col items-center justify-center px-6 text-center"
        >
          <p className="text-sm text-[#686A72] dark:text-neutral-400">
            {moreError ? "Couldn't load more reels." : "Loading more reels..."}
          </p>

          {moreError && (
            <button
              type="button"
              onClick={loadMore}
              className="mt-4 rounded-full bg-[#FF4D00] px-5 py-2 text-sm font-semibold text-white hover:bg-[#E64400]"
            >
              Try again
            </button>
          )}
        </section>
      )}
    </main>
  );
}
