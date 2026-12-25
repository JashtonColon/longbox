package com.longbox.reader;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Google Drive sync of reading progress. Sign-in uses Google's "device" flow: Longbox shows a
 * short code, you enter it at google.com/device, and Google gives Longbox a key for the
 * drive.appdata scope only (a hidden folder just for Longbox; it can't see your other files).
 * The key and the OAuth client you set up are kept in the app's private storage.
 * Longbox's screens do the merging; this only moves one file, state.json, up and down.
 */
class Sync {
    static final String SCOPE = "https://www.googleapis.com/auth/drive.appdata";
    static final String TOKEN = "https://oauth2.googleapis.com/token";
    static final String FILES = "https://www.googleapis.com/drive/v3/files";
    static final String UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
    static final String NAME = "longbox-state.json";

    final MainActivity a;
    final File keep;
    String access; long accessUntil;
    volatile boolean cancel;

    Sync(MainActivity a) { this.a = a; keep = new File(a.getFilesDir(), "drive.json"); }

    JSONObject conf() { try { return new JSONObject(new String(Core.readAll(new FileInputStream(keep)), "UTF-8")); } catch (Exception e) { return new JSONObject(); } }
    void save(JSONObject o) throws IOException { Core.write(keep, o.toString().getBytes("UTF-8")); }

    String status() {
        JSONObject c = conf();
        return "{\"setup\":" + (c.optString("id").length() > 0) + ",\"connected\":" + (c.optString("refresh").length() > 0) + "}";
    }
    void setup(String id, String secret) throws Exception {
        id = id.trim(); secret = secret.trim();
        if (!id.endsWith(".apps.googleusercontent.com")) throw new IOException("That doesn't look like a Google client ID. It ends in .apps.googleusercontent.com.");
        JSONObject c = conf(); c.put("id", id); c.put("secret", secret); c.remove("refresh"); save(c);
    }
    void forget() { try { JSONObject c = conf(); c.remove("refresh"); save(c); } catch (Exception e) { /* nothing saved */ } access = null; }

    /** Worker thread: shows the code, then waits until it's entered at google.com/device. */
    void connect() {
        cancel = false;
        try {
            JSONObject c = conf();
            if (c.optString("id").length() == 0) throw new IOException("Set up Google Drive first.");
            JSONObject d = post("https://oauth2.googleapis.com/device/code", "client_id=" + enc(c.optString("id")) + "&scope=" + enc(SCOPE));
            if (d.has("error")) throw new IOException(google(d));
            String url = d.optString("verification_url", d.optString("verification_uri", "https://www.google.com/device"));
            a.emit("drive", "{\"step\":\"code\",\"code\":" + Core.q(d.optString("user_code")) + ",\"url\":" + Core.q(url) + "}");
            long until = System.currentTimeMillis() + d.optLong("expires_in", 1800) * 1000;
            long gap = Math.max(5, d.optLong("interval", 5)) * 1000;
            while (!cancel && System.currentTimeMillis() < until) {
                Thread.sleep(gap);
                JSONObject t = post(TOKEN, "client_id=" + enc(c.optString("id")) + "&client_secret=" + enc(c.optString("secret"))
                    + "&device_code=" + enc(d.optString("device_code")) + "&grant_type=" + enc("urn:ietf:params:oauth:grant-type:device_code"));
                String err = t.optString("error");
                if (err.equals("authorization_pending")) continue;
                if (err.equals("slow_down")) { gap += 5000; continue; }
                if (err.length() > 0) throw new IOException(err.equals("access_denied") ? "Google Drive access wasn't allowed." : google(t));
                c.put("refresh", t.optString("refresh_token")); save(c);
                access = t.optString("access_token"); accessUntil = System.currentTimeMillis() + t.optLong("expires_in", 3600) * 1000 - 60000;
                a.emit("drive", "{\"step\":\"connected\"}");
                return;
            }
            if (!cancel) throw new IOException("The code ran out. Try again.");
        } catch (Exception e) { a.emit("drive", "{\"step\":\"failed\",\"why\":" + Core.q(MainActivity.why(e)) + "}"); }
    }

    String token() throws Exception {
        if (access != null && System.currentTimeMillis() < accessUntil) return access;
        JSONObject c = conf();
        if (c.optString("refresh").length() == 0) throw new IOException("Google Drive isn't connected.");
        JSONObject t = post(TOKEN, "client_id=" + enc(c.optString("id")) + "&client_secret=" + enc(c.optString("secret"))
            + "&refresh_token=" + enc(c.optString("refresh")) + "&grant_type=refresh_token");
        if (t.has("error")) {
            if (t.optString("error").equals("invalid_grant")) { forget(); throw new IOException("Google Drive needs you to connect again."); }
            throw new IOException(google(t));
        }
        access = t.optString("access_token"); accessUntil = System.currentTimeMillis() + t.optLong("expires_in", 3600) * 1000 - 60000;
        return access;
    }

    String fileId() throws Exception {
        JSONObject l = call("GET", FILES + "?spaces=appDataFolder&fields=files(id)&q=" + enc("name='" + NAME + "'"), null, null);
        JSONArray f = l.optJSONArray("files");
        return f != null && f.length() > 0 ? f.getJSONObject(0).getString("id") : null;
    }
    /** The copy in Drive, or "" if there isn't one yet. */
    String get() throws Exception {
        String id = fileId();
        if (id == null) return "";
        HttpURLConnection c = open("GET", FILES + "/" + id + "?alt=media");
        if (c.getResponseCode() >= 400) throw new IOException("Google Drive answered with error " + c.getResponseCode() + ".");
        return new String(MainActivity.capped(c.getInputStream(), 32 << 20), "UTF-8");
    }
    void put(String text) throws Exception {
        String id = fileId();
        byte[] body = text.getBytes("UTF-8");
        if (id == null) {
            String b = "lbx" + Long.toHexString(System.nanoTime());
            String meta = "{\"name\":\"" + NAME + "\",\"parents\":[\"appDataFolder\"]}";
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            o.write(("--" + b + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + meta + "\r\n--" + b + "\r\nContent-Type: application/json\r\n\r\n").getBytes("UTF-8"));
            o.write(body); o.write(("\r\n--" + b + "--\r\n").getBytes("UTF-8"));
            call("POST", UPLOAD + "?uploadType=multipart", "multipart/related; boundary=" + b, o.toByteArray());
        } else {
            call("PATCH", UPLOAD + "/" + id + "?uploadType=media", "application/json", body);
        }
    }

    // ---- plumbing ----
    HttpURLConnection open(String method, String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000); c.setReadTimeout(30000);
        if (method.equals("PATCH")) { c.setRequestMethod("POST"); c.setRequestProperty("X-HTTP-Method-Override", "PATCH"); }
        else c.setRequestMethod(method);
        c.setRequestProperty("Authorization", "Bearer " + token());
        c.setRequestProperty("User-Agent", MainActivity.APP_AGENT);
        return c;
    }
    JSONObject call(String method, String url, String type, byte[] body) throws Exception {
        HttpURLConnection c = open(method, url);
        if (body != null) { c.setDoOutput(true); c.setRequestProperty("Content-Type", type); OutputStream o = c.getOutputStream(); o.write(body); o.close(); }
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String s = in == null ? "" : new String(MainActivity.capped(in, 4 << 20), "UTF-8");
        if (code == 401) { access = null; throw new IOException("Google Drive didn't accept the sign-in. Try again."); }
        if (code >= 400) throw new IOException("Google Drive answered with error " + code + ".");
        return s.length() > 0 ? new JSONObject(s) : new JSONObject();
    }
    static JSONObject post(String url, String form) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000); c.setReadTimeout(30000);
        c.setRequestMethod("POST"); c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        OutputStream o = c.getOutputStream(); o.write(form.getBytes("UTF-8")); o.close();
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String s = in == null ? "{}" : new String(MainActivity.capped(in, 1 << 20), "UTF-8");
        try { return new JSONObject(s); } catch (Exception e) { throw new IOException("Google answered with error " + code + "."); }
    }
    static String google(JSONObject e) {
        String d = e.optString("error_description");
        String k = e.optString("error");
        if (k.equals("invalid_client")) return "Google didn't accept the client ID or secret. Check them in Settings.";
        if (k.equals("unauthorized_client") || k.equals("invalid_scope")) return "That Google client can't be used this way. Make it a \"TVs and Limited Input devices\" client.";
        return d.length() > 0 ? d : "Google answered: " + k;
    }
    static String enc(String s) throws UnsupportedEncodingException { return URLEncoder.encode(s, "UTF-8"); }
}
