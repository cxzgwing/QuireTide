package android.webkit;

import android.net.Uri;
import java.util.Map;

public record WebResourceRequest(Uri getUrl, boolean isForMainFrame, String getMethod,
                                 Map<String,String> getRequestHeaders) {
    public WebResourceRequest(Uri url) {
        this(url, false, "GET", Map.of("Sec-Fetch-Dest","image"));
    }
}
