package android.content;
import java.io.File;
public class Context {
 public static final int MODE_PRIVATE=0;
 public final ContentResolver provider=new ContentResolver();
 final SharedPreferences prefs=new SharedPreferences();
 final File root;
 public Context(File root){this.root=root;}
 public ContentResolver getContentResolver(){return provider;}
 public SharedPreferences getSharedPreferences(String k,int mode){return prefs;}
 public File getNoBackupFilesDir(){return root;}
}
