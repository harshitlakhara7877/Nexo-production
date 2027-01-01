import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/context/AuthContext";
import { usePosts } from "@/context/PostContext";
import { useReconnect, useSocketEvent } from "@/hooks/useSocketEvent";
import { getFeed, getMoreFeed } from "@/services/postService";

const getMessage = (error, fallback) =>
  error.response?.data?.message || error.message || fallback;

/*
 * The feed behind Home and Explore: first posts, more on request, and new
 * posts as they are shared.
 *
 * `addNewTo` decides where live posts go. Home puts them at the "start".
 * Explore uses "end", so the reel being watched never moves.
 */
export const useFeed = ({ addNewTo }) => {
  const { user } = useAuth();
  const { syncPosts, isPostDeleted } = usePosts();

  const [loadedPosts, setLoadedPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");

  // Everything ever received, deleted posts included, so none is asked for
  // again. Kept in a ref because two scroll events can fire before a render.
  const seenRef = useRef(new Set());
  const loadingMoreRef = useRef(false);
  // Rises with every fresh start; answers from before it are ignored.
  const versionRef = useRef(0);

  const addPosts = useCallback((newPosts, position) => {
    const added = newPosts.filter((post) => !seenRef.current.has(post._id));

    if (!added.length) return;

    added.forEach((post) => seenRef.current.add(post._id));
    setLoadedPosts((previous) =>
      position === "start" ? [...added, ...previous] : [...previous, ...added],
    );
  }, []);

  const loadFeed = useCallback(async () => {
    const version = ++versionRef.current;

    setLoading(true);
    setError("");
    setMoreError("");

    try {
      const response = await getFeed();

      if (version !== versionRef.current) return;

      if (!response?.success) {
        throw new Error(response?.message || "Failed to load feed");
      }

      const posts = response.posts || [];

      seenRef.current = new Set(posts.map((post) => post._id));
      setLoadedPosts(posts);
      setHasMore(Boolean(response.pagination?.hasMore));
      syncPosts(posts);
    } catch (err) {
      if (version !== versionRef.current) return;

      console.error("Load feed error:", err);
      setError(getMessage(err, "Failed to load feed"));
    } finally {
      if (version === versionRef.current) setLoading(false);
    }
  }, [syncPosts]);

  useEffect(() => {
    loadFeed();

    return () => {
      versionRef.current += 1;
    };
  }, [loadFeed]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;

    const version = versionRef.current;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    setMoreError("");

    try {
      const response = await getMoreFeed([...seenRef.current]);

      if (version !== versionRef.current) return;

      if (!response?.success) {
        throw new Error(response?.message || "Failed to load more posts");
      }

      syncPosts(response.posts || []);
      addPosts(response.posts || [], "end");
      setHasMore(Boolean(response.hasMore));
    } catch (err) {
      if (version !== versionRef.current) return;

      console.error("Load more posts error:", err);
      setMoreError(getMessage(err, "Failed to load more posts"));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [addPosts, syncPosts]);

  // The feed is for other people's posts; your own are on your profile.
  useSocketEvent("post:created", ({ post }) => {
    if (String(post.author?._id) === String(user?._id)) return;

    addPosts([post], addNewTo);
  });

  // Posts shared while the connection was down. What is already on screen
  // stays where it is, so nobody loses their place.
  useReconnect(async () => {
    if (!seenRef.current.size) {
      loadFeed();
      return;
    }

    const version = versionRef.current;

    try {
      const response = await getMoreFeed([...seenRef.current]);

      if (version !== versionRef.current || !response?.success) return;

      const newest = Math.max(
        ...loadedPosts.map((post) => new Date(post.createdAt).getTime()),
      );

      // Older ones simply haven't been scrolled to yet.
      const missed = (response.posts || []).filter(
        (post) => new Date(post.createdAt).getTime() > newest,
      );

      syncPosts(missed);
      addPosts(missed, addNewTo);
      setHasMore(
        Boolean(response.hasMore) || missed.length < response.posts.length,
      );
    } catch (err) {
      console.error("Refresh feed error:", err);
    }
  });

  return {
    posts: loadedPosts.filter((post) => !isPostDeleted(post)),
    loading,
    error,
    reload: loadFeed,
    hasMore,
    loadingMore,
    moreError,
    loadMore,
  };
};
