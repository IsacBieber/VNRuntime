package local.vnruntime.host;

import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipFile;
import java.util.zip.ZipEntry;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Test-only transport between a disposable browser and the production desktop
 * build of Core, Rules and Media. Reads only named assets from the signed APK.
 * Neither this class nor the HTTP shim is compiled into the Android product.
 */
public final class PackagedHost implements AutoCloseable {
    private final String capability = UUID.randomUUID().toString();
    private final Core core = new Core();
    private final ZipFile zip;
    private final HttpServer server;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    PackagedHost(String packagePath) throws IOException {
        zip = new ZipFile(packagePath);
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(pool);
        server.createContext("/", this::serve);
    }
    private InputStream asset(String member) throws IOException {
        ZipEntry file = zip.getEntry("assets/" + member);
        if (file == null)
            throw new IOException("missing asset");
        return zip.getInputStream(file);
    }
    private static void respond(HttpExchange e, int status, String type, byte[] body) throws IOException {
        e.getResponseHeaders().set("Content-Type", type);
        e.getResponseHeaders().set("Cache-Control", "no-store");
        e.sendResponseHeaders(status, body.length);
        try (OutputStream out = e.getResponseBody()) {
            out.write(body);
        }
    }
    private synchronized String invoke(String[] args) throws IOException {
        switch (args[0]) {
        case "activate": {
            int id = Integer.parseInt(args[1]);
            if (id < 0 || id >= 32)
                return "" + core.activate(null);
            try (InputStream stream = asset("story" + id + ".vnb")) {
                return "" + core.activate(stream.readAllBytes());
            }
        }
        case "step":
            return "" +
                core.step(Integer.parseInt(args[1]), Integer.parseInt(args[2]), Integer.parseInt(args[3]));
        case "capture":
            return core.capture();
        case "install":
            return "" + core.install(args[1]);
        case "validate":
            return "" + core.validate(args[1]);
        case "saveBytes":
            return "" + core.saveBytes();
        case "history":
            return core.read(true);
        case "view":
            return core.read(false);
        case "errorPC":
            return "" + core.errorPC();
        case "rule":
            return "" + Rules.calculate(Integer.parseInt(args[1]), Integer.parseInt(args[2]));
        case "document": {
            byte[] data = Documents.decode(args[1]);
            return Documents.read(new ByteArrayInputStream(data));
        }
        case "media":
            return Media.chunk(this::asset, args[1], Integer.parseInt(args[2]));
        default:
            throw new IOException("unexpected method");
        }
    }
    private void serve(HttpExchange e) throws IOException {
        try {
            String path = e.getRequestURI().toASCIIString();
            String origin = "127.0.0.1:" + server.getAddress().getPort();
            if (!origin.equals(e.getRequestHeaders().getFirst("Host")))
                throw new IOException("host");
            if (path.equals("/test") && "POST".equals(e.getRequestMethod()) &&
                capability.equals(e.getRequestHeaders().getFirst("X-Session"))) {
                byte[] data = e.getRequestBody().readNBytes(24001);
                if (data.length > 24000)
                    throw new IOException("size");
                String[] args = new String(data, StandardCharsets.US_ASCII).split("\n", -1);
                String value = invoke(args);
                respond(e, 200, "text/plain", value.getBytes(StandardCharsets.US_ASCII));
                return;
            }
            if ("GET".equals(e.getRequestMethod()) && path.startsWith("/")) {
                boolean html = path.equals("/index.html");
                String member = html ? "index.html" : Media.member(Media.ORIGIN + path.substring(1));
                if (member != null)
                    try (InputStream in = asset(member)) {
                        respond(e, 200, html ? "text/html; charset=utf-8" : Media.mime(member),
                                in.readAllBytes());
                        return;
                    }
            }
            respond(e, 404, "text/plain", new byte[0]);
        } catch (Exception bad) {
            respond(e, 400, "text/plain", new byte[0]);
        } finally {
            e.close();
        }
    }
    public void close() throws IOException {
        server.stop(0);
        pool.shutdownNow();
        core.close();
        zip.close();
    }
    public static void main(String[] args) throws Exception {
        try (PackagedHost app = new PackagedHost(args[0])) {
            app.server.start();
            System.out.println(app.server.getAddress().getPort() + " " + app.capability);
            System.out.flush();
            System.in.read();
        }
    }
}
