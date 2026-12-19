package com.swordfish.libretrodroid;

import android.app.ActivityManager;
import android.content.Context;
import android.content.pm.ConfigurationInfo;
import android.opengl.GLSurfaceView;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Display;
import android.view.WindowManager;

import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/**
 * Pure-Java GLSurfaceView wrapper for liblibretrodroid.so v0.14.0.
 * Zero Kotlin/AndroidX dependencies.
 */
public class GLRetroView extends GLSurfaceView {
    private static final String TAG = "NovaRetroView";

    public interface OnReadyListener {
        void onReady();
    }

    public interface OnErrorListener {
        void onError(int errorCode, String message);
    }

    public static final class Config {
        public String coreFilePath;
        public String romFilePath;
        public String systemDir;
        public String savesDir;
        public Variable[] variables = new Variable[0];
        public GLRetroShader shader = new GLRetroShader(LibretroDroid.SHADER_SHARP);
        public byte[] initialSRAM;
        public byte[] initialState;
        public boolean skipDuplicateFrames = false;
        public boolean preferLowLatencyAudio = false;
        public int viewportAlignment = 0; // CENTER
        public String language = "zh";
    }

    private final Config config;
    private final int openGLESVersion;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile boolean coreCreated = false;
    private volatile boolean gameLoaded = false;
    private volatile boolean surfaceReady = false;
    private volatile boolean paused = false;
    private volatile boolean destroyed = false;
    private volatile boolean aborted = false;
    private volatile long frameCount = 0;

    private OnReadyListener readyListener;
    private OnErrorListener errorListener;

