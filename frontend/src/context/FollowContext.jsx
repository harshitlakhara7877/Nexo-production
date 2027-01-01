import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { useAuth } from "./AuthContext";
import { useReconnect, useSocketEvent } from "@/hooks/useSocketEvent";
import { followOrUnfollow } from "@/services/userService";

const FollowContext = createContext();

const getId = (value) => String(value?._id ?? value?.id ?? value ?? "");

/*
 * Single source of truth for "does the current user follow X?".
 *
 * The answer is always derived from the authenticated user's `following`
 * list, so every Follow button in the app shows the same state and none of
 * them needs its own copy.
 */
export const FollowProvider = ({ children }) => {
  const { user, setUser, refreshUser } = useAuth();
  const currentUserId = getId(user);
  const following = user?.following;

  const followingIds = useMemo(
    () => new Set((following || []).map(getId)),
    [following],
  );

  // The ref blocks repeated clicks synchronously; the state drives the UI.
  const pendingRef = useRef(new Set());
  const [pendingIds, setPendingIds] = useState(() => new Set());

  const setFollowing = useCallback(
    (targetId, shouldFollow) => {
      setUser((previous) => {
        if (!previous) return previous;

        const list = previous.following || [];
        const alreadyFollowing = list.some((item) => getId(item) === targetId);

        if (alreadyFollowing === shouldFollow) return previous;

        return {
          ...previous,
          following: shouldFollow
            ? [...list, targetId]
            : list.filter((item) => getId(item) !== targetId),
        };
      });
    },
    [setUser],
  );

  const isFollowing = useCallback(
    (target) => followingIds.has(getId(target)),
    [followingIds],
  );

  const isFollowPending = useCallback(
    (target) => pendingIds.has(getId(target)),
    [pendingIds],
  );

  // Apply a relationship learned from the server outside of toggleFollow.
  const syncFollowing = useCallback(
    (target, shouldFollow) => {
      const targetId = getId(target);

      if (!targetId || pendingRef.current.has(targetId)) return;

      setFollowing(targetId, Boolean(shouldFollow));
    },
    [setFollowing],
  );

  // Someone followed or unfollowed the current user.
  const syncFollower = useCallback(
    (follower, isFollower) => {
      const followerId = getId(follower);

      setUser((previous) => {
        if (!previous) return previous;

        const list = previous.followers || [];
        const has = list.some((item) => getId(item) === followerId);

        if (has === isFollower) return previous;

        return {
          ...previous,
          followers: isFollower
            ? [...list, followerId]
            : list.filter((item) => getId(item) !== followerId),
        };
      });
    },
    [setUser],
  );

  // The lists are treated as sets, so a repeated event changes nothing.
  useSocketEvent("follow:updated", ({ followerId, followingId, isFollowing }) => {
    if (followerId === currentUserId) syncFollowing(followingId, isFollowing);
    if (followingId === currentUserId) syncFollower(followerId, isFollowing);
  });

  useReconnect(() => {
    if (currentUserId) refreshUser();
  });

  // Resolves to the confirmed state, or null if nothing was changed.
  const toggleFollow = useCallback(
    async (target) => {
      const targetId = getId(target);

      if (
        !targetId ||
        !currentUserId ||
        targetId === currentUserId ||
        pendingRef.current.has(targetId)
      ) {
        return null;
      }

      const wasFollowing = followingIds.has(targetId);

      pendingRef.current.add(targetId);
      setPendingIds(new Set(pendingRef.current));
      setFollowing(targetId, !wasFollowing);

      try {
        const response = await followOrUnfollow(targetId);

        if (
          !response?.success ||
          typeof response.isFollowing !== "boolean"
        ) {
          throw new Error(
            response?.message || "Failed to update follow status",
          );
        }

        // The server's answer wins over the optimistic guess.
        setFollowing(targetId, response.isFollowing);
        toast.success(response.message);

        return response.isFollowing;
      } catch (error) {
        setFollowing(targetId, wasFollowing);

        toast.error(
          error.response?.data?.message ||
            error.message ||
            "Failed to update follow status",
        );

        return null;
      } finally {
        pendingRef.current.delete(targetId);
        setPendingIds(new Set(pendingRef.current));
      }
    },
    [currentUserId, followingIds, setFollowing],
  );

  const value = useMemo(
    () => ({
      isFollowing,
      isFollowPending,
      toggleFollow,
      syncFollowing,
      syncFollower,
    }),
    [isFollowing, isFollowPending, toggleFollow, syncFollowing, syncFollower],
  );

  return (
    <FollowContext.Provider value={value}>{children}</FollowContext.Provider>
  );
};

export const useFollow = () => useContext(FollowContext);
