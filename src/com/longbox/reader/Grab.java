package com.longbox.reader;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.*;

/**
 * Comic Scraper: downloads a comic's page images and saves them as one .cbz in the Comics folder.
 * A comic that a site splits into parts (a TPB in "(Part 1)", "(Part 2)"...) is one list of pages,
 * so the parts come out as one file. No Android code, so it runs on a PC too.
 */
public class Grab {
    /** Gets one image; returns null if it couldn't. referer is the reader page it came from. */
    public interface Fetcher { byte[] get(String url, String referer) throws IOException; }
    public interface Progress { void at(int done, int total); }

    static final int WORKERS = 6, TRIES = 3;

    /** "jpg", "png", "webp", "gif", "avif" from the file's first bytes, or null if it isn't an image. */
    /** What a download that isn't a picture starts with: readable text, or bytes. */
    public static String describe(byte[] b) {
        if (b == null || b.length == 0) return "empty";
        int n = Math.min(b.length, 80); StringBuilder s = new StringBuilder(); boolean text = true;
        for (int i = 0; i < n; i++) { int c = b[i] & 0xff; if (c < 9 || (c > 13 && c < 32) || c > 126) { text = false; break; } }
        if (text) { for (int i = 0; i < n; i++) s.append((char) (b[i] & 0xff)); return b.length + " bytes, \"" + s.toString().replaceAll("\\s+", " ").trim() + "\""; }
        for (int i = 0; i < Math.min(b.length, 16); i++) s.append(String.format("%02x ", b[i] & 0xff));
        return b.length + " bytes starting " + s.toString().trim();
    }

    public static String sniff(byte[] d) {
        if (d == null || d.length < 12) return null;
        if ((d[0] & 0xFF) == 0xFF && (d[1] & 0xFF) == 0xD8 && (d[2] & 0xFF) == 0xFF) return "jpg";
        if ((d[0] & 0xFF) == 0x89 && d[1] == 'P' && d[2] == 'N' && d[3] == 'G') return "png";
        if (d[0] == 'R' && d[1] == 'I' && d[2] == 'F' && d[3] == 'F' && d[8] == 'W' && d[9] == 'E' && d[10] == 'B' && d[11] == 'P') return "webp";
        if (d[0] == 'G' && d[1] == 'I' && d[2] == 'F') return "gif";
        if (d[4] == 'f' && d[5] == 't' && d[6] == 'y' && d[7] == 'p' && d[8] == 'a' && d[9] == 'v' && d[10] == 'i') return "avif";
        return null;
    }

    /**
     * Saves comics/dirName/name.cbz from page images (refs: the reader page each came from) and
     * returns it. Pages that fail after retries are left out and counted in missing[0]; with no
     * pages at all it fails. An existing file of that name is kept and returned.
     */
    public static File run(String dirName, String name, final String[] urls, final String[] refs, File comics,
                           final Fetcher f, final Progress p, int[] missing) throws Exception {
        return run(dirName, name, urls, refs, comics, f, p, missing, null);
    }

    /** As above, with the comic's details (a ComicInfo.xml, the format comic apps read) saved inside. */
    public static File run(String dirName, String name, final String[] urls, final String[] refs, File comics,
                           final Fetcher f, final Progress p, int[] missing, String comicInfo) throws Exception {
        dirName = dirName == null ? "" : dirName.trim();
        File dir = dirName.length() > 0 ? new File(comics, Core.safeName(dirName)) : comics;
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Couldn't make the folder " + dir.getName() + ".");
        File out = new File(dir, Core.safeName(name) + ".cbz");
        if (out.exists() && out.length() > 0) return out;                       // already downloaded
        final int n = urls.length;
        if (n == 0) throw new IOException("No pages found.");
        final byte[][] got = new byte[n][];
        final AtomicInteger done = new AtomicInteger();
        final String[] why = new String[1];                    // the first problem, for the debug log
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(WORKERS, n));
        try {
            List<Future<?>> all = new ArrayList<Future<?>>();
            for (int i = 0; i < n; i++) {
                final int k = i;
                all.add(pool.submit(new Runnable() { public void run() {
                    for (int t = 0; t < TRIES && got[k] == null; t++) {
                        try { byte[] b = f.get(urls[k], refs[k]); if (sniff(b) != null) got[k] = b; else if (why[0] == null) why[0] = "page " + (k + 1) + " isn't a picture: " + describe(b); }
                        catch (IOException e) { if (why[0] == null) why[0] = "page " + (k + 1) + ": " + e.getMessage(); }
                        if (got[k] == null) try { Thread.sleep(600L * (t + 1)); } catch (InterruptedException e) { return; }
                    }
                    p.at(done.incrementAndGet(), n);
                } }));
            }
            for (Future<?> x : all) x.get();
        } finally { pool.shutdownNow(); }
        int have = 0;
        for (byte[] b : got) if (b != null) have++;
        if (have == 0) throw new IOException("None of the " + n + " pages would download" + (why[0] != null ? " (" + why[0] + ")" : "") + ".");
        if (missing != null) missing[0] = n - have;
        File part = new File(dir, "." + out.getName() + ".part");
        int width = Math.max(3, String.valueOf(have).length());
        ZipOutputStream z = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(part)));
        try {
            z.setLevel(Deflater.NO_COMPRESSION);           // pictures are already compressed
            int i = 0;
            for (byte[] b : got) {
                if (b == null) continue;
                String num = String.valueOf(++i);
                while (num.length() < width) num = "0" + num;
                z.putNextEntry(new ZipEntry(num + "." + sniff(b)));
                z.write(b);
                z.closeEntry();
            }
            if (comicInfo != null && comicInfo.length() < 65536 && comicInfo.trim().startsWith("<")) {
                z.setLevel(Deflater.DEFAULT_COMPRESSION);
                z.putNextEntry(new ZipEntry("ComicInfo.xml"));
                z.write(comicInfo.getBytes("UTF-8"));
                z.closeEntry();
            }
        } finally { z.close(); }
        if (!part.renameTo(out)) { part.delete(); throw new IOException("Couldn't save " + out.getName() + "."); }
        return out;
    }

    /** Names of the comics already in comics/dirName (and folders inside it), as a JSON list. */
    public static String list(File comics, String dirName) {
        StringBuilder b = new StringBuilder("[");
        walk(new File(comics, Core.safeName(dirName)), b, 0);
        return b.append("]").toString();
    }
    static void walk(File d, StringBuilder b, int depth) {
        File[] l = d.listFiles();
        if (l == null) return;
        for (File f : l) {
            if (f.isDirectory()) { if (depth < 2) walk(f, b, depth + 1); }
            else if (!f.getName().startsWith(".")) { if (b.length() > 1) b.append(','); b.append(Core.q(f.getName())); }
        }
    }
}
