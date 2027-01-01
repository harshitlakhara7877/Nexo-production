const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];

const MAX_FILE_SIZE = 50 * 1024 * 1024;

// The same rules the server applies (uploadMiddleware.js).
export const MEDIA_ACCEPT = [...IMAGE_TYPES, ...VIDEO_TYPES].join(",");

// Returns a message if the file can't be shared, otherwise null.
export const getMediaFileError = (file) => {
  if (![...IMAGE_TYPES, ...VIDEO_TYPES].includes(file.type)) {
    return "Only images (JPG, PNG, WebP) and videos (MP4, MOV, WebM) are allowed";
  }

  if (file.size > MAX_FILE_SIZE) {
    return "File must be smaller than 50MB";
  }

  return null;
};
