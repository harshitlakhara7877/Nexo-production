import Post from "../models/Post.js";
import User from "../models/User.js";
import Comment from "../models/Comment.js";
import { createNotification } from "../utils/createNotification.js";
import {
  deleteMediaFromCloudinary,
  uploadMediaToCloudinary,
} from "../utils/cloudinaryUpload.js";
import { getPlayableVideoUrl } from "../utils/playableVideo.js";
import { prepareImage } from "../utils/prepareImage.js";
import { describeUploadError } from "../utils/uploadError.js";
import {
  emitBookmarkUpdate,
  emitCommentCreated,
  emitPostCreated,
  emitPostDeleted,
  emitPostUpdate,
} from "../utils/realtime.js";


export const addNewPost = async (req, res) => {
  try {
    const { caption } = req.body ?? {};
    const image = req.file;
    const authorId = req.id;

    if (!image) return res.status(400).json({ success: false, message: 'Image required' });

    const trimmedCaption = caption?.trim() || "";

    if (trimmedCaption.length > 600) {
      return res.status(400).json({
        success: false,
        message: "Caption must be 600 characters or less",
      });
    }

    const isVideo = image.mimetype.startsWith("video/");
    const mediaType = isVideo ? "video" : "image";

    const media = isVideo ? image.buffer : await prepareImage(image.buffer);

    const cloudResponse = await uploadMediaToCloudinary(
      media,
      "nexo/posts",
      mediaType
    );

    let post;

    try {
      post = await Post.create({
        caption: trimmedCaption,
        mediaType,
        image: {
          url: isVideo
            ? getPlayableVideoUrl(cloudResponse)
            : cloudResponse.secure_url,
          publicId: cloudResponse.public_id
        },
        author: authorId
      });
    } catch (error) {
      // Don't leave a file behind that no post points to.
      await deleteMediaFromCloudinary(cloudResponse.public_id, mediaType).catch(
        (cleanupError) => console.error("Post media cleanup error:", cleanupError)
      );
      throw error;
    }

    await User.findByIdAndUpdate(authorId, { $addToSet: { posts: post._id } });

    // for ui , we need author details
    await post.populate({ path: 'author', select: 'username name profilePicture' });

    emitPostCreated(req.app.get("io"), post);

    return res.status(201).json({
      success: true,
      message: "New post created successfully",
      post,
    })

  } catch (error) {
    console.error("Create post error:", error);

    const uploadError = describeUploadError(error);

    if (uploadError) {
      return res.status(uploadError.status).json({
        success: false,
        message: uploadError.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Failed to create post",
    });
  }
}


export const getSinglePost = async (req, res) => {
  try {
    const postId = req.params.id;

    // Validate MongoDB ObjectId
    // if (!mongoose.Types.ObjectId.isValid(postId)) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Invalid post ID",
    //   });
    // }

    const post = await Post.findById(postId).populate({
      path: "author",
      select: "username name profilePicture",
    });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    return res.status(200).json({
      success: true,
      post,
    });
  } catch (error) {
    console.error("Get single post error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch post",
    });
  }
};

// Current counts for posts already on screen. The app asks after its live
// connection drops, since it may have missed updates. Posts that no longer
// exist are simply left out of the answer.
export const syncPosts = async (req, res) => {
  try {
    const requested = Array.isArray(req.body?.ids) ? req.body.ids : [];

    const ids = requested
      .filter((id) => typeof id === "string" && /^[0-9a-f]{24}$/i.test(id))
      .slice(0, 200);

    const posts = await Post.find({ _id: { $in: ids } })
      .select("likes comments")
      .lean();

    return res.status(200).json({
      success: true,
      posts: posts.map((post) => ({
        _id: post._id,
        likeCount: post.likes?.length || 0,
        commentCount: post.comments?.length || 0,
        isLiked: (post.likes || []).some(
          (id) => String(id) === String(req.id)
        ),
      })),
    });
  } catch (error) {
    console.error("Sync posts error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to refresh posts",
    });
  }
};

