package io.github.cxzgwing.quiretide;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import org.json.*;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import static android.content.Intent.*;
import static android.provider.DocumentsContract.Document.*;

// All document state is confined to the serial file executor. Image requests
// only consult the small thread-safe map of explicitly authorized directories.
final class Documents {
    private final ContentResolver resolver;
    private final SharedPreferences prefs;
    private final File backups;
    private final Map<String, Doc> tabs = new LinkedHashMap<>();
    private final LinkedHashMap<String, String> recent = new LinkedHashMap<>();
    private final Map<String, Folder> folders = new ConcurrentHashMap<>();

    // IDs are opaque. Keep only the directory chain obtained by traversing the
    // selected tree. Its root has no parent, even if the provider has one.
    private static final class Folder {
        final Uri tree;
        final String id;
        final Folder parent;
        final int depth;
        Folder(Uri tree, String id, Folder parent) {
            this.tree = tree;
            this.id = id;
            this.parent = parent;
            depth = parent == null ? 0 : Math.min(31,parent.depth + 1);
        }
    }

    static final class Source {
        final Uri uri;
        final boolean imported;
        final int flags;
        final String text;
        final File backup;
        Source(Uri uri, boolean copy, int flags) {
            this.uri = uri; this.imported = copy; this.flags = flags; text = null; backup = null;
        }
        Source(String text, File backup) {
            this.text = text; this.backup = backup; imported = true; uri = null; flags = 0;
        }
    }
    private static final class Doc {
        final String key = UUID.randomUUID().toString();
        String name = "未命名.md";
        Uri uri;
        boolean writable;
        boolean selectedFolder;
        byte[] stamp;
        File backup;
        Codec.Format format = new Codec.Format();
    }

    Documents(Context context) {
        resolver = context.getContentResolver();
        backups = new File(context.getNoBackupFilesDir(), "before-save");
        prefs = context.getSharedPreferences("documents", Context.MODE_PRIVATE);
        try {
            JSONArray entries = new JSONArray(prefs.getString("recent", "[]"));
            for (int i=0; i<entries.length() && i<16; i++) {
                JSONObject item = entries.getJSONObject(i);
                recent.put(item.getString("path"), item.getString("name"));
            }
        } catch (JSONException ignored) { recent.clear(); }
    }

    List<Source> recoveries() {
        List<Source> list = new ArrayList<>();
        File[] files = backups.listFiles();
        if (files != null) for (File f : files)
            if (f.getName().endsWith(".before")) list.add(new Source(null, f));
        return list;
    }

