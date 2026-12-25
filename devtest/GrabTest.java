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
    s.stop(0); System.out.println(pass + " of " + (pass + fail) + " passed"); System.exit(fail == 0 ? 0 : 1);
  }
}
