package local.vnruntime.host;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// ACTION_CREATE_DOCUMENT writes a user-chosen new file. ACTION_OPEN_DOCUMENT
// requests one read. No storage permission, directory selection, or URI retention.
final class Picker {
    private static final int REQUEST = 3412;
    private final Activity activity;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private WebView view;
    private int pending;
    private byte[] outgoing;
    Picker(Activity activity, WebView view) {
        this.activity = activity;
        this.view = view;
    }
    private void notifyWeb(int ticket, int status, String encoded) {
        // Only generated Base64 and internal integers reach this expression.
        if (view != null)
            view.evaluateJavascript("window.vnDocument&&window.vnDocument(" + ticket + "," + status + ",'" +
                                        encoded + "')",
                                    null);
    }
    void launch(int ticket, String encoded) {
        if (view == null)
            return;
        if (pending != 0 || ticket <= 0 || encoded == null) {
            notifyWeb(ticket, 2, "");
            return;
        }
        pending = ticket;
        try {
            outgoing = encoded.isEmpty() ? null : Documents.decode(encoded);
            Intent i =
                new Intent(outgoing == null ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(outgoing == null ? "*/*" : "application/octet-stream");
            if (outgoing != null)
                i.putExtra(Intent.EXTRA_TITLE, "VNRuntime-" + System.currentTimeMillis() + ".vnsave");
            activity.startActivityForResult(i, REQUEST);
        } catch (Exception e) {
            finish(2, "");
        }
    }
    private void finish(int status, String data) {
        int ticket = pending;
        pending = 0;
        outgoing = null;
        notifyWeb(ticket, status, data);
    }
    boolean result(int code, int result, Intent intent) {
        if (code != REQUEST)
            return false;
        if (view == null || pending == 0)
            return true;
        if (result != Activity.RESULT_OK) {
            finish(1, "");
            return true;
        }
        final Uri uri = intent == null ? null : intent.getData();
        if (uri == null || !"content".equals(uri.getScheme())) {
            finish(2, "");
            return true;
        }
        final byte[] bytes = outgoing;
        io.execute(() -> {
            try {
                final String response;
                if (bytes == null) {
                    try (InputStream in = activity.getContentResolver().openInputStream(uri)) {
                        response = Documents.read(in);
                    }
                } else {
                    try (OutputStream stream = activity.getContentResolver().openOutputStream(uri, "wt")) {
                        if (stream == null)
                            throw new IOException("no output");
                        stream.write(bytes);
                        stream.flush();
                    }
                    response = "";
                }
                activity.runOnUiThread(() -> finish(0, response));
            } catch (Exception e) {
                activity.runOnUiThread(() -> finish(2, ""));
            }
        });
        return true;
    }
    void close() {
        view = null;
        outgoing = null;
        pending = 0;
        io.shutdown();
    }
}
