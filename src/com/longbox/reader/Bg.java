package com.longbox.reader;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps Longbox running while Comic Scraper downloads, so it carries on with the screen off or
 * the app in the background. Shows a notification with progress and a Stop button, holds a
 * partial wake lock (CPU on, screen off) and a Wi-Fi lock. Another notification says when a
 * download list is finished or Follow found new issues.
 * The scraper itself keeps running in the app's web pages; this only stops Android from pausing it.
 */
public class Bg extends Service {
    static final String CH_WORK = "downloads", CH_NEWS = "news";
    static final int ID_WORK = 7, ID_NEWS = 8;
    static volatile String title = "Downloading comics", text = "";
    static volatile int done, total;
    static Bg live;
    static volatile boolean starting, stopSoon;     // asked to stop before Android had started it
    PowerManager.WakeLock wake;
    WifiManager.WifiLock wifi;

    /** Start or update. Safe to call often. */
    static void show(Context c, String t, String x, int d, int n) {
        title = t; text = x; done = d; total = n;
        stopSoon = false;
        if (live != null) { live.post(); return; }
        if (starting) return;
        starting = true;
        Intent i = new Intent(c, Bg.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) Context.class.getMethod("startForegroundService", Intent.class).invoke(c, i);
            else c.startService(i);
        } catch (Exception e) { starting = false; /* Android refused (rare): the download still runs while the app is open */ }
    }
    /** Stopping one that Android hasn't started yet would crash it, so that one stops itself once it's up. */
    static void stop(Context c) {
        if (live != null) c.stopService(new Intent(c, Bg.class));
        else if (starting) stopSoon = true;
    }

    @Override public void onCreate() {
        super.onCreate();
        live = this;
        channels(this);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Longbox:downloads");
        wake.setReferenceCounted(false);
        wake.acquire(6 * 3600 * 1000L);
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Longbox:downloads");
            wifi.setReferenceCounted(false); wifi.acquire();
        } catch (Exception e) { wifi = null; }
        startForeground(ID_WORK, build());
        starting = false;
        if (stopSoon) { stopSoon = false; stopSelf(); }
    }

    /** Android 14 and 15 limit how long this kind of service runs (6 hours a day): stop cleanly. */
    public void onTimeout(int startId) { stopSelf(); }
    public void onTimeout(int startId, int type) { stopSelf(); }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        if (i != null && "stop".equals(i.getAction())) {
            MainActivity a = MainActivity.live;
            if (a != null) a.emit("bgstop", "{}");
            text = "Stopping after the comics already saving";
        }
        post();
        return START_NOT_STICKY;
    }

    void post() {
        try { ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(ID_WORK, build()); } catch (Exception e) { /* notifications off */ }
    }

    @SuppressWarnings("deprecation")
    Notification build() {
        Notification.Builder b = builder(this, CH_WORK)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title).setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true)
            .setContentIntent(openApp(this));
        if (total > 0) b.setProgress(total, Math.min(done, total), false); else b.setProgress(0, 0, true);
        Intent s = new Intent(this, Bg.class).setAction("stop");
        b.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", PendingIntent.getService(this, 1, s, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return b.build();
    }

    @Override public void onDestroy() {
        live = null; starting = false;
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Exception e) { /* already released */ }
        try { if (wifi != null && wifi.isHeld()) wifi.release(); } catch (Exception e) { /* already released */ }
        stopForeground(true);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent i) { return null; }

    // ---- shared helpers ----

    /** A notification that stays after the work is done: "12 comics saved", "3 new issues". */
    static void news(Context c, String t, String x) {
        try {
            channels(c);
            Notification n = builder(c, CH_NEWS).setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle(t).setContentText(x).setAutoCancel(true).setContentIntent(openApp(c)).build();
            ((NotificationManager) c.getSystemService(NOTIFICATION_SERVICE)).notify(ID_NEWS, n);
        } catch (Exception e) { /* notifications off */ }
    }

    static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra("open", "downloads");
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** Notification channels exist from Android 8 (built against an older SDK, so by reflection). */
    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> ch = Class.forName("android.app.NotificationChannel");
            java.lang.reflect.Constructor<?> k = ch.getConstructor(String.class, CharSequence.class, int.class);
            Object work = k.newInstance(CH_WORK, "Downloads in progress", 2 /* IMPORTANCE_LOW */);
            Object news = k.newInstance(CH_NEWS, "Downloads finished and new issues", 3 /* IMPORTANCE_DEFAULT */);
            NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
            java.lang.reflect.Method m = NotificationManager.class.getMethod("createNotificationChannel", ch);
            m.invoke(nm, work); m.invoke(nm, news);
        } catch (Exception e) { /* fall back to the default channel */ }
    }

    @SuppressWarnings("deprecation")
    static Notification.Builder builder(Context c, String channel) {
        if (Build.VERSION.SDK_INT >= 26) {
            try { return (Notification.Builder) Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(c, channel); }
            catch (Exception e) { /* below */ }
        }
        return new Notification.Builder(c);
    }
}
