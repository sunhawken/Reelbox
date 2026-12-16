package app.reelbox;

import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.service.wallpaper.WallpaperService;
import android.view.SurfaceHolder;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.exoplayer.ExoPlayer;

import java.io.File;

public class VideoWallpaperService extends WallpaperService {
    static final String PREFS = "reelbox";

    @Override
    public Engine onCreateEngine() { return new VideoEngine(); }

    class VideoEngine extends Engine implements SharedPreferences.OnSharedPreferenceChangeListener {
        final Handler main = new Handler(Looper.getMainLooper());
        ExoPlayer player;
        SharedPreferences sp;
        boolean hasSurface;
        boolean drewMessage;
        String curPath;

        void status(String m) {
            try {
                sp.edit().putString("wpStatus", m + (isPreview() ? " (preview)" : "") + " · "
                        + android.text.format.DateFormat.format("HH:mm:ss", System.currentTimeMillis())).apply();
            } catch (Exception ignored) { }
        }

        @Override
        public void onCreate(SurfaceHolder h) {
            super.onCreate(h);
            setTouchEventsEnabled(false);
            sp = getSharedPreferences(PREFS, MODE_PRIVATE);
            sp.registerOnSharedPreferenceChangeListener(this);
        }

        @Override
        public void onSurfaceCreated(SurfaceHolder h) {
            super.onSurfaceCreated(h);
            hasSurface = true;
            drewMessage = false;
            start();
        }

        void start() {
            release();
            if (!hasSurface) return;
            String path = sp.getString("video", null);
            File f = path == null ? null : new File(path);
            if (f == null || !f.exists() || f.length() == 0) {
                status("no video file found");
                message("No loop yet", "Open Reelbox, record a wallpaper loop and tap “Set as live wallpaper”.", null);
                return;
            }
            if (drewMessage) { status("waiting for the wallpaper to be re-applied"); return; }
            curPath = path;
            status("loading " + f.getName() + " (" + (f.length() / 1024) + " KB)");
            player = new ExoPlayer.Builder(VideoWallpaperService.this)
                    .setLooper(Looper.getMainLooper()).build();
            player.setVideoScalingMode(C.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING);
            player.setVolume(0f);
            player.setRepeatMode(Player.REPEAT_MODE_ALL);
            player.addListener(new Player.Listener() {
                @Override
                public void onPlayerError(PlaybackException e) {
                    main.post(() -> {
                        release();
                        status("error " + e.getErrorCodeName() + ": " + e.getMessage());
                        message("Couldn’t play this loop", e.getErrorCodeName() + " — showing a still frame instead.", stillFrame(curPath));
                    });
                }

                @Override
                public void onRenderedFirstFrame() {
                    VideoSize v = player == null ? null : player.getVideoSize();
                    status("playing" + (v == null ? "" : " " + v.width + "×" + v.height));
                }
            });
            player.setVideoSurface(getSurfaceHolder().getSurface());
            player.setMediaItem(MediaItem.fromUri(Uri.fromFile(f)));
            player.setPlayWhenReady(isVisible());
            player.prepare();
        }

        Bitmap stillFrame(String path) {
            if (path == null) return null;
            MediaMetadataRetriever r = new MediaMetadataRetriever();
            try { r.setDataSource(path); return r.getFrameAtTime(0); }
            catch (Exception e) { return null; }
            finally { try { r.release(); } catch (Exception ignored) { } }
        }

        void message(String title, String body, Bitmap still) {
            if (!hasSurface) return;
            SurfaceHolder h = getSurfaceHolder();
            Canvas c = null;
            try {
                c = h.lockCanvas();
                if (c == null) return;
                drewMessage = true;
                c.drawColor(0xFF0B0D12);
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                float w = c.getWidth(), y = c.getHeight() * 0.45f, s = w / 22f;
                if (still != null) {
                    float k = Math.max(w / still.getWidth(), (float) c.getHeight() / still.getHeight());
                    int dw = Math.round(still.getWidth() * k), dh = Math.round(still.getHeight() * k);
                    int l = Math.round((w - dw) / 2), t = (c.getHeight() - dh) / 2;
                    c.drawBitmap(still, null, new Rect(l, t, l + dw, t + dh), new Paint(Paint.FILTER_BITMAP_FLAG));
                    y = c.getHeight() * 0.9f;
                    p.setShadowLayer(s * 0.3f, 0, 0, 0xFF000000);
                }
                p.setTextAlign(Paint.Align.CENTER);
                p.setColor(0xFFFF6B57);
                p.setTextSize(s * 1.3f);
                c.drawText(title, w / 2, y, p);
                p.setColor(Color.WHITE);
                p.setTextSize(s * 0.75f);
                y += s * 1.6f;
                StringBuilder line = new StringBuilder();
                for (String word : body.split(" ")) {
                    if (p.measureText(line + " " + word) > w * 0.8f && line.length() > 0) {
                        c.drawText(line.toString(), w / 2, y, p);
                        y += s * 1.1f;
                        line.setLength(0);
                    }
                    if (line.length() > 0) line.append(' ');
                    line.append(word);
                }
                if (line.length() > 0) c.drawText(line.toString(), w / 2, y, p);
            } catch (Exception ignored) {
            } finally {
                if (c != null) try { h.unlockCanvasAndPost(c); } catch (Exception ignored) { }
            }
        }

        void release() {
            if (player != null) {
                try { player.clearVideoSurface(); player.release(); } catch (Exception ignored) { }
                player = null;
            }
        }

        @Override
        public void onVisibilityChanged(boolean visible) {
            if (player != null) player.setPlayWhenReady(visible);
        }

        @Override
        public void onSurfaceDestroyed(SurfaceHolder h) {
            hasSurface = false;
            release();
            super.onSurfaceDestroyed(h);
        }

        @Override
        public void onDestroy() {
            if (sp != null) sp.unregisterOnSharedPreferenceChangeListener(this);
            release();
            super.onDestroy();
        }

        @Override
        public void onSharedPreferenceChanged(SharedPreferences p, String key) {
            if ("video".equals(key)) main.post(this::start);
        }
    }
}
