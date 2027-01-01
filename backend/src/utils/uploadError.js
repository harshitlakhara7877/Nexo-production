/*
 * Turns an image/video failure into something the person can act on.
 * Returns null when the error has nothing to do with the upload.
 */
export const describeUploadError = (error) => {
  const message = String(error?.message || "");

  // Cloudinary refuses requests signed more than an hour in the past.
  if (/stale request/i.test(message)) {
    return {
      status: 503,
      message:
        "Upload refused because the server's clock is wrong. Correct the date and time on the computer running the backend, then try again.",
    };
  }

  if (
    /invalid (image|video)|unsupported (image|video|file)|input (buffer|file)/i.test(
      message,
    )
  ) {
    return {
      status: 400,
      message: "This file is damaged or isn't a supported photo or video.",
    };
  }

  if (/file size too large/i.test(message)) {
    return { status: 413, message: "This file is too large to upload." };
  }

  if (error?.http_code) {
    return {
      status: 502,
      message: "The media service couldn't save this file. Please try again.",
    };
  }

  return null;
};
