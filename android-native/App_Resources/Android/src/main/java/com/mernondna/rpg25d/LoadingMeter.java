package com.mernondna.rpg25d;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;

/** The browser loading meter, painted at the measured Android track bounds. */
public final class LoadingMeter extends Drawable {
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path clip = new Path();
    private float inset;
    private float end;
    private String percent = "0%";

    public LoadingMeter() {
        label.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        label.setTextAlign(Paint.Align.CENTER);
        label.setColor(0xfffff8e8);
    }

    @Override protected void onBoundsChange(Rect bounds) {
        super.onBoundsChange(bounds);
        float height = bounds.height();
        inset = height / 20f;
        label.setTextSize(height * .62f);
        label.setShadowLayer(inset, 0, inset, Color.BLACK);
        clip.reset();
        if (height > 0 && bounds.width() > 0) {
            clip.addRoundRect(bounds.left + inset, bounds.top + inset,
                    bounds.right - inset, bounds.bottom - inset, height / 2, height / 2, Path.Direction.CW);
        }
        updateFill();
    }

    @Override protected boolean onLevelChange(int level) {
        percent = Math.round(level / 100f) + "%";
        updateFill();
        invalidateSelf();
        return true;
    }

    private void updateFill() {
        Rect bounds = getBounds();
        float start = bounds.left + inset;
        end = start + Math.max(0, bounds.width() - 2 * inset) * getLevel() / 10000f;
        if (end > start) {
            fill.setShader(new LinearGradient(start, 0, end, 0,
                    new int[] {0xffb68d48, 0xfff1d997, 0xfffff0c3}, null, Shader.TileMode.CLAMP));
        }
    }

    @Override public void draw(Canvas canvas) {
        Rect bounds = getBounds();
        if (bounds.isEmpty()) return;
        int state = canvas.save();
        canvas.clipPath(clip);
        canvas.drawRect(bounds.left + inset, bounds.top, end, bounds.bottom, fill);
        canvas.restoreToCount(state);
        float baseline = bounds.exactCenterY() - (label.ascent() + label.descent()) / 2;
        canvas.drawText(percent, bounds.exactCenterX(), baseline, label);
    }

    @Override public void setAlpha(int alpha) { fill.setAlpha(alpha); label.setAlpha(alpha); invalidateSelf(); }
    @Override public void setColorFilter(ColorFilter filter) { fill.setColorFilter(filter); label.setColorFilter(filter); invalidateSelf(); }
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
