import User from "../models/User.js";

// Plain data only: database documents carry ids as binary objects.
const plain = (value) => JSON.parse(JSON.stringify(value));

/*
 * Every live update leaves the server through this file, always after the
 * database write. Payloads carry final values (counts, true/false), never
 * "+1", so receiving the same event twice can't change the result.
 */
const rooms = (ids) => [...new Set(ids.map((id) => `user:${String(id)}`))];

// Both people's sessions, plus anyone currently looking at either profile.
export const emitFollowUpdate = (io, followerId, followingId, isFollowing) => {
  const follower = String(followerId);
  const following = String(followingId);

  io?.to([
    ...rooms([follower, following]),
    `profile:${follower}`,
    `profile:${following}`,
  ]).emit("follow:updated", {
    followerId: follower,
    followingId: following,
    isFollowing,
  });
};

// Posts are visible to every signed-in user, so their counts are too.
export const emitPostUpdate = (io, post, extra = {}) => {
  io?.emit("post:updated", {
    postId: String(post._id),
    likeCount: post.likes?.length ?? 0,
    commentCount: post.comments?.length ?? 0,
    ...extra,
  });
};

export const emitPostCreated = (io, post) => {
  io?.emit("post:created", { post: plain(post) });
};

export const emitPostDeleted = (io, postId) => {
  io?.emit("post:deleted", { postId: String(postId) });
};

export const emitCommentCreated = (io, postId, comment) => {
  io?.emit("comment:created", {
    postId: String(postId),
    comment: plain(comment),
  });
};

// Bookmarks are private: only the owner's own tabs and devices hear this.
export const emitBookmarkUpdate = (io, userId, postId, isBookmarked) => {
  io?.to(rooms([userId])).emit("bookmark:updated", {
    postId: String(postId),
    isBookmarked,
  });
};

// Tells the author and their followers to reload their stories.
export const emitStoriesChanged = async (io, authorId) => {
  if (!io) return;

  try {
    const author = await User.findById(authorId).select("followers").lean();

    io.to(rooms([authorId, ...(author?.followers || [])])).emit(
      "story:changed",
      { authorId: String(authorId) },
    );
  } catch (error) {
    // The story itself is already saved; followers see it on next load.
    console.error("Emit stories changed error:", error);
  }
};

// Who viewed or liked a story is only the author's business.
export const emitStoryActivity = (io, story) => {
  io?.to(rooms([story.author?._id ?? story.author])).emit("story:updated", {
    storyId: String(story._id),
    viewers: plain(story.viewers || []),
    likes: (story.likes || []).map(String),
  });
};
