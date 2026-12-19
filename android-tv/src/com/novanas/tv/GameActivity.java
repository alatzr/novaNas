package com.novanas.tv;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.swordfish.libretrodroid.GLRetroShader;
import com.swordfish.libretrodroid.GLRetroView;
import com.swordfish.libretrodroid.LibretroDroid;
import com.swordfish.libretrodroid.Variable;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Callable;

/**
 * Native 32-bit armeabi-v7a Libretro Game Activity for NovaNAS TV (GBA/GB/GBC/NDS/FC/SFC).
 *
 * Highlights:
 *  - Pre-launch Obsidian + Warm Champagne Progress Picker Dialog (cloud saves + battery SRAM + fresh start)
 *  - First-class Bluetooth/USB gamepad engine (D-Pad, HAT, Left Stick, Triggers, Multi-player ports)
 *  - Unconditionally consumes KEYCODE_BUTTON_B during gameplay so B never exits Android
 *  - Pause Menu triggered by SELECT+START, Guide (BUTTON_MODE), or TV remote BACK/MENU
 *  - Live controller name & pressed-button tester inside Pause Menu
 *  - NDS right-stick virtual stylus cursor + R2/R3 touch click + dual-screen layout switcher
 */
public class GameActivity extends Activity {
    private static final String TAG = "NovaGameActivity";

    public static final String EXTRA_GAME_ID = "game_id";
    public static final String EXTRA_SAVE_ID = "save_id";
    public static final String EXTRA_GAME_NAME = "game_name";
    public static final String EXTRA_CORE = "core";
    public static final String EXTRA_PLATFORM = "platform";
    public static final String EXTRA_ROM_PATH = "rom_path";
    public static final String EXTRA_FILENAME = "filename";
    public static final String EXTRA_ROM_REV = "rom_rev";
    public static final String EXTRA_BASE_URL = "base_url";
    public static final String EXTRA_COOKIE = "cookie";

    private static final String PREFS_EMU = "novanas_tv_emu_prefs";
    private static final String KEY_SHADER = "shader_mode";
    private static final String KEY_LAYOUT = "layout_xbox_direct";
    private static final String KEY_NDS_LAYOUT = "nds_layout_idx";
    private static final String KEY_PSX_HD = "psx_hd_enabled";

    private static final String[] SHADER_NAMES = new String[]{"锐利像素", "LCD 掌机网格", "CRT 扫描线", "原画平滑"};
    private static final int[] SHADER_IDS = new int[]{
            LibretroDroid.SHADER_SHARP,
            LibretroDroid.SHADER_LCD,
            LibretroDroid.SHADER_CRT,
            LibretroDroid.SHADER_DEFAULT
    };

    private static final String[] NDS_LAYOUT_LABELS = new String[]{"左大右小", "左右并排", "上下排布"};
    private static final String[] NDS_LAYOUT_VALUES = new String[]{"hybrid/top", "left/right", "top/bottom"};

    private static final float STICK_DEADZONE = 0.16f;
    private static final float MENU_STICK_THRESHOLD = 0.55f;
    private static final float TRIGGER_THRESHOLD = 0.42f;
    private static final long MENU_REPEAT_MS = 175L;

    // Game metadata
    private String gameId;
    private String saveId;
    private String gameName;
    private String coreName;
    private String platformLabel;
    private String romPath;
    private String filename;
    private String romRev;
    private String baseUrl;
    private String cookie;
    private boolean isNds = false;
    private boolean isPsx = false;

    private CloudSaveClient cloud;
    private CloudSaveClient.SaveListResult saveListResult = new CloudSaveClient.SaveListResult();
    private SharedPreferences emuPrefs;

    // Runtime state
    private int shaderIdx = 0; // default SHARP
    private boolean xboxDirectLayout = false; // default Nintendo (A<->B, X<->Y)
    private int ndsLayoutIdx = 0; // hybrid/top
    private boolean psxHdEnabled = true; // default 2x NEON enhanced resolution
    private int frameSpeed = 1; // 1x or 2x
    private long playStartMs = 0L;
    private boolean quitting = false;
    private boolean gameStarted = false;

    // UI state
    private static final int UI_LOADING = 0;
    private static final int UI_SAVE_PICKER = 1;
    private static final int UI_PLAYING = 2;
    private static final int UI_PAUSE_MENU = 3;
    private static final int UI_SUB_MENU = 4;
    private static final int UI_ERROR = 5;
    private volatile int uiMode = UI_LOADING;

    // Views
    private FrameLayout rootLayout;
    private FrameLayout glContainer;
    private GLRetroView retroView;
    private NdsStylusOverlay stylusOverlay;
    private FrameLayout modalOverlay;
    private LinearLayout modalCard;
    private TextView hudToastView;
    private TextView controllerDebugView;
    private ProgressBar loadingBar;
    private TextView loadingMsgView;

    private final List<View> focusableItems = new ArrayList<View>();
    private int focusedIdx = 0;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private long lastMenuNavMs = 0L;
    private long lastToastHideToken = 0L;

    // Gamepad live state
    private ScrollView modalScrollView;
    private long lastPingElapsedMs = 0L;
    private final java.util.concurrent.atomic.AtomicBoolean downloadCancelled = new java.util.concurrent.atomic.AtomicBoolean(false);
    private boolean selectHeld = false;
    private boolean startHeld = false;
    private boolean l2KeyHeld = false;
    private boolean l2AxisHeld = false;
    private boolean r2KeyHeld = false;
    private boolean r2AxisHeld = false;
    private boolean r3Held = false;
    private boolean stylusPressing = false;
    private boolean leftStickUp = false;
    private boolean leftStickDown = false;
    private boolean leftStickLeft = false;
    private boolean leftStickRight = false;
    private float rightStickX = 0f;
    private float rightStickY = 0f;
    private String lastKeyLabel = "等待按键…";
    private String connectedPadName = "未检测到手柄（可用遥控器操作）";

    private final Runnable stylusTicker = new Runnable() {
        @Override
        public void run() {
            if (isNds && uiMode == UI_PLAYING && retroView != null && retroView.isEmulationReady()) {
                float rx = Math.abs(rightStickX) > STICK_DEADZONE ? rightStickX : 0f;
                float ry = Math.abs(rightStickY) > STICK_DEADZONE ? rightStickY : 0f;
                if (rx != 0f || ry != 0f) {
                    stylusOverlay.moveBy(rx * 0.016f, ry * 0.022f);
                    if (stylusPressing) {
                        retroView.sendTouchEvent(stylusOverlay.getNormX(), stylusOverlay.getNormY());
                    }
                }
            }
            if (!quitting && isNds) {
                mainHandler.postDelayed(this, 16);
            }
        }
    };

