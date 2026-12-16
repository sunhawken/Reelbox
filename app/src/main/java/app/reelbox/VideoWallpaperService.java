package app.reelbox;

import android.content.SharedPreferences;
import android.media.MediaPlayer;
import android.service.wallpaper.WallpaperService;
import android.view.SurfaceHolder;

import java.io.File;

public class VideoWallpaperService extends WallpaperService {
    static final String PREFS = "reelbox";

    @Override
    public Engine onCreateEngine() { return new VideoEngine(); }

    class VideoEngine extends Engine implements SharedPreferences.OnSharedPreferenceChangeListener {
        MediaPlayer mp;
        SharedPreferences sp;
        boolean hasSurface;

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
            start(h);
        }

        void start(SurfaceHolder h) {
            release();
            if (!hasSurface) return;
            String path = sp.getString("video", null);
            if (path == null || !new File(path).exists()) return;
            try {
                mp = new MediaPlayer();
                mp.setSurface(h.getSurface());
                mp.setDataSource(path);
                mp.setLooping(true);
                mp.setVolume(0f, 0f);
                mp.setOnPreparedListener(p -> {
                    p.setVideoScalingMode(MediaPlayer.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING);
                    if (isVisible()) p.start();
                });
                mp.setOnErrorListener((p, w, x) -> { release(); return true; });
                mp.prepareAsync();
            } catch (Exception e) {
                release();
            }
        }

        void release() {
            if (mp != null) {
                try { mp.release(); } catch (Exception ignored) { }
                mp = null;
            }
        }

        @Override
        public void onVisibilityChanged(boolean visible) {
            if (mp == null) return;
            try {
                if (visible) mp.start(); else mp.pause();
            } catch (IllegalStateException ignored) { }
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
            if ("video".equals(key)) start(getSurfaceHolder());
        }
    }
}
