package com.swordfish.libretrodroid;

public final class ImmersiveMode {
    public int downscaledWidth;
    public int downscaledHeight;
    public int blurMaskSize;
    public float blurBrightness;
    public int blurSkipUpdate;
    public float blendFactor;

    public ImmersiveMode() {
        this(8, 8, 5, 0.5f, 1, 0.5f);
    }

    public ImmersiveMode(
            int downscaledWidth,
            int downscaledHeight,
            int blurMaskSize,
            float blurBrightness,
            int blurSkipUpdate,
            float blendFactor
    ) {
        this.downscaledWidth = downscaledWidth;
        this.downscaledHeight = downscaledHeight;
        this.blurMaskSize = blurMaskSize;
        this.blurBrightness = blurBrightness;
        this.blurSkipUpdate = blurSkipUpdate;
        this.blendFactor = blendFactor;
    }

    public int getDownscaledWidth() {
        return downscaledWidth;
    }

    public int getDownscaledHeight() {
        return downscaledHeight;
    }

    public int getBlurMaskSize() {
        return blurMaskSize;
    }

    public float getBlurBrightness() {
        return blurBrightness;
    }

    public int getBlurSkipUpdate() {
        return blurSkipUpdate;
    }

    public float getBlendFactor() {
        return blendFactor;
    }
}
