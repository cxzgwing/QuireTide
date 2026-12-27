package android.content;
import java.io.*;
import java.util.*;
import android.database.Cursor;
import android.net.Uri;
import static android.provider.DocumentsContract.Document.*;
public class ContentResolver {
 public final Map<Uri,byte[]> files=new HashMap<>();
 private final Map<Uri,String[][]> children=new HashMap<>();
 public final Map<Uri,String> names=new HashMap<>();
 public void list(Uri folder,String[]... entries){children.put(folder,entries);}
 public final Set<Uri> readonly=new HashSet<>();
 public final Set<Uri> revoked=new HashSet<>();
 final Map<Uri,UriPermission> grants=new HashMap<>();
 public int writes;
 public enum Fault { OK, DENIED, PARTIAL, CORRUPT }
 public Fault fault=Fault.OK;
 public Cursor query(Uri u,String[] c,Object a,Object b,Object d){
   if(revoked.contains(u))throw new SecurityException("revoked");
   if(c.length==3){
     String[][] entries=children.get(u);
     return entries==null?null:new Cursor(c,entries);
   }
   return new Cursor(c,c[0].equals(COLUMN_FLAGS)?(readonly.contains(u)?0:FLAG_SUPPORTS_WRITE):names.getOrDefault(u,u.getLastPathSegment()));
 }
 public void takePersistableUriPermission(Uri u,int flags){grants.put(u,new UriPermission(u,flags));}
 public void releasePersistableUriPermission(Uri u,int flags){grants.remove(u);}
 public Collection<UriPermission> getPersistedUriPermissions(){return List.copyOf(grants.values());}
 public InputStream openInputStream(Uri u)throws IOException{
   if(revoked.contains(u))throw new SecurityException("revoked");
   if(!files.containsKey(u)) throw new FileNotFoundException(u.toString());
   return new ByteArrayInputStream(files.get(u));
 }
 public OutputStream openOutputStream(Uri u,String mode)throws IOException {
   if(!mode.equals("wt")) throw new AssertionError(mode);
   if(readonly.contains(u)||fault==Fault.DENIED)throw new SecurityException();
   ++writes;
   files.put(u,new byte[0]);
   return new OutputStream(){
     public void write(int value){throw new AssertionError();}
     public void write(byte[] b,int start,int n)throws IOException{
       byte[] data=Arrays.copyOfRange(b,start,start+(fault==Fault.PARTIAL?n/2:n));
       files.put(u,data);
       if(fault==Fault.PARTIAL)throw new IOException("simulated full disk");
       if(fault==Fault.CORRUPT)data[0]^=1;
     }
   };
 }
}
