import cloudinary from "../config/cloudinary.js";

const WEB_FORMATS = ["mp4", "webm"];
const WEB_CODECS = ["h264", "vp8", "vp9", "av1"];

/*
 * The address to save for an uploaded video.
 *
 * Videos every browser can play are delivered exactly as uploaded: same size,
 * no quality loss and no conversion cost. iPhone .mov and HEVC files don't
 * play in every browser, so those get an address that Cloudinary answers with
 * an H.264 MP4 at the original dimensions.
 */
export const getPlayableVideoUrl = (upload) => {
  const codec = upload.video?.codec?.toLowerCase();

  const isPlayable =
    WEB_FORMATS.includes(upload.format) &&
    (!codec || WEB_CODECS.includes(codec));

  if (isPlayable) return upload.secure_url;

  return cloudinary.url(upload.public_id, {
    resource_type: "video",
    secure: true,
    version: upload.version,
    format: "mp4",
    video_codec: "h264",
    quality: "auto:best",
  });
};
