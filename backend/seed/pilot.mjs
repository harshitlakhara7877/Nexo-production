/*
 * Nexo pilot content seeder: 5 demo accounts, 50 posts.
 *
 *   npm run seed                                   dry run, reads only
 *   npm run seed -- backup                         copy the database to disk
 *   npm run seed -- run --confirm-db=<name>        create accounts and posts
 *   npm run seed -- verify                         check the result
 *   npm run seed -- undo [--confirm-db=<name>]     list or remove the pilot
 *
 * Accounts and posts are created through the app's own API on this computer,
 * so they pass the same checks and look the same as anything a person adds.
 * README.md explains everything else.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { checkLicence, inspectMedia } from "./lib-media.mjs";
import { accounts, posts } from "./plan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const at = (...parts) => path.join(HERE, ...parts);

dotenv.config({ path: at("../.env"), quiet: true });

// Connecting must never create collections or indexes by itself.
mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);

const { default: connectDB } = await import("../src/config/db.js");
const { default: cloudinary } = await import("../src/config/cloudinary.js");
const { default: User } = await import("../src/models/User.js");
const { default: Post } = await import("../src/models/Post.js");
const { default: Notification } = await import("../src/models/Notification.js");
const { default: Comment } = await import("../src/models/Comment.js");

const API = process.env.SEED_API_URL || "http://localhost:5000";
const EMAIL_DOMAIN = "nexo-demo.invalid"; // .invalid can never receive mail
const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const STATE_FILE = at("pilot-state.local");
const ACCOUNTS_FILE = at("pilot-accounts.local");

/* ---------- Small helpers ---------- */

const [command = "dry-run", ...rest] = process.argv.slice(2);
const options = Object.fromEntries(
  rest.map((arg) => {
    const [key, ...value] = arg.replace(/^--/, "").split("=");
    return [key, value.length ? value.join("=") : true];
  }),
);

const lines = [];
const log = (text = "") => {
  console.log(text);
  lines.push(text);
};

