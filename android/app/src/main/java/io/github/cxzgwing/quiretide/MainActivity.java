package io.github.cxzgwing.quiretide;

import android.app.Activity;
import android.content.*;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.*;
import android.print.PrintManager;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import static android.content.Intent.*;
import static io.github.cxzgwing.quiretide.Documents.Source;

public final class MainActivity extends Activity {
    private static final String ROOT = "https://appassets.androidplatform.net/";
    private static final String HOME = ROOT + "index.html";
    private static final int PICK = 10, BACKGROUND = 11;
    private static final int GRANTS = FLAG_GRANT_READ_URI_PERMISSION | FLAG_GRANT_WRITE_URI_PERMISSION |
                                       FLAG_GRANT_PERSISTABLE_URI_PERMISSION;
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final Queue<Source> incoming = new ArrayDeque<>(), batch = new ArrayDeque<>();
    private Documents docs;
    private WebView web;
    private WebMessagePort port;
    private JSONObject picking;
    private ValueCallback<Uri[]> background;
    private volatile boolean loaded;
    private volatile boolean destroyed;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        docs = new Documents(getApplicationContext());
        disk.execute(() -> incoming.addAll(docs.recoveries()));
        if (saved == null) receiveIntent(getIntent());
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        web = new WebView(this);
        root.addView(web,new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view,window) -> {
                Insets pad = window.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() |
                                              WindowInsets.Type.ime());
                view.setPadding(pad.left,pad.top,pad.right,pad.bottom);
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
            WindowInsetsController bars = getWindow().getInsetsController();
            int appearance = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                             WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (bars != null) bars.setSystemBarsAppearance(appearance,appearance);
        }
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSupportZoom(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true; // Native UI initiates the sole permitted navigation.
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return resource(request);
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (port != null || destroyed || !HOME.equals(url) || !HOME.equals(view.getUrl())) return;
                WebMessagePort[] pair = web.createWebMessageChannel();
                port = pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort sender, WebMessage data) {
                        String packet = data.getData();
                        if (!destroyed && packet != null) disk.execute(() -> dispatch(packet));
                    }
                });
                web.postWebMessage(new WebMessage("quiretide-port",new WebMessagePort[]{pair[1]}),Uri.parse(ROOT));
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                ((ViewGroup)view.getParent()).removeView(view);
                view.destroy();
                web = null;
                recreate();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if (background != null) { callback.onReceiveValue(null); return true; }
                background = callback;
                try {
                    startActivityForResult(new Intent(ACTION_OPEN_DOCUMENT).setType("image/*")
                        .addCategory(CATEGORY_OPENABLE).addFlags(FLAG_GRANT_READ_URI_PERMISSION),BACKGROUND);
                } catch (RuntimeException missing) { background = null; callback.onReceiveValue(null); }
                return true;
            }
        });
        web.loadUrl(HOME);
        web.postDelayed(() -> {
            if (!destroyed && web != null && !loaded)
                toast("编辑器尚未就绪。若一直无法启动，请更新 Android 系统 WebView 后重试。");
        }, 15000);
    }

    private WebResourceResponse resource(WebResourceRequest request) {
        Uri url = request.getUrl();
        String address = url.toString();
        if (address.startsWith(ROOT)) {
            String name = address.substring(ROOT.length());
            if (name.startsWith("image/") || name.startsWith("parent-image/")) {
                WebResourceResponse image = docs.image(request);
                if (image != null) return image;
            } else {
                String mime = null;
                switch (name) {
                    case "index.html": mime="text/html"; break;
                    case "app.js": case "read-worker.js": case "flow-worker.js": case "math-worker.js":
                        mime="text/javascript"; break;
                    case "app.css": mime="text/css"; break;
                    case "licenses.txt": mime="text/plain"; break;
                    case "quiretide.svg": mime="image/svg+xml"; break;
                }
                if (mime != null) try {
                    return new WebResourceResponse(mime,"UTF-8",getAssets().open("web/" + name));
                } catch (IOException ignored) { }
            }
        }
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",
            Collections.singletonMap("Cache-Control","no-store"),new ByteArrayInputStream(new byte[0]));
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        receiveIntent(intent);
    }
    private void receiveIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean send = ACTION_SEND.equals(action) || ACTION_SEND_MULTIPLE.equals(action);
        if (!send && !ACTION_VIEW.equals(action) && !ACTION_EDIT.equals(action)) return;
        try {
            List<Source> inputs = new ArrayList<>();
            // Sharing imports a copy. Opening an explicitly granted URI can write back.
            int flags = intent.getFlags();
            if (!send) inputs.add(new Source(Documents.safeUri(intent.getData()),false,flags));
            else {
                Set<Uri> seen = new LinkedHashSet<>();
                ClipData clip = intent.getClipData();
                if (clip != null) for (int i=0;i<clip.getItemCount();i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) seen.add(uri);
                }
                if (intent.hasExtra(EXTRA_STREAM)) {
                    if (ACTION_SEND_MULTIPLE.equals(action)) {
                        ArrayList<Uri> uris = intent.getParcelableArrayListExtra(EXTRA_STREAM);
                        if (uris != null) seen.addAll(uris);
                    } else seen.add(intent.getParcelableExtra(EXTRA_STREAM));
                }
                for (Uri uri:seen) inputs.add(new Source(Documents.safeUri(uri),true,flags));
                CharSequence text = intent.getCharSequenceExtra(EXTRA_TEXT);
                if (inputs.isEmpty() && text != null) inputs.add(new Source(text.toString(),null));
            }
            if (!inputs.isEmpty()) disk.execute(() -> {
                incoming.addAll(inputs);
                if (loaded) event("drop");
            });
        } catch (RuntimeException | IOException invalid) {
            toast("无法直接打开，请从系统文件选择器重新选择。");
        }
    }
    private JSONObject next() throws Exception {
        if (batch.isEmpty()) return null;
        Source src = batch.remove();
        JSONObject result;
        try { result = docs.open(src); }
        catch (Exception e) { result = new JSONObject().put("warning",reason(e)); }
        return result.put("remaining",batch.size());
    }

    private void event(String name) { send("{\"event\":\"" + name + "\"}"); }
    private void send(String packet) {
        runOnUiThread(() -> {
            if (!destroyed && web != null && port != null && HOME.equals(web.getUrl()))
                port.postMessage(new WebMessage(packet));
        });
    }
    private static String reason(Exception error) {
        if (error instanceof SecurityException || error instanceof FileNotFoundException)
            return "无法访问文件，可能已移动或授权失效。请重新选择，或另存为新文档。";
        if (error instanceof IOException && error.getMessage() != null) return error.getMessage();
        return "系统未能完成操作，请检查文件权限和可用空间。";
    }
    private void reply(JSONObject m,Object result,Exception error) {
        if (m == null || !m.has("id")) return;
        try {
            JSONObject packet = new JSONObject().put("id",m.getInt("id"));
            if (error == null) packet.put("result",result == null ? JSONObject.NULL : result);
            else packet.put("error",reason(error));
            send(packet.toString());
        } catch (JSONException badPacket) { toast("消息格式错误。"); }
    }
    private void toast(String text) {
        runOnUiThread(() -> { if (!destroyed) Toast.makeText(this,text,Toast.LENGTH_LONG).show(); });
    }

    // Run all large JSON conversions and file operations off the UI thread.
    private void dispatch(String packet) {
        JSONObject m = null;
        try {
            m = new JSONObject(packet);
            String op = m.getString("op"), key = m.optString("key","");
            Object result;
            switch (op) {
                case "status": return;
                case "loaded":
                    loaded = true;
                    android.util.Log.i("QuireTide", "Editor ready");
                    if (!incoming.isEmpty()) event("drop");
                    return;
                case "minimize": case "quit":
                    runOnUiThread(() -> moveTaskToBack(true));
                    return;
                case "new": result=docs.blank(); break;
                case "ready": case "drop":
                    batch.addAll(incoming); incoming.clear();
                    result=batch.isEmpty() && op.equals("ready") ? docs.blank() : next();
                    break;
                case "next": result=next(); break;
                case "openLink": result=docs.openLink(key,m.getString("path")); break;
                case "openRecent": batch.add(docs.recent(m.getString("path"))); result=next(); break;
                case "clearRecent": result=docs.clear(); break;
                case "release": case "releaseOthers": result=docs.release(key,op.equals("releaseOthers")); break;
                case "open": case "importTheme": case "folderAccess": case "exportTheme": case "html":
                    choose(m,null); return;
                case "save":
                    String text = m.getString("text");
                    if (m.getInt("units") != text.length()) throw new IOException("文档传输不完整。");
                    if (m.optBoolean("as") || docs.needsName(key)) { choose(m,docs.name(key)); return; }
                    result=docs.save(key,text,null,0);
                    break;
                case "fontNames":
                    JSONArray names = new JSONArray();
                    for (String font : new String[]{"sans-serif","serif","monospace","sans-serif-condensed",
                            "sans-serif-light","sans-serif-medium","sans-serif-black"})
                        names.put(new JSONArray().put(font).put(font));
                    result=names;
                    break;
                case "share":
                    Uri file = ShareProvider.publish(this,m.getString("name"),docs.snapshot(key,m.getString("text")));
                    Intent sharing = new Intent(ACTION_SEND).setType("text/markdown").putExtra(EXTRA_STREAM,file)
                        .addFlags(FLAG_GRANT_READ_URI_PERMISSION);
                    sharing.setClipData(ClipData.newRawUri("Markdown",file));
                    launch(m,sharing,true);
                    return;
                case "external":
                    Uri url = Uri.parse(m.getString("url"));
                    if (url.getHost()==null || !("https".equals(url.getScheme()) || "http".equals(url.getScheme())))
                        throw new IOException("仅支持 http 和 https 网页。");
                    launch(m,new Intent(ACTION_VIEW,url),false); return;
                case "print": print(m,docs.name(key)); return;
                default: throw new IOException("未知操作。");
            }
            reply(m,result,null);
        } catch (Exception e) { reply(m,null,e); }
    }

    private void launch(JSONObject m,Intent action,boolean share) {
        runOnUiThread(() -> {
            try {
                startActivity(share ? Intent.createChooser(action,"分享 Markdown 副本") : action);
                reply(m,true,null);
            } catch (RuntimeException e) { reply(m,null,e); }
        });
    }
    private void print(JSONObject m,String name) {
        runOnUiThread(() -> {
            try {
                PrintManager pm = (PrintManager)getSystemService(PRINT_SERVICE);
                pm.print(name,web.createPrintDocumentAdapter(name),null);
                reply(m,true,null);
            } catch (RuntimeException e) { reply(m,null,e); }
        });
    }
    private void choose(JSONObject m,String defaultName) {
        String op=m.optString("op");
        Intent intent;
        switch (op) {
            case "folderAccess":
                intent = new Intent(ACTION_OPEN_DOCUMENT_TREE).addFlags(FLAG_GRANT_READ_URI_PERMISSION);
                break;
            case "open": case "importTheme":
                intent = new Intent(ACTION_OPEN_DOCUMENT).addCategory(CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(EXTRA_ALLOW_MULTIPLE,op.equals("open"))
                    .addFlags(op.equals("open") ? GRANTS : FLAG_GRANT_READ_URI_PERMISSION);
                break;
            default:
                String mime = "text/markdown", title = defaultName;
                if (op.equals("html")) { mime="text/html"; title="页澜文档.html"; }
                else if (op.equals("exportTheme")) { mime="application/json"; title="my-theme.folio.json"; }
                else if (title.toLowerCase(Locale.ROOT).endsWith(".txt")) mime="text/plain";
                intent = new Intent(ACTION_CREATE_DOCUMENT).addCategory(CATEGORY_OPENABLE)
                    .setType(mime).putExtra(EXTRA_TITLE,title).addFlags(GRANTS);
        }
        runOnUiThread(() -> {
            if (picking != null) { reply(m,null,new IOException("已有文件选择窗口。")); return; }
            picking = m;
            try { startActivityForResult(intent,PICK); }
            catch (RuntimeException e) { picking=null; reply(m,null,e); }
        });
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent result) {
        super.onActivityResult(requestCode,resultCode,result);
        Uri uri = resultCode == RESULT_OK && result != null ? result.getData() : null;
        if (requestCode == BACKGROUND && background != null) {
            ValueCallback<Uri[]> chooser = background;
            background = null;
            chooser.onReceiveValue(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
            return;
        }
        if (requestCode != PICK || picking == null) return;
        JSONObject request = picking;
        picking = null;
        if (resultCode != RESULT_OK || result == null) { reply(request,null,null); return; }
        disk.execute(() -> {
            try {
                String op=request.getString("op"), key=request.optString("key");
                int flags = result.getFlags();
                Object value;
                switch (op) {
                    case "open":
                        ClipData clip = result.getClipData();
                        if (clip == null) batch.add(new Source(Documents.safeUri(uri),false,flags));
                        else for(int i=0;i<clip.getItemCount();i++)
                            batch.add(new Source(clip.getItemAt(i).getUri(),false,flags));
                        value=next(); break;
                    case "importTheme": value=docs.theme(uri); break;
                    case "folderAccess": value=docs.authorize(key,uri); break;
                    case "save": value=docs.save(key,request.getString("text"),Documents.safeUri(uri),flags); break;
                    case "exportTheme": case "html":
                        value=docs.export(uri,request.getString("text"),op.equals("exportTheme")); break;
                    default: throw new IOException("无法识别文件选择结果。");
                }
                reply(request,value,null);
            } catch (Exception e) { reply(request,null,e); }
        });
    }
    private void back() {
        if (port == null) moveTaskToBack(true);
        else event("back");
    }
    @Override public void onBackPressed() { back(); }
    @Override protected void onPause() {
        event("flush");
        super.onPause();
    }
    @Override protected void onDestroy() {
        destroyed=true;
        if (background != null) background.onReceiveValue(null);
        if (port != null) port.close();
        if (web != null) {
            ((ViewGroup)web.getParent()).removeView(web);
            web.destroy();
        }
        disk.shutdown();
        super.onDestroy();
    }
}
