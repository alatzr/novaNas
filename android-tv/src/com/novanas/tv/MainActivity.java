package com.novanas.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * NovaNAS TV — Dedicated Android TV client tuned for 72" TCL Smart TVs.
 *
 * Remote Control Features:
 *  - Focus Mode (default): Hardware D-Pad -> NovaNAS 2D Spatial Focus Engine + Video OSD
 *  - Virtual Mouse Mode: Toggle via Menu or Long-Press OK -> smooth 60fps Champagne cursor
 *  - Native Fullscreen HTML5 Video + Keep Screen On
 *  - Persistent Cookies + Multi-Entry Server Switcher (LAN / Cloudflare / Custom)
 */
public class MainActivity extends Activity {

    private static final String PREFS_NAME = "novanas_tv_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_START_PATH = "start_path";
    private static final String KEY_TEXT_ZOOM = "text_zoom";

    private static final String DEFAULT_LAN_URL = "http://192.168.1.222:8888";
    private static final String DEFAULT_WAN_URL = "https://gdynas.top";
    private static final String APP_VERSION = "2.2.0";
    private long lastStickNavMs = 0L;
    private boolean launchedNativeGame = false;

    private FrameLayout rootLayout;
    private WebView webView;
    private PointerOverlayView pointerView;
    private FrameLayout fullscreenContainer;
    private View customVideoView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    private LinearLayout splashOverlay;
    private ProgressBar topProgress;
    private LinearLayout errorOverlay;
    private TextView errorMsgView;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean pointerMode = false;
    private boolean castMode = false;
    private boolean pageLoadedOnce = false;
    private boolean textInputActive = false;
    private boolean jsNavInFlight = false;
    private long lastDpadMs = 0L;

    // Virtual mouse continuous movement state
    private int holdDx = 0;
    private int holdDy = 0;
    private long holdStartMs = 0L;
    private final Runnable pointerTicker = new Runnable() {
        @Override
        public void run() {
            if (!pointerMode || (holdDx == 0 && holdDy == 0)) return;
            long held = SystemClock.uptimeMillis() - holdStartMs;
            float speed = held < 220 ? 14f : (held < 650 ? 24f : 38f);
            pointerView.moveBy(holdDx * speed, holdDy * speed);

            // Auto-scroll WebView smoothly when cursor reaches top/bottom 12%
            int h = pointerView.getHeight();
            if (h > 0) {
                float y = pointerView.getCursorY();
                if (holdDy < 0 && y < h * 0.12f) {
                    webView.scrollBy(0, (int) (-speed * 1.4f));
                } else if (holdDy > 0 && y > h * 0.88f) {
                    webView.scrollBy(0, (int) (speed * 1.4f));
                }
            }
            mainHandler.postDelayed(this, 16);
        }
    };

    // Long-press OK -> Open Quick Menu (crucial for minimalist TCL remotes without Menu key)
    private boolean okDown = false;
    private boolean okLongPressTriggered = false;
    private final Runnable okLongPressTask = new Runnable() {
        @Override
        public void run() {
            if (okDown) {
                okLongPressTriggered = true;
                openQuickMenuOrNative();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyImmersiveMode();
        buildUi();
        setupWebView();
        loadConfiguredServer();
    }

    private void applyImmersiveMode() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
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

    private void buildUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#090A0F"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#090A0F"));
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top subtle gold loading progress bar
        topProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        topProgress.setMax(100);
        topProgress.setVisibility(View.GONE);
        FrameLayout.LayoutParams progLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(4));
        progLp.gravity = Gravity.TOP;
        rootLayout.addView(topProgress, progLp);

        // Obsidian launch splash overlay
        splashOverlay = new LinearLayout(this);
        splashOverlay.setOrientation(LinearLayout.VERTICAL);
        splashOverlay.setGravity(Gravity.CENTER);
        splashOverlay.setBackgroundColor(Color.parseColor("#090A0F"));

        TextView logo = new TextView(this);
        logo.setText("✦ NovaNAS TV");
        logo.setTextColor(Color.parseColor("#D4B483"));
        logo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 34);
        logo.setGravity(Gravity.CENTER);
        splashOverlay.addView(logo);

