package com.longbox.reader;

import java.io.*;
import java.util.*;
import java.util.zip.*;

/** Finds and takes out ad pages (Grab.AD_GRIDS: the Newcomic.org page) in comics already in the
    library. Same rules as a new download: .cbz files only, the first page and the last two, never a
    comic of fewer than 5 pages. Plain Java (the picture shrinking comes in as Grab.Shrink). */
public final class Ads {
    private Ads() {}

    /** A comic with ad pages: the picture names to take out, their page numbers (from 0) and what they are. */
    public static final class Found {
        public final File file; public final List<String> names = new ArrayList<String>(); public final List<Integer> pages = new ArrayList<Integer>(); public final List<String> which = new ArrayList<String>(); public int count;
        Found(File f) { file = f; }
    }

    static boolean zipLike(File f) {
        String n = f.getName().toLowerCase(Locale.ROOT);
        return n.endsWith(".cbz") || n.endsWith(".zip");
    }

    /** The comic's pictures in reading order, as the reader shows them. */
    static List<String> pictures(ZipFile z) {
        List<String> names = new ArrayList<String>();
        for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements(); ) {
            ZipEntry x = e.nextElement();
            if (!x.isDirectory() && Book.isImage(x.getName())) names.add(x.getName());
        }
        Collections.sort(names, new Comparator<String>() { public int compare(String a, String b) { return Core.natural(a, b); } });
        return names;
    }

    static byte[] read(ZipFile z, ZipEntry x) throws IOException {
        InputStream in = z.getInputStream(x);
        try { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); return o.toByteArray(); }
        finally { in.close(); }
    }

    /** The ad pages in one comic, or null if it has none (or isn't a .cbz). */
    public static Found find(File f, Grab.Shrink shrink) throws IOException {
        if (!zipLike(f) || !f.isFile()) return null;
        ZipFile z = Book.openZip(f);
        try {
            if (z.getEntry("META-INF/container.xml") != null) return null;      // an epub
            List<String> pics = pictures(z);
            int n = pics.size();
            if (n < 5) return null;
            Found out = new Found(f); out.count = n;
            for (int i : new int[] { 0, n - 2, n - 1 }) {
                String which = null;
                try { which = Grab.ad(shrink.grey(read(z, z.getEntry(pics.get(i))))); } catch (Throwable e) { /* can't tell: keep it */ }
                if (which != null) { out.names.add(pics.get(i)); out.pages.add(i); out.which.add(which); }
            }
            return out.names.isEmpty() ? null : out;
        } finally { z.close(); }
    }

    /** Writes the comic again without the given pictures, in place, keeping its date. Returns the new file. */
    public static File remove(File f, Collection<String> drop) throws IOException {
        File tmp = new File(f.getParentFile(), f.getName() + ".lbtmp");
        long when = f.lastModified();
        ZipFile z = Book.openZip(f);
        try {
            ZipOutputStream out = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(tmp)));
            try {
                for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements(); ) {
                    ZipEntry x = e.nextElement();
                    if (drop.contains(x.getName())) continue;
                    ZipEntry y = new ZipEntry(x.getName());
                    if (x.getTime() > 0) y.setTime(x.getTime());
                    if (x.isDirectory()) { out.putNextEntry(y); out.closeEntry(); continue; }
                    byte[] b = read(z, x);
                    if (Book.isImage(x.getName())) {        // pictures are squeezed already: store them
                        CRC32 c = new CRC32(); c.update(b);
                        y.setMethod(ZipEntry.STORED); y.setSize(b.length); y.setCompressedSize(b.length); y.setCrc(c.getValue());
                    }
                    out.putNextEntry(y); out.write(b); out.closeEntry();
                }
            } finally { out.close(); }
        } catch (IOException e) { tmp.delete(); throw e; }
        finally { z.close(); }
        // check the new file opens and has the pages it should before it replaces the old one
        ZipFile check = Book.openZip(tmp);
        int kept;
        try { kept = pictures(check).size(); } finally { check.close(); }
        ZipFile was = Book.openZip(f);
        int before;
        try { before = pictures(was).size(); } finally { was.close(); }
        if (kept != before - drop.size()) { tmp.delete(); throw new IOException("The new copy came out wrong, so the comic was left as it was."); }
        if (!tmp.renameTo(f)) {
            File old = new File(f.getParentFile(), f.getName() + ".lbold");
            if (!f.renameTo(old)) { tmp.delete(); throw new IOException("Couldn\u2019t replace the file. Is it open somewhere else?"); }
            if (!tmp.renameTo(f)) { old.renameTo(f); tmp.delete(); throw new IOException("Couldn\u2019t replace the file."); }
            old.delete();
        }
        if (when > 0) f.setLastModified(when);
        return f;
    }
}