export const getPostPreview = async (req, res) => {
  try {
    const postId = req.params.id;

    const post = await Post.findById(postId).populate({
      path: "author",
      select: "username name profilePicture",
    });

    if (!post) {
      return res.status(404).send("Post not found");
    }

    const clientOrigin =
      process.env.PUBLIC_APP_URL ||
      process.env.CLIENT_ORIGIN ||
      "http://localhost:5173";
    const postUrl = `${clientOrigin}/post/${post._id}`;
    const authorName =
      post.author?.name || post.author?.username || "Nexo user";
    const title = `${authorName} on Nexo`;
    const description =
      post.caption || `Check out this post from ${authorName} on Nexo`;

    let imageUrl = post.image?.url || "";
    if (
      imageUrl &&
      (post.mediaType === "video" ||
        imageUrl.match(/\.(mp4|mov|webm|m4v)($|\?)/i))
    ) {
      imageUrl = imageUrl.replace(/\.(mp4|mov|webm|m4v)(\?.*)?$/i, ".jpg$2");
    }

    const escapeHtml = (str) =>
      String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    const safeTitle = escapeHtml(title);
    const safeDesc = escapeHtml(description);
    const safeImage = escapeHtml(imageUrl);
    const safeUrl = escapeHtml(postUrl);

    if (req.headers.accept?.includes("application/json")) {
      return res.status(200).json({
        success: true,
        metadata: {
          title,
          description,
          image: imageUrl,
          url: postUrl,
          author: post.author,
          mediaType: post.mediaType,
        },
      });
    }

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <meta property="og:site_name" content="Nexo">
  <meta property="og:title" content="${safeTitle}">
  <meta property="og:description" content="${safeDesc}">
  <meta property="og:image" content="${safeImage}">
  <meta property="og:image:secure_url" content="${safeImage}">
  <meta property="og:image:alt" content="${safeDesc}">
  <meta property="og:url" content="${safeUrl}">
  <meta property="og:type" content="${post.mediaType === "video" ? "video.other" : "article"}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${safeTitle}">
  <meta name="twitter:description" content="${safeDesc}">
  <meta name="twitter:image" content="${safeImage}">
  <meta http-equiv="refresh" content="0;url=${safeUrl}">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background-color: #000; color: #fff;">
  <p>Redirecting to <a href="${safeUrl}" style="color: #ff4d00;">${safeTitle}</a>...</p>
</body>
</html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(html);
  } catch (error) {
    console.error("Get post preview error:", error);
    return res.status(500).send("Failed to load post preview");
  }
};

//feed

const MAX_SEEN_POSTS = 2000;

const getFeedLimit = (value) =>
  Math.min(20, Math.max(1, Number.parseInt(value, 10) || 10));

/*
 * Other people's posts, best first for this person. `seenIds` are left out.
 * Resolves to null when the account no longer exists.
 */
