package android.provider;
import android.net.Uri;
public class DocumentsContract {
 public interface Document {
    String COLUMN_FLAGS="flags", COLUMN_DISPLAY_NAME="name", COLUMN_DOCUMENT_ID="id", COLUMN_MIME_TYPE="mime", MIME_TYPE_DIR="dir";
    int FLAG_SUPPORTS_WRITE=2;
 }
 public static boolean isTreeUri(Uri u){return u.toString().contains("/tree/");}
 public static String getTreeDocumentId(Uri t){return t.getPathSegments().get(1);}
 public static String getDocumentId(Uri t){
    var parts=t.getPathSegments();
    if(parts.size()==2 && parts.get(0).equals("document")) return parts.get(1);
    if(parts.size()==4 && parts.get(0).equals("tree") && parts.get(2).equals("document")) return parts.get(3);
    throw new IllegalArgumentException("Not a document");
 }
 public static Uri buildChildDocumentsUriUsingTree(Uri t,String id){return Uri.parse(t+"/children/"+id);}
 public static Uri buildDocumentUriUsingTree(Uri t,String id){return Uri.parse(t+"/document/"+id);}
}
