package com.longbox.reader;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public class MainActivity extends Activity implements Core.Platform {
    static final String HOST = "longbox.local";
    WebView web;
    Core core;
    boolean reading;
    final ExecutorService work = Executors.newFixedThreadPool(3);
    final ExecutorService scans = Executors.newSingleThreadExecutor();
    final Set<String> adStop = Collections.synchronizedSet(new HashSet<String>());
    final ExecutorService grabs = Executors.newFixedThreadPool(2);   // Comic Scraper: comics saving at once
    Site site;                                                       // Comic Scraper's browser for the comic sites
    Updater upd;                                                     // the built-in updater
    Sync sync;                                                       // Google Drive progress sync
    Watch watch;                                                     // notices books added to the folders
    static MainActivity live;                                        // for the background service's Stop button
    final Handler timers = new Handler(Looper.getMainLooper());
    private boolean hadAccess;
    boolean askedNotify;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        core = new Core(this, getCacheDir());
        hadAccess = hasAccess();
        web = new WebView(this);
        web.setBackgroundColor(night() ? 0xFF121B2F : 0xFFE6EBF1);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebChromeClient(new WebChromeClient() {                // "Choose a file" when importing a reading order
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
                if (picked != null) picked.onReceiveValue(null);
                picked = done;
                // every type: many file apps don't know .json; what's inside is checked instead
                try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK); }
                catch (Exception e) { picked = null; return false; }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return reply(Core.Response.text(403, "Blocked", "text/plain"));
                return reply(core.handle(u.getPath()));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return !HOST.equals(Uri.parse(url).getHost());
            }
        });
        site = new Site(this);
        upd = new Updater(this);
        sync = new Sync(this);
        watch = new Watch(new Watch.Changed() { public void changed(String why) { emit("changed", Core.q(why)); } });
        live = this;
        // keep the pages working at full speed while downloads run with the screen off (Android 8+)
        if (Build.VERSION.SDK_INT >= 26) {
            for (WebView w : new WebView[] { web, site.web })
                try { WebView.class.getMethod("setRendererPriorityPolicy", int.class, boolean.class).invoke(w, 2, false); } catch (Exception e) { /* older WebView */ }
        }
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.addView(site.web, new android.widget.FrameLayout.LayoutParams(-1, -1));     // hidden behind the app
        root.addView(web, new android.widget.FrameLayout.LayoutParams(-1, -1));
        root.addView(site.bar, new android.widget.FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        setContentView(root);
        web.loadUrl("https://" + HOST + "/");
    }

    /** The app has a page of its own; nothing it shows may load anything else. */
    static WebResourceResponse reply(Core.Response r) {
        String m = r.mime;
        boolean text = m.startsWith("text/") || m.endsWith("json") || m.endsWith("xml");
        WebResourceResponse w = new WebResourceResponse(m, text ? "utf-8" : null, r.body);
        Map<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", r.cache ? "max-age=86400" : "no-store");
        if (r.untrusted) h.put("Content-Security-Policy", "default-src 'self' data: 'unsafe-inline'; script-src 'none'; connect-src 'none'");
        w.setStatusCodeAndReasonPhrase(r.status, r.status == 200 ? "OK" : "Not Found");
        w.setResponseHeaders(h);
        return w;
    }

    boolean night() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    void emit(final String name, final String json) {
        runOnUiThread(new Runnable() { public void run() {
            if (web != null) web.evaluateJavascript("window.LB&&LB.on(" + Core.q(name) + "," + json + ")", null);
        } });
    }

    // ---- file access ---------------------------------------------------------

    boolean hasAccess() {
        if (Build.VERSION.SDK_INT >= 30) {
            try { return (Boolean) Environment.class.getMethod("isExternalStorageManager").invoke(null); }
            catch (Exception e) { return false; }
        }
        return checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    void askAccess() {
        if (Build.VERSION.SDK_INT >= 30) {
            try { startActivity(new Intent("android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION", Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) { startActivity(new Intent("android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION")); }
        } else requestPermissions(new String[] { Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE }, 1);
    }
    @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) { accessCheck(); }
    void accessCheck() {
        boolean now = hasAccess();
        if (now != hadAccess) { hadAccess = now; emit("access", String.valueOf(now)); }
    }

    /** Built-in storage plus any SD card. */
    List<File> volumes() {
        List<File> out = new ArrayList<File>();
        out.add(Environment.getExternalStorageDirectory());
        for (File f : getExternalFilesDirs(null)) {
            if (f == null) continue;
            int i = f.getPath().indexOf("/Android/");
            if (i > 0) { File v = new File(f.getPath().substring(0, i)); if (!out.contains(v)) out.add(v); }
        }
        return out;
    }
    /** Where downloads go: Phone storage/Comics unless you chose another folder (Settings > Save downloads in). */
    static volatile File saveRoot;
    static File defaultComics() { return new File(Environment.getExternalStorageDirectory(), "Comics"); }
    static File comicsDir() {
        File r = saveRoot;
        if (r != null && (r.isDirectory() || r.mkdirs())) return r;
        File d = defaultComics(); d.mkdirs(); return d;
    }

    // ---- lifecycle -------------------------------------------------------------

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        accessCheck();
        if (BrowseActivity.saved) { BrowseActivity.saved = false; emit("downloaded", "{}"); }
        if (upd != null) upd.resumed();
        if (watch != null) watch.resumed();
    }
    @Override protected void onPause() {
        if (watch != null) watch.paused();
        web.evaluateJavascript("window.LB&&LB.flush()", null);
        super.onPause();
    }
    /** Tapping the downloads notification brings Longbox back on its Downloads screen. */
    private static final int PICK = 71;
    private ValueCallback<Uri[]> picked;                             // waiting for the file picker
    @Override protected void onActivityResult(int code, int result, Intent i) {
        super.onActivityResult(code, result, i);
        if (code != PICK || picked == null) return;
        picked.onReceiveValue(result == RESULT_OK && i != null && i.getData() != null ? new Uri[]{ i.getData() } : null);
        picked = null;
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && "downloads".equals(i.getStringExtra("open"))) emit("open", "\"downloads\"");
    }

    @Override protected void onDestroy() { if (watch != null) watch.stop(); live = null; Bg.stop(this); sync.cancel = true; work.shutdown(); scans.shutdown(); grabs.shutdownNow(); WebView w = web; web = null; w.destroy(); site.web.destroy(); super.onDestroy(); }
    @Override public void onConfigurationChanged(Configuration c) { super.onConfigurationChanged(c); emit("night", String.valueOf(night())); }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) bars(); }
    @Override public void onBackPressed() {
        if (site != null && site.shown) { site.show(false); return; }
        web.evaluateJavascript("!!(window.LB&&LB.back())", new ValueCallback<String>() {
            public void onReceiveValue(String v) { if (!"true".equals(v)) moveTaskToBack(true); }
        });
    }
    @Override public boolean onKeyDown(int k, KeyEvent e) {
        if (reading && (k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_UP)) {
            emit("key", k == KeyEvent.KEYCODE_VOLUME_DOWN ? "1" : "-1"); return true;
        }
        return super.onKeyDown(k, e);
    }
    @Override public boolean onKeyUp(int k, KeyEvent e) {
        return reading && (k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_UP) || super.onKeyUp(k, e);
    }

    private boolean dark; private int barColor = 0;
    void bars() {
        View d = getWindow().getDecorView();
        int f = 0;
        if (reading) f = View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE;
        else if (!dark) f = 0x2000 | (Build.VERSION.SDK_INT >= 26 ? 0x10 : 0); // dark icons on light bars
        d.setSystemUiVisibility(f);
        if (barColor != 0) {
            getWindow().setStatusBarColor(barColor);
            getWindow().setNavigationBarColor(!dark && Build.VERSION.SDK_INT < 26 ? 0xFF000000 : barColor);
        }
    }

    // ---- Core.Platform -----------------------------------------------------------

    public InputStream asset(String name) throws IOException { return getAssets().open(name); }

    public byte[] shrink(byte[] img, int maxW) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(img, 0, img.length, o);
        if (o.outWidth <= 0) return null;
        int s = 1;
        while (o.outWidth / (s * 2) >= maxW) s *= 2;
        o.inJustDecodeBounds = false; o.inSampleSize = s; o.inPreferredConfig = Bitmap.Config.RGB_565;
        Bitmap b = BitmapFactory.decodeByteArray(img, 0, img.length, o);
        if (b == null) return null;
        if (b.getWidth() > maxW) {
            Bitmap c = Bitmap.createScaledBitmap(b, maxW, Math.max(1, b.getHeight() * maxW / b.getWidth()), true);
            b.recycle(); b = c;
        }
        return jpeg(b, 84);
    }
    static byte[] jpeg(Bitmap b, int quality) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 16);
        b.compress(Bitmap.CompressFormat.JPEG, quality, out);
        b.recycle();
        return out.toByteArray();
    }

    private static final Object PDF = new Object();
    public int pdfPages(File f) throws Exception {
        synchronized (PDF) {
            ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
            try { PdfRenderer r = new PdfRenderer(fd); try { return r.getPageCount(); } finally { r.close(); } }
            finally { fd.close(); }
        }
    }
    public byte[] pdfPage(File f, int n, int width) throws Exception {
        synchronized (PDF) {
            ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
            try {
                PdfRenderer r = new PdfRenderer(fd);
                try {
                    PdfRenderer.Page p = r.openPage(n);
                    try {
                        int h = Math.max(1, Math.min(width * 4, (int) ((long) width * p.getHeight() / p.getWidth())));
                        Bitmap b = Bitmap.createBitmap(width, h, Bitmap.Config.ARGB_8888);
                        b.eraseColor(Color.WHITE);
                        p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                        return jpeg(b, 90);
                    } finally { p.close(); }
                } finally { r.close(); }
            } finally { fd.close(); }
        }
    }

    // ---- network -------------------------------------------------------------------

    /** Sign-in for a saved library, sent only to that library's own address. */
    String auth(String url) {
        try {
            URL u = new URL(url);
            JSONArray a = new JSONArray(load("catalogs"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject c = a.getJSONObject(i);
                URL k = new URL(c.getString("url"));
                String user = c.optString("user");
                if (user.length() > 0 && k.getProtocol().equals(u.getProtocol()) && k.getHost().equalsIgnoreCase(u.getHost()) && port(k) == port(u))
                    return "Basic " + Base64.encodeToString((user + ":" + c.optString("pass")).getBytes("UTF-8"), Base64.NO_WRAP);
            }
        } catch (Exception e) { /* no saved sign-in */ }
        return null;
    }
    static int port(URL u) { return u.getPort() < 0 ? u.getDefaultPort() : u.getPort(); }

    HttpURLConnection connect(String url, String cookie, String agent) throws IOException {
        for (int hop = 0; hop < 6; hop++) {
            URL u = new URL(url);
            if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) throw new IOException("Unsupported link.");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", agent != null ? agent : "Longbox/1.0 (Android comic reader)");
            String a = auth(url);
            if (a != null) c.setRequestProperty("Authorization", a);
            if (cookie != null) { String k = android.webkit.CookieManager.getInstance().getCookie(url); if (k != null) c.setRequestProperty("Cookie", k); }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                url = new URL(u, c.getHeaderField("Location")).toString(); c.disconnect(); continue;
            }
            if (code == 401 || code == 403) throw new IOException("The library didn't accept that sign-in.");
            if (code >= 400) throw new IOException("The site answered with error " + code + ".");
            return c;
        }
        throw new IOException("Too many redirects.");
    }
    static byte[] capped(InputStream in, int max) throws IOException {
        try {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > max) throw new IOException("The answer was too big."); }
            return o.toByteArray();
        } finally { in.close(); }
    }
    public byte[] net(String url) throws Exception { return shrink(capped(connect(url, null, null).getInputStream(), 12 << 20), 420); }

    static String why(Exception e) {
        if (e instanceof UnknownHostException) return "Can't find that address. Check your internet connection.";
        if (e instanceof SocketTimeoutException || e instanceof ConnectException) return "No answer from that address.";
        if (e.getClass() == IOException.class && e.getMessage() != null) return e.getMessage();
        return "The connection failed.";
    }

    interface Progress { void at(long done, long total); }

    static File fetch(HttpURLConnection c, String name, Progress p) throws IOException { return fetch(c, comicsDir(), name, p); }
    static File fetch(HttpURLConnection c, File dir, String name, Progress p) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Couldn't make the folder " + dir.getName() + ".");
        File part = File.createTempFile(".get", ".part", dir);
        long total = c.getContentLength(), done = 0, last = 0;
        try {
            InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part);
            try {
                byte[] b = new byte[1 << 16];
                for (int n; (n = in.read(b)) > 0; ) {
                    out.write(b, 0, n); done += n;
                    long now = SystemClock.uptimeMillis();
                    if (now - last > 250) { last = now; p.at(done, total); }
                }
            } finally { in.close(); out.close(); }
            if (total > 0 && done < total) throw new IOException("The download was cut off. Try again.");
            return Core.place(part, dir, Core.safeName(name));
        } finally { part.delete(); }
    }

    // ---- Comic Scraper ------------------------------------------------------------------

    static final String APP_AGENT = "Longbox/1.0 (Android comic reader)";

    /** A plain request for a comic site. asBrowser: look like the site browser and carry its cookies. */
    HttpURLConnection open(String url, boolean asBrowser, String referer, String accept) throws IOException {
        for (int hop = 0; hop < 6; hop++) {
            URL u = new URL(url);
            if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) throw new IOException("Unsupported link.");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", asBrowser ? site.agent : APP_AGENT);
            if (accept != null) c.setRequestProperty("Accept", accept);
            if (referer != null && referer.length() > 0) c.setRequestProperty("Referer", referer);
            if (asBrowser) { String k = site.cookies(url); if (k != null) c.setRequestProperty("Cookie", k); }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                url = new URL(u, c.getHeaderField("Location")).toString(); c.disconnect(); continue;
            }
            return c;
        }
        throw new IOException("Too many redirects.");
    }

    static volatile int imageWay = 0;
    /** One page picture. way 0: the site browser's cookies for the picture's host, the reader page's site and
        its parent domain (img.batcave.biz gets batcave.biz's too), Referer the reader page; 1: the same with the
        site's home page as Referer; 2: no cookies or Referer. */
    byte[] image(String url, String referer, int way, boolean asBrowser) throws IOException {
        URL u0 = new URL(url);
        String ref = way == 2 ? null : way == 1 && referer != null && referer.length() > 0 ? new URL(new URL(referer), "/").toString() : referer;
        for (int hop = 0; hop < 6; hop++) {
            URL u = new URL(url);
            if (!u.getProtocol().equals("http") && !u.getProtocol().equals("https")) throw new IOException("not a web address: " + url.substring(0, Math.min(40, url.length())));
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", asBrowser ? site.agent : APP_AGENT);
            c.setRequestProperty("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8");
            c.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
            if (ref != null && ref.length() > 0) c.setRequestProperty("Referer", ref);
            if (asBrowser && way != 2) { String k = allCookies(url, referer); if (k.length() > 0) c.setRequestProperty("Cookie", k); }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { url = new URL(u, c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
            if (code >= 400) {
                String type = c.getContentType(), body = "";
                try { InputStream e = c.getErrorStream(); if (e != null) body = Grab.describe(capped(e, 4096)); } catch (Exception x) { /* nothing */ }
                c.disconnect();
                throw new IOException("HTTP " + code + (type != null ? " " + type : "") + (body.length() > 0 ? ", " + body : "") + " from " + u.getHost());
            }
            return capped(c.getInputStream(), 40 << 20);
        }
        throw new IOException("too many redirects from " + u0.getHost());
    }
    /** Cookies for a URL, its parent domain, and the page that showed it, once each. */
    String allCookies(String url, String referer) {
        java.util.LinkedHashMap<String, String> all = new java.util.LinkedHashMap<String, String>();
        java.util.List<String> from = new java.util.ArrayList<String>();
        from.add(url);
        try { String h = new URL(url).getHost(); int d = h.indexOf('.'); if (d > 0 && h.indexOf('.', d + 1) > 0) from.add("https://" + h.substring(d + 1) + "/"); } catch (Exception e) { /* odd url */ }
        if (referer != null && referer.length() > 0) from.add(referer);
        for (String s : from) {
            String k = site.cookies(s);
            if (k == null) continue;
            for (String part : k.split(";")) { int e = part.indexOf('='); if (e > 0) { String n = part.substring(0, e).trim(); if (!all.containsKey(n)) all.put(n, part.substring(e + 1).trim()); } }
        }
        StringBuilder b = new StringBuilder();
        for (java.util.Map.Entry<String, String> e : all.entrySet()) { if (b.length() > 0) b.append("; "); b.append(e.getKey()).append('=').append(e.getValue()); }
        return b.toString();
    }

    /** Downloads one comic's pages into a .cbz (see Grab). job: {dir, name, pages, refs, browser}. */
    void grabComic(final String req, String json) throws Exception {
        JSONObject j = new JSONObject(json);
        JSONArray p = j.getJSONArray("pages"), r = j.optJSONArray("refs");
        String[] urls = new String[p.length()], refs = new String[p.length()];
        for (int i = 0; i < urls.length; i++) { urls[i] = p.getString(i); refs[i] = r != null ? r.optString(i, "") : j.optString("ref", ""); }
        final boolean browser = j.optBoolean("browser", true);
        int[] missing = new int[1];
        final long[] last = new long[1];
        String info = j.optString("info", null);
        final List<String> dropped = new ArrayList<String>();
        File f = Grab.run(j.optString("dir"), j.getString("name"), urls, refs, comicsDir(), new Grab.Fetcher() {
            public byte[] get(String url, String referer) throws IOException {
                if (!browser) return image(url, referer, 0, false);
                // the way that worked last first, then the others: all the site's cookies with the reader as Referer
                // (as the Comic Scraper app does), the site's home page as Referer, then a plain request
                IOException last = null; int first = imageWay;
                for (int v = 0; v < 3; v++) {
                    int w = (first + v) % 3;
                    try { byte[] b = image(url, referer, w, true); if (Grab.sniff(b) != null) { imageWay = w; return b; } last = new IOException("not a picture: " + Grab.describe(b)); }
                    catch (IOException e) { last = e; }
                }
                throw last;
            }
        }, new Grab.Progress() {
            public void at(int done, int total) {
                long now = SystemClock.uptimeMillis();
                if (now - last[0] < 300 && done < total) return;
                last[0] = now;
                emit("sprogress", "{\"req\":" + Core.q(req) + ",\"done\":" + done + ",\"total\":" + total + "}");
            }
        }, missing, info, new Grab.Shrink() {
            public int[] grey(byte[] b) { return shrunkGrey(b); }
        }, dropped);
        emit("sdone", "{\"req\":" + Core.q(req) + ",\"file\":" + Core.q(f.getName()) + ",\"path\":" + Core.q(f.getAbsolutePath()) + ",\"bytes\":" + f.length() + ",\"missing\":" + missing[0] + ",\"dropped\":" + Core.q(join(dropped)) + "}");
    }

    static String join(List<String> xs) { StringBuilder b = new StringBuilder(); for (String x : xs) b.append(b.length() > 0 ? ", " : "").append(x); return b.toString(); }

    /** A picture shrunk to about 240 pixels wide, as {width, height, grey levels...} (for Grab.ad). */
    static int[] shrunkGrey(byte[] b) {
        BitmapFactory.Options o = new BitmapFactory.Options(); o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(b, 0, b.length, o);
        if (o.outWidth <= 0 || o.outHeight <= 0) return null;
        o.inJustDecodeBounds = false; o.inSampleSize = 1;
        while (o.outWidth / (o.inSampleSize * 2) >= 240) o.inSampleSize *= 2;
        Bitmap big = BitmapFactory.decodeByteArray(b, 0, b.length, o);
        if (big == null) return null;
        int w = 240, h = Math.max(16, Math.round(240f * big.getHeight() / big.getWidth()));
        Bitmap s = Bitmap.createScaledBitmap(big, w, h, true);
        int[] px = new int[w * h]; s.getPixels(px, 0, w, 0, 0, w, h);
        if (s != big) s.recycle(); big.recycle();
        int[] out = new int[2 + w * h]; out[0] = w; out[1] = h;
        for (int i = 0; i < px.length; i++) { int c = px[i]; out[2 + i] = (((c >> 16) & 255) * 299 + ((c >> 8) & 255) * 587 + (c & 255) * 114) / 1000; }
        return out;
    }

    // ---- saved data -------------------------------------------------------------------

    static final List<String> STORES = Arrays.asList("state", "settings", "catalogs", "follows", "lists", "orders", "meta", "debuglog", "rules");
    String load(String n) {
        if (!STORES.contains(n)) return "";
        try { return new String(Core.readAll(new FileInputStream(new File(getFilesDir(), n + ".json"))), "UTF-8"); }
        catch (IOException e) { return ""; }
    }

    /** What the UI can ask the phone to do. */
    class Bridge {
        @JavascriptInterface public boolean hasAccess() { return MainActivity.this.hasAccess(); }
        @JavascriptInterface public void askAccess() { runOnUiThread(new Runnable() { public void run() { MainActivity.this.askAccess(); } }); }
        @JavascriptInterface public boolean night() { return MainActivity.this.night(); }
        @JavascriptInterface public String load(String n) { return MainActivity.this.load(n); }
        @JavascriptInterface public boolean save(String n, String json) {
            if (!STORES.contains(n)) return false;
            synchronized (STORES) {
                try { Core.write(new File(getFilesDir(), n + ".json"), json.getBytes("UTF-8")); return true; }
                catch (IOException e) { return false; }
            }
        }
        @JavascriptInterface public void scan(final String foldersJson, final boolean everywhere) {
            scans.execute(new Runnable() { public void run() {
                List<File> picked = new ArrayList<File>();
                try { JSONArray a = new JSONArray(foldersJson); for (int i = 0; i < a.length(); i++) picked.add(new File(a.getString(i))); }
                catch (JSONException e) { /* scan without them */ }
                picked.add(new File(Environment.getExternalStorageDirectory(), "Comics"));
                if (!picked.contains(comicsDir())) picked.add(comicsDir());               // where downloads go, if you moved it
                emit("scan", core.scan(everywhere ? MainActivity.this.volumes() : new ArrayList<File>(), picked));
                // then watch them, so new books show up by themselves (with "everywhere", also Download)
                List<File> w = new ArrayList<File>(picked);
                if (everywhere) w.add(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS));
                watch.watch(w);
            } });
        }
        @JavascriptInterface public String volumes() {
            StringBuilder b = new StringBuilder("[");
            for (File f : MainActivity.this.volumes()) { if (b.length() > 1) b.append(','); b.append(Core.q(f.getPath())); }
            return b.append("]").toString();
        }
        @JavascriptInterface public String listDirs(String p) { return core.listDirs(p); }
        /** Use this folder for downloads ("" = Phone storage/Comics). Returns "" or why it can't be used. */
        @JavascriptInterface public String setSaveRoot(String p) {
            if (p == null || p.trim().length() == 0) { saveRoot = null; return ""; }
            try {
                File f = new File(p.trim()).getCanonicalFile();
                boolean inside = false;
                for (File v : MainActivity.this.volumes()) { String root = v.getCanonicalPath(); if (f.getPath().equals(root) || f.getPath().startsWith(root + "/")) inside = true; }
                if (!inside) return "That folder isn't on the phone's storage or SD card.";
                if (!f.isDirectory() && !f.mkdirs()) return "Longbox can't make that folder.";
                File t = new File(f, ".longbox-write-test");
                try { new FileOutputStream(t).close(); } catch (IOException e) { return "Android doesn't let Longbox save in that folder. Pick one on the phone's storage."; }
                t.delete();
                saveRoot = f;
                return "";
            } catch (IOException e) { return why(e); }
        }
        @JavascriptInterface public String saveRoot() { return comicsDir().getAbsolutePath(); }
        @JavascriptInterface public String defaultComics() { return MainActivity.defaultComics().getAbsolutePath(); }
        @JavascriptInterface public boolean remove(String id) { return core.delete(id); }
        @JavascriptInterface public void look(final boolean isDark, final String color, final boolean isReading) {
            runOnUiThread(new Runnable() { public void run() {
                dark = isDark; barColor = Color.parseColor(color); reading = isReading;
                if (isReading) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                bars();
            } });
        }
        @JavascriptInterface public boolean saveThumb(String id, String b64) {
            try { core.saveThumb(id, Base64.decode(b64, 0)); return true; } catch (Exception e) { return false; }
        }
        @JavascriptInterface public boolean rarBegin(String id) { try { core.rarBegin(id); return true; } catch (IOException e) { return false; } }
        @JavascriptInterface public boolean rarPage(String id, String n, String b64) {
            try { core.rarPage(id, n, Base64.decode(b64, 0)); return true; } catch (Exception e) { return false; }
        }
        @JavascriptInterface public boolean rarEnd(String id) { try { return core.rarEnd(id); } catch (IOException e) { return false; } }
        @JavascriptInterface public void rarAbort() { core.rarAbort(); }
        @JavascriptInterface public void http(final String req, final String url) {
            work.execute(new Runnable() { public void run() {
                String out;
                try { out = "{\"req\":" + Core.q(req) + ",\"ok\":true,\"text\":" + Core.q(new String(capped(connect(url, null, null).getInputStream(), 8 << 20), "UTF-8")) + "}"; }
                catch (Exception e) { out = "{\"req\":" + Core.q(req) + ",\"ok\":false,\"text\":" + Core.q(why(e)) + "}"; }
                emit("http", out);
            } });
        }
        @JavascriptInterface public void download(final String req, final String url, final String name) {
            work.execute(new Runnable() { public void run() {
                try {
                    if (!MainActivity.this.hasAccess()) throw new IOException("Allow file access first so the comic can be saved.");
                    File f = fetch(connect(url, null, null), name, new Progress() {
                        public void at(long d, long t) { emit("progress", "{\"req\":" + Core.q(req) + ",\"done\":" + d + ",\"total\":" + t + "}"); }
                    });
                    emit("downloaded", "{\"req\":" + Core.q(req) + ",\"file\":" + Core.q(f.getName()) + "}");
                } catch (Exception e) { emit("failed", "{\"req\":" + Core.q(req) + ",\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        // ---- Comic Scraper ----
        @JavascriptInterface public void siteGo(String url) { site.go(url); }
        @JavascriptInterface public void siteRun(String req, String expr) { site.run(req, expr); }
        @JavascriptInterface public void siteForget(String req) { site.forget(req); }
        @JavascriptInterface public void siteShow(boolean on) { site.show(on); }
        @JavascriptInterface public String comicsIn(String dir) { return Grab.list(comicsDir(), dir); }
        @JavascriptInterface public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() { public void run() {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } });
        }
        /** A web page or API answer for the scraper, as text: {req, ok, code, text}. */
        @JavascriptInterface public void fetchText(final String req, final String url, final boolean asBrowser, final String referer) {
            work.execute(new Runnable() { public void run() {
                String out;
                try {
                    HttpURLConnection c = open(url, asBrowser, referer, null);
                    int code = c.getResponseCode();
                    InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                    String text = in == null ? "" : new String(capped(in, 16 << 20), "UTF-8");
                    out = "{\"req\":" + Core.q(req) + ",\"ok\":" + (code < 400) + ",\"code\":" + code + ",\"text\":" + Core.q(text) + "}";
                } catch (Exception e) { out = "{\"req\":" + Core.q(req) + ",\"ok\":false,\"code\":0,\"text\":" + Core.q(why(e)) + "}"; }
                emit("stext", out);
            } });
        }
        @JavascriptInterface public void grab(final String req, final String json) {
            grabs.execute(new Runnable() { public void run() {
                try {
                    if (!MainActivity.this.hasAccess()) throw new IOException("Allow file access first so comics can be saved.");
                    grabComic(req, json);
                } catch (Exception e) { emit("sfail", "{\"req\":" + Core.q(req) + ",\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        /** Looks through the library's .cbz files for ad pages (Ads.java). Emits adprog and addone. */
        @JavascriptInterface public void adCheck(final String req) {
            scans.execute(new Runnable() { public void run() {
                try {
                    Map<String, File> all = new LinkedHashMap<String, File>(core.files);
                    int done = 0, total = all.size(); long last = 0;
                    StringBuilder found = new StringBuilder();
                    for (Map.Entry<String, File> e : all.entrySet()) {
                        if (adStop.remove(req)) break;
                        Ads.Found f = null;
                        try { f = Ads.find(e.getValue(), new Grab.Shrink() { public int[] grey(byte[] b) { return shrunkGrey(b); } }); } catch (Throwable x) { /* damaged: skip */ }
                        if (f != null) {
                            StringBuilder pages = new StringBuilder();
                            for (int i = 0; i < f.pages.size(); i++) pages.append(i > 0 ? "," : "").append(f.pages.get(i));
                            found.append(found.length() > 0 ? "," : "").append("{\"id\":").append(Core.q(e.getKey())).append(",\"name\":").append(Core.q(f.file.getName()))
                                 .append(",\"pages\":[").append(pages).append("],\"count\":").append(f.count).append(",\"which\":").append(Core.q(f.which.get(0))).append("}");
                        }
                        done++;
                        if (System.currentTimeMillis() - last > 400 || done == total) { last = System.currentTimeMillis(); emit("adprog", "{\"req\":" + Core.q(req) + ",\"done\":" + done + ",\"total\":" + total + "}"); }
                    }
                    emit("addone", "{\"req\":" + Core.q(req) + ",\"checked\":" + done + ",\"found\":[" + found + "]}");
                } catch (Exception e) { emit("addone", "{\"req\":" + Core.q(req) + ",\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        @JavascriptInterface public void adStop(String req) { adStop.add(req); }
        /** Takes the ad pages out of the given books (ids from adCheck). Emits adprog and adfixed with each book's new id. */
        @JavascriptInterface public void adRemove(final String req, final String idsJson) {
            scans.execute(new Runnable() { public void run() {
                StringBuilder fixed = new StringBuilder(), failed = new StringBuilder();
                try {
                    org.json.JSONArray ids = new org.json.JSONArray(idsJson);
                    for (int i = 0; i < ids.length(); i++) {
                        String id = ids.getString(i); File f = core.files.get(id);
                        if (f == null) continue;
                        try {
                            Ads.Found a = Ads.find(f, new Grab.Shrink() { public int[] grey(byte[] b) { return shrunkGrey(b); } });
                            if (a == null) continue;
                            File g = Ads.remove(f, a.names);
                            String now = Core.id(g.getName(), g.length());
                            StringBuilder pages = new StringBuilder();
                            for (int k = 0; k < a.pages.size(); k++) pages.append(k > 0 ? "," : "").append(a.pages.get(k));
                            fixed.append(fixed.length() > 0 ? "," : "").append("{\"old\":").append(Core.q(id)).append(",\"id\":").append(Core.q(now)).append(",\"name\":").append(Core.q(g.getName())).append(",\"pages\":[").append(pages).append("]}");
                        } catch (Exception e) {
                            failed.append(failed.length() > 0 ? "," : "").append("{\"name\":").append(Core.q(f.getName())).append(",\"why\":").append(Core.q(why(e))).append("}");
                        }
                        emit("adprog", "{\"req\":" + Core.q(req) + ",\"done\":" + (i + 1) + ",\"total\":" + ids.length() + "}");
                    }
                    emit("adfixed", "{\"req\":" + Core.q(req) + ",\"fixed\":[" + fixed + "],\"failed\":[" + failed + "]}");
                } catch (Exception e) { emit("adfixed", "{\"req\":" + Core.q(req) + ",\"fixed\":[" + fixed + "],\"failed\":[" + failed + "],\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        /** Like download, into a folder inside Comics (a series from the PC's shared library). */
        @JavascriptInterface public void downloadTo(final String req, final String url, final String dir, final String name) {
            work.execute(new Runnable() { public void run() {
                try {
                    if (!MainActivity.this.hasAccess()) throw new IOException("Allow file access first so the comic can be saved.");
                    String d = dir == null ? "" : dir.trim();
                    File into = d.length() == 0 ? comicsDir() : new File(comicsDir(), Core.safeName(d));
                    File f = fetch(connect(url, null, null), into, name, new Progress() {
                        public void at(long a, long t) { emit("progress", "{\"req\":" + Core.q(req) + ",\"done\":" + a + ",\"total\":" + t + "}"); }
                    });
                    emit("downloaded", "{\"req\":" + Core.q(req) + ",\"file\":" + Core.q(f.getName()) + "}");
                } catch (Exception e) { emit("failed", "{\"req\":" + Core.q(req) + ",\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        // ---- the debug log ----
        @JavascriptInterface public String debugInfo() {
            File c = comicsDir();
            long free = -1; try { free = c.getUsableSpace() / 1048576; } catch (Exception e) { /* unknown */ }
            return "{\"version\":" + Core.q(upd.version()) + ",\"android\":" + Core.q(Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")") + ",\"model\":" + Core.q(Build.MANUFACTURER + " " + Build.MODEL)
                + ",\"comics\":" + Core.q(c.getAbsolutePath()) + ",\"exists\":" + c.isDirectory() + ",\"write\":" + c.canWrite() + ",\"access\":" + MainActivity.this.hasAccess() + ",\"freeMB\":" + free + "}";
        }
        @JavascriptInterface public void copyText(final String t) {
            runOnUiThread(new Runnable() { public void run() {
                android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                cm.setPrimaryClip(android.content.ClipData.newPlainText("Longbox debug log", t));
            } });
        }
        @JavascriptInterface public void shareText(final String subject, final String t) {
            runOnUiThread(new Runnable() { public void run() {
                Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, subject).putExtra(Intent.EXTRA_TEXT, t.length() > 400000 ? t.substring(t.length() - 400000) : t);
                try { startActivity(Intent.createChooser(i, subject)); } catch (Exception e) { /* nothing to share with */ }
            } });
        }
        // ---- running in the background ----
        @JavascriptInterface public void bgShow(String title, String text, int done, int total) {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED && !askedNotify) {
                askedNotify = true;
                runOnUiThread(new Runnable() { public void run() { requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 2); } });
            }
            Bg.show(MainActivity.this, title, text, done, total);
        }
        @JavascriptInterface public void bgStop() { Bg.stop(MainActivity.this); }
        @JavascriptInterface public void tell(String title, String text) { Bg.news(MainActivity.this, title, text); }
        /** A timer kept by the phone: the page's own timers slow down when the screen is off. */
        @JavascriptInterface public void later(final String id, int ms) {
            timers.postDelayed(new Runnable() { public void run() { emit("later", Core.q(id)); } }, Math.max(0, Math.min(ms, 600000)));
        }
        // ---- Google Drive ----
        @JavascriptInterface public String driveStatus() { return sync.status(); }
        @JavascriptInterface public String driveSetup(String id, String secret) { try { sync.setup(id, secret); return ""; } catch (Exception e) { return why(e); } }
        @JavascriptInterface public void driveConnect() { sync.cancel = true; work.execute(new Runnable() { public void run() { sync.connect(); } }); }
        @JavascriptInterface public void driveCancel() { sync.cancel = true; }
        @JavascriptInterface public void driveForget() { sync.forget(); }
        /** Google's code page (google.com/device), and nothing else. */
        @JavascriptInterface public void driveOpen(String url) {
            final String u = url != null && url.matches("https://(www\\.)?google\\.com/device") ? url : "https://www.google.com/device";
            runOnUiThread(new Runnable() { public void run() { try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u))); } catch (Exception e) { /* no browser */ } } });
        }
        @JavascriptInterface public void driveGet(final String req) {
            work.execute(new Runnable() { public void run() {
                try { emit("drivedata", "{\"req\":" + Core.q(req) + ",\"ok\":true,\"text\":" + Core.q(sync.get()) + "}"); }
                catch (Exception e) { emit("drivedata", "{\"req\":" + Core.q(req) + ",\"ok\":false,\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        @JavascriptInterface public void drivePut(final String req, final String text) {
            work.execute(new Runnable() { public void run() {
                try { sync.put(text); emit("drivedata", "{\"req\":" + Core.q(req) + ",\"ok\":true}"); }
                catch (Exception e) { emit("drivedata", "{\"req\":" + Core.q(req) + ",\"ok\":false,\"why\":" + Core.q(why(e)) + "}"); }
            } });
        }
        // ---- updates ----
        @JavascriptInterface public String appVersion() { return upd.version(); }
        @JavascriptInterface public void checkUpdate(final String req) { work.execute(new Runnable() { public void run() { upd.check(req); } }); }
        @JavascriptInterface public void installUpdate(final String url, final String version) {
            runOnUiThread(new Runnable() { public void run() { upd.install(url, version); } });
        }
        @JavascriptInterface public void cancelUpdate() { runOnUiThread(new Runnable() { public void run() { upd.cancel(); } }); }
        /** Opens Longbox's GitHub releases page in the phone's browser (nothing else). */
        @JavascriptInterface public void openReleases(final String url) {
            final String u = url != null && url.startsWith(Updater.PAGE) ? url : Updater.PAGE;
            runOnUiThread(new Runnable() { public void run() {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u))); } catch (Exception e) { /* no browser */ }
            } });
        }
        @JavascriptInterface public void browse(final String url) {
            runOnUiThread(new Runnable() { public void run() { startActivity(new Intent(MainActivity.this, BrowseActivity.class).putExtra("url", url)); } });
        }
    }
}