const saveReport = () => {
  fs.mkdirSync(at("reports"), { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = at("reports", `${command}-${stamp}.log`);

  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  console.log(`\nSaved as seed/reports/${path.basename(file)}`);
};

class Stop extends Error {}
const stop = (message) => {
  throw new Stop(message);
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Form uploads turn "\n" into "\r\n", so saved captions differ from planned
// ones in a way nobody can see. Compare them without line-break differences.
const tidy = (text = "") => text.replace(/\s+/g, " ").trim();

const findPost = async (author, caption) => {
  const saved = await Post.find({ author }).lean();
  return saved.find((post) => tidy(post.caption) === tidy(caption)) ?? null;
};

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const readJson = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;

// Written to a second file first, so a crash can't leave half a file.
const writeJson = (file, data) => {
  fs.writeFileSync(`${file}.new.local`, JSON.stringify(data, null, 2));
  fs.renameSync(`${file}.new.local`, file);
};

/* ---------- Which database is this? ---------- */

// Host and database name only. The user name and password are never read out.
const getDatabase = async () => {
  const uri = process.env.MONGO_URI || "";
  const host = uri.replace(/^mongodb(\+srv)?:\/\//, "").split("@").at(-1).split(/[/?]/)[0];
  const name = mongoose.connection.name;

  return {
    host,
    name,
    fingerprint: crypto
      .createHash("sha256")
      .update(`${host}/${name}`)
      .digest("hex")
      .slice(0, 12),
  };
};

const getLiveApi = () => {
  if (typeof options.live === "string") return options.live;

  const config = readJson(at("../../frontend/vercel.json"), {});
  const rule = config.rewrites?.find((r) => r.source.startsWith("/post/"));

  return rule ? new URL(rule.destination).origin : null;
};

const request = async (url, init = {}) => {
  try {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(init.timeout ?? 15000),
    });
    const text = await response.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON, for example an error page.
    }
    return { status: response.status, body, headers: response.headers };
  } catch (error) {
    return { status: 0, body: {}, error: error.cause?.code || error.message };
  }
};

/*
 * Asks the live site for posts that exist in this database. Link previews are
 * public, so this needs no login and changes nothing.
 */
const compareWithLive = async () => {
  const live = getLiveApi();
  if (!live) return { verdict: "unknown", detail: "no live address found" };

  const home = await request(live);

  if (home.status !== 200) {
    return {
      live,
      verdict: "unknown",
      detail: `the live backend is not working (${home.status || home.error})`,
    };
  }

  // 401 means the route exists and wants a login; 404 means older code.
  const newest = await request(`${live}/post/feed/more`, { method: "POST" });
  const version =
    newest.status === 401 ? "includes feed paging" : "older than this folder";

  const samples = await Post.find({})
    .sort({ createdAt: -1 })
    .limit(3)
    .select("_id")
    .lean();

  if (!samples.length) {
    return {
      live,
      version,
      verdict: "unknown",
      detail: "this database has no posts to look for",
    };
  }

  let found = 0;
  let missing = 0;
  let cloud = null;

  for (const sample of samples) {
    const answer = await request(`${live}/post/${sample._id}/meta`, {
      headers: { accept: "application/json" },
    });

    if (answer.status === 200) found += 1;
    if (answer.status === 404) missing += 1;
    cloud ??= answer.body.metadata?.image?.match(/res\.cloudinary\.com\/([^/]+)/)?.[1];
  }

  const verdict = found ? "same" : missing === samples.length ? "different" : "unknown";

  return {
    live,
    version,
    cloud,
    verdict,
    detail: `${found} of ${samples.length} recent posts were found on the live site`,
  };
};

const showDatabase = async () => {
  const database = await getDatabase();

  log("DATABASE");
  log(`  Cluster      ${database.host}`);
  log(`  Database     ${database.name}`);
  log(`  Fingerprint  ${database.fingerprint}`);
  log(
    `  Holds        ${await User.countDocuments({})} users, ${await Post.countDocuments({})} posts`,
  );
  log(`  Cloudinary   ${cloudinary.config().cloud_name}`);

  const live = await compareWithLive();

  log(`  Live site    ${live.live ?? "-"}`);
  if (live.version) log(`  Live code    ${live.version}`);
  log(`  Same as live ${live.verdict.toUpperCase()}: ${live.detail}`);
  if (live.cloud) log(`  Live Cloudinary ${live.cloud}`);
  log();

  return { ...database, live };
};

/* ---------- The plan ---------- */

const getState = (fingerprint) => {
  const all = readJson(STATE_FILE, {});
  all[fingerprint] ??= { users: {}, posts: {} };
  return { all, current: all[fingerprint] };
};

// Joins each planned post with its file, its licence and the file's facts.
const loadPlan = async () => {
  const licences = readJson(at("licensed-sources.json"), []);
  const hashes = new Map();
  const captions = new Set();
  const problems = [];
  const plan = [];

  for (const post of posts) {
    const licensedFile = at("media/licensed", `${post.id}.mp4`);
    const isLicensed =
      post.sourcing === "licensed-slot" && fs.existsSync(licensedFile);

    const file = isLicensed ? licensedFile : at("media", post.media);
    const media = await inspectMedia(file, post.type);
    const found = [...media.problems];

    const licence = isLicensed
      ? licences.find((entry) => entry.post === post.id)
      : null;

    if (isLicensed) found.push(...checkLicence(licence));

    if (media.sha256) {
      const twin = hashes.get(media.sha256);
      if (twin) found.push(`is the same file as post ${twin}`);
      hashes.set(media.sha256, post.id);
    }

    const caption =
      isLicensed && licence?.author
        ? `${post.caption}\n\nClip: ${licence.author} (${licence.licence})`
        : post.caption;

    if (captions.has(caption)) found.push("repeats another caption");
    captions.add(caption);
    if (caption.length > 600) found.push("caption is over 600 characters");

    problems.push(...found.map((text) => `Post ${post.id}: ${text}`));

    plan.push({
      ...post,
      caption,
      file,
      media,
      source: isLicensed
        ? { kind: "licensed", ...licence }
        : {
            kind: post.sourcing === "trend-inspired" ? "trend-inspired" : "original",
            author: "Made for Nexo",
            licence: "Own work. Fonts and emoji under the SIL Open Font License.",
            ...(post.trend && { trend: post.trend }),
          },
    });
  }

  for (const [index, account] of accounts.entries()) {
    const avatar = await inspectMedia(at("media", account.avatar), "image");
    problems.push(
      ...avatar.problems.map((text) => `Picture ${index + 1}: ${text}`),
    );
    if (account.bio.length > 150) problems.push(`${account.username}: bio too long`);
  }

  return { plan, problems };
};

// What already exists, compared with what this script created before.
const compareWithDatabase = async (plan, state) => {
  const conflicts = [];
  const done = new Set();

  for (const account of accounts) {
    const email = `${account.username}@${EMAIL_DOMAIN}`;
    const existing = await User.findOne({
      $or: [{ username: account.username }, { email }],
    })
      .select("username email")
      .lean();

    if (!existing) continue;

    const isOurs =
      existing.username === account.username && existing.email === email;

    if (!isOurs) {
      conflicts.push(`@${account.username} belongs to someone else`);
      continue;
    }

    state.users[account.username] ??= { id: String(existing._id) };

    // Also catches a post saved just before a crash.
    const captions = await Post.find({ author: existing._id })
      .select("caption image")
      .lean();

    for (const post of plan.filter((p) => p.account === account.username)) {
      const match = captions.find(
        (item) => tidy(item.caption) === tidy(post.caption),
      );

      if (!match) continue;

      done.add(post.id);
      state.posts[post.id] ??= {
        id: String(match._id),
        url: match.image.url,
        publicId: match.image.publicId,
      };
    }
  }

  return { conflicts, done };
};

/* ---------- Commands ---------- */

const dryRun = async () => {
  log("DRY RUN: reads only, nothing is created or changed\n");

  const database = await showDatabase();
  const { plan, problems } = await loadPlan();
  const { current } = getState(database.fingerprint);
  // Fills in anything the database has but this computer's notes don't.
  const known = structuredClone(current);
  const { conflicts, done } = await compareWithDatabase(plan, known);

  const usage = await cloudinary.api.usage().catch(() => null);
  const totalBytes = plan.reduce((sum, post) => sum + post.media.bytes, 0);
  const count = (kind) => plan.filter((p) => p.source.kind === kind).length;

  log("PLANNED WRITES");

  for (const account of accounts) {
    const exists = Boolean(known.users[account.username]);
    log(
      `\n  @${account.username}  ${account.name}  (${exists ? "already exists" : "new account"})`,
    );
    log(`  ${account.bio}`);

    for (const post of plan.filter((p) => p.account === account.username)) {
      const { width, height, seconds, bytes } = post.media;
      const facts = [
        post.type,
        `${width}x${height}`,
        seconds && `${seconds.toFixed(1)}s`,
        mb(bytes),
        post.source.kind,
      ].filter(Boolean);

      log(
        `    ${post.id} ${done.has(post.id) ? "[done] " : ""}${post.title}  (${facts.join(", ")})`,
      );
    }
  }

  const newUsers = accounts.filter((a) => !known.users[a.username]).length;

  log("\nTOTALS");
  log(`  users          +${newUsers}`);
  log(`  posts          +${plan.length - done.size}`);
  log("  other records   0 changed, 0 deleted");
  log(
    `  Sourcing       ${count("original")} original, ${count("trend-inspired")} trend-inspired, ${count("licensed")} licensed`,
  );
  log(`  Cloudinary     +${mb(totalBytes)} storage; about the same again each time one person watches everything`);
  if (usage?.credits) {
    log(
      `  Cloudinary now ${usage.credits.usage} of ${usage.credits.limit ?? "?"} credits used (${usage.plan ?? "plan unknown"})`,
    );
  }

  const api = await request(API);
  log(`  Backend        ${api.status === 200 ? "running" : "NOT RUNNING, start it before \"run\""} (${API})`);

  const issues = [...problems, ...conflicts];
  log(`\nCHECKS: ${issues.length ? `${issues.length} to fix` : "all passed"}`);
  issues.forEach((issue) => log(`  - ${issue}`));

  if (database.live.verdict !== "same") {
    log("\nNOTE: this database is not confirmed to be the live site's database.");
  }

  saveReport();
  if (issues.length) process.exitCode = 1;
};

const backup = async () => {
  const database = await getDatabase();
  const { EJSON } = mongoose.mongo.BSON;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const folder = at("backups", `${database.name}-${stamp}`);

  fs.mkdirSync(folder, { recursive: true });
  log(`Backing up "${database.name}" on ${database.host}`);

  const { db } = mongoose.connection;
  const collections = {};

  for (const { name, type } of await db.listCollections().toArray()) {
    if (type === "view") continue;

    const file = path.join(folder, `${name}.ndjson`);
    const out = fs.openSync(file, "w");
    let written = 0;

    // Extended JSON keeps ids and dates exact, and mongoimport can read it.
    for await (const document of db.collection(name).find({})) {
      fs.writeSync(out, `${EJSON.stringify(document, { relaxed: false })}\n`);
      written += 1;
    }
    fs.closeSync(out);

    const readBack = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => EJSON.parse(line)).length;

    if (readBack !== written) stop(`${name}: the copy doesn't match`);

    collections[name] = written;
    log(`  ${name}: ${written}`);
  }

  // Written last, so an interrupted backup is never mistaken for a good one.
  fs.writeFileSync(
    path.join(folder, "complete.local"),
    JSON.stringify({ ...database, takenAt: new Date(), collections }, null, 2),
  );

  log(`\nSaved in seed/backups/${path.basename(folder)}`);
  log("It holds private user data, including password hashes. Don't share it.");
};