    private final Runnable autoSavePingTask = new Runnable() {
        @Override
        public void run() {
            if (!quitting && gameStarted && uiMode == UI_PLAYING) {
                long nowEl = SystemClock.elapsedRealtime();
                final int deltaSec = (int) Math.max(0, Math.min(300, (nowEl - lastPingElapsedMs) / 1000L));
                lastPingElapsedMs = nowEl;
                if (deltaSec > 0) {
                    new Thread(new Runnable() {
                        @Override
                        public void run() {
                            cloud.reportPlayPing(gameId, deltaSec);
                        }
                    }).start();
                }
            }
            if (!quitting) {
                mainHandler.postDelayed(this, 60000);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        applyImmersiveMode();

        Intent it = getIntent();
        gameId = nz(it.getStringExtra(EXTRA_GAME_ID), "");
        saveId = nz(it.getStringExtra(EXTRA_SAVE_ID), gameId);
        gameName = nz(it.getStringExtra(EXTRA_GAME_NAME), "复古游戏");
        coreName = nz(it.getStringExtra(EXTRA_CORE), "gba").toLowerCase(Locale.US);
        platformLabel = nz(it.getStringExtra(EXTRA_PLATFORM), coreName.toUpperCase(Locale.US));
        romPath = nz(it.getStringExtra(EXTRA_ROM_PATH), "");
        filename = nz(it.getStringExtra(EXTRA_FILENAME), gameId + ".zip");
        romRev = nz(it.getStringExtra(EXTRA_ROM_REV), "0");
        baseUrl = nz(it.getStringExtra(EXTRA_BASE_URL), "http://192.168.1.222:8888");
        cookie = nz(it.getStringExtra(EXTRA_COOKIE), "");
        isNds = "nds".equals(coreName);
        isPsx = "psx".equals(coreName) || "ps1".equals(coreName);

        emuPrefs = getSharedPreferences(PREFS_EMU, MODE_PRIVATE);
        shaderIdx = Math.max(0, Math.min(SHADER_IDS.length - 1, emuPrefs.getInt(KEY_SHADER, 0)));
        xboxDirectLayout = emuPrefs.getBoolean(KEY_LAYOUT, false);
        ndsLayoutIdx = Math.max(0, Math.min(NDS_LAYOUT_VALUES.length - 1, emuPrefs.getInt(KEY_NDS_LAYOUT, 0)));
        psxHdEnabled = emuPrefs.getBoolean(KEY_PSX_HD, true);

        cloud = new CloudSaveClient(baseUrl, cookie);
        refreshConnectedGamepadName();

        buildBaseUi();
        fetchCloudSavesAndShowPicker();
        if (isNds) {
            mainHandler.post(stylusTicker);
        }
    }

    private static String nz(String v, String def) {
        return (v == null || v.isEmpty()) ? def : v;
    }

    private void applyImmersiveMode() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        );
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveMode();
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private void buildBaseUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#090A0F"));

        glContainer = new FrameLayout(this);
        glContainer.setBackgroundColor(Color.BLACK);
        rootLayout.addView(glContainer, matchParent());

        stylusOverlay = new NdsStylusOverlay(this);
        stylusOverlay.setVisibility(isNds ? View.VISIBLE : View.GONE);
        rootLayout.addView(stylusOverlay, matchParent());

        // Bottom subtle toast bar
        hudToastView = new TextView(this);
        hudToastView.setTextColor(Color.parseColor("#F5F2EB"));
        hudToastView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        hudToastView.setPadding(dp(22), dp(10), dp(22), dp(10));
        GradientDrawable toastBg = new GradientDrawable();
        toastBg.setCornerRadius(dp(999));
        toastBg.setColor(Color.parseColor("#DD121520"));
        toastBg.setStroke(dp(1), Color.parseColor("#88D4B483"));
        hudToastView.setBackground(toastBg);
        hudToastView.setVisibility(View.GONE);
        FrameLayout.LayoutParams tLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tLp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        tLp.bottomMargin = dp(28);
        rootLayout.addView(hudToastView, tLp);

        // Obsidian Smoked Glass modal overlay
        modalOverlay = new FrameLayout(this);
        modalOverlay.setBackgroundColor(Color.parseColor("#D8090A0F"));
        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(dp(580), ViewGroup.LayoutParams.WRAP_CONTENT);
        cardLp.gravity = Gravity.CENTER;
        cardLp.topMargin = dp(24);
        cardLp.bottomMargin = dp(24);

        modalScrollView = new ScrollView(this);
        modalScrollView.setFillViewport(false);
        modalScrollView.setVerticalScrollBarEnabled(true);
        modalScrollView.setScrollbarFadingEnabled(true);

        modalCard = new LinearLayout(this);
        modalCard.setOrientation(LinearLayout.VERTICAL);
        modalCard.setPadding(dp(26), dp(18), dp(26), dp(18));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setCornerRadius(dp(20));
        cardBg.setColor(Color.parseColor("#F2131622"));
        cardBg.setStroke(dp(1.5f), Color.parseColor("#66D4B483"));
        modalCard.setBackground(cardBg);

        modalScrollView.addView(modalCard, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        modalOverlay.addView(modalScrollView, cardLp);

        rootLayout.addView(modalOverlay, matchParent());
        setContentView(rootLayout);
    }

    private FrameLayout.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private void showHudToast(final String msg, final long durationMs) {
        final long token = ++lastToastHideToken;
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                hudToastView.setText(msg);
                hudToastView.setVisibility(View.VISIBLE);
                mainHandler.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        if (token == lastToastHideToken) {
                            hudToastView.setVisibility(View.GONE);
                        }
                    }
                }, durationMs);
            }
        });
    }

    private void refreshConnectedGamepadName() {
        int[] ids = InputDevice.getDeviceIds();
        for (int id : ids) {
            InputDevice d = InputDevice.getDevice(id);
            if (d == null) continue;
            int src = d.getSources();
            if ((src & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                    || (src & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK) {
                connectedPadName = d.getName();
                return;
            }
        }
        connectedPadName = "未检测到手柄（可用遥控器操作）";
    }

    private void updateControllerDebugView() {
        if (controllerDebugView != null) {
            controllerDebugView.setText("🎮 " + connectedPadName + " · 按键: " + lastKeyLabel);
        }
    }

    private void resetModal(String badge, String title, String subtitle) {
        modalCard.removeAllViews();
        focusableItems.clear();
        focusedIdx = 0;

        TextView b = new TextView(this);
        b.setText(badge);
        b.setTextColor(Color.parseColor("#D4B483"));
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setPadding(0, 0, 0, dp(4));
        modalCard.addView(b);

        TextView t = new TextView(this);
        t.setText(title);
        t.setTextColor(Color.parseColor("#FAF6EF"));
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, 0, 0, dp(4));
        modalCard.addView(t);

        if (subtitle != null && !subtitle.isEmpty()) {
            TextView s = new TextView(this);
            s.setText(subtitle);
            s.setTextColor(Color.parseColor("#B8B2A6"));
            s.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            s.setPadding(0, 0, 0, dp(14));
            modalCard.addView(s);
        }

        modalOverlay.setVisibility(View.VISIBLE);
    }

    private Button addMenuOption(String label, String sublabel, boolean primary, final Runnable onClick) {
        Button btn = new Button(this);
        btn.setAllCaps(false);
        btn.setGravity(Gravity.LEFT | Gravity.CENTER_VERTICAL);
        btn.setText(sublabel != null && !sublabel.isEmpty() ? (label + "\n" + sublabel) : label);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        btn.setTextColor(primary ? Color.parseColor("#FAF6EF") : Color.parseColor("#E6E0D6"));
        btn.setPadding(dp(18), dp(9), dp(18), dp(9));
        btn.setLineSpacing(dp(2), 1.0f);
        btn.setFocusable(true);
        btn.setFocusableInTouchMode(true);
        btn.setTag(Boolean.valueOf(primary));
        applyOptionStyle(btn, false, primary);

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        btn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (onClick != null) onClick.run();
            }
        });
        modalCard.addView(btn, lp);
        focusableItems.add(btn);
        return btn;
    }

    private void applyOptionStyle(Button btn, boolean focused, boolean primary) {
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(12));
        if (focused) {
            bg.setColor(Color.parseColor("#D4B483"));
            bg.setStroke(dp(2), Color.parseColor("#FAF6EF"));
            btn.setTextColor(Color.parseColor("#090A0F"));
        } else if (primary) {
            bg.setColor(Color.parseColor("#382E1F"));
            bg.setStroke(dp(1.5f), Color.parseColor("#A88B5D"));
            btn.setTextColor(Color.parseColor("#FAF6EF"));
        } else {
            bg.setColor(Color.parseColor("#1B1E2C"));
            bg.setStroke(dp(1), Color.parseColor("#33FFFFFF"));
            btn.setTextColor(Color.parseColor("#E6E0D6"));
        }
        btn.setBackground(bg);
    }

    private void setMenuFocus(int idx) {
        if (focusableItems.isEmpty()) return;
        int count = focusableItems.size();
        focusedIdx = ((idx % count) + count) % count;
        for (int i = 0; i < count; i++) {
            View v = focusableItems.get(i);
            if (v instanceof Button) {
                boolean isPrimary = Boolean.TRUE.equals(v.getTag());
                applyOptionStyle((Button) v, i == focusedIdx, isPrimary);
            }
        }
        final View target = focusableItems.get(focusedIdx);
        target.requestFocus();
        target.post(new Runnable() {
            @Override
            public void run() {
                if (modalScrollView != null) {
                    int top = target.getTop();
                    int bottom = target.getBottom();
                    int sTop = modalScrollView.getScrollY();
                    int sHeight = modalScrollView.getHeight();
                    if (sHeight > 0) {
                        if (top < sTop + dp(16)) {
                            modalScrollView.smoothScrollTo(0, Math.max(0, top - dp(16)));
                        } else if (bottom > sTop + sHeight - dp(16)) {
                            modalScrollView.smoothScrollTo(0, Math.max(0, bottom - sHeight + dp(16)));
                        }
                    }
                }
            }
        });
    }

    private void moveMenuFocus(int delta) {
        long now = SystemClock.uptimeMillis();
        if (now - lastMenuNavMs < MENU_REPEAT_MS) return;
        lastMenuNavMs = now;
        setMenuFocus(focusedIdx + delta);
    }

    private void activateFocusedItem() {
        if (focusedIdx >= 0 && focusedIdx < focusableItems.size()) {
            focusableItems.get(focusedIdx).performClick();
        }
    }

    private void showLoadingView(String title, String message, int progressPct) {
        uiMode = UI_LOADING;
        resetModal(platformLabel + " · 原生内置引擎", title, null);

        loadingMsgView = new TextView(this);
        loadingMsgView.setText(message);
        loadingMsgView.setTextColor(Color.parseColor("#D4B483"));
        loadingMsgView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        loadingMsgView.setPadding(0, dp(8), 0, dp(14));
        modalCard.addView(loadingMsgView);

        loadingBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loadingBar.setMax(100);
        loadingBar.setIndeterminate(progressPct < 0);
        if (progressPct >= 0) loadingBar.setProgress(progressPct);
        modalCard.addView(loadingBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(12)));
    }

    private void updateLoading(final String message, final int pct) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                if (loadingMsgView != null) loadingMsgView.setText(message);
                if (loadingBar != null) {
                    if (pct < 0) {
                        loadingBar.setIndeterminate(true);
                    } else {
                        loadingBar.setIndeterminate(false);
                        loadingBar.setProgress(Math.max(0, Math.min(100, pct)));
                    }
                }
            }
        });
    }

    private void fetchCloudSavesAndShowPicker() {
        showLoadingView(gameName, "正在读取云端存档进度…", -1);
        new Thread(new Runnable() {
            @Override
            public void run() {
                final CloudSaveClient.SaveListResult result = cloud.fetchSaveList(saveId, gameId);
                saveListResult = result;
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        if (!quitting) showSavePickerModal(result);
                    }
                });
            }
        }, "NovaFetchSaves").start();
    }

    private void showSavePickerModal(CloudSaveClient.SaveListResult result) {
        uiMode = UI_SAVE_PICKER;
        String sub = "方向键/左摇杆选择 · 手柄 A / 遥控 OK 确认 · B / 返回取消";
        if (result.battery != null && result.battery.exists) {
            sub = "🔋 已同步游戏内电池存档（启动自动载入） · " + CloudSaveClient.fmtRelativeTime(result.battery.mtime);
        }
        resetModal(platformLabel + " · 选择游戏进度", gameName, sub);

        int defaultFocus = -1;
        long newestMtime = -1;
        int optCount = 0;

        // Check for a newer local emergency autosave (written onPause)
        File localAutoDir = getExternalFilesDir("autosave");
        File localAutoFile = localAutoDir != null ? new File(localAutoDir, saveId + ".state") : null;
        if (localAutoFile == null || !localAutoFile.isFile()) {
            localAutoFile = new File(new File(getFilesDir(), "autosave"), saveId + ".state");
        }
        long cloudAutoSec = 0L;
        for (CloudSaveClient.SaveEntry s : result.slots) {
            if ("auto".equals(s.slot) && s.exists) cloudAutoSec = Math.max(cloudAutoSec, s.mtime);
        }
        if (localAutoFile.isFile() && localAutoFile.length() > 0 && (localAutoFile.lastModified() / 1000L) > cloudAutoSec + 5) {
            final File recoverFile = localAutoFile;
            addMenuOption("🛟 恢复本地紧急存档", CloudSaveClient.fmtRelativeTime(recoverFile.lastModified() / 1000L) + " · " + CloudSaveClient.fmtBytes(recoverFile.length()), true, new Runnable() {
                @Override
                public void run() {
                    startGameSession("__local_autosave__:" + recoverFile.getAbsolutePath(), "本地紧急存档");
                }
            });
            defaultFocus = optCount;
            newestMtime = recoverFile.lastModified() / 1000L;
            optCount++;
        }

        for (final CloudSaveClient.SaveEntry s : result.slots) {
            if (!s.exists) continue;
            String title = "☁ " + s.label;
            String meta = CloudSaveClient.fmtRelativeTime(s.mtime) + " · " + CloudSaveClient.fmtBytes(s.size);
            addMenuOption(title, meta, true, new Runnable() {
                @Override
                public void run() {
                    startGameSession(s.slot, s.label);
                }
            });
            if (s.mtime > newestMtime) {
                newestMtime = s.mtime;
                defaultFocus = optCount;
            }
            optCount++;
        }

        if (optCount == 0) {
            TextView empty = new TextView(this);
            empty.setText("当前暂无云端即时存档" + (result.error != null ? "（离线/读取失败: " + result.error + "）" : ""));
            empty.setTextColor(Color.parseColor("#9C968A"));
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            empty.setPadding(0, dp(2), 0, dp(6));
            modalCard.addView(empty);
        }

        final int freshIdx = optCount;
        addMenuOption("▶ 从头开始", "不加载即时存档，直接启动游戏" + (result.battery != null ? "（保留电池存档）" : ""), optCount == 0, new Runnable() {
            @Override
            public void run() {
                startGameSession(null, "从头开始");
            }
        });

        addMenuOption("✕ 返回游戏厅", null, false, new Runnable() {
            @Override
            public void run() {
                quitting = true;
                finish();
            }
        });

        setMenuFocus(defaultFocus >= 0 ? defaultFocus : freshIdx);
    }

    private String resolveCoreLibraryPath() {
        String libDir = getApplicationInfo().nativeLibraryDir;
        String name;
        if ("gba".equals(coreName) || "gb".equals(coreName) || "gbc".equals(coreName)) {
            name = "libmgba_libretro.so";
        } else if ("nds".equals(coreName)) {
            name = "libdesmume2015_libretro.so";
        } else if ("nes".equals(coreName) || "fc".equals(coreName)) {
            name = "libfceumm_libretro.so";
        } else if ("snes".equals(coreName) || "sfc".equals(coreName)) {
            name = "libsnes9x_libretro.so";
        } else if ("psx".equals(coreName) || "ps1".equals(coreName)) {
            name = "libpcsx_rearmed_libretro.so";
        } else {
            name = "libmgba_libretro.so";
        }
        return libDir + "/" + name;
    }

    private Variable[] buildCoreVariables() {
        if (isNds) {
            return new Variable[]{
                    new Variable("desmume_screens_layout", NDS_LAYOUT_VALUES[ndsLayoutIdx], ""),
                    new Variable("desmume_pointer_type", "touch", ""),
                    new Variable("desmume_frameskip", "0", ""),
                    new Variable("desmume_internal_resolution", "256x192", ""),
                    new Variable("desmume_cpu_mode", "interpreter", "")
            };
        }
        if (isPsx) {
            return new Variable[]{
                    new Variable("pcsx_rearmed_pad1type", "dualshock", ""),
                    new Variable("pcsx_rearmed_pad2type", "dualshock", ""),
                    new Variable("pcsx_rearmed_neon_enhancement_enable", psxHdEnabled ? "enabled" : "disabled", ""),
                    new Variable("pcsx_rearmed_neon_enhancement_no_main", "disabled", ""),
                    new Variable("pcsx_rearmed_vibration", "disabled", "")
            };
        }
        return new Variable[0];
    }

    private void startGameSession(final String stateSlot, final String slotLabel) {
        downloadCancelled.set(false);
        showLoadingView(gameName, "正在准备原生模拟器与 ROM…", -1);
        addMenuOption("✕ 取消下载并返回", "也可按返回键或手柄 B 取消", false, new Runnable() {
            @Override
            public void run() {
                downloadCancelled.set(true);
                showSavePickerModal(saveListResult != null ? saveListResult : new CloudSaveClient.SaveListResult());
            }
        });
        setMenuFocus(0);
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    final File romFile = cloud.ensureLocalRom(
                            GameActivity.this,
                            gameId,
                            romRev,
                            coreName,
                            filename,
                            romPath,
                            new CloudSaveClient.ProgressListener() {
                                @Override
                                public void onProgress(long done, long total, String stage) {
                                    if (total > 0) {
                                        int pct = (int) Math.min(100, (done * 100L) / total);
                                        updateLoading(stage + " " + CloudSaveClient.fmtBytes(done) + " / " + CloudSaveClient.fmtBytes(total), pct);
                                    } else {
                                        updateLoading(stage + " " + CloudSaveClient.fmtBytes(done), -1);
                                    }
                                }
                            },
                            downloadCancelled
                    );
                    if (downloadCancelled.get() || quitting) return;

                    byte[] initState = null;
                    if (stateSlot != null) {
                        if (stateSlot.startsWith("__local_autosave__:")) {
                            updateLoading("正在读取本地紧急存档…", -1);
                            File lf = new File(stateSlot.substring("__local_autosave__:".length()));
                            if (lf.isFile()) {
                                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                                java.io.FileInputStream fis = new java.io.FileInputStream(lf);
                                try {
                                    byte[] buf = new byte[16384];
                                    int n;
                                    while ((n = fis.read(buf)) >= 0) bos.write(buf, 0, n);
                                } finally { fis.close(); }
                                initState = bos.toByteArray();
                            }
                        } else {
                            updateLoading("正在加载「" + slotLabel + "」…", -1);
                            initState = cloud.downloadSave(saveId, stateSlot);
                        }
                    }

                    byte[] initSram = null;
                    if (saveListResult.battery != null && saveListResult.battery.exists) {
                        updateLoading("正在同步游戏内电池存档…", -1);
                        initSram = cloud.downloadSave(gameId + "-battery", "1");
                    }

                    final File systemDir = getExternalFilesDir("bios") != null
                            ? getExternalFilesDir("bios") : new File(getFilesDir(), "bios");
                    final File savesDir = getExternalFilesDir("sram") != null
                            ? getExternalFilesDir("sram") : new File(getFilesDir(), "sram");
                    if (!systemDir.exists()) //noinspection ResultOfMethodCallIgnored
                        systemDir.mkdirs();
                    if (!savesDir.exists()) //noinspection ResultOfMethodCallIgnored
                        savesDir.mkdirs();

                    if (isPsx) {
                        updateLoading("正在校验 PS1 BIOS（缺省自动启用内置 HLE BIOS）…", -1);
                        cloud.syncPsxBios(systemDir);
                    }

                    final GLRetroView.Config cfg = new GLRetroView.Config();
                    cfg.coreFilePath = resolveCoreLibraryPath();
                    cfg.romFilePath = romFile.getAbsolutePath();
                    cfg.systemDir = systemDir.getAbsolutePath();
                    cfg.savesDir = savesDir.getAbsolutePath();
                    cfg.variables = buildCoreVariables();
                    cfg.shader = new GLRetroShader(SHADER_IDS[shaderIdx]);
                    cfg.initialSRAM = initSram;
                    cfg.initialState = initState;
                    cfg.preferLowLatencyAudio = false;
                    cfg.skipDuplicateFrames = false;

                    final boolean loadedState = initState != null && initState.length > 0;
                    mainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            if (quitting || downloadCancelled.get()) return;
                            mountRetroView(cfg, loadedState ? slotLabel : null);
                        }
                    });
                } catch (final Throwable t) {
                    if (quitting || downloadCancelled.get()) return;
                    Log.e(TAG, "startGameSession error", t);
                    mainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            showErrorModal("启动游戏失败", String.valueOf(t.getMessage()));
                        }
                    });
                }
            }
        }, "NovaLoadRom").start();
    }

    private void mountRetroView(GLRetroView.Config cfg, final String restoredLabel) {
        glContainer.removeAllViews();
        retroView = new GLRetroView(this, cfg);
        retroView.setOnReadyListener(new GLRetroView.OnReadyListener() {
            @Override
            public void onReady() {
                if (quitting) return;
                gameStarted = true;
                playStartMs = SystemClock.elapsedRealtime();
                lastPingElapsedMs = playStartMs;
                uiMode = UI_PLAYING;
                modalOverlay.setVisibility(View.GONE);
                retroView.requestFocus();
                cloud.reportPlayStart(gameId);
                mainHandler.removeCallbacks(autoSavePingTask);
                mainHandler.postDelayed(autoSavePingTask, 60000);
                String tip = restoredLabel != null
                        ? ("已恢复「" + restoredLabel + "」 · 手柄 SELECT+START 调出菜单")
                        : (isNds ? "手柄 SELECT+START 菜单 · 右摇杆+R2 触控下屏" : "手柄 SELECT+START 调出菜单 · 祝你玩得开心");
                showHudToast(tip, 4200);
            }
        });
        retroView.setOnErrorListener(new GLRetroView.OnErrorListener() {
            @Override
            public void onError(int errorCode, String message) {
                showErrorModal("模拟器运行异常 (码 " + errorCode + ")", message);
            }
        });
        glContainer.addView(retroView, matchParent());
        updateLoading("正在启动原生核心…", -1);
    }

    private void showErrorModal(String title, String message) {
        uiMode = UI_ERROR;
        resetModal(platformLabel + " · 错误", title, message);
        addMenuOption("↻ 重试", null, true, new Runnable() {
            @Override
            public void run() {
                fetchCloudSavesAndShowPicker();
            }
        });
        addMenuOption("✕ 返回游戏厅", null, false, new Runnable() {
            @Override
            public void run() {
                finishAndDestroy();
            }
        });
        setMenuFocus(0);
    }

    private void releaseAllCoreButtons() {
        if (retroView == null) return;
        selectHeld = false;
        startHeld = false;
        l2KeyHeld = false;
        l2AxisHeld = false;
        r2KeyHeld = false;
        r2AxisHeld = false;
        r3Held = false;
        stylusPressing = false;
        stylusOverlay.setPressing(false);
        leftStickUp = leftStickDown = leftStickLeft = leftStickRight = false;
        rightStickX = rightStickY = 0f;
        int[] keys = new int[]{
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN,
                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT,
                KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_BUTTON_B,
                KeyEvent.KEYCODE_BUTTON_X, KeyEvent.KEYCODE_BUTTON_Y,
                KeyEvent.KEYCODE_BUTTON_L1, KeyEvent.KEYCODE_BUTTON_R1,
                KeyEvent.KEYCODE_BUTTON_L2, KeyEvent.KEYCODE_BUTTON_R2,
                KeyEvent.KEYCODE_BUTTON_SELECT, KeyEvent.KEYCODE_BUTTON_START
        };
        for (int k : keys) {
            retroView.sendKeyEvent(KeyEvent.ACTION_UP, k, 0);
        }
        retroView.sendMotionEvent(LibretroDroid.MOTION_SOURCE_DPAD, 0f, 0f, 0);
        retroView.sendMotionEvent(LibretroDroid.MOTION_SOURCE_ANALOG_LEFT, 0f, 0f, 0);
        if (isNds) retroView.sendTouchEvent(-1f, -1f);
    }

    private void openPauseMenu() {
        if (!gameStarted || retroView == null) return;
        releaseAllCoreButtons();
        retroView.setCorePaused(true);
        uiMode = UI_PAUSE_MENU;
        refreshConnectedGamepadName();
        renderPauseMenu();
    }

    private void resumeFromPauseMenu() {
        if (retroView == null) return;
        controllerDebugView = null;
        modalOverlay.setVisibility(View.GONE);
        uiMode = UI_PLAYING;
        retroView.setCorePaused(false);
        retroView.requestFocus();
    }

    private void renderPauseMenu() {
        resetModal(platformLabel + " · 游戏已暂停", gameName, null);

        // Live Gamepad Debug Banner
        controllerDebugView = new TextView(this);
        controllerDebugView.setTextColor(Color.parseColor("#EED3A4"));
        controllerDebugView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        controllerDebugView.setPadding(dp(12), dp(8), dp(12), dp(8));
        GradientDrawable dbgBg = new GradientDrawable();
        dbgBg.setCornerRadius(dp(10));
        dbgBg.setColor(Color.parseColor("#22D4B483"));
        dbgBg.setStroke(dp(1), Color.parseColor("#55D4B483"));
        controllerDebugView.setBackground(dbgBg);
        LinearLayout.LayoutParams dbgLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dbgLp.bottomMargin = dp(6);
        modalCard.addView(controllerDebugView, dbgLp);
        updateControllerDebugView();

        addMenuOption("▶ 继续游戏", null, true, new Runnable() {
            @Override
            public void run() {
                resumeFromPauseMenu();
            }
        });
        addMenuOption("💾 保存进度到云端", "写入槽位 1 ~ 4，手机与电脑同步", false, new Runnable() {
            @Override
            public void run() {
                showSaveSlotMenu();
            }
        });
        addMenuOption("📂 读取云端进度", "加载自动存档或槽位 1 ~ 4", false, new Runnable() {
            @Override
            public void run() {
                showLoadSlotMenu();
            }
        });
        final Button[] shaderBtnRef = new Button[1];
        shaderBtnRef[0] = addMenuOption("🎨 画面滤镜：" + SHADER_NAMES[shaderIdx], "点击切换锐利 / LCD / CRT / 平滑", false, new Runnable() {
            @Override
            public void run() {
                shaderIdx = (shaderIdx + 1) % SHADER_IDS.length;
                emuPrefs.edit().putInt(KEY_SHADER, shaderIdx).apply();
                final int st = SHADER_IDS[shaderIdx];
                if (retroView != null) {
                    retroView.queueEvent(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                LibretroDroid.setShaderConfig(new GLRetroShader(st));
                            } catch (Throwable ignored) {}
                        }
                    });
                }
                if (shaderBtnRef[0] != null) {
                    shaderBtnRef[0].setText("🎨 画面滤镜：" + SHADER_NAMES[shaderIdx] + "\n点击切换锐利 / LCD / CRT / 平滑");
                }
            }
        });
        final Button[] speedBtnRef = new Button[1];
        speedBtnRef[0] = addMenuOption("⚡ 游戏速度：" + frameSpeed + "×", "点击在 1× 正常与 2× 加速间切换", false, new Runnable() {
            @Override
            public void run() {
                frameSpeed = (frameSpeed == 1) ? 2 : 1;
                final int sp = frameSpeed;
                if (retroView != null) {
                    retroView.queueEvent(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                LibretroDroid.setFrameSpeed(sp);
                            } catch (Throwable ignored) {}
                        }
                    });
                }
                if (speedBtnRef[0] != null) {
                    speedBtnRef[0].setText("⚡ 游戏速度：" + frameSpeed + "×\n点击在 1× 正常与 2× 加速间切换");
                }
            }
        });
        final Button[] layoutBtnRef = new Button[1];
        layoutBtnRef[0] = addMenuOption("🎮 按键布局：" + (xboxDirectLayout ? "欧美直通 (A=A / B=B)" : "日系原位 (推荐掌机/FC/SFC)"), "如觉得确认与跳跃键反了请点此切换", false, new Runnable() {
            @Override
            public void run() {
                xboxDirectLayout = !xboxDirectLayout;
                emuPrefs.edit().putBoolean(KEY_LAYOUT, xboxDirectLayout).apply();
                if (layoutBtnRef[0] != null) {
                    layoutBtnRef[0].setText("🎮 按键布局：" + (xboxDirectLayout ? "欧美直通 (A=A / B=B)" : "日系原位 (推荐掌机/FC/SFC)") + "\n如觉得确认与跳跃键反了请点此切换");
                }
            }
        });

        int nextIdx = 6;
        if (isNds) {
            final int ndsIdxPos = nextIdx++;
            final Button[] ndsBtnRef = new Button[1];
            ndsBtnRef[0] = addMenuOption("📱 NDS 双屏布局：" + NDS_LAYOUT_LABELS[ndsLayoutIdx], "左大右小 / 左右并排 / 上下排布", false, new Runnable() {
                @Override
                public void run() {
                    ndsLayoutIdx = (ndsLayoutIdx + 1) % NDS_LAYOUT_VALUES.length;
                    emuPrefs.edit().putInt(KEY_NDS_LAYOUT, ndsLayoutIdx).apply();
                    final String val = NDS_LAYOUT_VALUES[ndsLayoutIdx];
                    if (retroView != null) {
                        retroView.queueEvent(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    LibretroDroid.updateVariable(new Variable("desmume_screens_layout", val, ""));
                                    LibretroDroid.refreshAspectRatio();
                                } catch (Throwable ignored) {}
                            }
                        });
                    }
                    if (ndsBtnRef[0] != null) {
                        ndsBtnRef[0].setText("📱 NDS 双屏布局：" + NDS_LAYOUT_LABELS[ndsLayoutIdx] + "\n左大右小 / 左右并排 / 上下排布");
                    }
                }
            });
        }
        if (isPsx) {
            final int hdIdxPos = nextIdx++;
            final Button[] hdBtnRef = new Button[1];
            hdBtnRef[0] = addMenuOption("✨ PS1 2× 高清增强：" + (psxHdEnabled ? "开启" : "关闭"), "NEON 硬件加速内部分辨率翻倍", false, new Runnable() {
                @Override
                public void run() {
                    psxHdEnabled = !psxHdEnabled;
                    emuPrefs.edit().putBoolean(KEY_PSX_HD, psxHdEnabled).apply();
                    final String val = psxHdEnabled ? "enabled" : "disabled";
                    if (retroView != null) {
                        retroView.queueEvent(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    LibretroDroid.updateVariable(new Variable("pcsx_rearmed_neon_enhancement_enable", val, ""));
                                } catch (Throwable ignored) {}
                            }
                        });
                    }
                    if (hdBtnRef[0] != null) {
                        hdBtnRef[0].setText("✨ PS1 2× 高清增强：" + (psxHdEnabled ? "开启" : "关闭") + "\nNEON 硬件加速内部分辨率翻倍");
                    }
                }
            });
            Integer totalDisksObj = retroView != null ? retroView.runOnGlSync(new Callable<Integer>() {
                @Override
                public Integer call() {
                    return LibretroDroid.availableDisks();
                }
            }, 800) : null;
            final int totalDisks = totalDisksObj != null ? totalDisksObj : 0;
            if (totalDisks > 1) {
                Integer curDiskObj = retroView.runOnGlSync(new Callable<Integer>() {
                    @Override
                    public Integer call() {
                        return LibretroDroid.currentDisk();
                    }
                }, 800);
                final int curDisk = curDiskObj != null ? curDiskObj : 0;
                final int diskIdxPos = nextIdx++;
                addMenuOption("💿 切换光盘：第 " + (curDisk + 1) + " / " + totalDisks + " 碟", "点击切换至下一张光盘（支持多碟 PBP/M3U）", false, new Runnable() {
                    @Override
                    public void run() {
                        final int nextDisk = (curDisk + 1) % totalDisks;
                        if (retroView != null) {
                            retroView.queueEvent(new Runnable() {
                                @Override
                                public void run() {
                                    try { LibretroDroid.changeDisk(nextDisk); } catch (Throwable ignored) {}
                                }
                            });
                        }
                        showHudToast("💿 已切换至第 " + (nextDisk + 1) + " 碟", 2500);
                        renderPauseMenu();
                        setMenuFocus(diskIdxPos);
                    }
                });
            }
        }

        addMenuOption("🔄 重新开始游戏", "重置当前核心", false, new Runnable() {
            @Override
            public void run() {
                if (retroView != null) {
                    retroView.queueEvent(new Runnable() {
                        @Override
                        public void run() {
                            try { LibretroDroid.reset(); } catch (Throwable ignored) {}
                        }
                    });
                }
                resumeFromPauseMenu();
                showHudToast("游戏已重置", 2000);
            }
        });
        addMenuOption("🚪 保存并退出游戏", "自动上传云端自动档与电池存档并返回", false, new Runnable() {
            @Override
            public void run() {
                saveAutoAndExit();
            }
        });

        setMenuFocus(0);
    }

    private void showSaveSlotMenu() {
        uiMode = UI_SUB_MENU;
        controllerDebugView = null;
        resetModal(platformLabel + " · 保存进度", "选择要写入的云存档槽", "保存后会立即上传到手机 NAS");
        for (int i = 1; i <= 4; i++) {
            final String slot = String.valueOf(i);
            String desc = "空槽位";
            for (CloudSaveClient.SaveEntry e : saveListResult.slots) {
                if (slot.equals(e.slot) && e.exists) {
                    desc = "已有档 · " + CloudSaveClient.fmtRelativeTime(e.mtime) + " · " + CloudSaveClient.fmtBytes(e.size);
                    break;
                }
            }
            addMenuOption("💾 存档槽 " + i, desc, i == 1, new Runnable() {
                @Override
                public void run() {
                    performCloudSave(slot, "存档槽 " + slot);
                }
            });
        }
        addMenuOption("← 返回菜单", null, false, new Runnable() {
            @Override
            public void run() {
                uiMode = UI_PAUSE_MENU;
                renderPauseMenu();
            }
        });
        setMenuFocus(0);
    }

    private void performCloudSave(final String slot, final String label) {
        showLoadingView(gameName, "正在序列化并上传「" + label + "」…", -1);
        new Thread(new Runnable() {
            @Override
            public void run() {
                byte[] state = retroView != null ? retroView.runOnGlSync(new Callable<byte[]>() {
                    @Override
                    public byte[] call() {
                        return LibretroDroid.serializeState();
                    }
                }, 4000) : null;
                byte[] sram = retroView != null ? retroView.runOnGlSync(new Callable<byte[]>() {
                    @Override
                    public byte[] call() {
                        return LibretroDroid.serializeSRAM();
                    }
                }, 2000) : null;

                final String ver = state != null ? cloud.uploadSave(saveId, slot, state, "") : null;
                if (sram != null && sram.length > 0) {
                    cloud.uploadSave(gameId + "-battery", "1", sram, "");
                }
                if (ver != null) {
                    saveListResult = cloud.fetchSaveList(saveId, gameId);
                }
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        if (ver != null) {
                            showHudToast("✓ 已保存到云端「" + label + "」", 2800);
                            resumeFromPauseMenu();
                        } else {
                            showHudToast("保存失败，请检查 NAS 连接", 3200);
                            uiMode = UI_PAUSE_MENU;
                            renderPauseMenu();
                        }
                    }
                });
            }
        }, "NovaSaveSlot").start();
    }

    private void showLoadSlotMenu() {
        uiMode = UI_SUB_MENU;
        controllerDebugView = null;
        showLoadingView(gameName, "正在刷新云端存档列表…", -1);
        new Thread(new Runnable() {
            @Override
            public void run() {
                final CloudSaveClient.SaveListResult res = cloud.fetchSaveList(saveId, gameId);
                saveListResult = res;
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        uiMode = UI_SUB_MENU;
                        resetModal(platformLabel + " · 读取进度", "选择要读取的云端存档", "读取后立即恢复该时刻画面");
                        int count = 0;
                        for (final CloudSaveClient.SaveEntry s : res.slots) {
                            if (!s.exists) continue;
                            count++;
                            addMenuOption("☁ " + s.label,
                                    CloudSaveClient.fmtRelativeTime(s.mtime) + " · " + CloudSaveClient.fmtBytes(s.size),
                                    count == 1,
                                    new Runnable() {
                                        @Override
                                        public void run() {
                                            performCloudLoad(s.slot, s.label);
                                        }
                                    });
                        }
                        if (count == 0) {
                            TextView tv = new TextView(GameActivity.this);
                            tv.setText("暂无可读取的云端存档");
                            tv.setTextColor(Color.parseColor("#9C968A"));
                            tv.setPadding(0, dp(4), 0, dp(8));
                            modalCard.addView(tv);
                        }
                        addMenuOption("← 返回菜单", null, false, new Runnable() {
                            @Override
                            public void run() {
                                uiMode = UI_PAUSE_MENU;
                                renderPauseMenu();
                            }
                        });
                        setMenuFocus(0);
                    }
                });
            }
        }, "NovaRefreshLoads").start();
    }

    private void performCloudLoad(final String slot, final String label) {
        showLoadingView(gameName, "正在下载「" + label + "」…", -1);
        new Thread(new Runnable() {
            @Override
            public void run() {
                final byte[] data = cloud.downloadSave(saveId, slot);
                Boolean ok = false;
                if (data != null && data.length > 0 && retroView != null) {
                    ok = retroView.runOnGlSync(new Callable<Boolean>() {
                        @Override
                        public Boolean call() {
                            return LibretroDroid.unserializeState(data);
                        }
                    }, 4000);
                }
                final boolean success = Boolean.TRUE.equals(ok);
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        showHudToast(success ? ("✓ 已读取「" + label + "」") : "读取存档失败（核心版本或数据不匹配）", 3000);
                        resumeFromPauseMenu();
                    }
                });
            }
        }, "NovaLoadSlot").start();
    }

    private void saveAutoAndExit() {
        quitting = true;
        showLoadingView(gameName, "正在自动同步云存档并退出…", -1);
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (retroView != null && gameStarted) {
                        byte[] state = retroView.runOnGlSync(new Callable<byte[]>() {
                            @Override
                            public byte[] call() {
                                return LibretroDroid.serializeState();
                            }
                        }, 3000);
                        byte[] sram = retroView.runOnGlSync(new Callable<byte[]>() {
                            @Override
                            public byte[] call() {
                                return LibretroDroid.serializeSRAM();
                            }
                        }, 2000);
                        if (state != null && state.length > 0) {
                            cloud.uploadSave(saveId, "auto", state, "");
                        }
                        if (sram != null && sram.length > 0) {
                            cloud.uploadSave(gameId + "-battery", "1", sram, "");
                        }
                        int playedSec = (int) Math.min(300, Math.max(0, (SystemClock.elapsedRealtime() - lastPingElapsedMs) / 1000L));
                        lastPingElapsedMs = SystemClock.elapsedRealtime();
                        if (playedSec > 0) cloud.reportPlayPing(gameId, playedSec);
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "saveAutoAndExit err", t);
                }
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        finishAndDestroy();
                    }
                });
            }
        }, "NovaExitSave").start();
    }

    private void finishAndDestroy() {
        quitting = true;
        mainHandler.removeCallbacksAndMessages(null);
        stylusOverlay.release();
        if (retroView != null) {
            retroView.destroyCoreSync();
            glContainer.removeAllViews();
            retroView = null;
        }
        finish();
    }

    // ==================== Input Engine (Gamepad + Remote) ====================

    private boolean isFromGamepad(InputDevice dev, int source, int keyCode) {
        if ((source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                || (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK) {
            return true;
        }
        if (dev != null) {
            int ds = dev.getSources();
            if ((ds & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                    || (ds & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK) {
                return true;
            }
        }
        return KeyEvent.isGamepadButton(keyCode);
    }

    private int mapGamepadKey(int keyCode) {
        if (!xboxDirectLayout) {
            // Nintendo diamond layout (matches LibretroDroid GamepadsManager)
            switch (keyCode) {
                case KeyEvent.KEYCODE_BUTTON_A: return KeyEvent.KEYCODE_BUTTON_B; // bottom -> Retro B
                case KeyEvent.KEYCODE_BUTTON_B: return KeyEvent.KEYCODE_BUTTON_A; // right  -> Retro A
                case KeyEvent.KEYCODE_BUTTON_X: return KeyEvent.KEYCODE_BUTTON_Y; // left   -> Retro Y
                case KeyEvent.KEYCODE_BUTTON_Y: return KeyEvent.KEYCODE_BUTTON_X; // top    -> Retro X
                default: return keyCode;
            }
        }
        return keyCode;
    }

    private static int getPort(InputDevice dev) {
        if (dev != null) {
            int num = dev.getControllerNumber();
            if (num > 0) return Math.min(3, num - 1);
        }
        return 0;
    }

    private void recordKeyDebug(InputDevice dev, int keyCode) {
        if (dev != null && ((dev.getSources() & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                || (dev.getSources() & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK)) {
            connectedPadName = dev.getName();
        }
        lastKeyLabel = KeyEvent.keyCodeToString(keyCode).replace("KEYCODE_", "");
        updateControllerDebugView();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        int action = event.getAction();
        InputDevice dev = event.getDevice();
        boolean fromPad = isFromGamepad(dev, event.getSource(), code);

        if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            recordKeyDebug(dev, code);
        }

        // Ignore volume keys so TV adjusts sound normally
        if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN
                || code == KeyEvent.KEYCODE_VOLUME_MUTE) {
            return super.dispatchKeyEvent(event);
        }

        // 1. Modal / Picker / Pause Menu Navigation
        if (uiMode != UI_PLAYING) {
            if (action == KeyEvent.ACTION_DOWN) {
                switch (code) {
                    case KeyEvent.KEYCODE_DPAD_UP:
                        moveMenuFocus(-1);
                        return true;
                    case KeyEvent.KEYCODE_DPAD_DOWN:
                        moveMenuFocus(1);
                        return true;
                    case KeyEvent.KEYCODE_BUTTON_A:
                    case KeyEvent.KEYCODE_DPAD_CENTER:
                    case KeyEvent.KEYCODE_ENTER:
                        if (event.getRepeatCount() == 0) activateFocusedItem();
                        return true;
                    case KeyEvent.KEYCODE_BUTTON_B:
                    case KeyEvent.KEYCODE_BACK:
                    case KeyEvent.KEYCODE_ESCAPE:
                    case KeyEvent.KEYCODE_BUTTON_MODE:
                    case KeyEvent.KEYCODE_MENU:
                        if (event.getRepeatCount() == 0) {
                            if (uiMode == UI_PAUSE_MENU) {
                                resumeFromPauseMenu();
                            } else if (uiMode == UI_SUB_MENU) {
                                uiMode = UI_PAUSE_MENU;
                                renderPauseMenu();
                            } else if (uiMode == UI_LOADING && !gameStarted) {
                                downloadCancelled.set(true);
                                showSavePickerModal(saveListResult != null ? saveListResult : new CloudSaveClient.SaveListResult());
                            } else if (uiMode == UI_SAVE_PICKER || uiMode == UI_ERROR) {
                                finishAndDestroy();
                            }
                        }
                        return true;
                    default:
                        break;
                }
            }
            if (fromPad || code == KeyEvent.KEYCODE_BUTTON_B || code == KeyEvent.KEYCODE_BACK) {
                return true;
            }
            return super.dispatchKeyEvent(event);
        }

        // 2. Gameplay Mode (UI_PLAYING)
        int port = getPort(dev);

        // Open Pause Menu on Guide button or TV Remote Back/Menu
        if (code == KeyEvent.KEYCODE_BUTTON_MODE || code == KeyEvent.KEYCODE_MENU) {
            if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                openPauseMenu();
            }
            return true;
        }
        if ((code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_ESCAPE) && !fromPad) {
            if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                openPauseMenu();
            }
            return true;
        }

        // Some Bluetooth pads emit KEYCODE_BACK alongside/instead of BUTTON_B: never exit!
        if (code == KeyEvent.KEYCODE_BACK && fromPad) {
            if (action == KeyEvent.ACTION_DOWN) {
                retroView.sendKeyEvent(KeyEvent.ACTION_DOWN, mapGamepadKey(KeyEvent.KEYCODE_BUTTON_B), port);
            } else if (action == KeyEvent.ACTION_UP) {
                retroView.sendKeyEvent(KeyEvent.ACTION_UP, mapGamepadKey(KeyEvent.KEYCODE_BUTTON_B), port);
            }
            return true;
        }

        // Track SELECT + START chord -> open Pause Menu
        if (code == KeyEvent.KEYCODE_BUTTON_SELECT) {
            selectHeld = (action == KeyEvent.ACTION_DOWN);
            if (selectHeld && startHeld) {
                openPauseMenu();
                return true;
            }
        } else if (code == KeyEvent.KEYCODE_BUTTON_START) {
            startHeld = (action == KeyEvent.ACTION_DOWN);
            if (selectHeld && startHeld) {
                openPauseMenu();
                return true;
            }
        }

        // Track digital L2/R2 separately from analog trigger axes (Switch Pro uses digital-only ZL/ZR)
        if (code == KeyEvent.KEYCODE_BUTTON_L2 && !isNds) {
            boolean prev = l2KeyHeld || l2AxisHeld;
            l2KeyHeld = (action == KeyEvent.ACTION_DOWN);
            boolean next = l2KeyHeld || l2AxisHeld;
            if (next != prev && event.getRepeatCount() == 0) {
                retroView.sendKeyEvent(next ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, mapGamepadKey(code), port);
            }
            return true;
        }
        if (code == KeyEvent.KEYCODE_BUTTON_R2 && !isNds) {
            boolean prev = r2KeyHeld || r2AxisHeld;
            r2KeyHeld = (action == KeyEvent.ACTION_DOWN);
            boolean next = r2KeyHeld || r2AxisHeld;
            if (next != prev && event.getRepeatCount() == 0) {
                retroView.sendKeyEvent(next ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, mapGamepadKey(code), port);
            }
            return true;
        }

        // NDS virtual stylus tap via R2 or R3 (THUMBR)
        if (isNds && (code == KeyEvent.KEYCODE_BUTTON_R2 || code == KeyEvent.KEYCODE_BUTTON_THUMBR)) {
            boolean down = (action == KeyEvent.ACTION_DOWN);
            if (code == KeyEvent.KEYCODE_BUTTON_R2) r2KeyHeld = down;
            else r3Held = down;
            updateStylusPressState();
            return true;
        }

        // Map TV remote OK -> A (Jump/Confirm) when testing without a gamepad
        int mappedCode;
        if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
            mappedCode = mapGamepadKey(KeyEvent.KEYCODE_BUTTON_A);
        } else if (isCoreButton(code)) {
            mappedCode = mapGamepadKey(code);
        } else {
            // Consume stray gamepad keys so Android never leaks them
            return fromPad ? true : super.dispatchKeyEvent(event);
        }

        if (event.getRepeatCount() == 0 && (action == KeyEvent.ACTION_DOWN || action == KeyEvent.ACTION_UP)) {
            retroView.sendKeyEvent(action, mappedCode, port);
        }
        return true;
    }

    private static boolean isCoreButton(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
            case KeyEvent.KEYCODE_BUTTON_A:
            case KeyEvent.KEYCODE_BUTTON_B:
            case KeyEvent.KEYCODE_BUTTON_X:
            case KeyEvent.KEYCODE_BUTTON_Y:
            case KeyEvent.KEYCODE_BUTTON_L1:
            case KeyEvent.KEYCODE_BUTTON_R1:
            case KeyEvent.KEYCODE_BUTTON_L2:
            case KeyEvent.KEYCODE_BUTTON_R2:
            case KeyEvent.KEYCODE_BUTTON_THUMBL:
            case KeyEvent.KEYCODE_BUTTON_THUMBR:
            case KeyEvent.KEYCODE_BUTTON_SELECT:
            case KeyEvent.KEYCODE_BUTTON_START:
                return true;
            default:
                return false;
        }
    }

    private void updateStylusPressState() {
        boolean shouldPress = r2KeyHeld || r2AxisHeld || r3Held;
        if (shouldPress != stylusPressing) {
            stylusPressing = shouldPress;
            stylusOverlay.setPressing(shouldPress);
            if (retroView != null) {
                if (shouldPress) {
                    retroView.sendTouchEvent(stylusOverlay.getNormX(), stylusOverlay.getNormY());
                } else {
                    retroView.sendTouchEvent(-1f, -1f);
                }
            }
        }
    }

    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        int src = event.getSource();
        if ((src & InputDevice.SOURCE_JOYSTICK) == 0 && (src & InputDevice.SOURCE_GAMEPAD) == 0) {
            return super.onGenericMotionEvent(event);
        }
        InputDevice dev = event.getDevice();
        if (dev != null) connectedPadName = dev.getName();

        float hatX = event.getAxisValue(MotionEvent.AXIS_HAT_X);
        float hatY = event.getAxisValue(MotionEvent.AXIS_HAT_Y);
        float lx = event.getAxisValue(MotionEvent.AXIS_X);
        float ly = event.getAxisValue(MotionEvent.AXIS_Y);

        if (uiMode != UI_PLAYING) {
            float navY = Math.abs(hatY) > 0.5f ? hatY : ly;
            if (navY < -MENU_STICK_THRESHOLD) {
                moveMenuFocus(-1);
                return true;
            } else if (navY > MENU_STICK_THRESHOLD) {
                moveMenuFocus(1);
                return true;
            }
            return true;
        }

        int port = getPort(dev);
        // D-pad HAT axis (used by almost all Bluetooth/USB gamepads on Android)
        retroView.sendMotionEvent(LibretroDroid.MOTION_SOURCE_DPAD, hatX, hatY, port);

        // Left analog stick -> analog + digital direction fallback for retro cores
        float dlx = Math.abs(lx) > STICK_DEADZONE ? lx : 0f;
        float dly = Math.abs(ly) > STICK_DEADZONE ? ly : 0f;
        retroView.sendMotionEvent(LibretroDroid.MOTION_SOURCE_ANALOG_LEFT, dlx, dly, port);

        boolean sUp = dly < -0.45f;
        boolean sDown = dly > 0.45f;
        boolean sLeft = dlx < -0.45f;
        boolean sRight = dlx > 0.45f;
        if (sUp != leftStickUp) {
            leftStickUp = sUp;
            retroView.sendKeyEvent(sUp ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_UP, port);
        }
        if (sDown != leftStickDown) {
            leftStickDown = sDown;
            retroView.sendKeyEvent(sDown ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_DOWN, port);
        }
        if (sLeft != leftStickLeft) {
            leftStickLeft = sLeft;
            retroView.sendKeyEvent(sLeft ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_LEFT, port);
        }
        if (sRight != leftStickRight) {
            leftStickRight = sRight;
            retroView.sendKeyEvent(sRight ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_RIGHT, port);
        }

        // Right analog stick -> NDS virtual stylus cursor
        float rz = event.getAxisValue(MotionEvent.AXIS_RZ);
        float z = event.getAxisValue(MotionEvent.AXIS_Z);
        if (Math.abs(z) < 0.05f && Math.abs(rz) < 0.05f) {
            float rx = event.getAxisValue(MotionEvent.AXIS_RX);
            float ry = event.getAxisValue(MotionEvent.AXIS_RY);
            if (Math.abs(rx) > STICK_DEADZONE || Math.abs(ry) > STICK_DEADZONE) {
                z = rx;
                rz = ry;
            }
        }
        rightStickX = z;
        rightStickY = rz;
        if (!isNds) {
            retroView.sendMotionEvent(
                    LibretroDroid.MOTION_SOURCE_ANALOG_RIGHT,
                    Math.abs(z) > STICK_DEADZONE ? z : 0f,
                    Math.abs(rz) > STICK_DEADZONE ? rz : 0f,
                    port
            );
        }

        // Analog triggers -> L2 / R2 (OR'd with digital key flags so Switch Pro ZR never drops during stick drag!)
        float lt = Math.max(event.getAxisValue(MotionEvent.AXIS_LTRIGGER), event.getAxisValue(MotionEvent.AXIS_BRAKE));
        float rt = Math.max(event.getAxisValue(MotionEvent.AXIS_RTRIGGER), event.getAxisValue(MotionEvent.AXIS_GAS));
        boolean prevL2 = l2KeyHeld || l2AxisHeld;
        l2AxisHeld = lt > TRIGGER_THRESHOLD;
        boolean nextL2 = l2KeyHeld || l2AxisHeld;
        if (nextL2 != prevL2) {
            retroView.sendKeyEvent(nextL2 ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BUTTON_L2, port);
        }
        boolean prevR2 = r2KeyHeld || r2AxisHeld;
        r2AxisHeld = rt > TRIGGER_THRESHOLD;
        boolean nextR2 = r2KeyHeld || r2AxisHeld;
        if (nextR2 != prevR2) {
            if (isNds) {
                updateStylusPressState();
            } else {
                retroView.sendKeyEvent(nextR2 ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BUTTON_R2, port);
            }
        }
        return true;
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (retroView != null && gameStarted && !quitting) {
            retroView.setCorePaused(true);
            // Quick local emergency backup in case TV kills app in background
            final byte[] st = retroView.runOnGlSync(new Callable<byte[]>() {
                @Override
                public byte[] call() {
                    return LibretroDroid.serializeState();
                }
            }, 1500);
            if (st != null && st.length > 0) {
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            File dir = getExternalFilesDir("autosave");
                            if (dir != null) {
                                if (!dir.exists()) //noinspection ResultOfMethodCallIgnored
                                    dir.mkdirs();
                                FileOutputStream fos = new FileOutputStream(new File(dir, saveId + ".state"));
                                fos.write(st);
                                fos.close();
                            }
                        } catch (Throwable ignored) {}
                    }
                }).start();
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersiveMode();
        if (retroView != null && uiMode == UI_PLAYING && !quitting) {
            retroView.setCorePaused(false);
        }
    }

    @Override
    protected void onDestroy() {
        if (!quitting) {
            quitting = true;
            mainHandler.removeCallbacksAndMessages(null);
            stylusOverlay.release();
            if (retroView != null) {
                retroView.destroyCoreSync();
                retroView = null;
            }
        }
        super.onDestroy();
    }
}
