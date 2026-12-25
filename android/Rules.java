package local.vnruntime.host;

/** Only a compiled rule index and one integer may cross this boundary. */
final class Rules {
    private static final boolean loaded = load();
    private static boolean load() {
        try {
            System.loadLibrary("vnrules");
            return true;
        } catch (UnsatisfiedLinkError unavailable) {
            return false;
        }
    }
    static long calculate(int index, int arg) { return loaded ? lookup(index, arg) : 0x100000000L; }
    static native long lookup(int index, int arg);
    private Rules() {}
}
