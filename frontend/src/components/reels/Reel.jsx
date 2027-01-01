import { memo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Heart,
  MessageCircle,
  Repeat2,
  Send,
  Bookmark,
  MoreHorizontal,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";

import { useFollow } from "@/context/FollowContext";
import { usePosts } from "@/context/PostContext";
import { useBookmark } from "@/hooks/useBookmark";
import { reportUser } from "@/services/messageService";

import CommentDialog from "@/components/post/CommentDialog";
import SharePostDialog from "@/components/post/SharePostDialog";
import ReportDialog from "@/components/message/ReportDialog";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import ReelVideo from "./ReelVideo";

const getId = (value) => {
  if (!value) return "";
  return String(
    typeof value === "object" ? value._id || value.id || "" : value
  );
};

/* One post, filling exactly one viewport of the Explore scroller */
function Reel({
  post,
  user,
  index,
  isActive,
  shouldLoad,
  isPageVisible,
  isMuted,
  onMutedChange,
}) {
  const navigate = useNavigate();
  const [openComment, setOpenComment] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const author = post?.author;
  const postId = getId(post?._id);
  const authorId = getId(author?._id);
  const currentUserId = getId(user?._id);

  const isOwnPost = Boolean(
    currentUserId && authorId && currentUserId === authorId
  );

  const { getPostState, toggleLike, isLikePending, deletePost } = usePosts();
  const { isLiked, likeCount, commentCount } = getPostState(post);
  const likeLoading = isLikePending(post);

  const { isFollowing: isFollowingUser, isFollowPending, toggleFollow } =
    useFollow();
  const isFollowing = isFollowingUser(authorId);
  const followLoading = isFollowPending(authorId);

  const {
    isBookmarked,
    loading: bookmarkLoading,
    toggle: handleBookmark,
  } = useBookmark(postId);

  const profileImage = author?.profilePicture?.url;

  const isVideo = Boolean(
    post?.mediaType === "video" ||
      post?.image?.url?.match(/\.(mp4|mov|webm|m4v)($|\?)/i)
  );
  const [expandedCaption, setExpandedCaption] = useState(false);

  const handleProfileClick = () => {
    if (author?.username) {
      navigate(`/profile/${author.username}`);
    }
  };

  // FOLLOW / UNFOLLOW (state is shared through FollowContext)
  const handleFollow = () => {
    if (!isOwnPost) toggleFollow(authorId);
  };

  // COPY LINK
  const handleCopyLink = () => {
    const url = `${window.location.origin}/post/${postId}`;
    navigator.clipboard.writeText(url);
    toast.success("Link copied to clipboard");
    setMoreOpen(false);
  };

  // DELETE POST (if own post)
  const handleDeletePost = () => {
    setMoreOpen(false);
    deletePost(postId);
  };

  return (
    <>
      <section
        data-reel-index={index}
        className="flex h-full w-full snap-start snap-always items-center justify-center overflow-hidden sm:py-4"
        aria-label={`Post by @${author?.username || "user"}`}
      >
        {/*
          Phones: fills the screen. Tablets: a centered 9:16 reel. Both have
          the controls on top of it.
          Laptops (lg) and up: author on its left, actions on its right. The
          reel's height is also limited by the page width, so 15rem always
          stays free on each side.
        */}
        <div className="relative h-full w-full min-w-0 sm:aspect-[9/16] sm:w-auto sm:max-w-full lg:h-[min(100%,calc((100vw_-_78px_-_30rem)*16/9))]">
          <article className="absolute inset-0 overflow-hidden bg-black sm:rounded-xl">
            {isVideo ? (
              <ReelVideo
                src={post.image?.url}
                isActive={isActive}
                shouldPlay={isActive && isPageVisible && !openComment}
                shouldLoad={shouldLoad}
                isMuted={isMuted}
                onMutedChange={onMutedChange}
              />
            ) : (
              <button
                type="button"
                onClick={() => navigate(`/post/${postId}`)}
                className="block h-full w-full cursor-pointer"
                aria-label={`Open post by @${author?.username || "user"}`}
              >
                {post?.image?.url ? (
                  <img
                    src={post.image.url}
                    alt={post.caption || `Post by @${author?.username || "user"}`}
                    loading={shouldLoad ? "eager" : "lazy"}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-sm text-neutral-400">
                    Image unavailable
                  </span>
                )}
              </button>
            )}
          </article>

          {/* Author details. Over the reel, taps pass through to it. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 to-transparent pt-16 pr-16 pb-5 pl-4 text-white sm:rounded-b-xl lg:inset-x-auto lg:right-full lg:mr-6 lg:w-max lg:max-w-50 lg:rounded-none lg:bg-none lg:p-0 lg:text-[#1B1C20] xl:max-w-64 lg:dark:text-white">
            <div className="flex items-center gap-3 lg:flex-col lg:items-start">
              <button
                type="button"
                onClick={handleProfileClick}
                className="pointer-events-auto flex max-w-full min-w-0 items-center gap-3 text-left"
              >
                {profileImage ? (
                  <img
                    src={profileImage}
                    alt={author?.username || "User"}
                    className="size-9 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/20 lg:bg-[#FFF0E8] lg:text-[#FF4D00]">
                    <UserRound size={18} />
                  </span>
                )}

                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">
                    @{author?.username || "user"}
                  </span>
                  {author?.name && (
                    <span className="block truncate text-xs text-white/75 lg:text-[#686A72] lg:dark:text-neutral-400">
                      {author.name}
                    </span>
                  )}
                </span>
              </button>

              {!isOwnPost && (
                <button
                  type="button"
                  onClick={handleFollow}
                  disabled={followLoading}
                  aria-pressed={isFollowing}
                  className={`pointer-events-auto shrink-0 rounded-full border px-4 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                    isFollowing
                      ? "border-white/60 hover:bg-white/15 lg:border-[#E4E1DB] lg:hover:bg-[#F7F6F3] lg:dark:border-[#333333] lg:dark:hover:bg-[#262626]"
                      : "border-[#FF4D00] bg-[#FF4D00] text-white hover:bg-[#e94600]"
                  }`}
                >
                  {isFollowing ? "Following" : "Follow"}
                </button>
              )}
            </div>

            {post.caption && (
              <div className="mt-3">
                <p
                  className={`text-sm leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] ${
                    expandedCaption
                      ? "pointer-events-auto max-h-40 overflow-y-auto"
                      : ""
                  }`}
                >
                  {post.caption.length > 20 && !expandedCaption
                    ? `${post.caption.slice(0, 20)}...`
                    : post.caption}
                </p>
                {post.caption.length > 20 && (
                  <button
                    type="button"
                    onClick={() => setExpandedCaption((prev) => !prev)}
                    className="pointer-events-auto mt-0.5 cursor-pointer text-xs font-semibold text-white/80 hover:underline lg:text-[#FF4D00]"
                  >
                    {expandedCaption ? "less" : "read more"}
                  </button>
                )}
              </div>
            )}

            {post.createdAt && (
              <p className="mt-2 text-xs text-white/65 lg:text-[#686A72] lg:dark:text-neutral-400">
                {new Date(post.createdAt).toLocaleDateString()}
              </p>
            )}
          </div>

          {/* Actions: over the reel up to lg, beside it from there */}
          <aside className="absolute right-3 bottom-6 z-20 flex flex-col items-center gap-5 max-lg:drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)] lg:right-auto lg:bottom-0 lg:left-full lg:ml-6">
            <button
              type="button"
              onClick={() => toggleLike(post)}
              disabled={likeLoading}
              title="Like"
              aria-label={isLiked ? "Unlike post" : "Like post"}
              className="flex flex-col items-center gap-1 text-white lg:text-[#1B1C20] lg:dark:text-white transition hover:text-[#FF4D00] disabled:opacity-50"
            >
              <Heart
                size={25}
                className={isLiked ? "fill-[#FF4D00] text-[#FF4D00]" : ""}
              />
              <span className="text-xs">{likeCount}</span>
            </button>

            <button
              type="button"
              onClick={() => setOpenComment(true)}
              title="Comments"
              aria-label="Open comments"
              className="flex flex-col items-center gap-1 text-white lg:text-[#1B1C20] lg:dark:text-white transition hover:text-[#FF4D00]"
            >
              <MessageCircle size={24} />
              <span className="text-xs">{commentCount}</span>
            </button>

            <button
              type="button"
              onClick={() => setShareOpen(true)}
              title="Repost or share"
              aria-label="Repost or share"
              className="text-white lg:text-[#1B1C20] lg:dark:text-white transition hover:text-[#FF4D00]"
            >
              <Repeat2 size={23} />
            </button>

            <button
              type="button"
              onClick={() => setShareOpen(true)}
              title="Send"
              aria-label="Send post"
              className="text-white lg:text-[#1B1C20] lg:dark:text-white transition hover:text-[#FF4D00]"
            >
              <Send size={23} />
            </button>

            <button
              type="button"
              onClick={handleBookmark}
              disabled={bookmarkLoading}
              title="Bookmark"
              aria-label={isBookmarked ? "Remove bookmark" : "Bookmark post"}
              className={`transition disabled:opacity-50 ${
                isBookmarked
                  ? "text-[#FF4D00]"
                  : "text-white lg:text-[#1B1C20] lg:dark:text-white hover:text-[#FF4D00]"
              }`}
            >
              <Bookmark
                size={23}
                fill={isBookmarked ? "currentColor" : "none"}
              />
            </button>

            {/* Three-dot More menu trigger */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMoreOpen(true);
              }}
              title="More options"
              aria-label="More post options"
              className="text-white lg:text-[#1B1C20] lg:dark:text-white transition hover:text-[#FF4D00]"
            >
              <MoreHorizontal size={25} />
            </button>
          </aside>
        </div>
      </section>

      {/* Three-dot More Menu Dialog */}
      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent
          showCloseButton={false}
          className="flex max-w-[300px] flex-col items-center gap-0 overflow-hidden rounded-2xl border border-[#E4E1DB] bg-white p-0 text-center text-sm shadow-2xl dark:border-[#262626] dark:bg-[#1a1a1a] dark:text-white"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setReportOpen(true);
            }}
            className="w-full border-b border-[#E4E1DB] py-3.5 font-bold text-red-500 transition hover:bg-black/5 dark:border-[#262626] dark:hover:bg-white/5"
          >
            Report
          </button>

          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              handleBookmark();
            }}
            className="w-full border-b border-[#E4E1DB] py-3.5 font-medium transition hover:bg-black/5 dark:border-[#262626] dark:hover:bg-white/5"
          >
            {isBookmarked ? "Remove bookmark" : "Bookmark"}
          </button>

          <button
            type="button"
            onClick={handleCopyLink}
            className="w-full border-b border-[#E4E1DB] py-3.5 font-medium transition hover:bg-black/5 dark:border-[#262626] dark:hover:bg-white/5"
          >
            Copy link
          </button>

          {!isOwnPost && isFollowing && (
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                handleFollow();
              }}
              className="w-full border-b border-[#E4E1DB] py-3.5 font-bold text-red-500 transition hover:bg-black/5 dark:border-[#262626] dark:hover:bg-white/5"
            >
              Unfollow
            </button>
          )}

          {isOwnPost && (
            <button
              type="button"
              onClick={handleDeletePost}
              className="w-full border-b border-[#E4E1DB] py-3.5 font-bold text-red-500 transition hover:bg-black/5 dark:border-[#262626] dark:hover:bg-white/5"
            >
              Delete
            </button>
          )}

          <button
            type="button"
            onClick={() => setMoreOpen(false)}
            className="w-full py-3.5 font-normal text-[#686A72] transition hover:bg-black/5 dark:text-neutral-400 dark:hover:bg-white/5"
          >
            Cancel
          </button>
        </DialogContent>
      </Dialog>

      {/* Comment Dialog */}
      <CommentDialog
        openComment={openComment}
        setOpenComment={setOpenComment}
        post={post}
      />

      {/* Share Dialog */}
      <SharePostDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        postUrl={`${window.location.origin}/post/${postId}`}
        postCaption={post?.caption || ""}
        postId={postId}
      />

      {/* Report Dialog */}
      <ReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        contact={author}
        onSubmit={async ({ reason, details }) => {
          try {
            const res = await reportUser(authorId, { reason, details });
            if (res?.success) {
              toast.success("Report submitted successfully. Thank you.");
            }
          } catch (err) {
            toast.error(err.response?.data?.message || "Failed to submit report.");
          }
        }}
      />
    </>
  );
}

// Scrolling only needs to re-render the reels whose props changed.
export default memo(Reel);
