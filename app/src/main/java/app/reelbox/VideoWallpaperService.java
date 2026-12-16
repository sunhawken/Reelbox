package app.reelbox;

import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.service.wallpaper.WallpaperService;
import android.view.SurfaceHolder;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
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
                message("No loop yet", "Open Reelbox, record a wallpaper loop and tap “Set as live wallpaper”.");
                return;
            }
            if (drewMessage) return; // surface already used for text; it resets on the next surface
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
                        message("Couldn’t play this loop", e.getErrorCodeName() + " — try recording it again in Reelbox.");
                    });
                }
            });
            player.setVideoSurface(getSurfaceHolder().getSurface());
            player.setMediaItem(MediaItem.fromUri(Uri.fromFile(f)));
            player.setPlayWhenReady(isVisible());
            player.prepare();
        }

        void message(String title, String body) {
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
