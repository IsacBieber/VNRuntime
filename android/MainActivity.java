package local.vnruntime.host;

import android.app.Activity;
import android.os.Bundle;
import android.content.Intent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private static final String START = Media.ORIGIN + "index.html";
    private WebView web;
    private Picker picker;
    private final Core engine = new Core();

    // Interface reachable only from the single bundled page, with no URI or native handle bindings.
    public final class Port {
        @JavascriptInterface
        public int activate(int index) {
            if (index < 0 || index >= 32)
                return engine.activate(null);
            try (InputStream in = getAssets().open("story" + index + ".vnb");
                 ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buf = new byte[16384];
                for (int n; (n = in.read(buf)) != -1;) {
                    if (bytes.size() + n > 64 * 1024 * 1024)
                        return engine.activate(null);
                    bytes.write(buf, 0, n);
                }
                return engine.activate(bytes.toByteArray());
            } catch (IOException e) {
                return engine.activate(null);
            }
        }
        @JavascriptInterface
        public void document(int ticket, String encoded) {
            runOnUiThread(() -> {
                if (picker != null)
                    picker.launch(ticket, encoded);
            });
        }
        @JavascriptInterface
        public long rule(int index, int arg) {
            return Rules.calculate(index, arg);
        }
        @JavascriptInterface
        public String media(String path, int offset) {
            return Media.chunk(name -> getAssets().open(name), path, offset);
        }
        @JavascriptInterface
        public int errorPC() {
            return engine.errorPC();
        }
        @JavascriptInterface
        public int step(int op, int arg, int token) {
            return engine.step(op, arg, token);
        }
        @JavascriptInterface
        public String history() {
            return engine.read(true);
        }
        @JavascriptInterface
        public String view() {
            return engine.read(false);
        }
        @JavascriptInterface
        public int saveBytes() {
            return engine.saveBytes();
        }
        @JavascriptInterface
        public String capture() {
            return engine.capture();
        }
        @JavascriptInterface
        public int validate(String data) {
            return engine.validate(data);
        }
        @JavascriptInterface
        public int install(String data) {
            return engine.install(data);
        }
    }
    private void fullscreen() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN |
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }
    @Override
    public void onWindowFocusChanged(boolean yes) {
        super.onWindowFocusChanged(yes);
        if (yes)
            fullscreen();
    }
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        fullscreen();
        web = new WebView(this);
        web.setBackgroundColor(0xff091325);
        picker = new Picker(this, web);
        WebSettings cfg = web.getSettings();
        cfg.setAllowFileAccess(false);
        cfg.setAllowContentAccess(false);
        cfg.setBlockNetworkLoads(true);
        cfg.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        cfg.setJavaScriptEnabled(true);
        cfg.setDomStorageEnabled(true);
        cfg.setSupportMultipleWindows(false);
        cfg.setMediaPlaybackRequiresUserGesture(true);
        web.addJavascriptInterface(new Port(), "VNHost");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return true;
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                String member = Media.member(req.getUrl().toString());
                if (!req.isForMainFrame() && "GET".equals(req.getMethod()) && member != null) {
                    try {
                        return new WebResourceResponse(Media.mime(member), null, getAssets().open(member));
                    } catch (IOException ignored) {
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Unavailable", null,
                                               new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(web);
        // A stable storage origin, with read-only media requests intercepted above.
        // No external network, no file:// and no path supplied by a project script.
        try (InputStream in = getAssets().open("index.html");
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] block = new byte[32768];
            for (int n; (n = in.read(block)) != -1;)
                bytes.write(block, 0, n);
            web.loadDataWithBaseURL(START, new String(bytes.toByteArray(), StandardCharsets.UTF_8),
                                    "text/html", "UTF-8", null);
        } catch (IOException e) {
            throw new IllegalStateException("Missing player", e);
        }
    }
    @Override
    protected void onActivityResult(int code, int result, Intent intent) {
        if (picker == null || !picker.result(code, result, intent))
            super.onActivityResult(code, result, intent);
    }
    @Override
    protected void onPause() {
        if (web != null) {
            web.evaluateJavascript("window.vnPause&&window.vnPause(true)", null);
            web.onPause();
        }
        super.onPause();
    }
    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.vnPause&&window.vnPause(false)", null);
        }
    }
    @Override
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("Boolean(window.vnBack&&window.vnBack())", v -> {
            if (!"true".equals(v))
                finish();
        });
    }
    @Override
    protected void onDestroy() {
        if (picker != null) {
            picker.close();
            picker = null;
        }
        if (web != null) {
            web.removeJavascriptInterface("VNHost");
            web.stopLoading();
            web.destroy();
            web = null;
        }
        engine.close();
        super.onDestroy();
    }
}