        TextView sub = new TextView(this);
        sub.setText("正在连接家庭 NAS 服务器…");
        sub.setTextColor(Color.parseColor("#B8B2A6"));
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        sub.setPadding(0, dp(12), 0, dp(22));
        sub.setGravity(Gravity.CENTER);
        splashOverlay.addView(sub);

        ProgressBar spinner = new ProgressBar(this);
        splashOverlay.addView(spinner);

        rootLayout.addView(splashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Offline / Connection Error Recovery Overlay (fully D-Pad navigable)
        errorOverlay = new LinearLayout(this);
        errorOverlay.setOrientation(LinearLayout.VERTICAL);
        errorOverlay.setGravity(Gravity.CENTER);
        errorOverlay.setBackgroundColor(Color.parseColor("#090A0F"));
        errorOverlay.setPadding(dp(48), dp(36), dp(48), dp(36));
        errorOverlay.setVisibility(View.GONE);

        TextView errTitle = new TextView(this);
        errTitle.setText("无法连接到 NovaNAS 服务器");
        errTitle.setTextColor(Color.parseColor("#F5F2EB"));
        errTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        errTitle.setGravity(Gravity.CENTER);
        errorOverlay.addView(errTitle);

        errorMsgView = new TextView(this);
        errorMsgView.setTextColor(Color.parseColor("#D4B483"));
        errorMsgView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        errorMsgView.setPadding(0, dp(12), 0, dp(26));
        errorMsgView.setGravity(Gravity.CENTER);
        errorOverlay.addView(errorMsgView);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER);

