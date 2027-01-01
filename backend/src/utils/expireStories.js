import Story from "../models/Story.js";
import User from "../models/User.js";
import { deleteMediaFromCloudinary } from "./cloudinaryUpload.js";

/*
 * Moves finished stories into the archive. People who turned the archive off
 * have theirs removed instead. Pass `authorId` to handle one person only.
 */
export const expireStories = async (authorId = null) => {
  const query = { expiresAt: { $lte: new Date() }, isArchived: false };

  if (authorId) query.author = authorId;

  const expired = await Story.find(query).select("author media").lean();

  if (!expired.length) return;

  const optedOut = await User.find({
    _id: { $in: expired.map((story) => story.author) },
    storyArchiveEnabled: false,
  })
    .select("_id")
    .lean();

  const optedOutIds = new Set(optedOut.map((user) => String(user._id)));
  const isOptedOut = (story) => optedOutIds.has(String(story.author));

  const toArchive = expired.filter((story) => !isOptedOut(story));

  if (toArchive.length) {
    await Story.updateMany(
      { _id: { $in: toArchive.map((story) => story._id) } },
      { $set: { isArchived: true } },
    );
  }

  for (const story of expired.filter(isOptedOut)) {
    await Story.findByIdAndDelete(story._id);

    await deleteMediaFromCloudinary(
      story.media?.publicId,
      story.media?.mediaType === "video" ? "video" : "image",
    ).catch((error) =>
      console.error("Expired story media deletion error:", error),
    );
  }
};

export const startStoryExpiry = (intervalMs = 5 * 60 * 1000) => {
  const run = () =>
    expireStories().catch((error) =>
      console.error("Expire stories error:", error),
    );

  run();
  setInterval(run, intervalMs).unref();
};
