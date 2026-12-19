package com.novanas.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.view.View;

/**
 * Hardware-accelerated Champagne Gold virtual mouse cursor for Android TV remotes.
 */
public class PointerOverlayView extends View {
    private float cursorX = 640f;
    private float cursorY = 360f;
    private boolean pointerVisible = false;
    private boolean clicking = false;

    private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint corePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

    public PointerOverlayView(Context context) {
        super(context);
        setWillNotDraw(false);
        setFocusable(false);
        setClickable(false);

        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setStrokeWidth(4.5f);
        ringPaint.setColor(Color.parseColor("#D4B483"));

        corePaint.setStyle(Paint.Style.FILL);
        corePaint.setColor(Color.parseColor("#FFF8EC"));

        borderPaint.setStyle(Paint.Style.STROKE);
        borderPaint.setStrokeWidth(2.2f);
        borderPaint.setColor(Color.argb(210, 9, 10, 15));
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (w > 0 && h > 0) {
            if (cursorX <= 0 || cursorX > w) cursorX = w * 0.5f;
            if (cursorY <= 0 || cursorY > h) cursorY = h * 0.5f;
        }
    }

    public void setPointerVisible(boolean visible) {
        this.pointerVisible = visible;
        setVisibility(visible ? View.VISIBLE : View.GONE);
        if (visible && getWidth() > 0 && getHeight() > 0) {
            cursorX = Math.max(24f, Math.min(getWidth() - 24f, cursorX));
            cursorY = Math.max(24f, Math.min(getHeight() - 24f, cursorY));
        }
        invalidate();
    }

    public boolean isPointerVisible() {
        return pointerVisible;
    }

    public void moveBy(float dx, float dy) {
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;
        cursorX = Math.max(12f, Math.min(w - 12f, cursorX + dx));
        cursorY = Math.max(12f, Math.min(h - 12f, cursorY + dy));
        invalidate();
    }

    public float getCursorX() {
        return cursorX;
    }

    public float getCursorY() {
        return cursorY;
    }

    public void pulseClick() {
        clicking = true;
        invalidate();
        postDelayed(new Runnable() {
            @Override
            public void run() {
                clicking = false;
                invalidate();
            }
        }, 160);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (!pointerVisible) return;

        float baseR = clicking ? 22f : 17f;
        RadialGradient rg = new RadialGradient(
                cursorX, cursorY, baseR * 2.1f,
                Color.argb(clicking ? 140 : 95, 212, 180, 131),
                Color.TRANSPARENT,
                Shader.TileMode.CLAMP
        );
        glowPaint.setShader(rg);
        canvas.drawCircle(cursorX, cursorY, baseR * 2.1f, glowPaint);

        canvas.drawCircle(cursorX, cursorY, baseR + 2f, borderPaint);
        canvas.drawCircle(cursorX, cursorY, baseR, ringPaint);
        canvas.drawCircle(cursorX, cursorY, clicking ? 8f : 6.5f, corePaint);
    }
}