const findBackup = (fingerprint) => {
  if (!fs.existsSync(at("backups"))) return null;

  return fs
    .readdirSync(at("backups"))
    .map((name) => readJson(at("backups", name, "complete.local"), null))
    .find(
      (info) =>
        info?.fingerprint === fingerprint &&
        Date.now() - new Date(info.takenAt).getTime() < BACKUP_MAX_AGE_MS,
    );
};

/* A signed-in connection to the app's API, as one demo account. */
const signIn = async (account, login, { register = false } = {}) => {
  const body = register
    ? {
        username: account.username,
        email: login.email,
        password: login.password,
        name: account.name,
      }
    : { username: account.username, password: login.password };

  const answer = await request(
    `${API}/auth/${register ? "register" : "login"}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );

  const cookie = answer.headers
    ?.getSetCookie()
    .find((value) => value.startsWith("token="))
    ?.split(";")[0];

  if (!answer.body.success || !cookie) {
    stop(
      `@${account.username}: ${register ? "sign-up" : "login"} failed (${answer.body.message || answer.error || answer.status})`,
    );
  }

  return (route, init = {}) =>
    request(`${API}${route}`, {
      timeout: 120000,
      ...init,
      headers: { cookie, ...init.headers },
    });
};

const toFile = (file, type) =>
  new File([fs.readFileSync(file)], path.basename(file), { type });

const requireConfirmation = async () => {
  const database = await getDatabase();

  if (options["confirm-db"] !== database.name) {
    stop(
      `This changes the database "${database.name}" on ${database.host}.\n` +
        `To go ahead, add --confirm-db=${database.name}`,
    );
  }

  if (!["localhost", "127.0.0.1"].includes(new URL(API).hostname)) {
    stop("The API must be the backend running on this computer.");
  }

  if ((await request(API)).status !== 200) {
    stop(`The backend isn't running at ${API}. Start it with "npm run dev".`);
  }

  // The backend must be connected to the database that was just confirmed.
  const newest = await Post.findOne({}).sort({ createdAt: -1 }).lean();

  if (newest) {
    const seen = await request(`${API}/post/${newest._id}/meta`, {
      headers: { accept: "application/json" },
    });
    if (seen.status !== 200) {
      stop("The running backend uses a different database. Restart it.");
    }
  }

  return database;
};

