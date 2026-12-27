package io.github.cxzgwing.quiretide;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.*;

// Read-only. Android grants a recipient access solely to the URI in the share intent.
public final class ShareProvider extends ContentProvider {
    static Uri publish(Context context, String title, byte[] contents) throws IOException {
        File root = new File(context.getCacheDir(),"outbound");
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("无法创建分享副本。");
        File[] old = root.listFiles();
        if (old != null) for (File file : old)
            if (file.lastModified() < System.currentTimeMillis()-86400000L) file.delete();
        String token = UUID.randomUUID().toString();
        try (OutputStream out = new FileOutputStream(new File(root,token))) { out.write(contents); }
        String safe = title.replaceAll("[\\\\/\\p{Cntrl}]","_");
        if (!safe.toLowerCase(Locale.ROOT).matches(".+\\.(markdown|md|mdx|mdown|mkd|txt)")) safe="文稿.md";
        return new Uri.Builder().scheme("content").authority(context.getPackageName()+".share")
            .appendPath(token).appendPath(safe).build();
    }
    private File target(Uri uri) {
        List<String> path = uri.getPathSegments();
        if (path.size()!=2 || !path.get(0).matches("[a-f0-9-]{36}")) throw new IllegalArgumentException();
        return new File(new File(getContext().getCacheDir(),"outbound"),path.get(0));
    }
    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "text/markdown"; }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("只读副本");
        return ParcelFileDescriptor.open(target(uri),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri,String[] columns,String where,String[] args,String order) {
        File path = target(uri);
        if (columns==null) columns = new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns);
        if (path.isFile()) {
            MatrixCursor.RowBuilder row = cursor.newRow();
            for (String col: columns) {
                if (OpenableColumns.DISPLAY_NAME.equals(col)) row.add(uri.getLastPathSegment());
                else if (OpenableColumns.SIZE.equals(col)) row.add(path.length());
                else row.add(null);
            }
        }
        return cursor;
    }
    @Override public Uri insert(Uri uri,ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri,ContentValues v,String s,String[] a) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri,String s,String[] a) { throw new UnsupportedOperationException(); }
}
