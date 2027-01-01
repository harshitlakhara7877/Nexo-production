import crypto from "node:crypto";
import fs from "node:fs";
import sharp from "sharp";

const MAX_BYTES = 50 * 1024 * 1024; // the app's own upload limit

/* ---------- MP4 reading: enough to know size, length and codec ---------- */

const readBoxes = (buffer, start, end) => {
  const boxes = [];
  let at = start;

  while (at + 8 <= end) {
    let size = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    let header = 8;

    if (size === 1) {
      size = Number(buffer.readBigUInt64BE(at + 8));
      header = 16;
    }
    if (size === 0) size = end - at;
    if (size < header || at + size > end) break;

    boxes.push({ type, start: at, body: at + header, end: at + size });
    at += size;
  }

  return boxes;
};

const readMp4 = (buffer) => {
  const top = readBoxes(buffer, 0, buffer.length);
  const moov = top.find((box) => box.type === "moov");
  if (!moov) throw new Error("not a complete MP4 (no moov box)");

  const inside = (box) => readBoxes(buffer, box.body, box.end);
  const child = (box, type) => box && inside(box).find((b) => b.type === type);

  const mvhd = child(moov, "mvhd");
  const isLong = buffer[mvhd.body] === 1;
  const scale = buffer.readUInt32BE(mvhd.body + (isLong ? 20 : 12));
  const length = isLong
    ? Number(buffer.readBigUInt64BE(mvhd.body + 24))
    : buffer.readUInt32BE(mvhd.body + 16);

  const info = {
    seconds: length / scale,
    // "Fast start": players can begin before the whole file has arrived.
    fastStart: moov.start < (top.find((b) => b.type === "mdat")?.start ?? 0),
    hasSound: false,
  };

  for (const trak of inside(moov).filter((box) => box.type === "trak")) {
    const mdia = child(trak, "mdia");
    const hdlr = child(mdia, "hdlr");
    const kind = buffer.toString("latin1", hdlr.body + 8, hdlr.body + 12);

    if (kind === "soun") info.hasSound = true;
    if (kind !== "vide") continue;

    const tkhd = child(trak, "tkhd");
    info.width = buffer.readUInt32BE(tkhd.end - 8) >>> 16;
    info.height = buffer.readUInt32BE(tkhd.end - 4) >>> 16;

    const stsd = child(child(child(mdia, "minf"), "stbl"), "stsd");
    info.codec = buffer.toString("latin1", stsd.body + 12, stsd.body + 16);
  }

  return info;
};

/* ---------- Checks ---------- */

// Resolves to { problems, bytes, sha256, width, height, seconds, ... }
export const inspectMedia = async (file, type) => {
  if (!fs.existsSync(file)) return { problems: ["file is missing"], bytes: 0 };

  const buffer = fs.readFileSync(file);
  const problems = [];
  const result = {
    problems,
    bytes: buffer.length,
    sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
  };

  if (buffer.length > MAX_BYTES) problems.push("larger than 50 MB");

  try {
    if (type === "image") {
      const meta = await sharp(buffer).metadata();
      // Decode everything, so a half-copied file is caught here.
      await sharp(buffer).stats();

      Object.assign(result, { width: meta.width, height: meta.height });

      if (!["jpeg", "png", "webp"].includes(meta.format)) {
        problems.push(`format ${meta.format} isn't accepted by the app`);
      }
      if (Math.min(meta.width, meta.height) < 720) {
        problems.push(`too small (${meta.width}x${meta.height})`);
      }
    } else {
      Object.assign(result, readMp4(buffer));

      const size = `${result.width}x${result.height}`;

      if (!["1080x1920", "1920x1080"].includes(size)) {
        problems.push(`is ${size}, expected 1080x1920 or 1920x1080`);
      }
      if (result.codec !== "avc1") {
        problems.push(`codec is ${result.codec}, export it as H.264`);
      }
      if (!(result.seconds >= 3 && result.seconds <= 60)) {
        problems.push(`is ${result.seconds?.toFixed(1)}s long, expected 3-60s`);
      }
      if (!result.fastStart) problems.push("not saved for web (fast start)");
    }
  } catch (error) {
    problems.push(`can't be read: ${error.message}`);
  }

  return result;
};

/* ---------- Licensed clips ---------- */

const REQUIRED = [
  "sourceUrl",
  "author",
  "licence",
  "licenceUrl",
  "downloadedOn",
  "editsMade",
];

// Sites whose posts belong to whoever made them, not to the public.
const SOCIAL =
  /(^|\.)(instagram|x|twitter|tiktok|facebook|youtube|threads|snapchat)\.(com|net)$/i;

export const checkLicence = (entry) => {
  if (!entry) {
    return ["has no entry in licensed-sources.json"];
  }

  const problems = REQUIRED.filter(
    (field) => typeof entry[field] !== "string" || !entry[field].trim(),
  ).map((field) => `"${field}" is missing`);

  try {
    const { protocol, hostname } = new URL(entry.sourceUrl);

    if (protocol !== "https:") problems.push("sourceUrl must be https");
    if (SOCIAL.test(hostname) && !entry.permission?.trim()) {
      problems.push(
        `${hostname} clips need the creator's written permission ("permission")`,
      );
    }
  } catch {
    if (entry.sourceUrl) problems.push("sourceUrl isn't a valid address");
  }

  return problems;
};