    public GLRetroView(Context context, Config config) {
        super(context);
        this.config = config;
        this.openGLESVersion = detectGlesVersion(context);
        setEGLContextClientVersion(this.openGLESVersion);
        setPreserveEGLContextOnPause(false);
        setFocusable(true);
        setFocusableInTouchMode(true);
        setRenderer(new RetroRenderer());
        setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);
    }

    private int detectGlesVersion(Context context) {
        try {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ConfigurationInfo ci = am.getDeviceConfigurationInfo();
                if (ci != null && ci.reqGlEsVersion >= 0x30000) {
                    return 3;
                }
            }
        } catch (Throwable ignored) {}
        return 2;
    }

    private float getDisplayRefreshRate() {
        try {
            WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) {
                Display d = wm.getDefaultDisplay();
                if (d != null) {
                    float rr = d.getRefreshRate();
                    if (rr >= 50f && rr <= 125f) return Math.min(rr, 60f);
                }
            }
        } catch (Throwable ignored) {}
        return 60f;
    }

    public void setOnReadyListener(OnReadyListener listener) {
        this.readyListener = listener;
    }

    public void setOnErrorListener(OnErrorListener listener) {
        this.errorListener = listener;
    }

    public boolean isEmulationReady() {
        return coreCreated && gameLoaded && surfaceReady && !destroyed && !aborted;
    }

    public long getFrameCount() {
        return frameCount;
    }

    public void setCorePaused(final boolean p) {
        this.paused = p;
        if (coreCreated && !destroyed) {
            queueEvent(new Runnable() {
                @Override
                public void run() {
                    if (!coreCreated || destroyed) return;
                    try {
                        if (p) {
                            LibretroDroid.pause();
                        } else {
                            LibretroDroid.resume();
                        }
                    } catch (Throwable t) {
                        Log.w(TAG, "pause/resume err", t);
                    }
                }
            });
        }
    }

    public void sendKeyEvent(final int action, final int keyCode, final int port) {
        if (!isEmulationReady()) return;
        queueEvent(new Runnable() {
            @Override
            public void run() {
                if (!isEmulationReady()) return;
                try {
                    LibretroDroid.onKeyEvent(port, action, keyCode);
                } catch (Throwable ignored) {}
            }
        });
    }

    public void sendMotionEvent(final int motionSource, final float xAxis, final float yAxis, final int port) {
        if (!isEmulationReady()) return;
        queueEvent(new Runnable() {
            @Override
            public void run() {
                if (!isEmulationReady()) return;
                try {
                    LibretroDroid.onMotionEvent(port, motionSource, xAxis, yAxis);
                } catch (Throwable ignored) {}
            }
        });
    }

    public void sendTouchEvent(final float xNorm, final float yNorm) {
        if (!isEmulationReady()) return;
        queueEvent(new Runnable() {
            @Override
            public void run() {
                if (!isEmulationReady()) return;
                try {
                    LibretroDroid.onTouchEvent(xNorm, yNorm);
                } catch (Throwable ignored) {}
            }
        });
    }

    /** Called by liblibretrodroid.so via JNI reflection. */
    public void sendRumbleEvent(int port, float strengthWeak, float strengthStrong) {
        // No vibrator on Android TV
    }

    /** Called by liblibretrodroid.so via JNI reflection. */
    public void refreshAspectRatio() {
        queueEvent(new Runnable() {
            @Override
            public void run() {
                if (!coreCreated || destroyed) return;
                try {
                    LibretroDroid.refreshAspectRatio();
                } catch (Throwable ignored) {}
            }
        });
    }

    public <T> T runOnGlSync(final Callable<T> task, long timeoutMs) {
        if (destroyed || !coreCreated) return null;
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicReference<T> result = new AtomicReference<T>(null);
        queueEvent(new Runnable() {
            @Override
            public void run() {
                try {
                    if (!destroyed && coreCreated) {
                        result.set(task.call());
                    }
                } catch (Throwable t) {
                    Log.e(TAG, "runOnGlSync failed", t);
                } finally {
                    latch.countDown();
                }
            }
        });
        try {
            latch.await(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {}
        return result.get();
    }

    public void destroyCoreSync() {
        if (destroyed) return;
        destroyed = true;
        final CountDownLatch latch = new CountDownLatch(1);
        try {
            queueEvent(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (coreCreated) {
                            try { LibretroDroid.pause(); } catch (Throwable ignored) {}
                            try { LibretroDroid.destroy(); } catch (Throwable ignored) {}
                            coreCreated = false;
                            gameLoaded = false;
                            surfaceReady = false;
                        }
                    } finally {
                        latch.countDown();
                    }
                }
            });
            latch.await(2000, TimeUnit.MILLISECONDS);
        } catch (Throwable ignored) {}
    }

    private void emitError(final int code, final String msg) {
        aborted = true;
        Log.e(TAG, "Libretro error (" + code + "): " + msg);
        if (errorListener != null) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    errorListener.onError(code, msg);
                }
            });
        }
    }

    private final class RetroRenderer implements GLSurfaceView.Renderer {
        @Override
        public void onSurfaceCreated(GL10 gl, EGLConfig eglConfig) {
            if (destroyed || aborted) return;
            Thread.currentThread().setPriority(Thread.MAX_PRIORITY);
            try {
                if (!coreCreated) {
                    float rr = getDisplayRefreshRate();
                    Log.i(TAG, "create core=" + config.coreFilePath + " gles=" + openGLESVersion + " rr=" + rr);
                    LibretroDroid.create(
                            openGLESVersion,
                            config.coreFilePath,
                            config.systemDir,
                            config.savesDir,
                            config.variables != null ? config.variables : new Variable[0],
                            config.shader != null ? config.shader : new GLRetroShader(LibretroDroid.SHADER_SHARP),
                            rr,
                            config.preferLowLatencyAudio,
                            false,
                            false,
                            config.skipDuplicateFrames,
                            null,
                            config.language != null ? config.language : "zh"
                    );
                    coreCreated = true;
                    LibretroDroid.setRumbleEnabled(false);
                    LibretroDroid.setViewportAlignment(config.viewportAlignment);
                }
                if (!gameLoaded) {
                    Log.i(TAG, "loadGameFromPath=" + config.romFilePath);
                    LibretroDroid.loadGameFromPath(config.romFilePath);
                    gameLoaded = true;
                    if (config.initialSRAM != null && config.initialSRAM.length > 0) {
                        try {
                            boolean ok = LibretroDroid.unserializeSRAM(config.initialSRAM);
                            Log.i(TAG, "initialSRAM applied=" + ok + " bytes=" + config.initialSRAM.length);
                        } catch (Throwable t) {
                            Log.w(TAG, "initialSRAM failed", t);
                        }
                        config.initialSRAM = null;
                    }
                }
                LibretroDroid.onSurfaceCreated();
                surfaceReady = true;
                if (config.initialState != null && config.initialState.length > 0) {
                    try {
                        boolean ok = LibretroDroid.unserializeState(config.initialState);
                        Log.i(TAG, "initialState applied=" + ok + " bytes=" + config.initialState.length);
                    } catch (Throwable t) {
                        Log.w(TAG, "initialState failed", t);
                    }
                    config.initialState = null;
                }
                if (!paused) {
                    LibretroDroid.resume();
                } else {
                    LibretroDroid.pause();
                }
                if (readyListener != null) {
                    mainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            readyListener.onReady();
                        }
                    });
                }
            } catch (RetroException re) {
                emitError(re.getErrorCode(), "核心初始化失败 (错误码 " + re.getErrorCode() + ")");
            } catch (Throwable t) {
                emitError(LibretroDroid.ERROR_GENERIC, String.valueOf(t.getMessage() != null ? t.getMessage() : t));
            }
        }

        @Override
        public void onSurfaceChanged(GL10 gl, int width, int height) {
            if (destroyed || aborted || !coreCreated) return;
            try {
                Log.i(TAG, "onSurfaceChanged " + width + "x" + height);
                LibretroDroid.onSurfaceChanged(width, height);
            } catch (Throwable t) {
                Log.e(TAG, "onSurfaceChanged err", t);
            }
        }

        @Override
        public void onDrawFrame(GL10 gl) {
            if (destroyed || aborted || !isEmulationReady() || paused) return;
            try {
                LibretroDroid.step(GLRetroView.this);
                frameCount++;
            } catch (RetroException re) {
                emitError(re.getErrorCode(), "模拟运行中断 (错误码 " + re.getErrorCode() + ")");
            } catch (Throwable t) {
                emitError(LibretroDroid.ERROR_GENERIC, String.valueOf(t.getMessage() != null ? t.getMessage() : t));
            }
        }
    }
}