    static Uri safeUri(Uri uri) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null)
            throw new IOException("请在系统文件选择器中重新选择文档。");
        return uri;
    }

    private String title(Uri uri, String fallback) {
        try (Cursor c = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null,null,null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) {
                String value = c.getString(0).replace('/','_').replace('\\','_');
                if (!value.isEmpty()) return value;
            }
        } catch (RuntimeException ignored) { }
        return fallback;
    }

    private static void checkName(String name) throws IOException {
        if (!name.toLowerCase(Locale.ROOT).matches(".+\\.(md|markdown|mdx|mdown|mkd|txt)"))
            throw new IOException("请选择 Markdown 或 TXT 文档。");
    }
    private Doc find(String key) throws IOException {
        Doc doc = tabs.get(key);
        if (doc == null) throw new IOException("文档已关闭。");
        return doc;
    }
    private static boolean sameDocument(Uri a, Uri b) {
        if (a == null || b == null) return false;
        if (a.equals(b)) return true;
        // ACTION_OPEN_DOCUMENT and a tree grant can name the same file using
        // two different URIs. Only compare provider IDs within one authority.
        if (!Objects.equals(a.getAuthority(),b.getAuthority())) return false;
        try {
            return DocumentsContract.getDocumentId(a).equals(DocumentsContract.getDocumentId(b));
        } catch (IllegalArgumentException notDocumentUri) { return false; }
    }
    private Doc owner(Uri uri) {
        for (Doc d : tabs.values()) if (sameDocument(uri,d.uri)) return d;
        return null;
    }
    private static byte[] digest(byte[] data) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(data);
    }
    private JSONArray history() throws JSONException {
        JSONArray list = new JSONArray();
        for (Map.Entry<String,String> e : recent.entrySet())
            list.put(new JSONObject().put("name",e.getValue()).put("path",e.getKey()));
        return list;
    }
    private void remember(Doc d, int flags) throws JSONException {
        if ((flags & FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            int modes = flags & (FLAG_GRANT_READ_URI_PERMISSION | FLAG_GRANT_WRITE_URI_PERMISSION);
            try { resolver.takePersistableUriPermission(d.uri,modes); }
            catch (SecurityException ignored) { /* provider only supports the current grant */ }
        }
        LinkedHashMap<String,String> old = new LinkedHashMap<>(recent);
        recent.clear();
        recent.put(d.uri.toString(),d.name);
        for (Map.Entry<String,String> e : old.entrySet())
            if (recent.size() < 16 && !recent.containsKey(e.getKey())) recent.put(e.getKey(),e.getValue());
        prefs.edit().putString("recent",history().toString()).apply();
        if (old.size() >= 16) pruneGrants();
    }
    private void pruneGrants() {
        try {
            for (UriPermission g : resolver.getPersistedUriPermissions()) {
                if (recent.containsKey(g.getUri().toString()) || owner(g.getUri()) != null) continue;
                int modes = (g.isReadPermission() ? FLAG_GRANT_READ_URI_PERMISSION : 0) |
                            (g.isWritePermission() ? FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                try { resolver.releasePersistableUriPermission(g.getUri(),modes); }
                catch (SecurityException ignored) { }
            }
        } catch (RuntimeException ignored) { }
    }
    JSONArray clear() {
        recent.clear();
        prefs.edit().remove("recent").apply();
        pruneGrants();
        return new JSONArray();
    }
    Source recent(String path) throws IOException {
        if (!recent.containsKey(path)) throw new IOException("请重新选择文档。");
        Uri uri = safeUri(Uri.parse(path));
        int flags = 0;
        for (UriPermission grant : resolver.getPersistedUriPermissions()) {
            if (uri.equals(grant.getUri()) && grant.isWritePermission()) flags |= FLAG_GRANT_WRITE_URI_PERMISSION;
        }
        return new Source(uri,false,flags);
    }
    private boolean writable(Uri uri, int flags) {
        if ((flags & FLAG_GRANT_WRITE_URI_PERMISSION) == 0) return false;
        // Some providers grant a writable URI while the underlying document
        // (e.g. a shared file in cloud storage) is still read-only.
        try (Cursor c = resolver.query(uri, new String[]{COLUMN_FLAGS}, null,null,null)) {
            if (c != null && c.getColumnIndex(COLUMN_FLAGS) == 0 && c.moveToFirst() && !c.isNull(0))
                return (c.getInt(0) & FLAG_SUPPORTS_WRITE) != 0;
        } catch (RuntimeException ignored) { /* ordinary ContentProvider without document metadata */ }
        return true;
    }
    private int parentDepth(String key) {
        Folder folder = folders.get(key);
        return folder == null ? 0 : folder.depth;
    }
    private JSONObject info(Doc d, String text) throws JSONException {
        String path = "";
        if (d.uri != null) {
            String id = d.uri.getLastPathSegment();
            int slash = id == null ? -1 : id.lastIndexOf('/');
            path = (slash >= 0 ? id.substring(0,slash) : d.uri.getAuthority()) + "/" + d.name;
        }
        return new JSONObject().put("key",d.key).put("name",d.name).put("text",text)
            .put("parentDepth",parentDepth(d.key))
            .put("path",path).put("encoding",d.format.label).put("recent",history());
    }
    JSONObject blank() throws Exception {
        Doc d = new Doc();
        tabs.put(d.key,d);
        return info(d,"");
    }
    private byte[] read(Uri uri, int limit) throws IOException {
        try (InputStream input = resolver.openInputStream(safeUri(uri))) {
            return Codec.read(input,limit);
        }
    }
    JSONObject open(Source src) throws Exception {
        return open(src,null);
    }
    private JSONObject open(Source src, Folder parent) throws Exception {
        Doc d = new Doc();
        byte[] raw;
        if (src.backup != null) {
            d.backup = src.backup;
            d.name = "保存前的原稿.md";
            try (InputStream stream = new FileInputStream(d.backup)) { raw = Codec.read(stream,Codec.MAX); }
        } else if (src.text != null) {
            d.name = "分享的文字.md";
            raw = d.format.encode(src.text);
        } else {
            Uri uri = safeUri(src.uri);
            Doc owner = owner(uri);
            if (owner != null && !src.imported) {
                if (!owner.writable && writable(uri,src.flags)) {
                    owner.uri = uri;
                    owner.writable = true;
                    remember(owner,src.flags);
                }
                Folder current = folders.get(owner.key);
                boolean rebound = parent != null &&
                    (current == null || (!owner.selectedFolder && parent.depth > current.depth));
                if (rebound) folders.put(owner.key,parent);
                return new JSONObject().put("existing",true).put("key",owner.key)
                    .put("parentDepth",parentDepth(owner.key)).put("locationChanged",rebound);
            }
            d.name = title(uri, "文稿.md");
            checkName(d.name);
            raw = read(uri,Codec.MAX);
            if (!src.imported) d.uri = uri;
        }
        Codec.Decoded file = Codec.decode(raw);
        d.format = file.format;
        if (d.uri != null) {
            d.writable = writable(d.uri,src.flags);
            d.stamp = digest(raw);
            // A link's read-only directory grant is temporary, not a recent
            // individual file grant that can be reopened after a restart.
            if (parent == null) remember(d,src.flags);
            else folders.put(d.key,parent);
        }
        tabs.put(d.key,d);
        return info(d,file.text).put("imported",src.imported).put("beforeSave",src.backup != null);
    }

    boolean release(String key, boolean others) throws IOException {
        find(key);
        for (Doc d : new ArrayList<>(tabs.values())) {
            if (others == key.equals(d.key)) continue;
            tabs.remove(d.key);
            folders.remove(d.key);
            if (d.backup != null) d.backup.delete();
        }
        pruneGrants();
        return true;
    }
    boolean needsName(String key) throws IOException { return !find(key).writable; }
    String name(String key) throws IOException { return find(key).name; }
    byte[] snapshot(String key, String text) throws Exception { return find(key).format.encode(text); }

    private File checkpoint(byte[] bytes) throws IOException {
        if (!backups.isDirectory() && !backups.mkdirs()) throw new IOException("无法创建恢复目录，请另存为。");
        File temp = File.createTempFile("original-", ".tmp", backups);
        File target = new File(backups,UUID.randomUUID() + ".before");
        try {
            try (FileOutputStream stream = new FileOutputStream(temp)) {
                stream.write(bytes);
                stream.getFD().sync();
            }
            if (!temp.renameTo(target)) throw new IOException("无法保留保存前的原稿，已停止写入。");
            return target;
        } finally { temp.delete(); }
    }
    private void writeChecked(Uri dest, byte[] bytes) throws Exception {
        try (OutputStream out = resolver.openOutputStream(safeUri(dest),"wt")) {
            if (out == null) throw new IOException("文件服务未提供写入权限。");
            out.write(bytes);
            out.flush();
        }
        if (!Arrays.equals(bytes,read(dest,bytes.length))) throw new IOException("写入后内容不一致。");
    }
    JSONObject save(String key, String text, Uri created, int flags) throws Exception {
        Doc d = find(key);
        Uri dest = safeUri(created == null ? d.uri : created);
        Doc owner = owner(dest);
        if (owner != null && owner != d) throw new IOException("该文档已经在其他标签页中打开。");
        String name = title(dest,d.name);
        checkName(name);
        byte[] next = d.format.encode(text);
        File old = null;
        boolean relocated = !sameDocument(dest,d.uri);
        if (!relocated) {
            if (!d.writable) throw new IOException("当前文档为只读，请另存为。");
            byte[] before = read(dest,Codec.MAX);
            if (!Arrays.equals(d.stamp,digest(before)))
                throw new IOException("磁盘原件已被改动，请另存为新文件。");
            if (Arrays.equals(before,next)) return info(d,"");
            // SAF providers need not support atomic replacement. Keep original
            // bytes in private storage until the provider returns a matching copy.
            old = checkpoint(before);
        } else {
            // CREATE_DOCUMENT is expected to return a new, empty destination.
            try (InputStream first = resolver.openInputStream(dest)) {
                if (first == null || first.read() != -1) throw new IOException("目标文件已有内容，请另选文件名。");
            }
        }
        try {
            writeChecked(dest,next);
        } catch (Exception e) {
            if (old != null) {
                try {
                    if (Arrays.equals(d.stamp,digest(read(dest,Codec.MAX))) && old.delete())
                        old = null;
                } catch (Exception ignored) { }
            }
            throw new IOException(old == null ? "保存未完成，请检查权限或另存为。" :
                "未能核对写入结果。已留存保存前的原稿，下次启动会恢复副本。请先另存当前编辑。", e);
        }
        if (old != null) old.delete();
        if (d.backup != null) { d.backup.delete(); d.backup = null; }
        // Keep an explicit tab selection. For a link's inherited directory,
        // a Save As destination must still be an actual child of that directory.
        Folder folder = folders.get(key);
        if (relocated && folder != null && !d.selectedFolder) {
            boolean sameFolder = false;
            try { sameFolder = sameDocument(file(folder,name),dest); }
            catch (IOException | RuntimeException ignored) { /* cannot verify this location */ }
            if (!sameFolder) folders.remove(key);
        }
        d.writable = true;
        d.uri = dest;
        d.name = name;
        d.stamp = digest(next);
        remember(d,flags);
        // Display paths need not be unique when a provider uses opaque IDs.
        return info(d,"").put("locationChanged",relocated);
    }
    String theme(Uri uri) throws Exception {
        return Codec.decode(read(uri,65536)).text;
    }
    boolean export(Uri uri, String text, boolean theme) throws Exception {
        if (owner(uri) != null) throw new IOException("目标文档已打开，请另选文件名。");
        byte[] bytes = text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (theme && bytes.length > 65536) throw new IOException("主题超过 64 KiB。");
        try (InputStream first = resolver.openInputStream(safeUri(uri))) {
            if (first == null || first.read() != -1) throw new IOException("请另选空文件。");
        }
        writeChecked(uri,bytes);
        return true;
    }

    boolean authorize(String key, Uri tree) throws IOException {
        Doc doc = find(key);
        if (!DocumentsContract.isTreeUri(safeUri(tree))) throw new IOException("请选择文档所在的目录。");
        folders.put(key,new Folder(tree,DocumentsContract.getTreeDocumentId(tree),null));
        doc.selectedFolder = true;
        return true;
    }
    // Match each segment against the provider's immediate children. Never
    // interpret a Markdown link as a content URI or concatenate provider IDs.
    private String child(Folder folder, String segment, boolean directory) throws IOException {
        if (segment.isEmpty() || segment.equals(".") || segment.equals("..") ||
                segment.contains("/") || segment.contains("\\") || segment.indexOf('\0') >= 0)
            throw new IOException("无效的相对路径。");
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(folder.tree,folder.id);
        String match = null;
        try (Cursor c = resolver.query(children,
                new String[]{COLUMN_DISPLAY_NAME,COLUMN_DOCUMENT_ID,COLUMN_MIME_TYPE},null,null,null)) {
            while (c != null && c.moveToNext()) {
                if (!segment.equals(c.getString(0))) continue;
                if (match != null || c.isNull(1) || c.isNull(2) || MIME_TYPE_DIR.equals(c.getString(2)) != directory)
                    throw new IOException("目录中存在重名项或文件类型不匹配。");
                match = c.getString(1);
            }
        }
        if (match == null) throw new IOException("未找到目标，请检查相对路径，或在「文件 → 选择文档和图片目录」中重新选择当前文档所在目录。");
        return match;
    }
    private Folder descend(Folder folder, String segment) throws IOException {
        return new Folder(folder.tree,child(folder,segment,true),folder);
    }
    private Uri file(Folder folder, String name) throws IOException {
        return DocumentsContract.buildDocumentUriUsingTree(folder.tree,child(folder,name,false));
    }
    JSONObject openLink(String key, String path) throws Exception {
        Doc doc = find(key);
        // The UI split off the fragment before decoding. A remaining '#' is
        // a literal filename character (e.g. %23), never a URI delimiter.
        if (path.isEmpty() || path.length()>4096 || path.startsWith("/") ||
                path.matches("(?s).*[\\\\:?\\p{Cntrl}].*"))
            throw new IOException("只能打开相对路径的 Markdown 或 TXT 文档。");
        String[] parts = path.split("/",-1);
        if (parts.length > 32) throw new IOException("链接路径层级过多。");
        String name = parts[parts.length-1];
        checkName(name);
        Folder folder = folders.get(key);
        if (folder == null) return new JSONObject().put("needsFolder",true);
        try {
            for (int i=0; i<parts.length-1; i++) {
                String segment = parts[i];
                if (segment.equals(".")) continue;
                if (segment.equals("..")) {
                    if (folder.parent == null) throw new IOException("链接超出了已授权的目录。");
                    folder = folder.parent;
                } else folder = descend(folder,segment);
            }
            Uri target = file(folder,name);
            return open(new Source(target,false,FLAG_GRANT_READ_URI_PERMISSION),folder);
        } catch (SecurityException revoked) {
            folders.remove(key);
            doc.selectedFolder = false;
            return new JSONObject().put("needsFolder",true);
        }
    }
    WebResourceResponse image(WebResourceRequest request) {
        try {
            if (request.isForMainFrame() || !"GET".equals(request.getMethod())) return null;
            // Some WebViews omit fetch metadata. Reject explicit non-image
            // destinations, and restrict the response independently below.
            for (Map.Entry<String,String> header : request.getRequestHeaders().entrySet()) {
                if ("Sec-Fetch-Dest".equalsIgnoreCase(header.getKey()) &&
                    !"image".equalsIgnoreCase(header.getValue())) return null;
            }
            Uri url = request.getUrl();
            String path = url.getEncodedPath();
            if (path == null || path.contains("//") || path.endsWith("/")) return null;
            List<String> parts = url.getPathSegments();
            if (parts.size() < 3 || parts.size() > 34) return null;
            Folder base = folders.get(parts.get(1));
            if (base == null) return null;
            Folder folder = base;
            int start = 2;
            // WebView normalizes dot segments, even when percent-encoded.
            // Only this separate route can climb the saved chain of IDs.
            if ("parent-image".equals(parts.get(0))) {
                String steps = parts.get(2);
                if (parts.size() < 4 || !steps.matches("[1-9]|[12][0-9]|3[01]") ||
                        !path.startsWith("/parent-image/"+parts.get(1)+"/"+steps+"/")) return null;
                start = 3;
                int count = Integer.parseInt(steps);
                if (count > base.depth || count + parts.size() - start > 32) return null;
                for (int i=0; i<count; i++) folder = folder.parent;
            } else if (!"image".equals(parts.get(0))) return null;
            String name = parts.get(parts.size()-1).toLowerCase(Locale.ROOT);
            String type;
            if (name.endsWith(".png")) type="image/png";
            else if (name.endsWith(".jpg") || name.endsWith(".jpeg")) type="image/jpeg";
            else if (name.endsWith(".webp")) type="image/webp";
            else if (name.endsWith(".gif")) type="image/gif";
            else if (name.endsWith(".bmp")) type="image/bmp";
            else if (name.endsWith(".svg")) type="image/svg+xml";
            else return null;
            for (int i=start; i<parts.size()-1; i++) folder = descend(folder,parts.get(i));
            byte[] bytes = read(file(folder,parts.get(parts.size()-1)),16*1024*1024);
            if (base != folders.get(parts.get(1))) return null;
            Map<String,String> headers = new HashMap<>();
            headers.put("X-Content-Type-Options","nosniff");
            headers.put("Cache-Control","no-store");
            if ("image/svg+xml".equals(type))
                headers.put("Content-Security-Policy",
                    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox");
            return new WebResourceResponse(type,null,200,"OK",headers,new ByteArrayInputStream(bytes));
        } catch (Exception denied) { return null; }
    }
}
