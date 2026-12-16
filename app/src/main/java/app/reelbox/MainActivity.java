package app.reelbox;

import android.app.Activity;
import android.app.WallpaperManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final int PICK = 41;
    WebView web;
    ValueCallback<Uri[]> fileCb;
    final Map<String, Uri> incoming = new HashMap<>();
    int incomingN = 0;
    String pendingOpen;
    boolean pageReady;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        web.setBackgroundColor(0xFF0B0D12);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p == null || p.equals("/") || p.isEmpty()) p = "/index.html";
                if (p.startsWith("/incoming/")) {
                    String[] parts = p.split("/");
                    Uri src = parts.length > 2 ? incoming.get(parts[2]) : null;
                    try {
                        InputStream in = src == null ? null : getContentResolver().openInputStream(src);
                        if (in != null) return new WebResourceResponse("application/octet-stream", null, 200, "OK", new HashMap<>(), in);
                    } catch (Exception ignored) { }
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), null);
                }
                try {
                    InputStream in = getAssets().open("www" + p);
                    Map<String, String> h = new HashMap<>();
                    h.put("Access-Control-Allow-Origin", "*");
                    return new WebResourceResponse(mime(p), "utf-8", 200, "OK", h, in);
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), null);
                }
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageReady = true;
                deliverPending();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                        params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(i, PICK);
                } catch (ActivityNotFoundException e) {
                    fileCb = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "Android");
        setContentView(web);
        if (b != null) web.restoreState(b);
        else web.loadUrl("https://" + HOST + "/index.html");
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        handleIntent(i);
    }

    @SuppressWarnings("deprecation")
    void handleIntent(Intent i) {
        if (i == null || i.getAction() == null) return;
        ArrayList<Uri> uris = new ArrayList<>();
        String a = i.getAction();
        if (Intent.ACTION_VIEW.equals(a) && i.getData() != null) uris.add(i.getData());
        if (Intent.ACTION_SEND.equals(a)) {
            Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        }
        if (Intent.ACTION_SEND_MULTIPLE.equals(a)) {
            ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        }
        if (uris.isEmpty() && i.getClipData() != null)
            for (int k = 0; k < i.getClipData().getItemCount(); k++) {
                Uri u = i.getClipData().getItemAt(k).getUri();
                if (u != null) uris.add(u);
            }
        if (uris.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray();
            for (Uri u : uris) {
                String id = String.valueOf(++incomingN);
                incoming.put(id, u);
                String name = displayName(u);
                arr.put(new JSONObject().put("url", "/incoming/" + id + "/" + Uri.encode(name)).put("name", name));
            }
            pendingOpen = arr.toString();
        } catch (Exception e) { return; }
        i.setAction(Intent.ACTION_MAIN);
        deliverPending();
    }

    void deliverPending() {
        if (!pageReady || pendingOpen == null) return;
        String js = "(function(l){if(window.reelOpenUrls)reelOpenUrls(l);else window.__reelPending=l})(" + pendingOpen + ")";
        pendingOpen = null;
        web.evaluateJavascript(js, null);
    }

    String displayName(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) { }
        String l = u.getLastPathSegment();
        return l == null ? "model.zip" : l.substring(l.lastIndexOf('/') + 1);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    static String mime(String p) {
        String l = p.toLowerCase();
        if (l.endsWith(".html")) return "text/html";
        if (l.endsWith(".js") || l.endsWith(".mjs")) return "text/javascript";
        if (l.endsWith(".json")) return "application/json";
        if (l.endsWith(".css")) return "text/css";
        if (l.endsWith(".png")) return "image/png";
        if (l.endsWith(".svg")) return "image/svg+xml";
        return "text/plain";
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != PICK || fileCb == null) return;
        Uri[] out = null;
        if (res == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                out = new Uri[n];
                for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                out = new Uri[]{data.getData()};
            }
        }
        fileCb.onReceiveValue(out);
        fileCb = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.reelBack?String(window.reelBack()):'false'", v -> {
            if (v == null || !v.contains("true")) {
                if (web.canGoBack()) web.goBack();
                else MainActivity.super.onBackPressed();
            }
        });
    }

    @SuppressWarnings("deprecation")
    void setCinema(boolean on) {
        View d = getWindow().getDecorView();
        if (on) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    Uri saveToGallery(String name, String mime, byte[] data) throws IOException {
        ContentResolver cr = getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        Uri coll;
        if (mime.startsWith("video/")) {
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Reelbox");
            coll = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        } else if (mime.startsWith("image/")) {
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Reelbox");
            coll = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        } else {
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Reelbox");
            coll = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        }
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = cr.insert(coll, v);
        if (uri == null) throw new IOException("gallery refused the file");
        try (OutputStream os = cr.openOutputStream(uri)) {
            if (os == null) throw new IOException("can't open output");
            os.write(data);
        }
        v.clear();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        cr.update(uri, v, null, null);
        return uri;
    }

    void installWallpaper(String name, byte[] data) throws IOException {
        String ext = name.toLowerCase().endsWith(".webm") ? "webm" : "mp4";
        File tmp = new File(getFilesDir(), "wallpaper.tmp");
        try (FileOutputStream fo = new FileOutputStream(tmp)) { fo.write(data); }
        File dst = new File(getFilesDir(), "wallpaper_" + System.currentTimeMillis() + "." + ext);
        if (!tmp.renameTo(dst)) throw new IOException("couldn't store video");
        String old = getSharedPreferences(VideoWallpaperService.PREFS, MODE_PRIVATE).getString("video", null);
        getSharedPreferences(VideoWallpaperService.PREFS, MODE_PRIVATE).edit().putString("video", dst.getAbsolutePath()).commit();
        if (old != null && !old.equals(dst.getAbsolutePath())) {
            final File of = new File(old);
            web.postDelayed(of::delete, 8000);
        }
        runOnUiThread(() -> {
            Intent i = new Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER);
            i.putExtra(WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT,
                    new ComponentName(this, VideoWallpaperService.class));
            try {
                startActivity(i);
            } catch (Exception e) {
                try {
                    startActivity(new Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER));
                    Toast.makeText(this, "Pick “Reelbox loop” from the list", Toast.LENGTH_LONG).show();
                } catch (Exception e2) {
                    Toast.makeText(this, "This phone has no live wallpaper picker", Toast.LENGTH_LONG).show();
                }
            }
        });
    }

    class Bridge {
        ByteArrayOutputStream buf;
        String name = "file", mime = "application/octet-stream";

        @JavascriptInterface
        public void begin(String n, String m) {
            buf = new ByteArrayOutputStream(1 << 20);
            name = n == null ? "file" : n.replaceAll("[\\\\/:*?\"<>|]", "_");
            mime = (m == null || m.isEmpty()) ? "application/octet-stream" : m;
        }

        @JavascriptInterface
        public void chunk(String b64) {
            byte[] d = Base64.decode(b64, Base64.DEFAULT);
            buf.write(d, 0, d.length);
        }

        @JavascriptInterface
        public String end(String action) {
            if (buf == null) return "nothing to save";
            byte[] data = buf.toByteArray();
            buf = null;
            try {
                if ("wallpaper".equals(action)) installWallpaper(name, data);
                else saveToGallery(name, mime, data);
                return "ok";
            } catch (Exception e) {
                return e.getMessage() == null ? "error" : e.getMessage();
            }
        }

        @JavascriptInterface
        public void cinema(boolean on) {
            runOnUiThread(() -> setCinema(on));
        }
    }
}
