import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { getUserByUsername } from "@/services/userService";
import { useAuth } from "@/context/AuthContext";
import { usePosts } from "@/context/PostContext";
import { useReconnect, useSocketEvent } from "@/hooks/useSocketEvent";
import socket from "@/services/socket";
import { useFollow } from "@/context/FollowContext";
import ProfileTabs from "@/components/profile/ProfileTabs";
import FollowersFollowingDialog from "@/components/profile/FollowersFollowingDialog";
import { getPostsByUsername,} from "@/services/postService";

export default function OtherProfile() {
  const { username } = useParams();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const currentUserId = currentUser?._id;
  const {
    isFollowing: isFollowingUser,
    isFollowPending,
    toggleFollow,
    syncFollowing,
  } = useFollow();

  const { syncPosts, isPostDeleted } = usePosts();

  const [user, setUser] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTab, setDialogTab] = useState("followers");
  // Changes to reload everything after a dropped connection.
  const [reloadKey, setReloadKey] = useState(0);
  const loadedUsernameRef = useRef(null);
  const [expandedBio, setExpandedBio] = useState(false);

  // Fetch the profile
  useEffect(() => {
  let cancelled = false;

  const fetchProfile = async () => {
    if (!username) {
      setLoading(false);
      return;
    }

    // Keep showing the profile while the same one reloads.
    const isReload = loadedUsernameRef.current === username;

    try {
      if (!isReload) {
        setLoading(true);
        setUser(null);
        setPosts([]);
      }

      const [profileResponse, postsResponse] = await Promise.all([
        getUserByUsername(username),
        getPostsByUsername(username),
      ]);

      // Support both Axios responses and response.data values.
      const profileData = profileResponse?.data ?? profileResponse;
      const postsData = postsResponse?.data ?? postsResponse;

      if (!profileData?.success || !profileData?.user) {
        throw new Error(
          profileData?.message || "Failed to load profile"
        );
      }

      if (!postsData?.success || !Array.isArray(postsData.posts)) {
        throw new Error(
          postsData?.message || "Failed to load posts"
        );
      }

      if (cancelled) return;

      // Read from the normalized response data.
      const profile = profileData.user;
      const posts = postsData.posts;

      setUser(profile);
      setPosts(posts);
      syncPosts(posts);
      loadedUsernameRef.current = username;

      // This response is fresher than the session's cached following list.
      syncFollowing(
        profile,
        (profile.followers || []).some(
          (follower) =>
            String(follower?._id ?? follower) === String(currentUserId)
        )
      );
    } catch (error) {
      if (cancelled) return;

      console.error("Fetch profile error:", error);

      if (isReload) return;

      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Failed to load profile"
      );
    } finally {
      if (!cancelled) {
        setLoading(false);
      }
    }
  };

  fetchProfile();

  return () => {
    cancelled = true;
  };
}, [username, currentUserId, syncFollowing, syncPosts, reloadKey]);

  const profileId = user?._id;

  // Ask for follow updates about this person, even between other people.
  useEffect(() => {
    if (!profileId) return;

    const watch = () => socket.emit("profile:watch", profileId);

    if (socket.connected) watch();
    // The server forgets this whenever the connection drops.
    socket.on("connect", watch);

    return () => {
      socket.off("connect", watch);
      if (socket.connected) socket.emit("profile:unwatch", profileId);
    };
  }, [profileId]);

  useSocketEvent("follow:updated", ({ followerId, followingId, isFollowing }) => {
    const update = (list = [], id) => {
      const others = list.filter((item) => String(item?._id ?? item) !== id);
      return isFollowing ? [...others, id] : others;
    };

    setUser((previous) => {
      if (previous?._id === followingId) {
        return { ...previous, followers: update(previous.followers, followerId) };
      }

      if (previous?._id === followerId) {
        return { ...previous, following: update(previous.following, followingId) };
      }

      return previous;
    });
  });

  useSocketEvent("post:created", ({ post }) => {
    if (post.author?._id !== profileId) return;

    setPosts((previous) =>
      previous.some((item) => item._id === post._id)
        ? previous
        : [post, ...previous],
    );
  });

  useReconnect(() => setReloadKey((key) => key + 1));

  // Everyone else's follows plus our own, so the count always matches the
  // button, wherever on the page the follow happened.
  const isFollowing = isFollowingUser(user);
  const followingLoading = isFollowPending(user);
  const followerCount =
    (user?.followers || []).filter(
      (follower) =>
        String(follower?._id ?? follower) !== String(currentUser?._id)
    ).length + (isFollowing ? 1 : 0);
  const followingCount = user?.following?.length || 0;

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F6F3] dark:bg-black">
        <Loader2 size={30} className="animate-spin text-[#FF4D00]" />
      </main>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F6F3] dark:bg-black">
        <div className="text-center">
          <p className="text-lg font-semibold text-[#1B1C20] dark:text-white">
            Profile not found
          </p>
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="mt-4 rounded-full bg-[#FF4D00] px-5 py-2 text-sm font-medium text-white hover:bg-[#E64400]"
          >
            Go back
          </button>
        </div>
      </main>
    );
  }

  const profileImage = user.profilePicture?.url;
  const isOwnProfile = String(user._id) === String(currentUser?._id);

  return (
    <main className="min-h-screen bg-[#F7F6F3] dark:bg-black px-4 py-6">
      <div className="mx-auto w-full max-w-4xl">
        {/* Back */}
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="mb-6 flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-[#686A72] dark:text-neutral-400 transition hover:bg-white dark:hover:bg-[#1C1C1E] hover:text-[#1B1C20] dark:hover:text-white"
        >
          <ArrowLeft size={18} />
          Back
        </button>

        {/* Profile Header */}
        <section className="rounded-2xl border border-[#E4E1DB] dark:border-[#262626] bg-white dark:bg-[#121212] p-6">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
            {/* Avatar */}
            <div className="shrink-0">
              {profileImage ? (
                <img
                  src={profileImage}
                  alt={user.username || "User"}
                  className="h-28 w-28 rounded-full object-cover ring-4 ring-[#FFF0E9] dark:ring-[#2A180E]"
                />
              ) : (
                <div className="flex h-28 w-28 items-center justify-center rounded-full bg-[#FFF0E9] dark:bg-[#2A180E] text-3xl font-semibold text-[#FF4D00]">
                  {user.username?.charAt(0)?.toUpperCase() || "U"}
                </div>
              )}
            </div>

            {/* Profile Info */}
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-bold text-[#1B1C20] dark:text-white">
                  {user.name || user.username}
                </h1>

                {!isOwnProfile && (
                  <button
                    type="button"
                    disabled={followingLoading}
                    onClick={() => toggleFollow(user)}
                    className={`inline-flex min-w-20 items-center justify-center gap-2 rounded-full px-3 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                      isFollowing
                        ? "border border-[#E4E1DB] dark:border-[#333333] bg-white dark:bg-[#1C1C1E] text-[#1B1C20] dark:text-white hover:bg-[#F7F6F3] dark:hover:bg-[#262626]"
                        : "bg-[#FF4D00] text-white hover:bg-[#E64400]"
                    }`}
                  >
                    {followingLoading && (
                      <Loader2 size={15} className="animate-spin" />
                    )}
                    {isFollowing ? "Following" : "Follow"}
                  </button>
                )}
              </div>

              <p className="mb-3 text-sm text-[#686A72] dark:text-neutral-400">@{user.username}</p>

              {user.bio && (
                <div className="max-w-xl">
                  <p className="whitespace-pre-wrap text-sm leading-6 text-[#1B1C20] dark:text-neutral-200">
                    {user.bio.length > 20 && !expandedBio
                      ? `${user.bio.slice(0, 20)}...`
                      : user.bio}
                  </p>
                  {user.bio.length > 20 && (
                    <button
                      type="button"
                      onClick={() => setExpandedBio((prev) => !prev)}
                      className="mt-0.5 text-xs font-semibold text-[#FF4D00] hover:underline cursor-pointer"
                    >
                      {expandedBio ? "less" : "read more"}
                    </button>
                  )}
                </div>
              )}

              {/* Stats */}
              <div className="mt-5 flex flex-wrap items-center gap-6">
                <div>
                  <p className="text-lg font-bold text-[#1B1C20] dark:text-white">
                    {posts.filter((post) => !isPostDeleted(post)).length}
                  </p>
                  <p className="text-xs text-[#686A72] dark:text-neutral-400">Posts</p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setDialogTab("followers");
                    setDialogOpen(true);
                  }}
                  className="cursor-pointer text-left transition hover:opacity-75 focus:outline-none"
                >
                  <p className="text-lg font-bold text-[#1B1C20] dark:text-white">
                    {followerCount}
                  </p>
                  <p className="text-xs text-[#686A72] dark:text-neutral-400">Followers</p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDialogTab("following");
                    setDialogOpen(true);
                  }}
                  className="cursor-pointer text-left transition hover:opacity-75 focus:outline-none"
                >
                  <p className="text-lg font-bold text-[#1B1C20] dark:text-white">
                    {followingCount}
                  </p>
                  <p className="text-xs text-[#686A72] dark:text-neutral-400">Following</p>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Posts */}
        <ProfileTabs
          posts={posts}
          showLikedTab={false}
          showCreateButton={false}
        />

        {/* Followers / Following Dialog */}
        <FollowersFollowingDialog
          isOpen={dialogOpen}
          onClose={() => setDialogOpen(false)}
          userId={user?._id}
          initialTab={dialogTab}
          isOwnProfile={false}
        />
      </div>
    </main>
  );
}
