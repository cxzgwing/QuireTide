package android.net;
import java.util.*;
public record Uri(String path) {
  public static Uri parse(String s){return new Uri(s);}
  public String getAuthority(){return java.net.URI.create(path).getAuthority();}
  public String getScheme(){return java.net.URI.create(path).getScheme();}
  public String getLastPathSegment(){return path.substring(path.lastIndexOf('/')+1);}
  public String getEncodedPath(){return java.net.URI.create(path).getRawPath();}
  public List<String> getPathSegments(){
    // Android splits the raw path, then decodes each segment separately.
    return Arrays.stream(getEncodedPath().substring(1).split("/")).filter(s -> !s.isEmpty())
        .map(s -> java.net.URI.create("/"+s).getPath().substring(1)).toList();
  }
  public String toString(){return path;}
}
