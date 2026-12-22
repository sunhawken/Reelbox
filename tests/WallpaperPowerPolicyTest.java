package app.reelbox;

public final class WallpaperPowerPolicyTest {
    public static void main(String[] args) {
        for (boolean surface : new boolean[] {false,true})
            for (boolean visible : new boolean[] {false,true})
                for (boolean interactive : new boolean[] {false,true})
                    for (boolean destroyed : new boolean[] {false,true}) {
                        WallpaperPowerPolicy.Action expected = destroyed || !surface || !interactive
                            ? WallpaperPowerPolicy.Action.RELEASE
                            : visible ? WallpaperPowerPolicy.Action.PLAY : WallpaperPowerPolicy.Action.PAUSE_THEN_RELEASE;
                        if (WallpaperPowerPolicy.action(surface,visible,interactive,destroyed) != expected)
                            throw new AssertionError("Incorrect lifecycle policy");
                    }
        if (WallpaperPowerPolicy.HIDDEN_RELEASE_MS <= 0 || WallpaperPowerPolicy.HIDDEN_RELEASE_MS > 2000)
            throw new AssertionError("Excessive hidden decoder retention");
        System.out.println("16 wallpaper power lifecycle scenarios passed");
    }
}