const getRankedPosts = async (userId, seenIds = []) => {
  const currentUser = await User.findById(userId)
    .select("following")
    .lean();

  if (!currentUser) return null;

  // Include discovery posts, but exclude the current user's posts.
  const candidates = await Post.find({
    author: { $ne: currentUser._id },
    ...(seenIds.length && { _id: { $nin: seenIds } }),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(500)
    .populate({
      path: "author",
      select: "username name profilePicture",
    })
    .lean();

  const followingSet = new Set(
    (currentUser.following || []).map((id) =>
      id.toString()
    )
  );

  const now = Date.now();

  const rankedPosts = candidates
    .filter((post) => post.author)
    .map((post) => {
      const ageHours = Math.max(
        0,
        (now - new Date(post.createdAt).getTime()) /
        (1000 * 60 * 60)
      );

      const likesCount = post.likes?.length || 0;
      const commentsCount = post.comments?.length || 0;

      const recencyScore =
        24 / (1 + ageHours / 12);

      const engagementScore =
        2 * Math.log1p(likesCount) +
        3 * Math.log1p(commentsCount);

      const followingScore = followingSet.has(
        post.author._id.toString()
      )
        ? 15
        : 0;

      return {
        ...post,
        feedScore:
          recencyScore +
          engagementScore +
          followingScore,
      };
    });

  rankedPosts.sort((a, b) => {
    return (
      b.feedScore - a.feedScore ||
      new Date(b.createdAt).getTime() -
      new Date(a.createdAt).getTime() ||
      b._id.toString().localeCompare(
        a._id.toString()
      )
    );
  });

  return rankedPosts.map(({ feedScore, ...post }) => post);
};

export const getAllPosts = async (req, res) => {
  try {
    const page = Math.max(
      1,
      Number.parseInt(req.query.page, 10) || 1
    );

    const limit = getFeedLimit(req.query.limit);
    const rankedPosts = await getRankedPosts(req.id);

    if (!rankedPosts) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const totalPosts = rankedPosts.length;
    const totalPages = Math.ceil(totalPosts / limit);
    const startIndex = (page - 1) * limit;

    return res.status(200).json({
      success: true,
      posts: rankedPosts.slice(startIndex, startIndex + limit),
      pagination: {
        currentPage: page,
        limit,
        totalPosts,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (error) {
    console.error("Get personalized feed error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load feed",
    });
  }
};

/*
 * The next posts for someone scrolling. The app sends the ids it already has.
 *
 * Page numbers don't work here: scores change with every like and with time,
 * so posts move between pages and get repeated or skipped. Leaving out what
 * was already sent can do neither.
 */
export const getMorePosts = async (req, res) => {
  try {
    const seen = Array.isArray(req.body?.seen) ? req.body.seen : [];

    if (seen.length > MAX_SEEN_POSTS) {
      return res.status(200).json({ success: true, posts: [], hasMore: false });
    }

    const seenIds = seen.filter(
      (id) => typeof id === "string" && /^[0-9a-f]{24}$/i.test(id)
    );

    const limit = getFeedLimit(req.body?.limit);
    const rankedPosts = await getRankedPosts(req.id, seenIds);

    if (!rankedPosts) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      posts: rankedPosts.slice(0, limit),
      hasMore: rankedPosts.length > limit,
    });
  } catch (error) {
    console.error("Get more posts error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load more posts",
    });
  }
};


export const getUserPosts = async (req, res) => {
  try {
    const posts = await Post.find({ author: req.id }).sort({ createdAt: -1 })
      .populate({ path: 'author', select: 'username profilePicture' })
      .populate({ path: 'comments', sort: { createdAt: -1 }, populate: { path: 'author', select: 'username profilePicture' } });

    return res.status(200).json({
      success: true,
      posts
    })
  } catch (error) {
    console.log(error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to load your posts",
    });
  }
}


export const getLikedPosts = async (req, res) => {
  try {
    const posts = await Post.find({ likes: req.id })
      .sort({ createdAt: -1 })
      .populate({
        path: "author",
        select: "username name profilePicture",
      })
      .lean();

    if (!posts) {
      return res.status(200).json({
        success: false,
        message: "No liked post",
      });
    }

    return res.status(200).json({
      success: true,
      posts,
    });
  } catch (error) {
    console.error("Get liked posts error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load liked posts",
    });
  }
};

// export const likePost = async (req, res) => {
//   try {
//     const ownerId = req.id;
//     const postId = req.params.id;

//     const post = await Post.findById(postId).select("author likes");

//     if (!post) {
//       return res.status(404).json({
//         success: false,
//         message: "Post not found",
//       });
//     }

//     const result = await Post.findByIdAndUpdate(postId, { $addToSet: { likes: ownerId } , new:true });

//     if (!result) {
//       return res.status(404).json({
//         success: false,
//         message: 'Post not found'
//       })
//     }


//     console.log("[LIKE DEBUG] Like update", {
//       postId,
//       senderId: String(senderId),
//       recipientId: String(post.author),
//       modifiedCount: result.modifiedCount,
//     });

