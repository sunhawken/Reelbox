package app.reelbox;

import android.graphics.Bitmap;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.MediaMuxer;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;

/** Encodes RGB frames into a plain (non-fragmented) H.264 MP4 that every phone decoder can play. */
class FrameEncoder {
    static final String AVC = MediaFormat.MIMETYPE_VIDEO_AVC;
    final int w, h, fps;
    final File out;
    MediaCodec codec;
    MediaMuxer muxer;
    int track = -1;
    boolean muxing;
    long frames;
    final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    int[] px;

    FrameEncoder(int w, int h, int fps, File out) {
        this.w = w; this.h = h; this.fps = fps; this.out = out;
    }

    static MediaCodecInfo encoderInfo() {
        MediaCodecInfo soft = null;
        for (MediaCodecInfo ci : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
            if (!ci.isEncoder()) continue;
            for (String t : ci.getSupportedTypes()) {
                if (!t.equalsIgnoreCase(AVC)) continue;
                if (ci.isHardwareAccelerated()) return ci;
                if (soft == null) soft = ci;
            }
        }
        return soft;
    }

    /** Largest size <= requested (same shape) that both the encoder and a decoder support. */
    static int[] pickSize(int w, int h, int fps) {
        MediaCodecInfo ci = encoderInfo();
        if (ci == null) return null;
        MediaCodecInfo.VideoCapabilities vc = ci.getCapabilitiesForType(AVC).getVideoCapabilities();
        MediaCodecList all = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
        double k = 1;
        for (int i = 0; i < 40; i++) {
            int tw = ((int) (w * k)) & ~15, th = ((int) (h * k)) & ~15;
            if (tw < 160 || th < 160) break;
            boolean ok;
            try { ok = vc.areSizeAndRateSupported(tw, th, fps); } catch (Exception e) { ok = false; }
            if (ok && all.findDecoderForFormat(MediaFormat.createVideoFormat(AVC, tw, th)) != null)
                return new int[]{tw, th};
            k *= 0.92;
        }
        return null;
    }

    void start() throws IOException {
        MediaCodecInfo ci = encoderInfo();
        if (ci == null) throw new IOException("no H.264 encoder on this phone");
        MediaFormat f = MediaFormat.createVideoFormat(AVC, w, h);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
        int br = (int) Math.min(20_000_000L, (long) w * h * fps / 8);
        try {
            br = ci.getCapabilitiesForType(AVC).getVideoCapabilities().getBitrateRange().clamp(br);
        } catch (Exception ignored) { }
        f.setInteger(MediaFormat.KEY_BIT_RATE, br);
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
        codec = MediaCodec.createByCodecName(ci.getName());
        codec.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        codec.start();
        muxer = new MediaMuxer(out.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        px = new int[w * h];
    }

    void addFrame(Bitmap bmp) {
        if (bmp.getWidth() != w || bmp.getHeight() != h) {
            Bitmap s = Bitmap.createScaledBitmap(bmp, w, h, true);
            if (s != bmp) bmp.recycle();
            bmp = s;
        }
        bmp.getPixels(px, 0, w, 0, 0, w, h);
        bmp.recycle();
        int idx;
        int guard = 0;
        while ((idx = codec.dequeueInputBuffer(10_000)) < 0) {
            drain(false);
            if (++guard > 500) throw new IllegalStateException("encoder stalled");
        }
        Image img = codec.getInputImage(idx);
        if (img == null) throw new IllegalStateException("encoder gave no input image");
        fill(img);
        codec.queueInputBuffer(idx, 0, w * h * 3 / 2, frames * 1_000_000L / fps, 0);
        frames++;
        drain(false);
    }

    void fill(Image img) {
        Image.Plane[] pl = img.getPlanes();
        ByteBuffer yb = pl[0].getBuffer(), ub = pl[1].getBuffer(), vb = pl[2].getBuffer();
        int yRow = pl[0].getRowStride(), yPix = pl[0].getPixelStride();
        int uRow = pl[1].getRowStride(), uPix = pl[1].getPixelStride();
        int vRow = pl[2].getRowStride(), vPix = pl[2].getPixelStride();
        byte[] row = new byte[w];
        for (int y = 0; y < h; y++) {
            int o = y * w;
            for (int x = 0; x < w; x++) {
                int c = px[o + x], r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
                row[x] = (byte) (((66 * r + 129 * g + 25 * b + 128) >> 8) + 16);
            }
            if (yPix == 1) { yb.position(y * yRow); yb.put(row, 0, w); }
            else for (int x = 0; x < w; x++) yb.put(y * yRow + x * yPix, row[x]);
        }
        for (int y = 0; y < h / 2; y++) {
            for (int x = 0; x < w / 2; x++) {
                int o = (y * 2) * w + x * 2;
                int c0 = px[o], c1 = px[o + 1], c2 = px[o + w], c3 = px[o + w + 1];
                int r = (((c0 >> 16) & 255) + ((c1 >> 16) & 255) + ((c2 >> 16) & 255) + ((c3 >> 16) & 255)) >> 2;
                int g = (((c0 >> 8) & 255) + ((c1 >> 8) & 255) + ((c2 >> 8) & 255) + ((c3 >> 8) & 255)) >> 2;
                int b = ((c0 & 255) + (c1 & 255) + (c2 & 255) + (c3 & 255)) >> 2;
                ub.put(y * uRow + x * uPix, (byte) (((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128));
                vb.put(y * vRow + x * vPix, (byte) (((112 * r - 94 * g - 18 * b + 128) >> 8) + 128));
            }
        }
    }

    void drain(boolean eos) {
        int idle = 0;
        while (true) {
            int o = codec.dequeueOutputBuffer(info, eos ? 10_000 : 0);
            if (o == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!eos || ++idle > 300) return;
            } else if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                track = muxer.addTrack(codec.getOutputFormat());
                muxer.start();
                muxing = true;
            } else if (o >= 0) {
                ByteBuffer b = codec.getOutputBuffer(o);
                if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) info.size = 0;
                if (info.size > 0 && muxing && b != null) {
                    b.position(info.offset);
                    b.limit(info.offset + info.size);
                    muxer.writeSampleData(track, b, info);
                }
                codec.releaseOutputBuffer(o, false);
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
            }
        }
    }

    void finish() {
        try {
            int idx;
            int guard = 0;
            while ((idx = codec.dequeueInputBuffer(10_000)) < 0 && ++guard < 300) drain(false);
            if (idx >= 0)
                codec.queueInputBuffer(idx, 0, 0, frames * 1_000_000L / fps, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            drain(true);
        } finally {
            release();
        }
    }

    void release() {
        try { if (codec != null) { codec.stop(); codec.release(); } } catch (Exception ignored) { }
        try { if (muxer != null) { if (muxing) muxer.stop(); muxer.release(); } } catch (Exception ignored) { }
        codec = null; muxer = null;
    }
}
