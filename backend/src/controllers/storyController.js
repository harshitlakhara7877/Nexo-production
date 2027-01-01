import Story from "../models/Story.js";
import User from "../models/User.js";
import {
  deleteMediaFromCloudinary,
  uploadMediaToCloudinary,
} from "../utils/cloudinaryUpload.js";
import { getPlayableVideoUrl } from "../utils/playableVideo.js";
import { prepareImage } from "../utils/prepareImage.js";
import { describeUploadError } from "../utils/uploadError.js";
import { expireStories } from "../utils/expireStories.js";
import { emitStoriesChanged, emitStoryActivity } from "../utils/realtime.js";

// 24-hour expiration rule
const STORY_DURATION_MS = 24 * 60 * 60 * 1000;

const isMe = (value, userId) =>
  String(value?._id ?? value) === String(userId);

/*
 * The story, if this person may see it: its author always can, and followers
 * can until it expires or is archived. Everyone else gets null, which the
 * endpoints answer as "not found".
 */
const findVisibleStory = async (storyId, userId) => {
  const story = await Story.findById(storyId).lean();

  if (!story || isMe(story.author, userId)) return story;

  if (story.isArchived || new Date(story.expiresAt) <= new Date()) return null;

  const isFollower = await User.exists({
    _id: userId,
    following: story.author,
  });

  return isFollower ? story : null;
};

const loadStoryActivity = (storyId) =>
  Story.findById(storyId)
    .select("author viewers likes")
    .populate("viewers.user", "username name profilePicture")
    .lean();

export const createStory = async (req, res) => {
  try {
    const file = req.file;
    const authorId = req.id;
    const caption = typeof req.body?.caption === "string" ? req.body.caption.trim() : "";

    if (!file) {
      return res.status(400).json({
        success: false,
        message: "Media file (image or video) is required to create a story.",
      });
    }

    if (caption.length > 300) {
      return res.status(400).json({
        success: false,
        message: "Caption must be 300 characters or less.",
      });
    }

    const isVideo = file.mimetype.startsWith("video/");
    const mediaType = isVideo ? "video" : "image";
    const resourceType = isVideo ? "video" : "image";

    const uploadResult = await uploadMediaToCloudinary(
      isVideo ? file.buffer : await prepareImage(file.buffer),
      "nexo/stories",
      resourceType
    );

    if (!uploadResult?.secure_url || !uploadResult?.public_id) {
      throw new Error("Story upload to Cloudinary failed.");
    }

    const expiresAt = new Date(Date.now() + STORY_DURATION_MS);

    let story;

    try {
      story = await Story.create({
        author: authorId,
        media: {
          url: isVideo
            ? getPlayableVideoUrl(uploadResult)
            : uploadResult.secure_url,
          publicId: uploadResult.public_id,
          mediaType,
        },
        caption,
        viewers: [],
        isArchived: false,
        expiresAt,
      });
    } catch (error) {
      // Don't leave a file behind that no story points to.
      await deleteMediaFromCloudinary(uploadResult.public_id, resourceType).catch(
        (cleanupError) => console.error("Story media cleanup error:", cleanupError)
      );
      throw error;
    }

    await story.populate("author", "username name profilePicture");

    await emitStoriesChanged(req.app.get("io"), authorId);

    return res.status(201).json({
      success: true,
      message: "Story created successfully.",
      story,
    });
  } catch (error) {
    console.error("Create story error:", error);

    const uploadError = describeUploadError(error);

    return res.status(uploadError?.status || 500).json({
      success: false,
      message: uploadError?.message || "Failed to create story.",
    });
  }
};

export const getFeedStories = async (req, res) => {
  try {
    const currentUserId = req.id;
    const now = new Date();

    const currentUser = await User.findById(currentUserId)
      .select("following")
      .lean();

    if (!currentUser) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const authorIds = [currentUserId, ...(currentUser.following || [])];

    // Exclude expired stories from active queries server-side
    const stories = await Story.find({
      author: { $in: authorIds },
      expiresAt: { $gt: now },
      isArchived: false,
    })
      .populate("author", "username name profilePicture")
      .populate("viewers.user", "username name profilePicture")
      .sort({ createdAt: 1 })
      .lean();

    // Group stories by author
    const groupsMap = new Map();

    for (const story of stories) {
      const authorId = String(story.author?._id);
      if (!groupsMap.has(authorId)) {
        groupsMap.set(authorId, {
          author: story.author,
          stories: [],
          isOwn: authorId === String(currentUserId),
          hasUnviewed: false,
        });
      }

      const group = groupsMap.get(authorId);

      const viewedByMe = (story.viewers || []).some((v) =>
        isMe(v.user, currentUserId)
      );

      // Only the author may see who else viewed or liked a story.
      group.stories.push(
        group.isOwn
          ? story
          : {
              ...story,
              viewers: story.viewers.filter((v) => isMe(v.user, currentUserId)),
              likes: (story.likes || []).filter((id) => isMe(id, currentUserId)),
            }
      );

      if (!viewedByMe && !group.isOwn) {
        group.hasUnviewed = true;
      }
    }

    // Sort: Current user first, then users with unviewed stories, then rest
    const sortedGroups = Array.from(groupsMap.values()).sort((a, b) => {
      if (a.isOwn) return -1;
      if (b.isOwn) return 1;
      if (a.hasUnviewed && !b.hasUnviewed) return -1;
      if (!a.hasUnviewed && b.hasUnviewed) return 1;
      return 0;
    });

    return res.status(200).json({
      success: true,
      stories: sortedGroups,
      storyGroups: sortedGroups,
      // Lets the page know when the next story runs out, by the server's clock.
      nextExpiryInMs: stories.length
        ? Math.min(...stories.map((s) => new Date(s.expiresAt) - now))
        : null,
    });
  } catch (error) {
    console.error("Get feed stories error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load stories.",
    });
  }
};

