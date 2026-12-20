package tj.caplinegroup.cavimaps;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;

import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Cavi Maps as an app: a full-screen WebView on https://cavi-maps.web.app.
 * Online, everything comes from the site (always the latest deploy) and its service worker.
 * Offline, the core of the site bundled in assets/web answers instead, so the map opens without internet;
 * the origin is the same either way, so saved places and downloaded map data are shared.
 */
public class MainActivity extends Activity {
    static final String HOST = "cavi-maps.web.app";
    static final String HOME = "https://" + HOST + "/";
    // Firebase Auth's helper pages (/__/auth/...) of cavi-go, where the map's user accounts live.
    static final String AUTH_HOST = "cavi-go.firebaseapp.com";
    private static final int REQ_LOCATION = 1;
    // Web OAuth client of the Firebase project cavi-go, where the map's user accounts live (lib/user-auth.ts).
    private static final String GOOGLE_WEB_CLIENT_ID = "794587999302-ihjt3pgqok5mbdecirlce24ga4ekd98d.apps.googleusercontent.com";

    private WebView web;
    // Page prompts waiting for the one system permission dialog (origin -> callback).
    private final Map<String, GeolocationPermissions.Callback> pendingGeo = new HashMap<>();
    private boolean askingLocation;
    private boolean locationDenied;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        w.setStatusBarColor(Color.WHITE);
        w.setNavigationBarColor(Color.WHITE);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        web.setHapticFeedbackEnabled(false);
        web.setLongClickable(false);
        // Android 15+ draws apps edge to edge: keep the page clear of the status bar, the gesture bar and the keyboard.
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController c = w.getInsetsController();
            if (c != null) c.setSystemBarsAppearance(
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " CaviMapsApp/" + BuildConfig.VERSION_NAME);
        web.setDownloadListener((url, ua, disposition, mime, length) -> openOutside(Uri.parse(url)));
        CookieManager.getInstance().setAcceptCookie(true);