const run = async () => {
  const database = await requireConfirmation();
  const { all, current: state } = getState(database.fingerprint);
  const save = () => writeJson(STATE_FILE, all);

  const { plan, problems } = await loadPlan();
  const { conflicts, done } = await compareWithDatabase(plan, state);

  if (problems.length || conflicts.length) {
    stop(`Fix these first:\n  - ${[...problems, ...conflicts].join("\n  - ")}`);
  }

  if (!findBackup(database.fingerprint)) {
    stop('No backup from the last 24 hours. Run "npm run seed -- backup" first.');
  }

  const logins = readJson(ACCOUNTS_FILE, {});
  logins[database.fingerprint] ??= {};
  const saved = logins[database.fingerprint];
  const sessions = {};

  log("ACCOUNTS");

  for (const [index, account] of accounts.entries()) {
    const isNew = !state.users[account.username];

    if (!saved[account.username]) {
      if (!isNew) stop(`The password for @${account.username} is not on this computer.`);

      // Saved before signing up, so it can't be lost if something fails.
      saved[account.username] = {
        email: `${account.username}@${EMAIL_DOMAIN}`,
        password: crypto.randomBytes(18).toString("base64url"),
      };
      writeJson(ACCOUNTS_FILE, logins);
    }

    const session = await signIn(account, saved[account.username], {
      register: isNew,
    });

    if (isNew) {
      const user = await User.findOne({ username: account.username })
        .select("_id")
        .lean();

      if (!user) stop("The running backend uses a different database.");

      state.users[account.username] = { id: String(user._id) };
      save();
    }

    if (!state.users[account.username].profileDone) {
      const form = new FormData();
      form.append("name", account.name);
      form.append("bio", account.bio);
      form.append(
        "profilePicture",
        toFile(at("media", account.avatar), "image/jpeg"),
      );

      const answer = await session("/user/me", { method: "PUT", body: form });

      if (!answer.body.success) {
        stop(`@${account.username}: ${answer.body.message || answer.status}`);
      }

      state.users[account.username].profileDone = true;
      save();
    }

    sessions[account.username] = session;
    log(`  ${index + 1}/${accounts.length} @${account.username} ${isNew ? "created" : "already there"}`);
  }

  // One post from each account in turn, so the feed isn't five solid blocks.
  const queue = plan
    .filter((post) => !done.has(post.id))
    .sort((a, b) => (a.id - 1) % 10 - (b.id - 1) % 10 || a.id - b.id)
    .slice(0, Number(options.limit) || Infinity);

  const batchSize = Number(options.batch) || 10;
  const pause = Number(options.pause ?? 2000);

  log(`\nPOSTS: ${queue.length} to create, ${done.size} already there`);

  for (const [index, post] of queue.entries()) {
    if (index && index % batchSize === 0) {
      log(`  -- batch of ${batchSize} done, waiting --`);
      await wait(pause * 5);
    }

    const author = state.users[post.account].id;
    const findSaved = () => findPost(author, post.caption);

    let record = null;
    let reason = "";

    for (let attempt = 1; attempt <= 3 && !record; attempt += 1) {
      if (attempt > 1) await wait(pause * attempt);

      // An earlier attempt may have worked even though its answer was lost.
      record = await findSaved();
      if (record) break;

      const form = new FormData();
      form.append(
        "image",
        toFile(post.file, post.type === "image" ? "image/jpeg" : "video/mp4"),
      );
      form.append("caption", post.caption);

      const answer = await sessions[post.account]("/post/create", {
        method: "POST",
        body: form,
      });

      record = answer.body.success ? await findSaved() : null;
      reason = answer.body.message || answer.error || String(answer.status);

      // Asking again can't fix a request the app refused.
      if (answer.status >= 400 && answer.status < 500) break;
    }

    if (!record) {
      stop(
        `Post ${post.id} failed: ${reason}\n` +
          `${index} posts were created and kept. Run the same command to continue.`,
      );
    }

    state.posts[post.id] = {
      id: String(record._id),
      url: record.image.url,
      publicId: record.image.publicId,
      sha256: post.media.sha256,
      source: post.source,
      createdAt: record.createdAt,
    };
    save();

    log(`  ${String(index + 1).padStart(2)}/${queue.length}  ${post.id} @${post.account}  ${post.title}`);
    await wait(pause);
  }

  log("\nFinished. Now run: npm run seed -- verify");
  saveReport();
};

