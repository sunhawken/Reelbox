package app.reelbox;

/** Visibility is a requirement for decoding, not just for displaying video. */
final class WallpaperPowerPolicy {
    static final long HIDDEN_RELEASE_MS = 1500L;
    enum Action { PLAY, PAUSE_THEN_RELEASE, RELEASE }
    static Action action(boolean surface, boolean visible, boolean interactive, boolean destroyed) {
        if (destroyed || !surface || !interactive) return Action.RELEASE;
        return visible ? Action.PLAY : Action.PAUSE_THEN_RELEASE;
    }
}
