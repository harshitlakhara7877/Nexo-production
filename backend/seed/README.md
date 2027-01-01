# Pilot content seeder

Creates 5 demo accounts and 50 posts (40 reels, 10 images) through Nexo's own
sign-up and post routes. Every account's bio says it is a demo account.
Nothing runs by itself, and the default command only reads.

## Commands

Run these in the `backend` folder. The backend must be running
(`npm run dev`) for `run`, `verify` and `undo`.

| Command | What it does | Changes the database? |
|---|---|---|
| `npm run seed` | Dry run: database identity, all planned writes, all checks | No |
| `npm run seed -- identity` | Only shows which database this is and compares it with the live site | No |
| `npm run seed -- backup` | Copies every collection into `seed/backups` | No |
| `npm run seed -- run --confirm-db=NAME` | Creates the accounts and posts | **Yes** |
| `npm run seed -- verify` | Checks logins, posts, media, profiles and feed | No |
| `npm run seed -- undo` | Lists what `undo` would remove | No |
| `npm run seed -- undo --confirm-db=NAME` | Removes the pilot for good | **Yes** |

Options for `run`: `--limit=3` creates only the first 3 posts, `--batch=10`
sets the batch size, `--pause=2000` sets the wait between posts in milliseconds.

`run` refuses to start unless:

- the database name you type matches the connected database
- a backup of that same database was made in the last 24 hours
- all 50 files and all licence entries pass their checks
- none of the 5 usernames belongs to someone else
- the backend on this computer is running and uses that same database

## Is this the live database?

`npm run seed -- identity` prints the cluster address and database name, never
the user name or password. It then asks the live site for posts that exist in
this database:

- **SAME**: the live site has them, so this is the live database.
- **DIFFERENT**: the live site doesn't know them.
- **UNKNOWN**: the live backend is down, or this database has no posts yet.

If it says UNKNOWN, compare by hand: Vercel > the backend project > Settings >
Environment Variables > `MONGO_URI`. The part between `@` and `/` is the
cluster, and the part between `/` and `?` is the database name. If there is no
name there, MongoDB uses `test`.

## Duplicates and interruptions

- Posts already in the database are recognised by account and caption and are
  skipped, so running it twice creates nothing twice.
- If it stops halfway, run the same command again. It continues where it left
  off.
- Two posts can't share the same file or caption.

## Private files (never commit or share)

| File | Contents |
|---|---|
| `pilot-accounts.local` | The generated demo passwords |
| `pilot-state.local` | What was created, with the source of every file |
| `backups/` | Private user data, including password hashes |

They are listed in `seed/.gitignore`, together with `media/` and `reports/`.

## Rolling back

1. `npm run seed -- undo` lists what the script created.
2. `npm run seed -- undo --confirm-db=NAME` removes it: the posts with their
   Cloudinary files, comments and bookmarks, then the accounts, their pictures,
   notifications and follows.

It only touches records this script created. If someone used a demo account to
add posts or comments, that account is kept and reported. Chats that real users
started with a demo account are kept too.

**Full restore from a backup** is a last resort: it also undoes everything real
users did since the backup. With MongoDB's own tool, once per file:

    mongoimport --uri="..." --collection=posts --mode=upsert --file=posts.ndjson

## Media sources

Every post has an original file in `media/`, so nothing depends on a stock site
or an API key. Trend-inspired posts remake a popular *format*. No clip, sound or
text was taken from anyone's post.

### Adding licensed clips (optional)

Posts 03, 04, 13, 14, 23, 24, 33, 34, 43 and 44 can use a licensed clip:

1. Pick one clip by hand from a site below and save its page address.
2. Edit it: crop to 1080x1920, add the text, trim to 3-60 seconds. The free
   licences don't allow publishing the untouched clip on its own.
3. Export as H.264 MP4 with "fast start" (also called "web optimised") to
   `media/licensed/03.mp4`, using the post's number.
4. Add an entry to `licensed-sources.json`:

        [
          {
            "post": "03",
            "sourceUrl": "https://...",
            "author": "...",
            "licence": "Pixabay Content License",
            "licenceUrl": "https://pixabay.com/service/license-summary/",
            "downloadedOn": "2026-12-26",
            "editsMade": "Cropped, trimmed, title added"
          }
        ]

The dry run uses the clip automatically and adds a credit to the caption. A clip
without a complete entry blocks the run.

| Source | Status in December 2026 | Rules that matter here |
|---|---|---|
| Pixabay website | Usable by hand | Free, credit optional. No untouched copies, no misleading use, check brands and faces. |
| Pixabay API | Needs a free key; not used | Cache results for 24 hours, no systematic mass downloads, no permanent image hotlinks. |
| Pexels website | Usable by hand | Free, credit appreciated. No untouched copies. |
| Pexels API | New keys are paused; not used | |
| Coverr | Usable by hand | Free downloads need a credit. |
| Wikimedia Commons | Usable by hand | Check each file's licence. CC BY needs a credit, CC BY-SA also applies to your edit. |
| Unsplash API | Not usable | Images must be served from Unsplash, which Nexo doesn't do. |
| Instagram, X, TikTok, YouTube | Not usable | Only with the creator's written permission, noted in a `permission` field. |

Don't put music from a trending reel under any clip. That needs its own licence.

## What carousels would need

A post holds one file today: `image.url`, `image.publicId` and one `mediaType`.
Doing carousels properly means:

1. **Model:** a `media` list of `{ url, publicId, type, width, height }`. Keep
   `image` as the first item, so old posts and old app versions still work.
2. **Upload:** accept up to 10 files (`upload.array`), limit the total size, and
   delete the files already uploaded if a later one fails.
3. **Delete:** remove every file, not only the first.
4. **Create page:** choose several files, reorder and remove them, and show
   progress for each.
5. **A shared viewer** with swipe, arrows, dots, keyboard control, and videos
   that pause when swiped away. It must be used in PostCard, CommentDialog, Reel
   and the Post page.
6. **Grids:** a "several items" icon in Profile, Search and Bookmarks.
7. **Chats, notifications and link previews:** use the first item.
8. **Tests:** old single-file posts, mixed photos and videos, and one failed
   upload out of several.
