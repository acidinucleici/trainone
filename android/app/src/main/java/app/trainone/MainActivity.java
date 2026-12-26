package app.trainone;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * TrainOne per Android: la stessa web app della versione iPhone, servita dagli asset dell'APK
 * all'indirizzo https://appassets.androidplatform.net/ e collegata alle funzioni native
 * (schermo acceso, notifica a fine recupero, vibrazione, condivisione) con lo stesso "ponte"
 * window.webkit.messageHandlers.trainone usato dall'app iOS.
 */
public class MainActivity extends ComponentActivity {

    static final String TAG = "TrainOne";
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    static final String START_URL = ORIGIN + "/";

    /** true quando l'app è in primo piano: la notifica di fine recupero non serve */
    static volatile boolean resumed = false;

    private WebView webView;
    private boolean pageLoaded = false;
    private final List<String> pendingScripts = new ArrayList<>();
    private ValueCallback<Uri[]> fileCallback;
    private boolean askedNotifications = false;

    private final ActivityResultLauncher<String> notifPermission =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {});

    private final ActivityResultLauncher<Intent> filePicker =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (fileCallback != null) {
                    fileCallback.onReceiveValue(
                            WebChromeClient.FileChooserParams.parseResult(result.getResultCode(), result.getData()));
                    fileCallback = null;
                }
            });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0B0C10"));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0B0C10"));
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // barre di sistema sopra la pagina: la web app viene spostata sotto di esse
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightStatusBars(false);
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightNavigationBars(false);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        WebView.setWebContentsDebuggingEnabled(true);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/", this::serveAsset)
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                // link esterni (es. video YouTube): app YouTube o browser
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception e) {
                    Log.w(TAG, "nessuna app per " + u);
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                pageLoaded = false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                List<String> scripts = new ArrayList<>(pendingScripts);
                pendingScripts.clear();
                for (String js : scripts) view.evaluateJavascript(js, null);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i(TAG, "console: " + m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    filePicker.launch(Intent.createChooser(i, "Scegli il file JSON"));
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        // ponte JS -> nativo, uguale a quello iOS
        webView.addJavascriptInterface(new Bridge(), "TrainOneAndroid");
        String shim = "(function(){"
                + "window.TrainOneNative={platform:'android',version:" + JSONObject.quote(appVersion()) + ",build:'" + appBuild() + "'};"
                + "window.webkit=window.webkit||{};window.webkit.messageHandlers=window.webkit.messageHandlers||{};"
                + "window.webkit.messageHandlers.trainone={postMessage:function(m){TrainOneAndroid.postMessage(JSON.stringify(m));}};"
                + "})();";
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, shim, Collections.singleton(ORIGIN));
        } else {
            Log.w(TAG, "DOCUMENT_START_SCRIPT non supportato: aggiorna Android System WebView");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });

        // "startPath" serve ai test automatici (es. editor/ oppure #demo-player)
        String start = START_URL;
        String extra = getIntent().getStringExtra("startPath");
        if (extra != null) start += extra;
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(start);
        }
        handleIntent(getIntent());
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override
    protected void onNewIntent(@NonNull Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    /* ---------------- asset della web app ---------------- */

    private WebResourceResponse serveAsset(@NonNull String path) {
        if (path.isEmpty() || path.endsWith("/")) path += "index.html";
        try {
            InputStream in = getAssets().open("web/" + path);
            return new WebResourceResponse(mimeFor(path), mimeFor(path).startsWith("text/")
                    || path.endsWith(".js") || path.endsWith(".json") ? "utf-8" : null, in);
        } catch (IOException e) {
            WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8",
                    new java.io.ByteArrayInputStream("Not found".getBytes(StandardCharsets.UTF_8)));
            r.setStatusCodeAndReasonPhrase(404, "Not Found");
            return r;
        }
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        String ext = MimeTypeMap.getFileExtensionFromUrl(p);
        String m = ext == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return m != null ? m : "application/octet-stream";
    }

    /* ---------------- file e link aperti dall'esterno ---------------- */

    private void handleIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return;
        Uri u = intent.getData();
        intent.setData(null); // non reimportare dopo una rotazione
        if ("trainone".equals(u.getScheme())) {
            String remote = u.getQueryParameter("url");
            if (remote == null) remote = u.getQueryParameter("config");
            if (remote == null) return;
            String r = JSONObject.quote(remote);
            runWhenLoaded("if (window.trainoneImportURL) { window.trainoneImportURL(" + r + "); }"
                    + " else { location.href = '" + START_URL + "?config=' + encodeURIComponent(" + r + "); }");
        } else if ("content".equals(u.getScheme()) || "file".equals(u.getScheme())) {
            try (InputStream in = getContentResolver().openInputStream(u)) {
                if (in == null) return;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                String t = JSONObject.quote(out.toString("UTF-8"));
                runWhenLoaded("if (window.trainoneImport) { window.trainoneImport(" + t + "); }"
                        + " else { sessionStorage.setItem('trainone.pendingImport', " + t + "); location.href = '" + START_URL + "'; }");
            } catch (Exception e) {
                Log.w(TAG, "lettura file non riuscita", e);
            }
        }
    }

    private void runWhenLoaded(String js) {
        if (pageLoaded) webView.evaluateJavascript(js, null);
        else pendingScripts.add(js);
    }

    /** Numero di build (versionCode = numero della build su GitHub), usato per gli aggiornamenti. */
    private long appBuild() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    private String appVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    /* ---------------- funzioni native ---------------- */

    private void keepAwake(boolean on) {
        if (on) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            askNotificationPermission();
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private void askNotificationPermission() {
        if (askedNotifications || Build.VERSION.SDK_INT < 33) return;
        askedNotifications = true;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS);
        }
    }

    private PendingIntent timerIntent(String title, String body) {
        Intent i = new Intent(this, TimerReceiver.class);
        if (title != null) i.putExtra("title", title);
        if (body != null) i.putExtra("body", body);
        return PendingIntent.getBroadcast(this, 1, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void scheduleTimer(long at, String title, String body) {
        AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = timerIntent(title, body);
        am.cancel(pi);
        if (at <= System.currentTimeMillis()) return;
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    private void cancelTimer() {
        AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(timerIntent(null, null));
        TimerReceiver.cancelNotification(this);
    }

    private void haptic(String style) {
        Vibrator v;
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            v = vm == null ? null : vm.getDefaultVibrator();
        } else {
            v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (v == null || !v.hasVibrator()) return;
        VibrationEffect e;
        if ("success".equals(style)) {
            e = VibrationEffect.createWaveform(new long[]{0, 120, 90, 120, 90, 260}, -1);
        } else if ("medium".equals(style)) {
            e = VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK);
        } else {
            e = VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK);
        }
        v.vibrate(e);
    }

    private void share(String text, String filename) {
        try {
            File dir = new File(getCacheDir(), "share");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            String name = (filename == null || filename.isEmpty()) ? "trainone.json"
                    : filename.replaceAll("[^A-Za-z0-9._-]", "_");
            File f = new File(dir, name);
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
            Uri uri = FileProvider.getUriForFile(this, "app.trainone.files", f);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("application/json");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri(name, uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(send, "Esporta " + name));
        } catch (Exception e) {
            Log.w(TAG, "condivisione non riuscita", e);
        }
    }

    private void copy(String text) {
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("TrainOne JSON", text));
    }

    /** Riceve i messaggi della web app: stessi tipi dell'app iOS. */
    private class Bridge {
        @JavascriptInterface
        public void postMessage(String json) {
            runOnUiThread(() -> {
                try {
                    JSONObject m = new JSONObject(json);
                    String type = m.optString("type");
                    Log.i(TAG, "bridge: " + type);
                    switch (type) {
                        case "keepAwake": keepAwake(m.optBoolean("on")); break;
                        case "scheduleTimer":
                            scheduleTimer(m.optLong("at"), m.optString("title", "TrainOne"), m.optString("body", ""));
                            break;
                        case "cancelTimer": cancelTimer(); break;
                        case "haptic": haptic(m.optString("style", "light")); break;
                        case "share": share(m.optString("text"), m.optString("filename")); break;
                        case "copy": copy(m.optString("text")); break;
                        case "log": Log.i(TAG, m.optString("message")); break;
                        default: Log.w(TAG, "messaggio sconosciuto: " + type);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "messaggio non valido", e);
                }
            });
        }
    }
}
