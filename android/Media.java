package local.vnruntime.host;

import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Base64;
import java.util.regex.Pattern;

/** Read-only, content-addressed package members. No external file or network access. */
final class Media {
    static final String ORIGIN = "https://player.invalid/";
    static final int CHUNK = 192 * 1024;
    private static final Pattern TYPE =
        Pattern.compile("media/[0-9a-f]{64}\\.(png|jpg|jpeg|webp|wav|mp3|ogg)");
    interface Source {
        InputStream open(String path) throws IOException;
    }

    static String mime(String path) {
        if (path == null || path.length() > 80 || !TYPE.matcher(path).matches())
            return null;
        switch (path.substring(path.lastIndexOf('.') + 1)) {
        case "jpeg":
        case "jpg":
            return "image/jpeg";
        case "png":
            return "image/png";
        case "webp":
            return "image/webp";
        case "wav":
            return "audio/wav";
        case "mp3":
            return "audio/mpeg";
        case "ogg":
            return "audio/ogg";
        default:
            return null;
        }
    }
    static String member(String url) {
        if (url == null || !url.startsWith(ORIGIN))
            return null;
        String path = url.substring(ORIGIN.length());
        return mime(path) == null ? null : path;
    }
    static String chunk(Source source, String path, int offset) {
        if (mime(path) == null || offset < 0 || offset >= 32 * 1024 * 1024 || offset % CHUNK != 0)
            return "";
        try (InputStream in = source.open(path)) {
            while (offset > 0) {
                long got = in.skip(offset);
                if (got <= 0)
                    return "";
                offset -= (int)got;
            }
            byte[] bytes = new byte[CHUNK];
            int n = 0;
            while (n < CHUNK) {
                int count = in.read(bytes, n, CHUNK - n);
                if (count <= 0)
                    break;
                n += count;
            }
            return Base64.getEncoder().encodeToString(n == CHUNK ? bytes : Arrays.copyOf(bytes, n));
        } catch (IOException e) {
            return "";
        }
    }
    private Media() {}
}