//     if (result.modifiedCount > 0) {
//       await createNotification({
//         recipient: post.author,
//         sender: ownerId,
//         type: "like",
//         post: post._id
//       })

      
//     }

//     // implement socket io for real time notification

//     return res.status(200).json({
//       success: true,
//       message: 'Post liked',
//       likeCount: post.likes.length,
//       isLiked: true,
//     })

//   } catch (error) {
//     console.log(error.message)
//   }
// }

export const likePost = async (req, res) => {
  try {
    const ownerId = req.id;
    const postId = req.params.id;

    const post = await Post.findById(postId).select("author");

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    // Add the user only if they haven't already liked the post.
    const result = await Post.updateOne(
      { _id: postId },
      {
        $addToSet: {
          likes: ownerId,
        },
      },
    );

    const updatedPost = await Post.findById(postId).select("likes comments");

    if (!updatedPost) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    emitPostUpdate(req.app.get("io"), updatedPost, {
      actorId: String(ownerId),
      isLiked: true,
    });

    // Notify the author only when a new like was added.
    if (result.modifiedCount > 0) {
      await createNotification({
        recipient: post.author,
        sender: ownerId, // Use ownerId consistently.
        type: "like",
        post: postId,
        io: req.app.get("io")
      });
    }

    return res.status(200).json({
      success: true,
      message: "Post liked",
      likeCount: updatedPost.likes.length,
      isLiked: true,
    });
  } catch (error) {
    console.error("Like post error:", error);

    // Always finish the HTTP request when an error occurs.
    return res.status(500).json({
      success: false,
      message: "Failed to like post",
    });
  }
};

export const dislikePost = async (req, res) => {
  try {
    const ownerId = req.id;
    const postId = req.params.id;

    const post = await Post.findByIdAndUpdate(postId, { $pull: { likes: ownerId } }, { returnDocument: "after" });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Post not found'
      })
    }

    emitPostUpdate(req.app.get("io"), post, {
      actorId: String(ownerId),
      isLiked: false,
    });

    return res.status(200).json({
      success: true,
      message: 'Post disliked',
      likeCount: post.likes.length,
      isLiked: false,
    })

  } catch (error) {
    console.error("Dislike post error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to dislike post",
    });
  }
}

export const addComment = async (req, res) => {
  try {
    const ownerId = req.id;
    const postId = req.params.id;

    const text =
      typeof req.body?.text === "string" ? req.body.text.trim() : "";

    if (!text) {
      return res.status(400).json({
        success: false,
        message: 'Comment is required'
      })
    }

    if (text.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Comment must be 500 characters or less'
      })
    }


    const post = await Post.findById(postId);
    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Post not found'
      })
    }

    const comment = await Comment.create({
      author: ownerId,
      post: postId,
      text
    });

    const updatedPost = await Post.findByIdAndUpdate(
      postId,
      { $push: { comments: comment._id } },
      { returnDocument: "after" }
    ).select("likes comments");

    // The author deleted the post while this comment was being saved.
    if (!updatedPost) {
      await Comment.deleteMany({ post: postId });

      return res.status(404).json({
        success: false,
        message: 'Post not found'
      })
    }

    await comment.populate({ path: "author", select: "username profilePicture" });

    const io = req.app.get("io");

    emitPostUpdate(io, updatedPost);
    emitCommentCreated(io, postId, comment);

    await createNotification({
      recipient: post.author,
      sender: ownerId,
      type: "comment",
      post: post._id,
      comment: comment._id,
      io,
    });

    return res.status(200).json({
      success: true,
      message: 'comment added',
      comment,
      commentCount: updatedPost.comments.length,
    })

  } catch (error) {
    console.error("Add comment error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to add comment",
    });
  }
}

