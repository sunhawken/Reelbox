package app.reelbox;

import android.app.Activity;
import android.app.WallpaperManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import java.io.FileInputStream;
import android.net.Uri;
import android.provider.OpenableColumns;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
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
    final Map<String, File> localFiles = new HashMap<>();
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
        s.setTextZoom(Math.min(s.getTextZoom(), 115));
        s.setAllowFileAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);   // local PC link (ws:// on your own network)
        // debug builds only (CI "debug" run): lets chrome://inspect reach the page over USB. Release builds stay closed.
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        s.setAllowContentAccess(true);
        web.setBackgroundColor(0xFF0B0D12);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p == null || p.equals("/") || p.isEmpty()) p = "/index.html";
                if (p.startsWith("/encoded/")) {
                    File f = new File(getFilesDir(), "rec_latest.mp4");
                    try {
                        if (f.exists()) return new WebResourceResponse("video/mp4", null, 200, "OK", new HashMap<>(), new FileInputStream(f));
                    } catch (Exception ignored) { }
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), null);
                }
                if (p.startsWith("/local/")) {
                    String[] parts = p.split("/");
                    File lf = parts.length > 2 ? localFiles.get(parts[2]) : null;
                    try {
                        if (lf != null && lf.canRead()) return new WebResourceResponse("application/octet-stream", null, 200, "OK", new HashMap<>(), new FileInputStream(lf));
                    } catch (Exception ignored) { }
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), null);
                }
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
            public void onPermissionRequest(final PermissionRequest r) {
                runOnUiThread(() -> {
                    boolean cam = false;
                    for (String res : r.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) cam = true;
                    if (!cam) { r.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    else { if (camReq != null) camReq.deny(); camReq = r; requestPermissions(new String[]{Manifest.permission.CAMERA}, 9); }
                });
            }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                String[] acc = params.getAcceptTypes();
                boolean zipOnly = acc != null && acc.length > 0;
                if (acc != null) for (String a : acc) for (String part : a.split(",")) {
                    String x = part.trim().toLowerCase();
                    if (!x.isEmpty() && !x.equals(".zip") && !x.contains("zip")) zipOnly = false;
                }
                if (zipOnly) i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/zip", "application/x-zip-compressed", "application/x-zip", "multipart/x-zip"});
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
    protected void onPause() {
        if (web != null) web.evaluateJavascript("window.reelSaveSession&&window.reelSaveSession();window.reelAppForeground&&window.reelAppForeground(false)", null);
        super.onPause();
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
        if (l.endsWith(".wasm")) return "application/wasm";
        if (l.endsWith(".tflite") || l.endsWith(".data") || l.endsWith(".binarypb")) return "application/octet-stream";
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
        File tmp = new File(getFilesDir(), "wallpaper.tmp");
        try (FileOutputStream fo = new FileOutputStream(tmp)) { fo.write(data); }
        installWallpaperFile(tmp, name.toLowerCase().endsWith(".webm") ? "webm" : "mp4");
    }

    void installWallpaperFile(File tmp, String ext) throws IOException {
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

    boolean hasFilesAccess() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    static void scan(File dir, int depth, ArrayList<File> out) {
        File[] l = dir == null ? null : dir.listFiles();
        if (l == null) return;
        for (File f : l) {
            if (f.getName().startsWith(".")) continue;
            if (f.isDirectory()) { if (depth < 2) scan(f, depth + 1, out); }
            else if (f.getName().toLowerCase().matches(".*\\.(zip|blend|fbx|glb|gltf)$") || f.getName().toLowerCase().matches(".*(pose|reelbox).*\\.(json|txt)$")) out.add(f);
        }
    }

    PermissionRequest camReq;

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == 9) {
            if (camReq != null) {
                if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) camReq.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                else camReq.deny();
                camReq = null;
            }
            return;
        }
        web.evaluateJavascript("window.reelDownloadsChanged&&reelDownloadsChanged()", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("window.reelAppForeground&&window.reelAppForeground(true);window.reelDownloadsChanged&&reelDownloadsChanged()", null);
    }

    static void copy(File a, File b) throws IOException {
        try (FileInputStream in = new FileInputStream(a); FileOutputStream out = new FileOutputStream(b)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    static boolean isDark(File f) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(f.getAbsolutePath());
            Bitmap b = r.getFrameAtTime(0);
            if (b == null) return true;
            long sum = 0;
            int n = 0;
            for (int y = 0; y < b.getHeight(); y += Math.max(1, b.getHeight() / 40))
                for (int x = 0; x < b.getWidth(); x += Math.max(1, b.getWidth() / 40)) {
                    int c = b.getPixel(x, y);
                    sum += ((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255);
                    n++;
                }
            return n == 0 || sum / (3L * n) < 6;
        } catch (Exception e) {
            return false;
        } finally {
            try { r.release(); } catch (Exception ignored) { }
        }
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

        FrameEncoder enc;
        int encFails;

        @JavascriptInterface
        public String encBegin(int w, int h, int fps) {
            try {
                if (enc != null) enc.release();
                int[] sz = FrameEncoder.pickSize(Math.max(w, 2), Math.max(h, 2), fps);
                if (sz == null) return "{\"err\":\"this phone has no usable H.264 encoder\"}";
                File out = new File(getFilesDir(), "rec_work.mp4");
                if (out.exists()) out.delete();
                enc = new FrameEncoder(sz[0], sz[1], fps, out);
                enc.start();
                return new JSONObject().put("w", sz[0]).put("h", sz[1]).toString();
            } catch (Exception e) {
                enc = null;
                return "{\"err\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            }
        }

        @JavascriptInterface
        public String encFrame(String b64) {
            if (enc == null) return "recorder not started";
            try {
                byte[] d = Base64.decode(b64, Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(d, 0, d.length);
                if (bmp == null) return "couldn't read frame";
                enc.addFrame(bmp);
                return "ok";
            } catch (Exception e) {
                return "encoder error: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String encEnd(boolean cancel) {
            FrameEncoder e = enc;
            enc = null;
            if (e == null) return "{\"err\":\"recorder not started\"}";
            try {
                if (cancel) { e.release(); e.out.delete(); return "{\"cancelled\":true}"; }
                e.finish();
                if (!e.out.exists() || e.out.length() < 1000) return "{\"err\":\"the encoder produced an empty file\"}";
                File latest = new File(getFilesDir(), "rec_latest.mp4");
                if (latest.exists()) latest.delete();
                if (!e.out.renameTo(latest)) return "{\"err\":\"couldn't store the video\"}";
                return new JSONObject().put("w", e.w).put("h", e.h).put("frames", e.frames)
                        .put("bytes", latest.length()).put("dark", isDark(latest)).toString();
            } catch (Exception x) {
                return "{\"err\":" + JSONObject.quote(String.valueOf(x.getMessage())) + "}";
            }
        }

        @JavascriptInterface
        public String encWallpaper() {
            try {
                File latest = new File(getFilesDir(), "rec_latest.mp4");
                if (!latest.exists()) return "record a loop first";
                File tmp = new File(getFilesDir(), "wallpaper.tmp");
                copy(latest, tmp);
                installWallpaperFile(tmp, "mp4");
                return "ok";
            } catch (Exception e) { return String.valueOf(e.getMessage()); }
        }

        @JavascriptInterface
        public String encSave(String name) {
            try {
                File latest = new File(getFilesDir(), "rec_latest.mp4");
                if (!latest.exists()) return "record a loop first";
                byte[] data = new byte[(int) latest.length()];
                try (FileInputStream in = new FileInputStream(latest)) {
                    int off = 0, n;
                    while (off < data.length && (n = in.read(data, off, data.length - off)) > 0) off += n;
                }
                saveToGallery(name, "video/mp4", data);
                return "ok";
            } catch (Exception e) { return String.valueOf(e.getMessage()); }
        }

        /** Listen ~2.5 s for Reelbox PCs announcing themselves on the local network (Wi-Fi, USB or Bluetooth tethering). */
        @JavascriptInterface
        public String discover() {
            JSONArray out = new JSONArray();
            java.util.HashSet<String> seen = new java.util.HashSet<>();
            android.net.wifi.WifiManager.MulticastLock lock = null;
            java.net.DatagramSocket sock = null;
            try {
                android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                if (wm != null) { lock = wm.createMulticastLock("reelbox-link"); lock.setReferenceCounted(false); lock.acquire(); }
                sock = new java.net.DatagramSocket(null);
                sock.setReuseAddress(true); sock.setBroadcast(true);
                sock.bind(new java.net.InetSocketAddress(47801));
                sock.setSoTimeout(400);
                long end = System.currentTimeMillis() + 2600;
                byte[] buf = new byte[1024];
                while (System.currentTimeMillis() < end) {
                    java.net.DatagramPacket pk = new java.net.DatagramPacket(buf, buf.length);
                    try { sock.receive(pk); } catch (java.net.SocketTimeoutException t) { continue; }
                    String txt = new String(pk.getData(), 0, pk.getLength(), "UTF-8");
                    try {
                        JSONObject o = new JSONObject(txt);
                        if (!"reelbox".equals(o.optString("app"))) continue;
                        String ip = pk.getAddress().getHostAddress();
                        if (!seen.add(ip + ":" + o.optInt("port"))) continue;
                        o.put("ip", ip); out.put(o);
                    } catch (Exception ignored) { }
                }
            } catch (Exception e) {
                return "{\"err\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            } finally {
                if (sock != null) sock.close();
                if (lock != null) try { lock.release(); } catch (Exception ignored) { }
            }
            return out.toString();
        }

        @JavascriptInterface
        public boolean downloadsAccess() { return hasFilesAccess(); }

        @JavascriptInterface
        public void requestDownloadsAccess() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= 30) {
                        Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName()));
                        try { startActivity(i); } catch (Exception e) { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
                    } else {
                        requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, 7);
                    }
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Couldn't open the permission screen", Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public String listDownloads() {
            JSONArray arr = new JSONArray();
            if (!hasFilesAccess()) return arr.toString();
            ArrayList<File> found = new ArrayList<>();
            scan(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), 0, found);
            found.sort((a, b) -> Long.compare(b.lastModified(), a.lastModified()));
            synchronized (localFiles) {
                localFiles.clear();
                int n = 0;
                for (File f : found) {
                    if (n >= 150) break;
                    String id = "d" + (n++);
                    localFiles.put(id, f);
                    try {
                        String dir = f.getParentFile() == null ? "" : f.getParentFile().getName();
                        arr.put(new JSONObject().put("id", id).put("name", f.getName()).put("folder", dir)
                                .put("size", f.length()).put("mtime", f.lastModified())
                                .put("url", "/local/" + id + "/" + Uri.encode(f.getName())));
                    } catch (Exception ignored) { }
                }
            }
            return arr.toString();
        }

        @JavascriptInterface
        public String wallpaperStatus() {
            return getSharedPreferences(VideoWallpaperService.PREFS, MODE_PRIVATE).getString("wpStatus", "not started yet");
        }

        @JavascriptInterface
        public void cinema(boolean on) {
            runOnUiThread(() -> setCinema(on));
        }
    }
}

