package com.longbox.reader;

import android.os.FileObserver;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Notices new, renamed or deleted books in the library's folders so the library updates by itself.
 * Two ways, because Android doesn't always pass on changes made by other apps:
 *  - a FileObserver on every folder (instant; folders made later are watched too);
 *  - every 15 seconds while Longbox is on screen, and when it comes back, a quick look at the folders'
 *    "last changed" times (adding, renaming or deleting a file changes its folder's time).
 * Either way it calls changed() at most once per 1.5 seconds, and the screens rescan.
 */
class Watch {
    static final int MASK = FileObserver.CREATE | FileObserver.CLOSE_WRITE | FileObserver.MOVED_TO
        | FileObserver.MOVED_FROM | FileObserver.DELETE | FileObserver.DELETE_SELF;
    static final int MAX_DIRS = 4000;

    interface Changed { void changed(String why); }

    final Changed out;
    final Handler h = new Handler(Looper.getMainLooper());
    final ExecutorService work = Executors.newSingleThreadExecutor();
    final List<FileObserver> obs = new ArrayList<FileObserver>();
    final Set<String> watched = new HashSet<String>();
    volatile List<File> roots = new ArrayList<File>();
    volatile long sig;
    volatile boolean shown;
    String why = "";
    final Runnable fire = new Runnable() { public void run() { out.changed(why); } };
    final Runnable poll = new Runnable() { public void run() { if (shown) { check("a folder changed"); h.postDelayed(this, 15000); } } };

    Watch(Changed out) { this.out = out; }

    /** Watch these folders (and the ones inside them). Called after every scan. */
    void watch(final List<File> folders) {
        work.execute(new Runnable() { public void run() {
            synchronized (obs) {
                for (FileObserver o : obs) o.stopWatching();
                obs.clear(); watched.clear();
                roots = folders;
                for (File f : folders) add(f, 0);
                sig = signature();
            }
        } });
    }

    private void add(File dir, int depth) {
        if (depth > 12 || watched.size() >= MAX_DIRS || !dir.isDirectory()) return;
        String p = dir.getAbsolutePath();
        if (!watched.add(p)) return;
        final String base = p;
        @SuppressWarnings("deprecation")
        FileObserver o = new FileObserver(p, MASK) {
            @Override public void onEvent(int event, String name) {
                if (name == null || name.startsWith(".")) return;           // our own half-saved .part files
                final File f = new File(base, name);
                if ((event & FileObserver.CREATE) != 0 && f.isDirectory())   // a new folder: watch it too
                    work.execute(new Runnable() { public void run() { synchronized (obs) { add(f, 1); } } });
                if (f.isDirectory() || Core.BOOK.contains(ext(name)) || (event & (FileObserver.DELETE | FileObserver.MOVED_FROM)) != 0)
                    soon(name);
            }
        };
        o.startWatching();
        obs.add(o);
        File[] kids = dir.listFiles();
        if (kids == null) return;
        for (File k : kids) if (k.isDirectory() && !k.getName().startsWith(".") && !(depth == 0 && k.getName().equals("Android"))) add(k, depth + 1);
    }

    static String ext(String name) { int d = name.lastIndexOf('.'); return d < 0 ? "" : name.substring(d + 1).toLowerCase(java.util.Locale.ROOT); }

    void soon(String what) {
        why = what;
        h.removeCallbacks(fire);
        h.postDelayed(fire, 1500);
    }

    /** The folders' "last changed" times, folded together. */
    long signature() {
        long s = 17; int[] n = { 0 };
        for (File r : roots) s = s * 31 + walk(r, 0, n);
        return s;
    }
    private long walk(File dir, int depth, int[] n) {
        if (depth > 12 || n[0]++ > MAX_DIRS) return 0;
        long s = dir.lastModified();
        File[] kids = dir.listFiles();
        if (kids == null) return s;
        s = s * 31 + kids.length;
        for (File k : kids) if (k.isDirectory() && !k.getName().startsWith(".") && !(depth == 0 && k.getName().equals("Android"))) s = s * 31 + walk(k, depth + 1, n);
        return s;
    }

    /** A quick look; tells the screens if something changed since the last scan. */
    void check(final String what) {
        work.execute(new Runnable() { public void run() {
            long now = signature();
            if (now != sig) { sig = now; h.post(new Runnable() { public void run() { soon(what); } }); }
        } });
    }

    void resumed() { shown = true; check("something changed while Longbox was away"); h.removeCallbacks(poll); h.postDelayed(poll, 15000); }
    void paused() { shown = false; h.removeCallbacks(poll); }
    void stop() { paused(); h.removeCallbacks(fire); synchronized (obs) { for (FileObserver o : obs) o.stopWatching(); obs.clear(); } work.shutdownNow(); }
}
