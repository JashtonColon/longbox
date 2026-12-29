import com.longbox.reader.*;
import com.sun.net.httpserver.*;
import java.io.*; import java.net.*; import java.nio.file.*; import java.util.*; import java.util.concurrent.atomic.*; import java.util.zip.*;
/** Tests Grab (saving a comic's pages as one .cbz) against a local server. Usage: GrabTest <empty dir> */
public class GrabTest {
  static int pass, fail;
  static void ok(String n, boolean c) { if (c) pass++; else fail++; System.out.println((c ? "PASS " : "FAIL ") + n); }
  static byte[] png(int n) { byte[] b = new byte[64]; byte[] h = {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10}; System.arraycopy(h, 0, b, 0, 8); b[20] = (byte) n; return b; }
  public static void main(String[] a) throws Exception {
    File comics = new File(a[0]); comics.mkdirs();
    AtomicInteger flaky = new AtomicInteger();
    HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    s.createContext("/", x -> { String p = x.getRequestURI().getPath(); byte[] b; int code = 200;
      if (p.startsWith("/img/")) b = png(Integer.parseInt(p.replaceAll("\\D", "")));
      else if (p.equals("/flaky.png") && flaky.incrementAndGet() < 3) { code = 503; b = "busy".getBytes(); }
      else if (p.equals("/flaky.png")) b = png(99);
      else if (p.equals("/html.png")) b = "<html>blocked</html>".getBytes();
      else { code = 404; b = "no".getBytes(); }
      x.getResponseHeaders().set("X-Ref", String.valueOf(x.getRequestHeaders().getFirst("Referer"))); x.sendResponseHeaders(code, b.length); x.getResponseBody().write(b); x.close(); });
    s.start();
    String base = "http://127.0.0.1:" + s.getAddress().getPort();
    List<String> refsSeen = Collections.synchronizedList(new ArrayList<>());
    Grab.Fetcher f = (url, ref) -> { refsSeen.add(ref); HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
      if (c.getResponseCode() >= 400) throw new IOException("error " + c.getResponseCode()); return c.getInputStream().readAllBytes(); };
    AtomicInteger last = new AtomicInteger();
    String[] urls = new String[12], refs = new String[12];
    for (int i = 0; i < 12; i++) { urls[i] = base + "/img/" + (i + 1) + ".png"; refs[i] = i < 7 ? "https://batcave.biz/reader/17720/236020" : "https://batcave.biz/reader/17720/236021"; }
    int[] missing = new int[1];
    File out = Grab.run("Teen Titans (2003)", "Teen Titans (2003) - 2017 Edition TPB 01", urls, refs, comics, f, (d, t) -> last.set(d), missing);
    ok("saved in the series folder", out.getPath().endsWith("Comics/Teen Titans (2003)/Teen Titans (2003) - 2017 Edition TPB 01.cbz") || out.getParentFile().getName().equals("Teen Titans (2003)"));
    List<String> names = new ArrayList<>(); List<Integer> order = new ArrayList<>();
    try (ZipFile z = new ZipFile(out)) { for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements();) { ZipEntry en = e.nextElement(); names.add(en.getName()); order.add((int) z.getInputStream(en).readAllBytes()[20]); } }
    ok("12 pages, numbered, in order", names.size() == 12 && names.get(0).equals("001.png") && names.get(11).equals("012.png") && order.equals(Arrays.asList(1,2,3,4,5,6,7,8,9,10,11,12)));
    ok("each part's reader sent as referer", refsSeen.contains(refs[0]) && refsSeen.contains(refs[11]));
    ok("progress reached the end", last.get() == 12);
    ok("no half-written file left", !new File(out.getParentFile(), "." + out.getName() + ".part").exists());
    long stamp = out.lastModified(); refsSeen.clear();
    Grab.run("Teen Titans (2003)", "Teen Titans (2003) - 2017 Edition TPB 01", urls, refs, comics, f, (d, t) -> {}, missing);
    ok("already there: not downloaded again", refsSeen.isEmpty() && out.lastModified() == stamp);
    String[] mixed = { base + "/img/1.png", base + "/flaky.png", base + "/html.png", base + "/missing.png", base + "/img/5.png" };
    File m = Grab.run("Mixed", "Mixed #001", mixed, new String[5], comics, f, (d, t) -> {}, missing);
    int count; try (ZipFile z = new ZipFile(m)) { count = z.size(); }
    ok("a busy page is retried, a web page or missing page is left out", count == 3 && missing[0] == 2);
    boolean threw = false;
    try { Grab.run("Bad", "Bad #001", new String[] { base + "/html.png", base + "/missing.png" }, new String[2], comics, f, (d, t) -> {}, missing); } catch (IOException e) { threw = e.getMessage().contains("None of the 2 pages") && e.getMessage().contains("page ") && (e.getMessage().contains("isn't a picture") || e.getMessage().contains("HTTP") || e.getMessage().contains("error")); System.out.println("  message: " + e.getMessage()); }
    ok("no pages at all fails with a clear message", threw && !new File(comics, "Bad/Bad #001.cbz").exists());
    String list = Grab.list(comics, "Teen Titans (2003)");
    ok("lists what's in a series folder", list.equals("[\"Teen Titans (2003) - 2017 Edition TPB 01.cbz\"]"));
    File odd = Grab.run("A/B: C?", "X: Y/Z", new String[] { base + "/img/2.png" }, new String[1], comics, f, (d, t) -> {}, missing);
    ok("odd names are made safe", odd.getName().equals("X Y Z.cbz") && odd.getParentFile().getName().equals("A B C") && odd.getParentFile().getParentFile().equals(comics));
    ok("sniffs image types", "jpg".equals(Grab.sniff(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0, 0, 0, 0, 0, 0, 0, 0, 0})) && "webp".equals(Grab.sniff("RIFF0000WEBPxx".getBytes())) && Grab.sniff("<html>hello there".getBytes()) == null);
    // ad pages (the Newcomic.org page) are left out of the .cbz; a PC stand-in for the phone's shrinker
    Grab.Shrink shrink = b -> { try { java.awt.image.BufferedImage im = javax.imageio.ImageIO.read(new ByteArrayInputStream(b)); if (im == null) return null;
        int w = 240, h = Math.max(16, Math.round(240f * im.getHeight() / im.getWidth())); java.awt.image.BufferedImage sm = new java.awt.image.BufferedImage(w, h, java.awt.image.BufferedImage.TYPE_INT_RGB);
        java.awt.Graphics2D g2 = sm.createGraphics(); g2.setRenderingHint(java.awt.RenderingHints.KEY_INTERPOLATION, java.awt.RenderingHints.VALUE_INTERPOLATION_BILINEAR); g2.drawImage(im, 0, 0, w, h, null); g2.dispose();
        int[] gr = new int[2 + w * h]; gr[0] = w; gr[1] = h; for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { int c = sm.getRGB(x, y); gr[2 + y * w + x] = (((c >> 16) & 255) * 299 + ((c >> 8) & 255) * 587 + (c & 255) * 114) / 1000; } return gr; } catch (IOException e) { return null; } };
    File ads = new File("devtest/ads"); String[] real = ads.list((d, n) -> n.startsWith("case_")); Arrays.sort(real);
    Grab.Fetcher local = (u, r) -> java.nio.file.Files.readAllBytes(new File(ads, u).toPath());
    List<String> dropped = new ArrayList<>();
    String[] withAd = { real[0], real[1], real[2], real[3], real[4], "newcomic.jpg" };
    File a1 = Grab.run("Ads", "Ad at the end", withAd, new String[6], comics, local, (d, t) -> {}, missing, null, shrink, dropped);
    try (ZipFile z = new ZipFile(a1)) { ok("the Newcomic.org page at the end is left out", z.size() == 5 && missing[0] == 0 && dropped.size() == 1 && dropped.get(0).contains("page 6")); }
    dropped.clear();
    String[] adFirst = { "newcomic.jpg", real[0], real[1], real[2], real[3], real[4] };
    File a2 = Grab.run("Ads", "Ad first", adFirst, new String[6], comics, local, (d, t) -> {}, missing, null, shrink, dropped);
    try (ZipFile z = new ZipFile(a2)) { ok("... and at the start", z.size() == 5 && dropped.size() == 1 && dropped.get(0).contains("page 1")); }
    dropped.clear();
    File a3 = Grab.run("Ads", "No ad", real, new String[real.length], comics, local, (d, t) -> {}, missing, null, shrink, dropped);
    try (ZipFile z = new ZipFile(a3)) { ok("real pages are all kept", z.size() == real.length && dropped.isEmpty()); }
    File a4 = Grab.run("Ads", "Short", new String[] { real[0], "newcomic.jpg" }, new String[2], comics, local, (d, t) -> {}, missing, null, shrink, dropped);
    try (ZipFile z = new ZipFile(a4)) { ok("a comic under 5 pages is never trimmed", z.size() == 2); }
    // ad pages in comics already in the library (Ads.java): found, taken out in place, the rest untouched
    File lib = new File(comics, "Library"); lib.mkdirs();
    File c1 = new File(lib, "Old #1.cbz");
    try (ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(c1))) {
      String[] names6 = { "001.jpg", "002.jpg", "003.jpg", "004.jpg", "005.jpg", "zz-newcomic.jpg" }; String[] from = { real[0], real[1], real[2], real[3], real[4], "newcomic.jpg" };
      for (int i = 0; i < names6.length; i++) { zo.putNextEntry(new ZipEntry(names6[i])); zo.write(Files.readAllBytes(new File(ads, from[i]).toPath())); zo.closeEntry(); }
      zo.putNextEntry(new ZipEntry("ComicInfo.xml")); zo.write("<ComicInfo><Series>Old</Series></ComicInfo>".getBytes("UTF-8")); zo.closeEntry();
    }
    c1.setLastModified(1700000000000L);
    Ads.Found af = Ads.find(c1, shrink);
    ok("finds the ad page in a comic already downloaded", af != null && af.names.equals(Arrays.asList("zz-newcomic.jpg")) && af.pages.equals(Arrays.asList(5)) && af.count == 6);
    byte[] p2 = Files.readAllBytes(new File(ads, real[1]).toPath());
    Ads.remove(c1, af.names);
    try (ZipFile z = new ZipFile(c1)) {
      boolean same = Arrays.equals(p2, readAll(z, z.getEntry("002.jpg")));
      ok("takes it out in place: pages and ComicInfo kept, date kept", z.getEntry("zz-newcomic.jpg") == null && z.getEntry("005.jpg") != null && z.getEntry("ComicInfo.xml") != null && z.size() == 6 && same && c1.lastModified() / 1000 == 1700000000L);
    }
    ok("then finds nothing more", Ads.find(c1, shrink) == null && !new File(lib, "Old #1.cbz.lbtmp").exists());
    // the versions of the page found in real downloads: with comicsall.net, and with ReadComicOnline too
    for (String v : new String[] { "newcomic-comicsall.jpg", "newcomic-readcomiconline.jpg" }) {
      File cv = new File(lib, v + ".cbz");
      try (ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(cv))) {
        String[] from = { v, real[0], real[1], real[2], real[3], real[4] };
        for (int i = 0; i < from.length; i++) { zo.putNextEntry(new ZipEntry(String.format("%03d.jpg", i + 1))); zo.write(Files.readAllBytes(new File(ads, from[i]).toPath())); zo.closeEntry(); }
      }
      Ads.Found fv = Ads.find(cv, shrink);
      ok("finds the real " + v.replace("newcomic-", "").replace(".jpg", "") + " version", fv != null && fv.pages.equals(Arrays.asList(0)));
    }
    // Batcave's placeholder pages (grey stripes) instead of the comic: refused, nothing saved
    String[] decoyComic = { real[0], "decoy-page.jpg", "decoy-page.jpg", "decoy-page.jpg", "decoy-page.jpg", "decoy-page.jpg", "decoy-page.jpg" };
    String why = "";
    try { Grab.run("Ads", "Placeholders", decoyComic, new String[7], comics, local, (d, t) -> {}, missing, null, shrink, new ArrayList<>()); } catch (IOException e) { why = e.getMessage(); }
    ok("placeholder pages are refused with a clear message", why.startsWith(Grab.DECOY_WHY) && !new File(comics, "Ads/Placeholders.cbz").exists());
    String[] oneDecoy = { real[0], real[1], real[2], "decoy-page.jpg", real[3], real[4], real[0] };
    File od = Grab.run("Ads", "One odd page", oneDecoy, new String[7], comics, local, (d, t) -> {}, missing, null, shrink, new ArrayList<>());
    ok("one odd page alone doesn't fail a comic", od.exists());
    s.stop(0); System.out.println(pass + " of " + (pass + fail) + " passed"); System.exit(fail == 0 ? 0 : 1);
  }
  static byte[] readAll(ZipFile z, ZipEntry e) throws IOException { try (InputStream in = z.getInputStream(e)) { return in.readAllBytes(); } }
}
