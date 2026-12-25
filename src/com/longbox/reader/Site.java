package com.longbox.reader;

import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import java.util.*;

/**
 * Comic Scraper's own browser for the comic sites (Batcave, WeebCentral). It sits hidden behind
 * Longbox's screen; the scraper (scraper.js) loads pages in it and reads them with small scripts.
 * When a site asks "verify you are human", it comes to the front so you can tap the check.
 *
 * Longbox's own page never loads anything from the internet: whatever these sites send back reaches
 * it only as text (a JSON string), never as code.
 */
class Site {
    final MainActivity app;
    final WebView web;
    final LinearLayout bar;
    final String agent;
    private final Set<String> waiting = Collections.synchronizedSet(new HashSet<String>());
    boolean shown;

    Site(MainActivity a) {
        app = a;
        web = new WebView(a);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        agent = s.getUserAgentString().replace("; wv", "").replaceAll(" Version/[0-9.]+", "");   // like normal Chrome
        s.setUserAgentString(agent);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new WebViewClient());           // links stay in this browser
        web.addJavascriptInterface(new Answer(), "LBSite");
        web.loadUrl("about:blank");

        float d = a.getResources().getDisplayMetrics().density;
        bar = new LinearLayout(a);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setBackgroundColor(0xEE16213A);
        bar.setPadding((int) (16 * d), (int) (10 * d), (int) (16 * d), (int) (10 * d));
        TextView t = new TextView(a);
        t.setText("If the site shows a \u201cverify you are human\u201d check, tap it. Longbox comes back by itself when it\u2019s done.");
        t.setTextColor(0xFFE6EBF1); t.setTextSize(14);
        TextView back = new TextView(a);
        back.setText("Back to Longbox"); back.setTextColor(0xFFFFC72C); back.setTextSize(16);
        back.setPadding(0, (int) (10 * d), 0, (int) (4 * d)); back.setGravity(Gravity.START);
        back.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { show(false); } });
        bar.addView(t); bar.addView(back);
        bar.setVisibility(View.GONE);
    }

    /** The page's answer to run(): only ids we asked for are passed on, and only as text. */
    class Answer {
        @JavascriptInterface public void done(String id, String json) {
            if (id == null || !waiting.remove(id)) return;
            app.emit("site", "{\"req\":" + Core.q(id) + ",\"r\":" + Core.q(json == null ? "" : json) + "}");
        }
    }

    static boolean simple(String id) { return id != null && id.matches("[A-Za-z0-9_]{1,40}"); }

    void go(final String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return;
        app.runOnUiThread(new Runnable() { public void run() { web.loadUrl(url); } });
    }

    /** Runs a script (it may return a promise) in the site's page; the answer comes back as a "site" event. */
    void run(final String id, final String expr) {
        if (!simple(id)) return;
        waiting.add(id);
        final String js = "(async()=>{try{const __v=await (" + expr + ");LBSite.done('" + id + "',JSON.stringify({ok:true,v:(__v===undefined?null:__v)}));}"
            + "catch(e){LBSite.done('" + id + "',JSON.stringify({ok:false,e:String((e&&e.message)||e)}));}})();void 0;";
        app.runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
    }

    void forget(String id) { waiting.remove(id); }

    void show(final boolean on) {
        app.runOnUiThread(new Runnable() { public void run() {
            shown = on;
            app.web.setVisibility(on ? View.INVISIBLE : View.VISIBLE);
            bar.setVisibility(on ? View.VISIBLE : View.GONE);
            if (on) web.requestFocus();
        } });
    }

    String cookies(String url) {
        try { return CookieManager.getInstance().getCookie(url); } catch (Exception e) { return null; }
    }
}