const verify = async () => {
  const database = await showDatabase();
  const { current: state } = getState(database.fingerprint);
  const logins = readJson(ACCOUNTS_FILE, {})[database.fingerprint] ?? {};
  let failed = 0;

  const check = (label, ok, detail = "") => {
    if (!ok) failed += 1;
    log(`  ${ok ? "PASS" : "FAIL"}  ${label}${ok || !detail ? "" : `: ${detail}`}`);
  };

  log("CHECKS");

  const sessions = {};
  for (const account of accounts) {
    const session = logins[account.username]
      ? await signIn(account, logins[account.username]).catch(() => null)
      : null;
    check(`@${account.username} can log in`, session);
    if (!session) continue;

    sessions[account.username] = session;

    const own = await session("/post/posts");
    const expected = posts.filter((p) => p.account === account.username);
    const captions = (own.body.posts || []).map((p) => tidy(p.caption));
    const missing = expected.filter(
      (p) => !captions.some((caption) => caption.startsWith(tidy(p.caption))),
    );
    check(
      `@${account.username} profile shows its ${expected.length} posts`,
      !missing.length,
      `missing ${missing.map((p) => p.id).join(", ")}`,
    );
  }

  const ids = Object.values(state.posts).map((post) => post.id);
  const stored = await Post.countDocuments({ _id: { $in: ids } });
  check(`${posts.length} posts are in MongoDB`, stored === posts.length, `found ${stored}`);

  const broken = [];
  for (const [id, post] of Object.entries(state.posts)) {
    const answer = await request(post.url, { method: "HEAD" });
    const type = answer.headers?.get("content-type") || "";
    if (answer.status !== 200 || !/^(image|video)\//.test(type)) broken.push(id);
  }
  check("every media address works", !broken.length, broken.join(", "));

  const [viewer] = Object.values(sessions);
  if (viewer) {
    const seen = new Set();
    let answer = await viewer("/post/feed");
    let more = answer.body.pagination?.hasMore;
    let repeated = false;

    const collect = (list = []) =>
      list.forEach((post) => {
        if (seen.has(post._id)) repeated = true;
        seen.add(post._id);
      });

    collect(answer.body.posts);
    while (more) {
      answer = await viewer("/post/feed/more", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seen: [...seen] }),
      });
      collect(answer.body.posts);
      more = answer.body.hasMore;
    }

    // Home and Explore share this feed. It leaves out the viewer's own posts.
    const others = posts
      .filter((p) => p.account !== Object.keys(sessions)[0])
      .map((p) => state.posts[p.id]?.id);
    const absent = others.filter((id) => !seen.has(id));
    check(`feed and Explore reach all ${others.length} posts by the other accounts`, !absent.length, `${absent.length} missing`);
    check("no post appears twice", !repeated);
  }

  log(`\n${failed ? `${failed} FAILED` : "All passed"}`);
  log("Playing videos on a phone and a computer still needs a person to look.");
  saveReport();
  if (failed) process.exitCode = 1;
};

