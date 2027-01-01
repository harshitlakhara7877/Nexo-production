import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { useAuth } from "./AuthContext";
import { useReconnect, useSocketEvent } from "@/hooks/useSocketEvent";
import {
  deletePost as deletePostRequest,
  dislikePost,
  likePost,
  syncPosts as fetchPostStates,
} from "@/services/postService";

const PostContext = createContext();

const MAX_SYNC = 200;

const getId = (value) => String(value?._id ?? value ?? "");

/*
 * Single source of truth for a post's likes and comment count.
 *
 * The same post can be on screen in several places at once. They all read
 * their numbers from here, so one update, whether from this person or live
 * from someone else, changes every one of them.
 */
export const PostProvider = ({ children }) => {
  const { user, setUser } = useAuth();
  const userId = getId(user);

  // postId -> { isLiked, likeCount, commentCount }
  const [states, setStates] = useState({});
  const [deletedIds, setDeletedIds] = useState(() => new Set());

  const statesRef = useRef(states);
  const pendingRef = useRef(new Set());
  const [pendingIds, setPendingIds] = useState(() => new Set());

  // "isLiked" belongs to one person, so nothing may survive a new login.
  useEffect(() => {
    statesRef.current = {};
    setStates({});
    setDeletedIds(new Set());
  }, [userId]);

  const mergeStates = useCallback((updates) => {
    const next = { ...statesRef.current };

    Object.entries(updates).forEach(([id, update]) => {
      next[id] = { ...next[id], ...update };
    });

    statesRef.current = next;
    setStates(next);
  }, []);

  const readPost = useCallback(
    (post) => ({
      isLiked: (post?.likes || []).some((like) => getId(like) === userId),
      likeCount: post?.likes?.length ?? 0,
      commentCount: post?.comments?.length ?? 0,
    }),
    [userId],
  );

  const getPostState = useCallback(
    (post) => ({ ...readPost(post), ...states[getId(post)] }),
    [readPost, states],
  );

  // Call with every list that arrives from the server: it is the newest truth.
  const syncPosts = useCallback(
    (posts) => {
      const updates = {};

      posts.forEach((post) => {
        const id = getId(post);
        if (id && !pendingRef.current.has(id)) updates[id] = readPost(post);
      });

      mergeStates(updates);
    },
    [mergeStates, readPost],
  );

  const setCommentCount = useCallback(
    (postId, commentCount) => {
      if (typeof commentCount === "number") {
        mergeStates({ [getId(postId)]: { commentCount } });
      }
    },
    [mergeStates],
  );

  // Resolves to the server's answer, or null if nothing was changed.
  const toggleLike = useCallback(
    async (post) => {
      const id = getId(post);

      if (!id || !userId || pendingRef.current.has(id)) return null;

      const before = { ...readPost(post), ...statesRef.current[id] };
      const isLiked = !before.isLiked;

      pendingRef.current.add(id);
      setPendingIds(new Set(pendingRef.current));
      mergeStates({
        [id]: {
          isLiked,
          likeCount: Math.max(0, before.likeCount + (isLiked ? 1 : -1)),
        },
      });

      try {
        const response = isLiked ? await likePost(id) : await dislikePost(id);

        if (!response?.success) {
          throw new Error(response?.message || "Failed to update like");
        }

        mergeStates({
          [id]: {
            isLiked: Boolean(response.isLiked),
            likeCount: response.likeCount,
          },
        });

        return response;
      } catch (error) {
        mergeStates({
          [id]: { isLiked: before.isLiked, likeCount: before.likeCount },
        });

        toast.error(
          error.response?.data?.message ||
            error.message ||
            "Failed to update like",
        );

        return null;
      } finally {
        pendingRef.current.delete(id);
        setPendingIds(new Set(pendingRef.current));
      }
    },
    [mergeStates, readPost, userId],
  );

  const markDeleted = useCallback(
    (ids) => {
      if (!ids.length) return;

      setDeletedIds((previous) => new Set([...previous, ...ids]));

      const isGone = (item) => ids.includes(getId(item));

      setUser((previous) => {
        if (
          !previous ||
          ![...(previous.posts || []), ...(previous.bookmarks || [])].some(
            isGone,
          )
        ) {
          return previous;
        }

        return {
          ...previous,
          posts: (previous.posts || []).filter((item) => !isGone(item)),
          bookmarks: (previous.bookmarks || []).filter((item) => !isGone(item)),
        };
      });
    },
    [setUser],
  );

  // Resolves to true once the post is really gone.
  const deletePost = useCallback(
    async (postId) => {
      const id = getId(postId);

      try {
        const response = await deletePostRequest(id);

        if (!response?.success) throw new Error(response?.message);

        markDeleted([id]);
        toast.success("Post deleted");

        return true;
      } catch (error) {
        toast.error(error.response?.data?.message || "Failed to delete post");

        return false;
      }
    },
    [markDeleted],
  );

  const isPostDeleted = useCallback(
    (post) => deletedIds.has(getId(post)),
    [deletedIds],
  );

  // ================= LIVE UPDATES =================

  useSocketEvent(
    "post:updated",
    ({ postId, likeCount, commentCount, actorId, isLiked }) => {
      const update = { commentCount };

      // Our own unfinished like is settled by its response, not by this.
      if (!pendingRef.current.has(postId)) {
        update.likeCount = likeCount;
        if (actorId === userId) update.isLiked = isLiked;
      }

      mergeStates({ [postId]: update });
    },
  );

  useSocketEvent("post:deleted", ({ postId }) => markDeleted([postId]));

  useSocketEvent("bookmark:updated", ({ postId, isBookmarked }) => {
    setUser((previous) => {
      if (!previous) return previous;

      const bookmarks = previous.bookmarks || [];
      const has = bookmarks.some((item) => getId(item) === postId);

      if (has === isBookmarked) return previous;

      return {
        ...previous,
        bookmarks: isBookmarked
          ? [...bookmarks, postId]
          : bookmarks.filter((item) => getId(item) !== postId),
      };
    });
  });

  useReconnect(async () => {
    const allIds = Object.keys(statesRef.current);

    try {
      // A long scroll can hold more posts than one request may ask for.
      for (let start = 0; start < allIds.length; start += MAX_SYNC) {
        const ids = allIds.slice(start, start + MAX_SYNC);
        const response = await fetchPostStates(ids);

        if (!response?.success) return;

        const updates = {};

        response.posts.forEach(({ _id, ...state }) => {
          if (!pendingRef.current.has(_id)) updates[_id] = state;
        });

        mergeStates(updates);

        const found = new Set(response.posts.map((post) => post._id));
        markDeleted(ids.filter((id) => !found.has(id)));
      }
    } catch (error) {
      console.error("Sync posts error:", error);
    }
  });

  const value = useMemo(
    () => ({
      getPostState,
      syncPosts,
      setCommentCount,
      toggleLike,
      isLikePending: (post) => pendingIds.has(getId(post)),
      deletePost,
      isPostDeleted,
    }),
    [
      getPostState,
      syncPosts,
      setCommentCount,
      toggleLike,
      pendingIds,
      deletePost,
      isPostDeleted,
    ],
  );

  return <PostContext.Provider value={value}>{children}</PostContext.Provider>;
};

export const usePosts = () => useContext(PostContext);
