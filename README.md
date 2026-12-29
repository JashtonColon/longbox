# Longbox

Comic and book reader for Android and Windows. No ads, no account, no tracking.

- Reads CBZ, CBR (RAR4 and RAR5), CBT, ZIP, PDF and EPUB. Files are recognized by content, so a zip named `.cbr` opens. CB7 is not supported.
- Finds CBZ/CBR/CBT anywhere on the phone. PDF, EPUB and ZIP only in chosen folders and in `Comics`.
- Home shows the page you stopped on, next in series, unread and favorites. Ratings are 1 to 5 stars.
- Reader: tap or swipe, pinch to zoom, left to right, right to left (manga) or scrolling. Two pages side by side when the phone is sideways or on a tablet. At the end, one more page turn opens the next issue (or the next book in a reading order).
- Library: search, filters, a series per folder (a folder with several titles lists each title in order), mark a whole series read or unread, reading orders across series (make one, or import a `.json` file), and a storage view.
- Comic details: the writer, artist, publisher, year and summary from a comic's ComicInfo.xml show on its info card.
- Get comics: Digital Comic Museum, Comic Book Plus, two Internet Archive picks, any OPDS server, and the Comic Scraper PC app's shared library ("Download all" saves into series folders).
- Comic Scraper (in Get comics): search Batcave, MangaDex and WeebCentral, or paste a series or chapter link, then download issues, trades (TPBs, each one file even when the site splits it into parts) or chapters into `Comics/<series>`. Each comic gets a ComicInfo.xml. Choose a number range or every one; comics already in the folder are skipped. When Batcave shows a "verify you are human" check, its page comes to the front so you can tap it.
  - **Follow** a series: once a day, when Longbox opens, new issues or chapters download by themselves.
  - **Reading lists** from [Comic Book Reading Orders](https://comicbookreadingorders.com) and League of Comic Geeks: paste a link; each series is matched to Batcave and every issue that's out downloads in reading order (`0001 - Title #1.cbz`). The list also becomes a reading order.
  - Downloads keep going with the screen off, with a notification showing progress and a Stop button.
- Site rules: Batcave's address and page patterns, and the MangaDex and WeebCentral addresses, come from `rules/sites.json` in the Comic Scraper repository (fetched when Longbox opens, last good copy kept, built-in copy in `assets/rules.js`). Editing that file fixes Longbox and Comic Scraper at once when a site moves. **Check the sites** on the Comic Scraper screen tests each site.
- Debug log (Settings → Debug log): every Comic Scraper step, save and library scan, with Share and Copy.
- Google Drive sync of reading progress, ratings and reading orders (Settings → Google Drive sync).
- Updates itself: once a day (or from Settings → Updates) it checks this repo's latest GitHub release, and **Update now** downloads the APK and opens Android's installer. Only a newer Longbox from this repo's releases, signed with the same key, is accepted.
- Android 7.0 or newer.

## Longbox for Windows
`desktop/` is the Windows app (Electron). It runs the phone app's own screens from `assets/`, so a change there reaches both.
- Books: everything in `Documents\Comics` (the Comic Scraper PC app's folder too) and in folders you add; CBZ, CBR and CBT anywhere in your user folder.
- Keys: arrows, Space, Page Up/Down, Home/End, mouse wheel; Ctrl+wheel or `+` `-` `0` to zoom; F or F11 fullscreen; Esc back; Ctrl+F search; F5 scan again.
- `main.js` does what the Java files do on the phone; `preload.js` is the `Native` bridge; `lib/` has the library, zip, downloads, Drive sync and updater; `lib/assets.js` swaps the few words that say "phone"; `screen/` has the desktop extras. PDF pages and covers are drawn in a hidden sandboxed page (`screen/helper.js`).
- Build: `cd desktop && npm install && npm run dist` makes `dist/Longbox-Setup.exe`. Test: `npm test` (Linux).
- Releases: `.github/workflows/desktop.yml` builds it on every `vX.Y` tag and adds it to that release. Its updater offers only releases that have `Longbox-Setup.exe`. Keep the APK in every release too: phones look at the newest one.

## Layout
- `src/.../Core.java`, `Book.java`: scanning, opening files, thumbnails, `/meta/<id>` (a comic's ComicInfo.xml). No Android code, so they run on a PC.
- `src/.../MainActivity.java`: Android side (permissions, storage, downloads, PDF drawing) and the `Native` bridge the screens call.
- `src/.../BrowseActivity.java`: the comic museum browser.
- `src/.../Site.java`: Comic Scraper's hidden browser for the comic sites. Their pages reach the app only as text.
- `src/.../Grab.java`: saves a comic's page images (and its ComicInfo.xml) as one .cbz. No Android code.
- `src/.../Bg.java`: the foreground service that keeps downloads running with the screen off (wake lock, Wi-Fi lock, progress notification).
- `src/.../Sync.java` and `assets/sync.js`: Google Drive sync. Sign-in is Google's device flow (a code entered at google.com/device), scope `drive.appdata` only. The client ID and secret are entered in Settings and kept in the app's private storage.
- `src/.../Updater.java` and `assets/update.js`: the built-in updater.
- `assets/`: screens and reader (`app.js`, `app.css`). `unrar-worker.js` is built from node-unrar-js (MIT) by `devtest/rar-worker.js`.
  - `scraper.js`: Comic Scraper's screens and site reading (ported from the Comic Scraper app's Python engine).
  - `follow.js`: Follow. `lists.js`: reading lists from Comic Book Reading Orders and League of Comic Geeks (port of the app's `readinglist.py`). `orders.js`: reading orders.
- Saved data (app storage): `state.json` (per book: page, finished, rating, last changed), `settings.json`, `catalogs.json`, `follows.json`, `lists.json`, `orders.json`, `drive.json`.
- `build.sh` makes the APK. It needs `longbox.keystore` next to it: without it, it makes a new key, and a build with a new key won't install over Longbox on a phone.

## Releases
GitHub Actions (`.github/workflows/release.yml`) builds Longbox.apk on every `vX.Y` tag and makes the release, with `notes/vX.Y.md` as its notes and `notes/vX.Y.title` as its title. The updater on phones then offers it.

1. Raise `android:versionCode` and set `android:versionName` in AndroidManifest.xml to match the tag (`1.4` for `v1.4`).
2. Write `notes/v1.4.md` (and `notes/v1.4.title`).
3. Push, then push the tag: `git tag v1.4 && git push origin v1.4`.

The workflow needs the repository secret **LONGBOX_KEYSTORE**: `longbox.keystore` as base64 (`base64 -w0 longbox.keystore`, or `[Convert]::ToBase64String([IO.File]::ReadAllBytes("longbox.keystore"))` in PowerShell). Without it the workflow builds nothing and says so. It checks that the APK is signed with Longbox's key (SHA-1 `1b49a08d10541778569d9b68e8e059f99f1ec5f4`).

## Testing on a PC
    bash devtest/run_all.sh /tmp/lb 8124

That makes a test phone (`devtest/make_comics.py`), starts `devtest/DevServer.java` (Core, Book and Grab with a stand-in for the phone) and runs, in order:
- `test.py`: library, reader, RAR, PDF, EPUB, ratings, delete.
- `scraper_test.py`: Comic Scraper against fake copies of Batcave, MangaDex and WeebCentral.
- `update_test.py`: the updater's screens.
- `fixes_test.py`: a series with two titles; swiping a sheet closed.
- `features_test.py`: comic details, Follow, background downloads, reading lists (fake League of Comic Geeks and Comic Book Reading Orders), reading orders, next issue, two-page spreads, mark read, storage, Google Drive sync, the PC app's shared library.
- `GrabTest.java`: saving comics from a local web server.

Needs Playwright with Chromium, cairocffi (pip), rar and poppler-utils (apt).

## Reading order files

Library → Reading orders → Import reading order takes a `.json` file, or its text pasted in:

```json
{ "name": "Batman: The Long Halloween",
  "issues": [ { "series": "Batman: The Long Halloween", "year": 1996, "number": "1" }, "Batman: The Long Halloween (1996) #2" ] }
```

`year` is the year the series began, and can be left out. Longbox matches each issue to the books you already have and marks the missing ones; nothing is downloaded. Missing issues fill in by themselves when you add them.
