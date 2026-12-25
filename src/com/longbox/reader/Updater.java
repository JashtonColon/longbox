package com.longbox.reader;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The built-in updater. Asks GitHub for Longbox's latest release, downloads its APK with Android's
 * download manager and opens Android's installer for it. Only APKs from Longbox's own GitHub
 * releases are accepted, and only if they are a newer Longbox signed with the same key.
 * Events for the UI: update {req, ok, tag, name, notes, page, apk, size | why},
 * uallow (Android needs "install unknown apps" turned on), uprogress {done, total},
 * uready (installer opened), ufail {why}.
 */
class Updater {
    static final String REPO = "JashtonColon/longbox";
    static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
    static final String PAGE = "https://github.com/" + REPO + "/releases";
    static final String ASSETS = "https://github.com/" + REPO + "/releases/download/";

    final MainActivity a;
    String waitUrl, waitVersion;        // download waiting for "install unknown apps" to be allowed
    long running = -1;                  // download manager id of the update being fetched

    Updater(MainActivity a) { this.a = a; }

    String version() {
        try { return a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
    }
    int code() {
        try { return a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionCode; } catch (Exception e) { return 0; }
    }

    /** Runs on a worker thread. */
    void check(String req) {
        String out;
        try {
            HttpURLConnection c = a.open(LATEST, false, null, "application/vnd.github+json");
            int status = c.getResponseCode();
            if (status == 404) throw new IOException("Longbox has no releases on GitHub yet.");
            if (status == 403 || status == 429) throw new IOException("GitHub is busy. Try again in a few minutes.");
            if (status >= 400) throw new IOException("GitHub answered with error " + status + ".");
            JSONObject r = new JSONObject(new String(MainActivity.capped(c.getInputStream(), 4 << 20), "UTF-8"));
            String apk = "", size = "0";
            JSONArray as = r.optJSONArray("assets");
            for (int i = 0; as != null && i < as.length(); i++) {
                JSONObject x = as.getJSONObject(i);
                String u = x.optString("browser_download_url");
                if (x.optString("name").toLowerCase().endsWith(".apk") && u.startsWith(ASSETS)) { apk = u; size = String.valueOf(x.optLong("size")); break; }
            }
            String page = r.optString("html_url");
            if (!page.startsWith(PAGE)) page = PAGE;
            out = "{\"req\":" + Core.q(req) + ",\"ok\":true,\"tag\":" + Core.q(r.optString("tag_name")) + ",\"name\":" + Core.q(r.optString("name"))
                + ",\"notes\":" + Core.q(r.optString("body")) + ",\"page\":" + Core.q(page) + ",\"apk\":" + Core.q(apk) + ",\"size\":" + size + "}";
        } catch (Exception e) {
            out = "{\"req\":" + Core.q(req) + ",\"ok\":false,\"why\":" + Core.q(MainActivity.why(e)) + "}";
        }
        a.emit("update", out);
    }

    /** Android 8+ asks the user once to let Longbox install apps. */
    boolean mayInstall() {
        if (Build.VERSION.SDK_INT < 26) return true;
        try { return (Boolean) PackageManager.class.getMethod("canRequestPackageInstalls").invoke(a.getPackageManager()); }
        catch (Exception e) { return true; }
    }

    /** UI thread. */
    void install(String url, String version) {
        if (url == null || !url.startsWith(ASSETS)) { fail("That isn't a Longbox update."); return; }
        if (running >= 0) return;
        if (!mayInstall()) {
            waitUrl = url; waitVersion = version;
            a.emit("uallow", "{}");
            try { a.startActivity(new Intent("android.settings.MANAGE_UNKNOWN_APP_SOURCES", Uri.parse("package:" + a.getPackageName()))); }
            catch (Exception e) { a.startActivity(new Intent("android.settings.SECURITY_SETTINGS")); }
            return;
        }
        waitUrl = null;
        download(url, version);
    }

    void cancel() { waitUrl = null; }

    /** Back from Android's settings: carry on if it was allowed. */
    void resumed() {
        if (waitUrl != null && mayInstall()) { String u = waitUrl, v = waitVersion; waitUrl = null; download(u, v); }
    }

    void download(String url, String version) {
        final DownloadManager dm = (DownloadManager) a.getSystemService(Context.DOWNLOAD_SERVICE);
        String name = "Longbox-" + version.replaceAll("[^A-Za-z0-9.]", "") + ".apk";
        File dir = a.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) { fail("The phone's storage isn't available right now."); return; }
        new File(dir, name).delete();
        final long id;
        try {
            DownloadManager.Request q = new DownloadManager.Request(Uri.parse(url))
                .setTitle("Longbox " + version)
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(a, Environment.DIRECTORY_DOWNLOADS, name);
            id = dm.enqueue(q);
        } catch (Exception e) { fail("Couldn't start the download: " + MainActivity.why(e)); return; }
        running = id;
        a.emit("uprogress", "{\"done\":0,\"total\":0}");
        new Thread(new Runnable() { public void run() {
            try {
                while (true) {
                    Thread.sleep(400);
                    int status = -1; long done = 0, total = 0; String local = null;
                    Cursor c = dm.query(new DownloadManager.Query().setFilterById(id));
                    if (c != null) {
                        try {
                            if (c.moveToFirst()) {
                                status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                                done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                                total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                                local = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
                            }
                        } finally { c.close(); }
                    }
                    if (status == DownloadManager.STATUS_SUCCESSFUL) { finished(dm, id, local); return; }
                    if (status == DownloadManager.STATUS_FAILED || status == -1) { running = -1; fail("The download didn't finish. Check your connection and try again."); return; }
                    a.emit("uprogress", "{\"done\":" + done + ",\"total\":" + total + "}");
                }
            } catch (InterruptedException e) { running = -1; }
        } }).start();
    }

    void finished(final DownloadManager dm, final long id, String local) {
        running = -1;
        String path = local == null ? null : Uri.parse(local).getPath();
        String bad = path == null ? "The downloaded update is missing. Try again." : problem(path);
        if (bad != null) { fail(bad); return; }
        a.runOnUiThread(new Runnable() { public void run() {
            Uri u = dm.getUriForDownloadedFile(id);
            if (u == null) { fail("The downloaded update is missing. Try again."); return; }
            try {
                a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
                a.emit("uready", "{}");
            } catch (Exception e) { fail("Couldn't open Android's installer: " + MainActivity.why(e)); }
        } });
    }

    /** Why the downloaded file can't replace this Longbox, or null if it can. */
    @SuppressWarnings("deprecation")
    String problem(String path) {
        PackageManager pm = a.getPackageManager();
        PackageInfo p = pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES);
        if (p == null) p = pm.getPackageArchiveInfo(path, 0);
        if (p == null) return "The download is damaged. Try again.";
        if (!a.getPackageName().equals(p.packageName)) return "That download isn't Longbox.";
        if (p.versionCode <= code()) return "You already have this version.";
        try {
            Signature[] mine = pm.getPackageInfo(a.getPackageName(), PackageManager.GET_SIGNATURES).signatures;
            if (p.signatures != null && p.signatures.length > 0 && mine != null && !Arrays.equals(mine, p.signatures))
                return "This update was signed with a different key, so Android won't install it over your Longbox. "
                    + "Get it from the release page, uninstall Longbox, then install it.";
        } catch (Exception e) { /* Android will check the key itself */ }
        return null;
    }

    void fail(String why) { a.emit("ufail", "{\"why\":" + Core.q(why) + "}"); }
}
