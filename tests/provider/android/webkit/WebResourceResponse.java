package android.webkit;
public record WebResourceResponse(String type, String encoding, int status, String reason,
                                  java.util.Map<String,String> headers, java.io.InputStream stream) {}
