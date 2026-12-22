package app.reelbox;

import android.content.SharedPreferences;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Build;
import android.os.PowerManager;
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
        boolean visible, screenOn, destroyed, receiverRegistered;
        long resumeMs;
        PowerManager power;
        final Runnable hiddenRelease = () -> {
            if (policy() != WallpaperPowerPolicy.Action.PLAY && player != null) {
                release();
                status("sleeping — decoder released");
            }
        };
        final BroadcastReceiver screenReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (Intent.ACTION_SCREEN_OFF.equals(intent.getAction())) screenOn = false;
                else if (Intent.ACTION_SCREEN_ON.equals(intent.getAction())) screenOn = true;
                reconcile();
            }
        };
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
            power = (PowerManager) getSystemService(POWER_SERVICE);
            screenOn = power == null || power.isInteractive();
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_OFF);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= 33)
                registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(screenReceiver, filter);
            receiverRegistered = true;
        }

        @Override
        public void onSurfaceCreated(SurfaceHolder h) {
            super.onSurfaceCreated(h);
            hasSurface = true;
            visible = isVisible();
            drewMessage = false;
            reconcile();
        }

        @Override public void onSurfaceChanged(SurfaceHolder h, int format, int width, int height) {
            super.onSurfaceChanged(h, format, width, height);
            reconcile();
        }

        WallpaperPowerPolicy.Action policy() {
            if (destroyed || !hasSurface) return WallpaperPowerPolicy.Action.RELEASE;
            android.view.Surface surface = getSurfaceHolder().getSurface();
            return WallpaperPowerPolicy.action(surface != null && surface.isValid(),
                    visible, screenOn && (power == null || power.isInteractive()), destroyed);
        }

        void reconcile() {
            main.removeCallbacks(hiddenRelease);
            WallpaperPowerPolicy.Action action = policy();
            if (action == WallpaperPowerPolicy.Action.RELEASE) {
                if (player != null) {
                    release();
                    status("sleeping — decoder released");
                }
                return;
            }
            if (action == WallpaperPowerPolicy.Action.PAUSE_THEN_RELEASE) {
                if (player != null) {
                    player.pause();
                    main.postDelayed(hiddenRelease, WallpaperPowerPolicy.HIDDEN_RELEASE_MS);
                    status("paused — wallpaper hidden");
                }
                return;
            }
            String path = sp.getString("video", null);
            if (!java.util.Objects.equals(path, curPath)) {
                release();
                resumeMs = 0;
                curPath = path;
            }
            if (player == null) start();
            else if (!player.getPlayWhenReady()) { player.play(); status("playing — resumed"); }
        }

        void start() {
            if (policy() != WallpaperPowerPolicy.Action.PLAY || player != null) return;
            String path = sp.getString("video", null);
            if (drewMessage) { status("waiting for the wallpaper to be re-applied"); return; }
            File f = path == null ? null : new File(path);
            if (f == null || !f.exists() || f.length() == 0) {
                status("no video file found");
                message("No loop yet", "Open Reelbox, record a wallpaper loop and tap “Set as live wallpaper”.", null);
                return;
            }
            curPath = path;
            status("loading " + f.getName() + " (" + (f.length() / 1024) + " KB)");
            player = new ExoPlayer.Builder(VideoWallpaperService.this)
                    .setLooper(Looper.getMainLooper()).build();
            player.setVideoScalingMode(C.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING);
            // Wallpaper is silent: avoid starting audio or subtitle renderers.
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build());
            player.setVolume(0f);
            player.setRepeatMode(Player.REPEAT_MODE_ALL);
            final ExoPlayer active = player;
            player.addListener(new Player.Listener() {
                @Override
                public void onPlayerError(PlaybackException e) {
                    main.post(() -> {
                        if (destroyed || player != active) return;
                        release();
                        if (policy() != WallpaperPowerPolicy.Action.PLAY) return;
                        status("error " + e.getErrorCodeName() + ": " + e.getMessage());
                        message("Couldn’t play this loop", e.getErrorCodeName() + " — showing a still frame instead.", stillFrame(curPath));
                    });
                }

                @Override
                public void onRenderedFirstFrame() {
                    if (player != active || policy() != WallpaperPowerPolicy.Action.PLAY) return;
                    VideoSize v = active.getVideoSize();
                    status("playing" + (v == null ? "" : " " + v.width + "×" + v.height));
                }
            });
            player.setVideoSurface(getSurfaceHolder().getSurface());
            player.setMediaItem(MediaItem.fromUri(Uri.fromFile(f)));
            if (resumeMs > 0) player.seekTo(resumeMs);
            player.setPlayWhenReady(true);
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
                ExoPlayer old = player;
                player = null; // invalidate pending callbacks before release
                try { resumeMs = Math.max(0, old.getCurrentPosition()); } catch (Exception ignored) { }
                try { old.pause(); } catch (Exception ignored) { }
                try { old.clearVideoSurface(); } catch (Exception ignored) { }
                try { old.release(); } catch (Exception ignored) { }
            }
        }

        @Override
        public void onVisibilityChanged(boolean visible) {
            super.onVisibilityChanged(visible);
            this.visible = visible;
            reconcile();
        }

        @Override
        public void onSurfaceDestroyed(SurfaceHolder h) {
            hasSurface = false;
            main.removeCallbacks(hiddenRelease);
            release();
            super.onSurfaceDestroyed(h);
        }

        @Override
        public void onDestroy() {
            destroyed = true;
            main.removeCallbacksAndMessages(null);
            if (receiverRegistered) {
                unregisterReceiver(screenReceiver);
                receiverRegistered = false;
            }
            if (sp != null) sp.unregisterOnSharedPreferenceChangeListener(this);
            release();
            super.onDestroy();
        }

        @Override
        public void onSharedPreferenceChanged(SharedPreferences p, String key) {
            if ("video".equals(key)) main.post(() -> {
                if (destroyed) return;
                release();
                resumeMs = 0;
                curPath = null;
                reconcile();
            });
        }
    }
}

