package app.mylibrary;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.*;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** The web app in a WebView, served from the APK, plus what a WebView lacks: shares, file picking, saving. */
public class MainActivity extends Activity {
  private static final String HOST = "appassets.androidplatform.net";
  private WebView web;
  private ValueCallback<Uri[]> picking;
  private final List<String> pending = new ArrayList<>();
  private boolean loaded;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.setFitsSystemWindows(true);
    setContentView(web);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setAllowFileAccess(false);
    ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) { return asset(request.getUrl()); }
    });
    web.addJavascriptInterface(this, "Android");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) { return asset(request.getUrl()); }
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (HOST.equals(request.getUrl().getHost())) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl())); } catch (Exception ignored) { }
        return true;
      }
      @Override public void onPageFinished(WebView view, String url) {
        // A WebView ignores download links, so the backup file is handed to the app instead.
        view.evaluateJavascript("if(!window.savesFiles){window.savesFiles=1;const blobs={},make=URL.createObjectURL.bind(URL);"
            + "URL.createObjectURL=b=>{const u=make(b);blobs[u]=b;return u};const click=HTMLAnchorElement.prototype.click;"
            + "HTMLAnchorElement.prototype.click=function(){const b=blobs[this.href],name=this.download;"
            + "if(!name||!b)return click.call(this);b.text().then(t=>Android.save(name,t))}}", null);
        loaded = true;
        deliver();
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (picking != null) picking.onReceiveValue(null);
        picking = callback;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
        startActivityForResult(intent, 1);
        return true;
      }
    });
    web.loadUrl("https://" + HOST + "/index.html");
    if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) receive(getIntent());
  }

  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    receive(intent);
  }

  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code != 1 || picking == null) return;
    List<Uri> uris = new ArrayList<>();
    if (result == RESULT_OK && data != null) {
      if (data.getClipData() != null) {
        for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
      } else if (data.getData() != null) uris.add(data.getData());
    }
    picking.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
    picking = null;
  }

  @Override public void onBackPressed() {
    if (web.canGoBack()) web.goBack(); else super.onBackPressed();
  }

  private WebResourceResponse asset(Uri url) {
    if (!HOST.equals(url.getHost())) return null;
    String path = url.getPath().substring(1);
    if (path.isEmpty()) path = "index.html";
    String type = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript"
        : path.endsWith(".css") ? "text/css" : path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".png") ? "image/png"
        : path.endsWith(".woff2") ? "font/woff2" : "application/manifest+json";
    try {
      return new WebResourceResponse(type, "utf-8", getAssets().open(path));
    } catch (IOException e) {
      return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
    }
  }

  /** Puts shared texts in the same inbox the service worker of the installed web app uses. */
  private void receive(Intent intent) {
    String action = intent.getAction();
    if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
    List<Uri> uris = new ArrayList<>();
    if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
      ArrayList<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
      if (many != null) uris.addAll(many);
    } else if (intent.getParcelableExtra(Intent.EXTRA_STREAM) != null) uris.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
    int failed = 0;
    for (Uri uri : uris) {
      try { pending.add(item(name(uri), read(uri))); } catch (Exception e) { failed++; }
    }
    CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
    if (uris.isEmpty() && text != null) {
      String title = intent.getStringExtra(Intent.EXTRA_SUBJECT);
      pending.add(item(title == null ? "" : title, text.toString().getBytes(StandardCharsets.UTF_8)));
    }
    if (failed > 0) Toast.makeText(this, failed + "개 파일을 읽지 못했습니다.", Toast.LENGTH_LONG).show();
    if (loaded) deliver();
  }

  private void deliver() {
    if (pending.isEmpty()) return;
    long stamp = System.currentTimeMillis();
    StringBuilder js = new StringBuilder("(async()=>{const c=await caches.open('shared-inbox');");
    for (int i = 0; i < pending.size(); i++) {
      js.append(String.format(Locale.ROOT, "{const[t,d]=%s;await c.put('shared/%d-%05d',new Response(JSON.stringify("
          + "{title:t.replace(/\\.txt$/i,''),text:decodeText(Uint8Array.from(atob(d),x=>x.charCodeAt(0)))})))}", pending.get(i), stamp, i));
    }
    js.append("location.hash==='#/share'?render():location.hash='#/share'})()");
    pending.clear();
    web.evaluateJavascript(js.toString(), null);
  }

  private static String item(String title, byte[] bytes) {
    return "[" + JSONObject.quote(title) + ",'" + Base64.encodeToString(bytes, Base64.NO_WRAP) + "']";
  }

  private String name(Uri uri) {
    try (Cursor cursor = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
      if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) return cursor.getString(0);
    }
    return String.valueOf(uri.getLastPathSegment());
  }

  private byte[] read(Uri uri) throws IOException {
    try (InputStream in = getContentResolver().openInputStream(uri); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] buffer = new byte[8192];
      for (int n; (n = in.read(buffer)) > 0;) out.write(buffer, 0, n);
      return out.toByteArray();
    }
  }

  @JavascriptInterface public void save(String name, String content) {
    ContentValues values = new ContentValues();
    values.put(MediaStore.Downloads.DISPLAY_NAME, name);
    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
    String message;
    try {
      Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
      try (OutputStream out = getContentResolver().openOutputStream(uri)) { out.write(content.getBytes(StandardCharsets.UTF_8)); }
      message = "다운로드 폴더에 저장했습니다.";
    } catch (Exception e) {
      message = "파일을 저장하지 못했습니다.";
    }
    String shown = message;
    runOnUiThread(() -> Toast.makeText(this, shown, Toast.LENGTH_SHORT).show());
  }
}
