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
    /** Shrinks a picture to about 240 pixels wide: {width, height, grey levels 0-255...}, or null.
        The phone does it with Android's decoder; there's none here, so this file stays plain Java. */
    public interface Shrink { int[] grey(byte[] picture); }

    /* Pages some uploads add that aren't part of the comic (same list and rules as Comic Scraper's
       scraper.py): a 12x16 grid of grey levels of a shrunk copy. A page with the same shape after
       evening out brightness and contrast is left out. Only the first page and the last two are
       checked, and never in a comic of fewer than 5 pages. */
    static final String[] AD_NAMES = { "Newcomic.org", "Newcomic.org", "Newcomic.org" };   // one page, a few versions
    static final double[][] AD_GRIDS = {
        { 168,168,168,168,168,168,168,168,168,168,168,168,182,158,170,157,158,158,167,166,160,168,158,178,220,219,185,188,190,191,186,204,196,191,217,219,242,242,233,229,229,229,229,229,230,219,241,242,254,254,254,254,254,254,254,254,254,254,254,254,142,148,165,163,153,160,169,150,157,158,135,145,46,84,67,101,115,86,117,71,95,74,75,74,83,89,55,81,80,102,102,65,76,65,53,57,39,57,54,115,99,68,88,84,125,101,73,80,209,205,197,203,211,221,214,214,214,213,213,223,161,111,157,186,189,146,177,159,171,186,187,171,96,96,111,134,132,91,112,86,96,86,78,110,79,92,120,109,81,91,73,91,100,71,81,148,55,61,78,61,79,63,67,61,99,63,76,79,59,66,65,88,63,66,62,62,87,111,87,101,54,79,92,140,79,82,39,60,82,97,177,127 },
        { 147,147,147,147,147,147,147,147,147,147,147,147,171,171,171,171,171,171,170,171,171,171,171,171,193,174,177,173,174,173,180,179,176,181,174,189,232,231,202,194,195,196,195,207,202,188,228,232,252,252,252,252,252,252,252,252,252,252,252,252,165,167,184,181,174,179,185,169,178,178,158,167,47,80,68,98,113,86,116,72,95,73,73,73,72,86,59,86,77,88,93,71,76,70,54,58,136,141,137,186,178,153,168,157,192,176,159,163,175,142,159,171,192,178,187,177,190,192,191,182,104,91,109,144,141,91,118,91,100,100,92,128,77,90,121,111,81,91,79,85,97,71,78,137,53,64,76,60,77,58,65,63,94,76,72,81,53,71,86,127,75,80,53,56,90,108,123,116,91,83,82,118,68,65,41,61,72,96,165,115,82,113,128,138,100,117,106,105,137,124,127,71 },   // with "www.comicsall.net" along the bottom
        { 147,147,147,147,147,147,147,147,147,147,147,147,172,171,173,172,172,172,170,173,171,173,171,173,198,178,176,175,176,176,182,182,179,183,178,192,235,235,209,198,200,201,200,212,206,194,231,235,253,253,253,253,253,253,253,253,253,253,253,253,128,140,154,150,145,150,163,143,151,146,131,134,57,79,60,99,117,91,110,62,90,70,61,74,61,77,58,94,74,75,92,78,87,81,58,60,169,171,164,193,201,188,189,186,206,197,191,197,157,111,144,177,182,144,168,152,162,175,172,168,91,99,119,129,125,82,106,85,92,77,66,113,70,75,97,85,75,89,68,75,112,69,83,115,51,66,64,74,65,59,66,66,83,99,78,100,57,76,91,133,78,83,43,58,85,98,168,121,100,97,102,127,76,84,63,73,97,117,139,95,37,59,87,91,78,81,82,82,94,64,64,27 } };   // ... and "Read more FREE comics on ReadComicOnline"
    static final double AD_LIMIT = 0.35;      // copies of the page score under 0.15, real pages over 0.7

    /** The 12x16 grid of a shrunk picture ({width, height, grey...}). */
    static double[] grid(int[] g) {
        int w = g[0], h = g[1]; double[] out = new double[192];
        for (int gy = 0; gy < 16; gy++) for (int gx = 0; gx < 12; gx++) {
            int x0 = gx * w / 12, x1 = Math.max((gx + 1) * w / 12, x0 + 1), y0 = gy * h / 16, y1 = Math.max((gy + 1) * h / 16, y0 + 1);
            double sum = 0; int n = 0;
            for (int y = y0; y < y1 && y < h; y++) for (int x = x0; x < x1 && x < w; x++) { sum += g[2 + y * w + x]; n++; }
            out[gy * 12 + gx] = n > 0 ? sum / n : 0;
        }
        return out;
    }
    static double[] evened(double[] v) {
        double m = 0, sd = 0; for (double x : v) m += x; m /= v.length;
        for (double x : v) sd += (x - m) * (x - m); sd = Math.sqrt(sd / v.length); if (sd == 0) sd = 1;
        double[] o = new double[v.length]; for (int i = 0; i < v.length; i++) o[i] = (v[i] - m) / sd; return o;
    }
    /** Batcave's placeholder pages: grey horizontal stripes sent instead of the artwork (it does this
        after a lot of downloads in a row). Rows barely change across, but differ from each other. */
    public static boolean decoy(int[] g) {
        if (g == null || g.length < 3) return false;
        int w = g[0], h = g[1]; if (w < 8 || h < 8 || g.length < 2 + w * h) return false;
        double within = 0, sum = 0; double[] means = new double[h];
        for (int y = 0; y < h; y++) {
            double m = 0; for (int x = 0; x < w; x++) m += g[2 + y * w + x]; m /= w; means[y] = m; sum += m;
            double v = 0; for (int x = 0; x < w; x++) { double d = g[2 + y * w + x] - m; v += d * d; } within += Math.sqrt(v / w);
        }
        double M = sum / h, a = 0; for (double m : means) a += (m - M) * (m - M);
        return within / h < DECOY_FLAT && Math.sqrt(a / h) > DECOY_ROWS;
    }
    // on 678 real comics: placeholder pages score 2.4-4.5 across a row, real pages over 9 (with rows that differ)
    static final double DECOY_FLAT = 9, DECOY_ROWS = 10;
    public static final String DECOY_WHY = "Batcave sent placeholder pages (grey stripes) instead of this comic";

    /** Which ad a shrunk picture is, or null. */
    public static String ad(int[] grey) {
        if (grey == null || grey.length < 3 || grey[0] < 12 || grey[1] < 16 || grey.length < 2 + grey[0] * grey[1]) return null;
        double[] mine = evened(grid(grey));
        for (int a = 0; a < AD_GRIDS.length; a++) {
            double[] ref = evened(AD_GRIDS[a]); double d = 0;
            for (int i = 0; i < ref.length; i++) d += Math.abs(mine[i] - ref[i]);
            if (d / ref.length < AD_LIMIT) return AD_NAMES[a];
        }
        return null;
    }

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
        return run(dirName, name, urls, refs, comics, f, p, missing, comicInfo, null, null);
    }

    /** As above, leaving out ad pages (see AD_GRIDS) with shrink; what was left out goes in dropped. */
    public static File run(String dirName, String name, final String[] urls, final String[] refs, File comics,
                           final Fetcher f, final Progress p, int[] missing, String comicInfo,
                           Shrink shrink, List<String> dropped) throws Exception {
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
        if (shrink != null) {          // placeholder pages: sample up to 6 (not the cover, which usually comes through)
            List<Integer> real = new ArrayList<Integer>();
            for (int i = 0; i < n; i++) if (got[i] != null) real.add(i);
            int m = real.size(), bad = 0, looked = 0;
            Set<Integer> pick = new TreeSet<Integer>();
            for (int k = 1; k <= 6 && m > 1; k++) pick.add(real.get(Math.min(m - 1, Math.max(1, k * (m - 1) / 6))));
            for (int k : pick) { looked++; try { if (decoy(shrink.grey(got[k]))) bad++; } catch (Throwable e) { /* can't tell */ } }
            if (bad >= 2 || (looked == 1 && bad == 1)) throw new IOException(DECOY_WHY + " (" + bad + " of " + looked + " pages checked). It does this after a lot of downloads in a row.");
        }
        if (shrink != null && have >= 5) {
            List<Integer> real = new ArrayList<Integer>();
            for (int i = 0; i < n; i++) if (got[i] != null) real.add(i);
            int[] check = { real.get(0), real.get(real.size() - 2), real.get(real.size() - 1) };
            for (int k : check) {
                if (got[k] == null) continue;
                String which = null;
                try { which = ad(shrink.grey(got[k])); } catch (Throwable e) { /* can't tell: keep it */ }
                if (which != null) { got[k] = null; have--; if (dropped != null) dropped.add("page " + (k + 1) + " (the " + which + " ad)"); }
            }
        }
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