const undo = async () => {
  const database = await getDatabase();
  const { all, current: state } = getState(database.fingerprint);
  const postEntries = Object.entries(state.posts);
  const userEntries = Object.entries(state.users);

  log(`Created by this script in "${database.name}":`);
  log(`  ${userEntries.length} accounts: ${userEntries.map(([name]) => `@${name}`).join(", ") || "none"}`);
  log(`  ${postEntries.length} posts, with their files, likes and comments`);

  if (!options["confirm-db"]) {
    log(`\nNothing was removed. To remove them for good, add --confirm-db=${database.name}`);
    return;
  }

  await requireConfirmation();

  const logins = readJson(ACCOUNTS_FILE, {})[database.fingerprint] ?? {};

  for (const account of accounts) {
    const user = state.users[account.username];
    if (!user) continue;

    const session = await signIn(account, logins[account.username] ?? {});

    // The app's own delete also removes the file, comments and bookmarks.
    for (const post of posts.filter((p) => p.account === account.username)) {
      const created = state.posts[post.id];
      if (!created) continue;

      const answer = await session(`/post/delete/${created.id}`, {
        method: "DELETE",
      });

      if (!answer.body.success && answer.status !== 404) {
        stop(`Post ${post.id}: ${answer.body.message || answer.status}`);
      }

      delete state.posts[post.id];
      writeJson(STATE_FILE, all);
      log(`  removed post ${post.id}`);
    }

    const [ownPosts, ownComments] = await Promise.all([
      Post.countDocuments({ author: user.id }),
      Comment.countDocuments({ author: user.id }),
    ]);

    if (ownPosts || ownComments) {
      log(`  kept @${account.username}: it also has ${ownPosts} posts and ${ownComments} comments this script didn't make`);
      continue;
    }

    const record = await User.findById(user.id).select("profilePicture").lean();

    await User.updateMany(
      { $or: [{ followers: user.id }, { following: user.id }] },
      { $pull: { followers: user.id, following: user.id } },
    );
    await Notification.deleteMany({
      $or: [{ sender: user.id }, { recipient: user.id }],
    });
    // Both must match, so no other account can ever be removed here.
    await User.deleteMany({
      _id: user.id,
      email: `${account.username}@${EMAIL_DOMAIN}`,
    });

    if (record?.profilePicture?.publicId) {
      await cloudinary.uploader.destroy(record.profilePicture.publicId);
    }

    delete state.users[account.username];
    writeJson(STATE_FILE, all);
    log(`  removed @${account.username}`);
  }

  log("\nFinished.");
  saveReport();
};

/* ---------- Start ---------- */

const commands = { "dry-run": dryRun, identity: showDatabase, backup, run, verify, undo };

if (!commands[command]) {
  console.error(`Unknown command "${command}". Use: ${Object.keys(commands).join(", ")}`);
  process.exit(1);
}

try {
  await connectDB();
  console.log();
  await commands[command]();
} catch (error) {
  console.error(error instanceof Stop ? `\nSTOPPED: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
