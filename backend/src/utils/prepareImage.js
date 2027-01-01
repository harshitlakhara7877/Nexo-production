import sharp from "sharp";

// Full HD in either direction: 1080x1920 portrait and 1920x1080 landscape are
// kept pixel for pixel. Only larger photos are scaled down.
const MAX_SIDE = 1920;

export const prepareImage = (buffer) =>
  sharp(buffer)
    // Phones store portrait photos sideways with a rotation tag, which is lost
    // when the image is re-encoded. Apply it first.
    .rotate()
    .resize({
      width: MAX_SIDE,
      height: MAX_SIDE,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
