import { useCallback, useState } from "react";
import { toast } from "sonner";

import { useAuth } from "@/context/AuthContext";
import { toggleBookmark } from "@/services/postService";

const getId = (value) => String(value?._id ?? value ?? "");

/*
 * Saved posts live in the authenticated user's `bookmarks` list (posts don't
 * store who saved them), so every bookmark button reads from there.
 */
export const useBookmark = (postId) => {
  const { user, setUser } = useAuth();
  const [loading, setLoading] = useState(false);
  const id = getId(postId);

  const isBookmarked = (user?.bookmarks || []).some(
    (item) => getId(item) === id,
  );

  const setBookmarked = useCallback(
    (saved) => {
      setUser((previous) => {
        if (!previous) return previous;

        const others = (previous.bookmarks || []).filter(
          (item) => getId(item) !== id,
        );

        return { ...previous, bookmarks: saved ? [...others, id] : others };
      });
    },
    [id, setUser],
  );

  // Resolves to the confirmed state, or null if nothing was changed.
  const toggle = async () => {
    if (!id || loading) return null;

    const wasBookmarked = isBookmarked;

    setLoading(true);
    setBookmarked(!wasBookmarked);

    try {
      const response = await toggleBookmark(id);

      if (!response?.success) {
        throw new Error(response?.message || "Failed to update bookmark");
      }

      const saved = Boolean(response.isBookmarked);

      setBookmarked(saved);
      toast.success(saved ? "Post saved" : "Removed from bookmarks");

      return saved;
    } catch (error) {
      setBookmarked(wasBookmarked);
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Failed to update bookmark",
      );

      return null;
    } finally {
      setLoading(false);
    }
  };

  return { isBookmarked, loading, toggle };
};