        web.addJavascriptInterface(new Bridge(), "CaviNative");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        // Requests made by the site's service worker go through here, so they get the same offline fallback.
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebResourceRequest req) {
                return offlineAnswer(req);
            }
        });

        if (state != null) web.restoreState(state);
        else web.loadUrl(startUrl(getIntent()));
    }

    private static String startUrl(Intent intent) {
        Uri u = intent != null ? intent.getData() : null;
        return u != null && ours(u) ? u.toString() : HOME;
    }

    /** Our own site over https, and nothing that only looks like it (userinfo or backslash tricks in the address). */
    static boolean ours(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getUserInfo() == null && !u.toString().contains("\\");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.getData() != null) web.loadUrl(startUrl(intent));
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else confirmExit();
    }

    // Back from the first screen must not close the app by accident.
    private void confirmExit() {
        // The language chosen in the app's settings (lib/i18n.ts); Russian when none is chosen.
        web.evaluateJavascript("localStorage.getItem('cavi:lang')", this::askExit);
    }

    private void askExit(String lang) {
        if (isFinishing()) return;
        String[] t;
        if ("\"tg\"".equals(lang)) t = new String[] {"Аз барнома мебароед?", "Баромадан", "Бекор"};
        else if ("\"en\"".equals(lang)) t = new String[] {"Exit the app?", "Exit", "Cancel"};
        else t = new String[] {"Выйти из приложения?", "Выйти", "Отмена"};
        new AlertDialog.Builder(this)
                .setMessage(t[0])
                .setPositiveButton(t[1], (d, which) -> finish())
                .setNegativeButton(t[2], null)
                .show();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (hasLocation()) locationDenied = false;
        web.onResume();
    }

    @Override
    protected void onPause() {
        web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    /** The native bridge answers only to our own pages. */
    private boolean trustedPage() {
        String url = web.getUrl();
        return url != null && ours(Uri.parse(url));
    }

    /* ───────── What the page can ask of the app, as CaviNative.* ───────── */
    private class Bridge {
        /** Lets the page read the position quietly only when Android already allows it. */
        @JavascriptInterface
        public boolean hasLocation() {
            return MainActivity.this.hasLocation();
        }

        @JavascriptInterface
        public void googleSignIn() {
            runOnUiThread(() -> {
                if (trustedPage()) startGoogleSignIn();
            });
        }
    }

    private void startGoogleSignIn() {
        GetCredentialRequest req = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetSignInWithGoogleOption.Builder(GOOGLE_WEB_CLIENT_ID).build())
                .build();
        CredentialManager.create(this).getCredentialAsync(this, req, new CancellationSignal(), getMainExecutor(),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse r) {
                        Credential c = r.getCredential();
                        if (c instanceof CustomCredential && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                            try {
                                deliverGoogle(GoogleIdTokenCredential.createFrom(((CustomCredential) c).getData()).getIdToken(), "");
                                return;
                            } catch (RuntimeException ignored) {
                                // falls through to the error below
                            }
                        }
                        deliverGoogle("", "unsupported");
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        deliverGoogle("", String.valueOf(e.getType()));
                    }
                });
    }

    private void deliverGoogle(String token, String error) {
        if (!trustedPage()) return; // the page changed while Google's sheet was open: the token goes nowhere
        web.evaluateJavascript("window.__caviGoogle&&window.__caviGoogle(" + JSONObject.quote(token) + "," + JSONObject.quote(error) + ")", null);
    }

    boolean online() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) return true;
        NetworkCapabilities c = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    /** Online: null, so the site and its service worker answer as in a browser. Offline: the bundled copy, if there is one. */
    WebResourceResponse offlineAnswer(WebResourceRequest req) {
        Uri u = req.getUrl();
        if (!HOST.equals(u.getHost()) || !"GET".equalsIgnoreCase(req.getMethod()) || online()) return null;
        String path = u.getPath();
        if (path == null || path.isEmpty() || path.equals("/")) path = "/index.html";
        if (path.startsWith("/__/")) return null; // Firebase helpers
        String last = path.substring(path.lastIndexOf('/') + 1);
        if (!last.contains(".")) path = "/index.html"; // a page address of the app itself
        return asset(path);
    }

    /* ───────── Pages ───────── */
    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            return offlineAnswer(req);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            // Frames inside the page (Firebase's sign-in helper, Google's robot check) load in place.
            if (!req.isForMainFrame() || ours(u)) return false;
            // Our own Firebase sign-in helper of the accounts project stays inside too.
            if ("https".equals(u.getScheme()) && AUTH_HOST.equals(u.getHost()) && u.getUserInfo() == null) return false;
            openOutside(u); // phone numbers, other sites, map apps: to the system
            return true;
        }
    }

    void openOutside(Uri u) {
        try {
            Intent i = new Intent("tel".equals(u.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, u);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException ignored) {
            // nothing on the phone can open it
        }
    }

    WebResourceResponse asset(String path) {
        try {
            InputStream in = getAssets().open("web" + path);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            h.put("Access-Control-Allow-Origin", "*");
            String m = mime(path);
            return new WebResourceResponse(m, m.startsWith("text/") || m.equals("application/json") ? "utf-8" : null, 200, "OK", h, in);
        } catch (IOException e) {
            return null;
        }
    }

    static String mime(String p) {
        String x = p.toLowerCase();
        if (x.endsWith(".html")) return "text/html";
        if (x.endsWith(".js") || x.endsWith(".mjs")) return "text/javascript";
        if (x.endsWith(".css")) return "text/css";
        if (x.endsWith(".json") || x.endsWith(".webmanifest")) return "application/json";
        if (x.endsWith(".svg")) return "image/svg+xml";
        if (x.endsWith(".png")) return "image/png";
        if (x.endsWith(".webp")) return "image/webp";
        if (x.endsWith(".jpg") || x.endsWith(".jpeg")) return "image/jpeg";
        if (x.endsWith(".woff2")) return "font/woff2";
        if (x.endsWith(".wasm")) return "application/wasm";
        if (x.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    /* ───────── Geolocation for «Где я» and the navigator ───────── */
    private class Chrome extends WebChromeClient {

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (hasLocation()) {
                callback.invoke(origin, true, false);
                return;
            }
            if (locationDenied) {
                callback.invoke(origin, false, false);
                return;
            }
            pendingGeo.put(origin, callback);
            if (askingLocation) return; // one dialog serves every waiting prompt
            askingLocation = true;
            requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
        }
    }

    boolean hasLocation() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_LOCATION) {
            askingLocation = false;
            boolean ok = hasLocation();
            locationDenied = !ok;
            for (Map.Entry<String, GeolocationPermissions.Callback> e : pendingGeo.entrySet()) e.getValue().invoke(e.getKey(), ok, false);
            pendingGeo.clear();
        }
    }
}
