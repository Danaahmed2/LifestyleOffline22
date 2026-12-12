package com.lifestylehabits.offline;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;

/**
 * Opens the whole app (index.html + the offline "server" written in JavaScript) inside a WebView. No internet needed.
 * The page talks to the phone through the "Android" object below (reminder, backup files, printing).
 */
public class MainActivity extends Activity {
    private static final int REQ_SAVE_BACKUP = 11;
    private static final int REQ_PICK_BACKUP = 12;
    private static final int REQ_NOTIFICATIONS = 13;
    private static final int MAX_BACKUP_BYTES = 30 * 1024 * 1024;

    private WebView webView;
    private String pendingBackupJson;   // text waiting for the user to choose where to save it
    private String pickedBackupText;    // text read from the file the user chose to restore

    public class Bridge {
        /** Weekly report "Print" button: opens Android's print dialog (choose "Save as PDF"). */
        @JavascriptInterface
        public void printPage() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
                    pm.print("Weekly report", webView.createPrintDocumentAdapter("Weekly report"),
                            new PrintAttributes.Builder().build());
                }
            });
        }

        /** Current reminder settings as JSON text. */
        @JavascriptInterface
        public String getReminder() {
            return "{\"enabled\":" + Reminders.isEnabled(MainActivity.this)
                    + ",\"hour\":" + Reminders.hour(MainActivity.this)
                    + ",\"minute\":" + Reminders.minute(MainActivity.this)
                    + ",\"notifications_allowed\":" + Reminders.notificationsAllowed(MainActivity.this) + "}";
        }

        @JavascriptInterface
        public void setReminder(final boolean enabled, final int hour, final int minute) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    Reminders.save(MainActivity.this, enabled, hour, minute);
                    if (enabled) askNotificationPermission();
                }
            });
        }

        @JavascriptInterface
        public void testNotification() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (Reminders.notificationsAllowed(MainActivity.this)) Reminders.show(MainActivity.this);
                    else askNotificationPermission();
                }
            });
        }

        /** Asks the user where to save the backup file, then writes it there. */
        @JavascriptInterface
        public void saveBackup(final String json, final String fileName) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    pendingBackupJson = json;
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("application/json");
                    i.putExtra(Intent.EXTRA_TITLE, fileName);
                    startActivityForResult(i, REQ_SAVE_BACKUP);
                }
            });
        }

        /** Asks the user to choose a backup file. The page then calls takePickedBackup(). */
        @JavascriptInterface
        public void pickBackup() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(i, REQ_PICK_BACKUP);
                }
            });
        }

        @JavascriptInterface
        public String takePickedBackup() {
            String t = pickedBackupText;
            pickedBackupText = null;
            return t == null ? "" : t;
        }
    }

    private void askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFICATIONS);
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIFICATIONS) runJs("if (window.render && location.hash === '#settings') render();");
    }

    private void runJs(String script) {
        if (webView != null) webView.evaluateJavascript(script, null);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SAVE_BACKUP) {
            boolean ok = false;
            if (resultCode == RESULT_OK && data != null && data.getData() != null && pendingBackupJson != null) {
                OutputStream out = null;
                try {
                    out = getContentResolver().openOutputStream(data.getData(), "wt");
                    if (out != null) {
                        out.write(pendingBackupJson.getBytes(Charset.forName("UTF-8")));
                        out.flush();
                        ok = true;
                    }
                } catch (Exception e) {
                    ok = false;
                } finally {
                    if (out != null) { try { out.close(); } catch (Exception ignored) { } }
                }
            }
            pendingBackupJson = null;
            runJs("window.LH_onBackupSaved && window.LH_onBackupSaved(" + ok + ");");
        } else if (requestCode == REQ_PICK_BACKUP) {
            pickedBackupText = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                pickedBackupText = readText(data.getData());
            }
            runJs("window.LH_onBackupPicked && window.LH_onBackupPicked();");
        }
    }

    private String readText(Uri uri) {
        InputStream in = null;
        try {
            in = getContentResolver().openInputStream(uri);
            if (in == null) return null;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            int n;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
                if (buf.size() > MAX_BACKUP_BYTES) return null;   // far bigger than any real backup
            }
            return new String(buf.toByteArray(), Charset.forName("UTF-8"));
        } catch (Exception e) {
            return null;
        } finally {
            if (in != null) { try { in.close(); } catch (Exception ignored) { } }
        }
    }

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keeps the page below the status bar and above the navigation bar (Android 15 draws edge to edge).
        FrameLayout root = new FrameLayout(this);
        root.setFitsSystemWindows(true);

        webView = new WebView(this);
        webView.setWebViewClient(new WebViewClient());
        // Without a WebChromeClient, confirm() always answers "no", so Delete would never work.
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface d, int w) { result.confirm(); }
                        })
                        .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface d, int w) { result.cancel(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface d) { result.cancel(); }
                        })
                        .show();
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface d, int w) { result.confirm(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface d) { result.confirm(); }
                        })
                        .show();
                return true;
            }
        });
        webView.addJavascriptInterface(new Bridge(), "Android");

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);        // the app's data (accounts, logs...) is kept here, on the phone
        settings.setAllowFileAccess(true);

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack(); else super.onBackPressed();
    }
}