export const getCommentsOfPost = async (req, res) => {
  try {
    const postId = req.params.id;

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    const comments = await Comment.find({ post: postId }).sort({ createdAt: -1 }).populate({ path: 'author', select: 'username profilePicture' });

    if (!comments) {
      return res.status(400).json({
        success: false,
        message: 'No comments on this post'
      })
    }

    return res.status(200).json({
      success: true,
      comments
    })


  } catch (error) {
    console.log(error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to load comments",
    });
  }
}


export const deletePost = async (req, res) => {
  try {
    const postId = req.params.id;
    const authorId = req.id;

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Post not found'
      })
    }

    // check if the logged-in user is the owner of post
    if (post.author.toString() !== authorId.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorize to delete this post'
      })
    }

    const publicId = post.image?.publicId;

    // delete post
    await Post.findByIdAndDelete(postId);

    // remove the post id from user
    await User.findByIdAndUpdate(authorId, { $pull: { posts: postId } });

    // delete associated comment with post
    await Comment.deleteMany({ post: postId });

    // and drop it from everyone's saved posts
    await User.updateMany(
      { bookmarks: postId },
      { $pull: { bookmarks: postId } }
    );

    emitPostDeleted(req.app.get("io"), postId);

    if (publicId) {
      try {
        // Cloudinary only finds a video when told it is one.
        await deleteMediaFromCloudinary(
          publicId,
          post.mediaType === "video" ? "video" : "image"
        );
      } catch (cloudinaryError) {
        console.error(
          "Failed to delete post image from Cloudinary:",
          cloudinaryError
        );
      }
    }

    return res.status(200).json({
      success: true,
      message: "Post deleted"
    })


  } catch (error) {
    console.log(error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to delete post",
    });
  }
}


export const bookmarkPost = async (req, res) => {
  try {
    const userId = req.id;
    const postId = req.params.id;

    const [post, user] = await Promise.all([
      Post.findById(postId).select("_id"),
      User.findById(userId).select("bookmarks"),
    ]);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const isBookmarked = (user.bookmarks || []).some(
      (bookmarkId) =>
        String(bookmarkId) === String(post._id)
    );

    if (isBookmarked) {
      await User.updateOne(
        { _id: userId },
        { $pull: { bookmarks: post._id } }
      );

      emitBookmarkUpdate(req.app.get("io"), userId, postId, false);

      return res.status(200).json({
        success: true,
        isBookmarked: false,
        message: "Post removed from bookmarks",
      });
    }

    await User.updateOne(
      { _id: userId },
      { $addToSet: { bookmarks: post._id } }
    );

    emitBookmarkUpdate(req.app.get("io"), userId, postId, true);

    return res.status(200).json({
      success: true,
      isBookmarked: true,
      message: "Post bookmarked successfully",
    });
  } catch (error) {
    console.error("Bookmark post error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update bookmark",
    });
  }
};

export const getBookmarkedPosts = async (req, res) => {
  try {
    const user = await User.findById(req.id)
      .select("bookmarks")
      .lean();

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const posts = await Post.find({
      _id: { $in: user.bookmarks || [] },
    })
      .sort({ createdAt: -1 })
      .populate({
        path: "author",
        select: "username name profilePicture",
      })
      .lean();

    return res.status(200).json({
      success: true,
      posts,
    });
  } catch (error) {
    console.error("Get bookmarked posts error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load bookmarks.",
    });
  }
};


export const getPostsByUsername = async (req, res) => {
  try {
    const username = req.params.username?.trim().toLowerCase();

    if (!username) {
      return res.status(400).json({
        success: false,
        message: "Username is required.",
      });
    }

    const profile = await User.findOne({ username })
      .select("_id")
      .lean();

    if (!profile) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const posts = await Post.find({
      author: profile._id,
    })
      .sort({ createdAt: -1 })
      .populate({
        path: "author",
        select: "username name profilePicture",
      })
      .lean();

    return res.status(200).json({
      success: true,
      posts,
    });
  } catch (error) {
    console.error("Get posts by username error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load user posts.",
    });
  }
};