        Button retryBtn = makeTvButton("↻ 重新连接", true);
        retryBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                errorOverlay.setVisibility(View.GONE);
                splashOverlay.setVisibility(View.VISIBLE);
                loadConfiguredServer();
            }
        });
        btnRow.addView(retryBtn);

        View spacer = new View(this);
        btnRow.addView(spacer, new LinearLayout.LayoutParams(dp(18), 1));

        Button cfgBtn = makeTvButton("🌐 切换服务器地址", false);
        cfgBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showServerSettingsDialog();
            }
        });
        btnRow.addView(cfgBtn);

        errorOverlay.addView(btnRow);
        rootLayout.addView(errorOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Fullscreen HTML5 Video Container
        fullscreenContainer = new FrameLayout(this);
        fullscreenContainer.setBackgroundColor(Color.BLACK);
        fullscreenContainer.setVisibility(View.GONE);
        rootLayout.addView(fullscreenContainer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Native Virtual Mouse Cursor Overlay (topmost)
        pointerView = new PointerOverlayView(this);
        pointerView.setVisibility(View.GONE);
        rootLayout.addView(pointerView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(rootLayout);
    }

    private Button makeTvButton(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(primary ? Color.parseColor("#0B0C10") : Color.parseColor("#F5F2EB"));
        b.setPadding(dp(26), dp(14), dp(26), dp(14));
        b.setFocusable(true);
        b.setFocusableInTouchMode(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(12));
        bg.setColor(primary ? Color.parseColor("#D4B483") : Color.parseColor("#1D1F2A"));
        bg.setStroke(dp(2), Color.parseColor("#D4B483"));
        b.setBackground(bg);
        return b;
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    private void setupWebView() {
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setSupportMultipleWindows(false);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        int savedZoom = getPrefs().getInt(KEY_TEXT_ZOOM, 100);
        ws.setTextZoom(savedZoom);

        String ua = ws.getUserAgentString();
        ws.setUserAgentString((ua != null ? ua : "") + " NovaNASTV/" + APP_VERSION + " (TCL72)");

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cm.setAcceptThirdPartyCookies(webView, true);
        }

        webView.addJavascriptInterface(new TvJsBridge(), "NovaNASTV");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoadedOnce = true;
                splashOverlay.setVisibility(View.GONE);
                errorOverlay.setVisibility(View.GONE);
                topProgress.setVisibility(View.GONE);
                try {
                    CookieManager.getInstance().flush();
                } catch (Throwable ignored) {}
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    CharSequence desc = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null)
                            ? error.getDescription() : "网络连接失败";
                    showConnectionError(getServerBaseUrl(), String.valueOf(desc));
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Allow self-signed / LAN certificates if user configured custom HTTPS
                handler.proceed();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    topProgress.setVisibility(View.VISIBLE);
                    topProgress.setProgress(newProgress);
                } else {
                    topProgress.setVisibility(View.GONE);
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customVideoView != null) {
                    onHideCustomView();
                }
                customVideoView = view;
                customViewCallback = callback;
                fullscreenContainer.removeAllViews();
                fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
                fullscreenContainer.setVisibility(View.VISIBLE);
                webView.setVisibility(View.INVISIBLE);
                setKeepScreenOnFlag(true);
                applyImmersiveMode();
            }

            @Override
            public void onHideCustomView() {
                if (customVideoView == null) return;
                fullscreenContainer.setVisibility(View.GONE);
                fullscreenContainer.removeAllViews();
                customVideoView = null;
                if (customViewCallback != null) {
                    try {
                        customViewCallback.onCustomViewHidden();
                    } catch (Throwable ignored) {}
                    customViewCallback = null;
                }
                webView.setVisibility(View.VISIBLE);
                applyImmersiveMode();
            }
        });
    }

    private void showConnectionError(final String url, final String reason) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                splashOverlay.setVisibility(View.GONE);
                errorMsgView.setText("当前地址：" + url + "\n错误详情：" + reason + "\n请确认电视与手机 NAS 在同一局域网，或点击下方切换地址。");
                errorOverlay.setVisibility(View.VISIBLE);
                errorOverlay.requestFocus();
            }
        });
    }

    private SharedPreferences getPrefs() {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    }

    private String getServerBaseUrl() {
        String saved = getPrefs().getString(KEY_SERVER_URL, DEFAULT_LAN_URL);
        if (saved == null || saved.trim().isEmpty()) return DEFAULT_LAN_URL;
        saved = saved.trim();
        while (saved.endsWith("/")) saved = saved.substring(0, saved.length() - 1);
        return saved;
    }

    private String getStartPath() {
        String p = getPrefs().getString(KEY_START_PATH, "/?tv=1");
        if (p == null || p.trim().isEmpty()) return "/?tv=1";
        return p.startsWith("/") ? p : ("/" + p);
    }

    private void loadConfiguredServer() {
        String fullUrl = getServerBaseUrl() + getStartPath();
        webView.loadUrl(fullUrl);
    }

    private void setKeepScreenOnFlag(final boolean keep) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                if (keep) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            }
        });
    }

    private void setPointerModeInternal(final boolean enabled) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                pointerMode = enabled;
                holdDx = 0;
                holdDy = 0;
                mainHandler.removeCallbacks(pointerTicker);
                pointerView.setPointerVisible(enabled);
                webView.evaluateJavascript(
                        "window.__novanasTvSetPointerMode && window.__novanasTvSetPointerMode(" + (enabled ? "true" : "false") + ");",
                        null
                );
            }
        });
    }

    private void dispatchPointerClick() {
        final float x = pointerView.getCursorX();
        final float y = pointerView.getCursorY();
        pointerView.pulseClick();
        long downTime = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
        MotionEvent up = MotionEvent.obtain(downTime, downTime + 45, MotionEvent.ACTION_UP, x, y, 0);
        webView.dispatchTouchEvent(down);
        webView.dispatchTouchEvent(up);
        down.recycle();
        up.recycle();
    }

    private void sendJsAction(final String action) {
        final boolean isDir = "up".equals(action) || "down".equals(action) || "left".equals(action) || "right".equals(action);
        if (isDir) {
            long now = SystemClock.uptimeMillis();
            if ((jsNavInFlight && (now - lastDpadMs < 350L)) || (now - lastDpadMs < 65L)) {
                return; // Drop queued repeats so focus stops the instant you release the button
            }
            lastDpadMs = now;
            jsNavInFlight = true;
        }
        final String js = "(function(){return window.__novanasTvKey ? window.__novanasTvKey('" + action + "') : 'none';})()";
        webView.evaluateJavascript(js, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (isDir) jsNavInFlight = false;
                String v = value == null ? "" : value.replace("\"", "").trim();
                textInputActive = "input".equals(v);
                if ("none".equals(v) && "menu".equals(action)) {
                    showNativeQuickDialog();
                } else if ("none".equals(v) && "back".equals(action)) {
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        showNativeQuickDialog();
                    }
                }
            }
        });
    }

    private void openQuickMenuOrNative() {
        if (errorOverlay.getVisibility() == View.VISIBLE || !pageLoadedOnce) {
            showNativeQuickDialog();
            return;
        }
        if (pointerMode) {
            // In virtual mouse mode, Menu immediately opens native control dialog so switching back is 1-click!
            showNativeQuickDialog();
            return;
        }
        sendJsAction("menu");
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        int action = event.getAction();
        int src = event.getSource();
        boolean fromGamepad = ((src & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD)
                || ((src & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK)
                || KeyEvent.isGamepadButton(code);

        // During PC LAN Cast, forward ALL Bluetooth/USB gamepad inputs straight to WebRTC DataChannel.
        // Handle fullscreen video & virtual mouse mode BEFORE generic gamepad D-pad/UI mapping!
        if (fromGamepad && !castMode && errorOverlay.getVisibility() != View.VISIBLE
                && customVideoView == null && !pointerMode) {
            if (code == KeyEvent.KEYCODE_BUTTON_A) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    sendJsAction("ok");
                }
                return true;
            }
            if (code == KeyEvent.KEYCODE_BUTTON_B) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    sendJsAction("back");
                }
                return true;
            }
            if (code == KeyEvent.KEYCODE_BUTTON_START || code == KeyEvent.KEYCODE_BUTTON_MODE) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    openQuickMenuOrNative();
                }
                return true;
            }
            if (KeyEvent.isGamepadButton(code)) {
                return true;
            }
        }
        if (fromGamepad && castMode) {
            return super.dispatchKeyEvent(event);
        }
        if (fromGamepad && errorOverlay.getVisibility() == View.VISIBLE) {
            return super.dispatchKeyEvent(event);
        }
        if (fromGamepad && customVideoView != null) {
            if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                if (code == KeyEvent.KEYCODE_BUTTON_B) {
                    sendJsAction("back");
                    return true;
                }
                if (code == KeyEvent.KEYCODE_BUTTON_A) {
                    sendJsAction("play_pause");
                    return true;
                }
                if (code == KeyEvent.KEYCODE_BUTTON_L1) { sendJsAction("rw"); return true; }
                if (code == KeyEvent.KEYCODE_BUTTON_R1) { sendJsAction("ff"); return true; }
            }
            if (code == KeyEvent.KEYCODE_BUTTON_START || code == KeyEvent.KEYCODE_BUTTON_MODE) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) openQuickMenuOrNative();
                return true;
            }
        }
        if (fromGamepad && pointerMode) {
            if (code == KeyEvent.KEYCODE_BUTTON_START || code == KeyEvent.KEYCODE_BUTTON_MODE) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) openQuickMenuOrNative();
                return true;
            }
            if (code == KeyEvent.KEYCODE_BUTTON_A) {
                code = KeyEvent.KEYCODE_DPAD_CENTER;
            } else if (code == KeyEvent.KEYCODE_BUTTON_B) {
                code = KeyEvent.KEYCODE_BACK;
            }
        }

        // Let native dialogs or offline recovery overlay handle D-pad natively
        if (errorOverlay.getVisibility() == View.VISIBLE) {
            if (action == KeyEvent.ACTION_DOWN && (code == KeyEvent.KEYCODE_MENU || code == KeyEvent.KEYCODE_SETTINGS)) {
                showServerSettingsDialog();
                return true;
            }
            return super.dispatchKeyEvent(event);
        }

        // Menu / Settings / Info keys on TCL remotes -> Quick Panel
        if (code == KeyEvent.KEYCODE_MENU || code == KeyEvent.KEYCODE_SETTINGS
                || code == KeyEvent.KEYCODE_INFO || code == KeyEvent.KEYCODE_BOOKMARK) {
            if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                openQuickMenuOrNative();
            }
            return true;
        }

        // Native HTML5 Fullscreen video active
        if (customVideoView != null) {
            if (action == KeyEvent.ACTION_DOWN) {
                if (code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_ESCAPE) {
                    mainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            if (customVideoView != null) {
                                fullscreenContainer.setVisibility(View.GONE);
                                fullscreenContainer.removeAllViews();
                                customVideoView = null;
                                if (customViewCallback != null) {
                                    try { customViewCallback.onCustomViewHidden(); } catch (Throwable ignored) {}
                                    customViewCallback = null;
                                }
                                webView.setVisibility(View.VISIBLE);
                            }
                        }
                    });
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                    sendJsAction("play_pause");
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_RIGHT || code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                    sendJsAction("ff");
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_MEDIA_REWIND) {
                    sendJsAction("rw");
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_CHANNEL_UP) {
                    sendJsAction("ch_up");
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_DOWN || code == KeyEvent.KEYCODE_CHANNEL_DOWN) {
                    sendJsAction("ch_down");
                    return true;
                }
            }
            return super.dispatchKeyEvent(event);
        }

        // Virtual Mouse Mode D-Pad handling
        if (pointerMode) {
            if (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN
                    || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT) {
                if (action == KeyEvent.ACTION_DOWN) {
                    if (event.getRepeatCount() == 0) {
                        holdDx = (code == KeyEvent.KEYCODE_DPAD_RIGHT ? 1 : (code == KeyEvent.KEYCODE_DPAD_LEFT ? -1 : 0));
                        holdDy = (code == KeyEvent.KEYCODE_DPAD_DOWN ? 1 : (code == KeyEvent.KEYCODE_DPAD_UP ? -1 : 0));
                        holdStartMs = SystemClock.uptimeMillis();
                        mainHandler.removeCallbacks(pointerTicker);
                        mainHandler.post(pointerTicker);
                    }
                } else if (action == KeyEvent.ACTION_UP) {
                    holdDx = 0;
                    holdDy = 0;
                    mainHandler.removeCallbacks(pointerTicker);
                }
                return true;
            }
            if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    okDown = true;
                    okLongPressTriggered = false;
                    mainHandler.postDelayed(okLongPressTask, 650);
                } else if (action == KeyEvent.ACTION_UP) {
                    mainHandler.removeCallbacks(okLongPressTask);
                    if (okDown && !okLongPressTriggered) {
                        dispatchPointerClick();
                    }
                    okDown = false;
                }
                return true;
            }
            if (code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_ESCAPE) {
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    sendJsAction("back");
                }
                return true;
            }
            return super.dispatchKeyEvent(event);
        }

        // Focus Mode (default): Long-press OK detection + clean JS spatial navigation dispatch
        if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
            if (textInputActive) {
                // Allow Android TV soft keyboard / input box to submit normally
                return super.dispatchKeyEvent(event);
            }
            if (action == KeyEvent.ACTION_DOWN) {
                if (event.getRepeatCount() == 0) {
                    okDown = true;
                    okLongPressTriggered = false;
                    mainHandler.postDelayed(okLongPressTask, 650);
                }
                return true;
            } else if (action == KeyEvent.ACTION_UP) {
                mainHandler.removeCallbacks(okLongPressTask);
                if (okDown && !okLongPressTriggered) {
                    sendJsAction("ok");
                }
                okDown = false;
                return true;
            }
        }

        if (action == KeyEvent.ACTION_DOWN) {
            switch (code) {
                case KeyEvent.KEYCODE_DPAD_UP:
                    textInputActive = false;
                    sendJsAction("up");
                    return true;
                case KeyEvent.KEYCODE_DPAD_DOWN:
                    textInputActive = false;
                    sendJsAction("down");
                    return true;
                case KeyEvent.KEYCODE_DPAD_LEFT:
                    if (textInputActive) return super.dispatchKeyEvent(event);
                    sendJsAction("left");
                    return true;
                case KeyEvent.KEYCODE_DPAD_RIGHT:
                    if (textInputActive) return super.dispatchKeyEvent(event);
                    sendJsAction("right");
                    return true;
                case KeyEvent.KEYCODE_BACK:
                case KeyEvent.KEYCODE_ESCAPE:
                    textInputActive = false;
                    if (event.getRepeatCount() == 0) sendJsAction("back");
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                    sendJsAction("play_pause");
                    return true;
                case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                    sendJsAction("ff");
                    return true;
                case KeyEvent.KEYCODE_MEDIA_REWIND:
                    sendJsAction("rw");
                    return true;
                case KeyEvent.KEYCODE_CHANNEL_UP:
                    sendJsAction("ch_up");
                    return true;
                case KeyEvent.KEYCODE_CHANNEL_DOWN:
                    sendJsAction("ch_down");
                    return true;
                default:
                    break;
            }
        } else if (action == KeyEvent.ACTION_UP) {
            if (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN
                    || (!textInputActive && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT))
                    || code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_ESCAPE) {
                return true;
            }
        }

        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        if (!castMode && errorOverlay.getVisibility() != View.VISIBLE && customVideoView == null) {
            int src = event.getSource();
            if ((src & InputDevice.SOURCE_JOYSTICK) != 0 || (src & InputDevice.SOURCE_GAMEPAD) != 0) {
                float hatX = event.getAxisValue(MotionEvent.AXIS_HAT_X);
                float hatY = event.getAxisValue(MotionEvent.AXIS_HAT_Y);
                float lx = event.getAxisValue(MotionEvent.AXIS_X);
                float ly = event.getAxisValue(MotionEvent.AXIS_Y);
                float dx = Math.abs(hatX) > 0.5f ? hatX : lx;
                float dy = Math.abs(hatY) > 0.5f ? hatY : ly;
                if (pointerMode) {
                    float mdx = Math.abs(dx) > 0.25f ? dx : 0f;
                    float mdy = Math.abs(dy) > 0.25f ? dy : 0f;
                    if (mdx != 0f || mdy != 0f) {
                        holdDx = mdx > 0.25f ? 1 : (mdx < -0.25f ? -1 : 0);
                        holdDy = mdy > 0.25f ? 1 : (mdy < -0.25f ? -1 : 0);
                        holdStartMs = SystemClock.uptimeMillis();
                        mainHandler.removeCallbacks(pointerTicker);
                        mainHandler.post(pointerTicker);
                    } else {
                        holdDx = 0;
                        holdDy = 0;
                        mainHandler.removeCallbacks(pointerTicker);
                    }
                    return true;
                }
                String dir = null;
                if (Math.abs(dy) >= Math.abs(dx)) {
                    if (dy < -0.55f) dir = "up";
                    else if (dy > 0.55f) dir = "down";
                } else {
                    if (dx < -0.55f) dir = "left";
                    else if (dx > 0.55f) dir = "right";
                }
                if (dir != null) {
                    long now = SystemClock.uptimeMillis();
                    if (now - lastStickNavMs >= 180L) {
                        lastStickNavMs = now;
                        sendJsAction(dir);
                    }
                    return true;
                }
            }
        }
        return super.onGenericMotionEvent(event);
    }

    private void showNativeQuickDialog() {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                long cacheBytes = CloudSaveClient.getRomCacheBytes(MainActivity.this);
                String cacheMb = String.format(java.util.Locale.US, "%.1f MB", cacheBytes / (1024.0 * 1024.0));
                String[] items = new String[]{
                        pointerMode ? "🎯 切换回「方向键选焦模式」" : "🖱️ 切换为「遥控器虚拟鼠标模式」",
                        "🏠 回到 NovaNAS 主桌面",
                        "🎬 打开客厅影院专版 (/tv.html)",
                        "🔎 调整 72寸屏幕字体缩放（当前 " + getPrefs().getInt(KEY_TEXT_ZOOM, 100) + "%）",
                        "🧹 清理本地游戏 ROM 缓存（当前 " + cacheMb + "）",
                        "🌐 切换 NAS 服务器地址",
                        "🔄 刷新当前页面",
                        "✕ 退出 NovaNAS TV"
                };
                new AlertDialog.Builder(MainActivity.this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                        .setTitle("NovaNAS TV 快捷控制台")
                        .setItems(items, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                switch (which) {
                                    case 0:
                                        final boolean next = !pointerMode;
                                        setPointerModeInternal(next);
                                        Toast.makeText(MainActivity.this,
                                                next ? "已开启虚拟鼠标（菜单键切回）" : "已切换回方向键选焦模式",
                                                Toast.LENGTH_SHORT).show();
                                        break;
                                    case 1:
                                        getPrefs().edit().putString(KEY_START_PATH, "/?tv=1").apply();
                                        webView.loadUrl(getServerBaseUrl() + "/?tv=1");
                                        break;
                                    case 2:
                                        webView.loadUrl(getServerBaseUrl() + "/tv.html");
                                        break;
                                    case 3:
                                        showZoomDialog();
                                        break;
                                    case 4:
                                        long freed = CloudSaveClient.clearRomCache(MainActivity.this);
                                        Toast.makeText(MainActivity.this,
                                                "已清理本地 ROM 缓存 " + CloudSaveClient.fmtBytes(freed),
                                                Toast.LENGTH_SHORT).show();
                                        break;
                                    case 5:
                                        showServerSettingsDialog();
                                        break;
                                    case 6:
                                        webView.reload();
                                        break;
                                    case 7:
                                        finish();
                                        break;
                                    default:
                                        break;
                                }
                            }
                        })
                        .setNegativeButton("关闭", null)
                        .show();
            }
        });
    }

    private void showZoomDialog() {
        final int[] presets = new int[]{100, 110, 120, 130};
        String[] labels = new String[]{
                "100% · 标准桌面密度",
                "110% · 72寸客厅推荐（默认）",
                "120% · 舒适大字",
                "130% · 超大护眼字体"
        };
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("72寸大屏缩放设置")
                .setItems(labels, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        int z = presets[which];
                        getPrefs().edit().putInt(KEY_TEXT_ZOOM, z).apply();
                        webView.getSettings().setTextZoom(z);
                        Toast.makeText(MainActivity.this, "已应用 " + z + "% 缩放", Toast.LENGTH_SHORT).show();
                    }
                })
                .show();
    }

    private void showServerSettingsDialog() {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                LinearLayout box = new LinearLayout(MainActivity.this);
                box.setOrientation(LinearLayout.VERTICAL);
                box.setPadding(dp(24), dp(16), dp(24), dp(8));

                TextView tip = new TextView(MainActivity.this);
                tip.setText("选择或输入 NovaNAS 地址（支持局域网 / Cloudflare / 京东云）：");
                tip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
                tip.setPadding(0, 0, 0, dp(10));
                box.addView(tip);

                final EditText input = new EditText(MainActivity.this);
                input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
                input.setText(getServerBaseUrl());
                input.setSingleLine(true);
                box.addView(input);

                new AlertDialog.Builder(MainActivity.this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                        .setTitle("NovaNAS 服务器地址")
                        .setView(box)
                        .setPositiveButton("保存并连接", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                String u = input.getText().toString().trim();
                                if (!u.startsWith("http://") && !u.startsWith("https://")) {
                                    u = "http://" + u;
                                }
                                while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
                                getPrefs().edit().putString(KEY_SERVER_URL, u).apply();
                                errorOverlay.setVisibility(View.GONE);
                                splashOverlay.setVisibility(View.VISIBLE);
                                loadConfiguredServer();
                            }
                        })
                        .setNeutralButton("局域网默认 (.222)", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                getPrefs().edit().putString(KEY_SERVER_URL, DEFAULT_LAN_URL).apply();
                                errorOverlay.setVisibility(View.GONE);
                                splashOverlay.setVisibility(View.VISIBLE);
                                loadConfiguredServer();
                            }
                        })
                        .setNegativeButton("Cloudflare 域名", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                getPrefs().edit().putString(KEY_SERVER_URL, DEFAULT_WAN_URL).apply();
                                errorOverlay.setVisibility(View.GONE);
                                splashOverlay.setVisibility(View.VISIBLE);
                                loadConfiguredServer();
                            }
                        })
                        .show();
            }
        });
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (launchedNativeGame) {
            launchedNativeGame = false;
            mainHandler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.evaluateJavascript("window.__novanasRefreshGames && window.__novanasRefreshGames();", null);
                    }
                }
            }, 350);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        mainHandler.removeCallbacks(pointerTicker);
        mainHandler.removeCallbacks(okLongPressTask);
        try { CookieManager.getInstance().flush(); } catch (Throwable ignored) {}
    }

    @Override
    protected void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    /**
     * JS Bridge exposed as window.NovaNASTV inside WebView.
     */
    private class TvJsBridge {
        @JavascriptInterface
        public void openServerSettings() {
            showServerSettingsDialog();
        }

        @JavascriptInterface
        public void setPointerMode(boolean enabled) {
            setPointerModeInternal(enabled);
        }

        @JavascriptInterface
        public void setKeepScreenOn(boolean keep) {
            setKeepScreenOnFlag(keep);
        }

        @JavascriptInterface
        public void setCastMode(final boolean active) {
            castMode = active;
            setKeepScreenOnFlag(active);
            if (active) {
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.setFocusable(true);
                        webView.setFocusableInTouchMode(true);
                        webView.requestFocus();
                    }
                });
            }
        }

        @JavascriptInterface
        public void exitApp() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    finish();
                }
            });
        }

        @JavascriptInterface
        public String getServerUrl() {
            return getServerBaseUrl();
        }

        @JavascriptInterface
        public String getAppVersion() {
            return APP_VERSION;
        }

        @JavascriptInterface
        public String getNativeCores() {
            return "gba,gb,gbc,nds,nes,fc,snes,sfc,psx,ps1";
        }

        @JavascriptInterface
        public void launchNativeGame(final String gameJson) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        JSONObject obj = new JSONObject(gameJson);
                        String base = getServerBaseUrl();
                        String ck = "";
                        try {
                            CookieManager cm = CookieManager.getInstance();
                            String got = cm.getCookie(base);
                            if (got != null) ck = got;
                        } catch (Throwable ignored) {}

                        Intent intent = new Intent(MainActivity.this, GameActivity.class);
                        intent.putExtra(GameActivity.EXTRA_GAME_ID, obj.optString("id", ""));
                        intent.putExtra(GameActivity.EXTRA_SAVE_ID, obj.optString("save_id", obj.optString("id", "")));
                        intent.putExtra(GameActivity.EXTRA_GAME_NAME, obj.optString("name", "复古游戏"));
                        intent.putExtra(GameActivity.EXTRA_CORE, obj.optString("core", "gba"));
                        intent.putExtra(GameActivity.EXTRA_PLATFORM, obj.optString("platform", ""));
                        intent.putExtra(GameActivity.EXTRA_ROM_PATH, obj.optString("path", ""));
                        intent.putExtra(GameActivity.EXTRA_FILENAME, obj.optString("filename", ""));
                        intent.putExtra(GameActivity.EXTRA_ROM_REV, obj.optString("rom_rev", "0"));
                        intent.putExtra(GameActivity.EXTRA_BASE_URL, base);
                        intent.putExtra(GameActivity.EXTRA_COOKIE, ck);
                        launchedNativeGame = true;
                        startActivity(intent);
                    } catch (Throwable t) {
                        Toast.makeText(MainActivity.this, "启动原生游戏失败: " + t.getMessage(), Toast.LENGTH_LONG).show();
                    }
                }
            });
        }
    }
}
