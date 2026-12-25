package local.vnruntime.host;

import java.util.Base64;

// Plain Java to permit JVM + JNI replay with exactly the Android data path.
public final class Core implements AutoCloseable {
    static { System.loadLibrary("vnbridge"); }
    private static native long create(byte[] b);
    private static native void release(long h);
    private static native int status(long h);
    private static native int error(long h);
    private static native int advance(long h, int op, int value, int token);
    private static native int[] words(long h, boolean history);
    private static native int recordSize();
    private static native int transfer(long h, byte[] b, int mode);
    private long handle;
    private boolean closed;
    public synchronized int activate(byte[] bytes) {
        if (closed)
            throw new IllegalStateException("closed");
        long next = create(bytes);
        int code = status(next);
        if (code != 0) {
            release(next);
            return code;
        }
        release(handle);
        handle = next;
        return 0;
    }
    public synchronized int step(int op, int value, int token) { return advance(handle, op, value, token); }
    public synchronized int errorPC() { return error(handle); }
    public synchronized int saveBytes() { return recordSize(); }
    public synchronized String read(boolean history) {
        int[] data = words(handle, history);
        if (data == null)
            return "";
        StringBuilder b = new StringBuilder(data.length * 3);
        for (int i = 0; i < data.length; i++) {
            if (i > 0)
                b.append(',');
            b.append(data[i]);
        }
        return b.toString();
    }
    public synchronized String capture() {
        byte[] b = new byte[recordSize()];
        return transfer(handle, b, 0) == 0 ? Base64.getEncoder().encodeToString(b) : "";
    }
    public synchronized int install(String blob) { return readSnapshot(blob, 1); }
    public synchronized int validate(String blob) { return readSnapshot(blob, 2); }
    private int readSnapshot(String blob, int mode) {
        byte[] b = null;
        if (blob != null && blob.length() <= recordSize() * 2) {
            try {
                b = Base64.getDecoder().decode(blob);
            } catch (IllegalArgumentException bad) {
                return transfer(handle, null, mode);
            }
        }
        return transfer(handle, b, mode);
    }
    public synchronized void close() {
        closed = true;
        release(handle);
        handle = 0;
    }
}
