package local.vnruntime.host;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Base64;

// Nothing here accepts a filesystem path. Only bytes selected through the
// operating system picker are exchanged. This code never writes a game slot.
final class Documents {
    static final int LIMIT = 16384;
    static String read(InputStream input) throws IOException {
        if (input == null)
            throw new IOException("no input");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] block = new byte[2048];
        for (int n; (n = input.read(block)) != -1;) {
            if (n <= 0 || output.size() + n > LIMIT)
                throw new IOException("invalid size");
            output.write(block, 0, n);
        }
        if (output.size() == 0)
            throw new IOException("empty");
        return Base64.getEncoder().encodeToString(output.toByteArray());
    }
    static byte[] decode(String data) throws IOException {
        if (data == null || data.length() > 4 * ((LIMIT + 2) / 3))
            throw new IOException("invalid size");
        byte[] out = Base64.getDecoder().decode(data);
        if (out.length == 0 || out.length > LIMIT)
            throw new IOException("invalid size");
        return out;
    }
    private Documents() {}
}
