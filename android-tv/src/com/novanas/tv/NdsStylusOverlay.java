package com.novanas.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.View;

/**
 * Lightweight golden virtual stylus cursor overlay for NDS right-stick touch control.
 * Automatically fades out after 3s of inactivity so it never obstructs gameplay.
 */
public class NdsStylusOverlay extends View {
    private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint corePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint haloPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Handler handler = new Handler(Looper.getMainLooper());

    private float normX = 0.5f;
    private float normY = 0.65f;
    private boolean pressing = false;
    private float alpha = 0f;

    private final Runnable fadeOutTask = new Runnable() {
        @Override
        public void run() {
            if (pressing) return;
            alpha -= 0.12f;
            if (alpha <= 0f) {
                alpha = 0f;
                invalidate();
                return;
            }
            invalidate();
            handler.postDelayed(this, 32);
        }
    };

    public NdsStylusOverlay(Context context) {
        super(context);
        setWillNotDraw(false);
        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setStrokeWidth(dp(2.5f));
        ringPaint.setColor(Color.parseColor("#D4B483"));

        corePaint.setStyle(Paint.Style.FILL);
        corePaint.setColor(Color.parseColor("#FAF6EF"));

        haloPaint.setStyle(Paint.Style.FILL);
        haloPaint.setColor(Color.parseColor("#44D4B483"));
    }

    private float dp(float v) {
        return TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    public float getNormX() {
        return normX;
    }

    public float getNormY() {
        return normY;
    }

    public void moveBy(float dx, float dy) {
        normX = Math.max(0f, Math.min(1f, normX + dx));
        normY = Math.max(0f, Math.min(1f, normY + dy));
        wake();
    }

    public void setPressing(boolean p) {
        this.pressing = p;
        if (p) {
            wake();
        } else {
            scheduleFade();
            invalidate();
        }
    }

    private void wake() {
        handler.removeCallbacks(fadeOutTask);
        alpha = 1f;
        invalidate();
        if (!pressing) {
            scheduleFade();
        }
    }

    private void scheduleFade() {
        handler.removeCallbacks(fadeOutTask);
        handler.postDelayed(fadeOutTask, 3000);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        if (alpha <= 0.01f) return;
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;

        float x = normX * w;
        float y = normY * h;
        float r = dp(pressing ? 11f : 14f);
        int a255 = Math.round(alpha * 255f);

        haloPaint.setAlpha(Math.round(alpha * (pressing ? 160f : 90f)));
        ringPaint.setAlpha(a255);
        corePaint.setAlpha(a255);

        canvas.drawCircle(x, y, r * 1.45f, haloPaint);
        canvas.drawCircle(x, y, r, ringPaint);
        canvas.drawCircle(x, y, dp(pressing ? 4.5f : 3f), corePaint);
    }

    public void release() {
        handler.removeCallbacksAndMessages(null);
    }
}