export const getArchivedStories = async (req, res) => {
  try {
    const currentUserId = req.id;

    // Anything that ran out since the last regular sweep.
    await expireStories(currentUserId);

    // Archive is accessible only to the owner
    const stories = await Story.find({
      author: currentUserId,
      isArchived: true,
    })
      .populate("author", "username name profilePicture")
      .populate("viewers.user", "username name profilePicture")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      stories,
    });
  } catch (error) {
    console.error("Get archived stories error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load archived stories.",
    });
  }
};

export const viewStory = async (req, res) => {
  try {
    const currentUserId = req.id;
    const { id } = req.params;

    const story = await findVisibleStory(id, currentUserId);

    if (!story) {
      return res.status(404).json({
        success: false,
        message: "Story not found.",
      });
    }

    // An author looking at their own story isn't a view.
    if (!isMe(story.author, currentUserId)) {
      // One database step, so two open tabs can't count the same person twice.
      const result = await Story.updateOne(
        { _id: id, "viewers.user": { $ne: currentUserId } },
        {
          $push: {
            viewers: { user: currentUserId, viewedAt: new Date() },
          },
        }
      );

      if (result.modifiedCount > 0) {
        const activity = await loadStoryActivity(id);
        if (activity) emitStoryActivity(req.app.get("io"), activity);
      }
    }

    return res.status(200).json({
      success: true,
      message: "Story viewed.",
    });
  } catch (error) {
    console.error("View story error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to record story view.",
    });
  }
};

export const archiveStory = async (req, res) => {
  try {
    const currentUserId = req.id;
    const { id } = req.params;

    const story = await Story.findById(id);

    if (!story) {
      return res.status(404).json({
        success: false,
        message: "Story not found.",
      });
    }

    if (String(story.author) !== String(currentUserId)) {
      return res.status(403).json({
        success: false,
        message: "You can only archive your own stories.",
      });
    }

    story.isArchived = true;
    await story.save();

    await emitStoriesChanged(req.app.get("io"), currentUserId);

    return res.status(200).json({
      success: true,
      message: "Story archived.",
    });
  } catch (error) {
    console.error("Archive story error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to archive story.",
    });
  }
};

export const deleteStory = async (req, res) => {
  try {
    const currentUserId = req.id;
    const { id } = req.params;

    const story = await Story.findById(id);

    if (!story) {
      return res.status(404).json({
        success: false,
        message: "Story not found.",
      });
    }

    if (String(story.author) !== String(currentUserId)) {
      return res.status(403).json({
        success: false,
        message: "You can only delete your own stories.",
      });
    }

    if (story.media?.publicId) {
      const resourceType = story.media.mediaType === "video" ? "video" : "image";
      await deleteMediaFromCloudinary(story.media.publicId, resourceType).catch((err) =>
        console.error("Cloudinary story deletion error:", err)
      );
    }

    await Story.findByIdAndDelete(id);

    await emitStoriesChanged(req.app.get("io"), currentUserId);

    return res.status(200).json({
      success: true,
      message: "Story deleted successfully.",
    });
  } catch (error) {
    console.error("Delete story error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete story.",
    });
  }
};

export const likeStory = async (req, res) => {
  try {
    const currentUserId = req.id;
    const { id } = req.params;

    const story = await findVisibleStory(id, currentUserId);

    if (!story) {
      return res.status(404).json({
        success: false,
        message: "Story not found.",
      });
    }

    const wasLiked = (story.likes || []).some((userId) =>
      isMe(userId, currentUserId)
    );

    await Story.updateOne(
      { _id: id },
      wasLiked
        ? { $pull: { likes: currentUserId } }
        : { $addToSet: { likes: currentUserId } }
    );

    const activity = await loadStoryActivity(id);

    if (activity) emitStoryActivity(req.app.get("io"), activity);

    return res.status(200).json({
      success: true,
      message: wasLiked ? "Story unliked." : "Story liked.",
      isLiked: !wasLiked,
      likeCount: activity?.likes?.length ?? 0,
    });
  } catch (error) {
    console.error("Like story error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update story like.",
    });
  }
};
