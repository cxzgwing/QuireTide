package io.github.cxzgwing.quiretide;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.util.Arrays;
import static java.nio.charset.StandardCharsets.*;

// Standalone JDK test. No Android SDK, test runner or -ea flag needed.
public final class AndroidCodecTest {
    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    @FunctionalInterface
    interface IOAction { void run() throws IOException; }

    private static void rejects(String label, IOAction action) {
        try {
            action.run();
            throw new AssertionError("Expected IOException for " + label);
        } catch (IOException expected) {
            // A malformed file or failed provider must not return partial text.
        }
    }

    private static byte[] bytes(int... values) {
        byte[] out = new byte[values.length];
        for (int i = 0; i < values.length; ++i) out[i] = (byte)values[i];
        return out;
    }

    private static byte[] fixture(byte[] bom, Charset charset, String text) {
        byte[] body = text.getBytes(charset);
        byte[] wire = Arrays.copyOf(bom, bom.length + body.length);
        System.arraycopy(body, 0, wire, bom.length, body.length);
        return wire;
    }

    private static void roundTrip(String label, Charset charset, byte[] bom) throws IOException {
        Codec.Decoded empty = Codec.decode(bom);
        check(empty.text.isEmpty() && label.equals(empty.format.label), label + " empty");
        check(Arrays.equals(empty.format.encode(""), bom), label + " empty save");
        // A second U+FEFF after the signature is document content.
        String start = bom.length == 0 ? "" : "\ufeff";
        String text = start + "# 页澜 🌙\n\n墨\ufeff水 𝄞 e\u0301\n";
        for (String eol : new String[]{"\n", "\r\n", "\r"}) {
            byte[] raw = fixture(bom, charset, text.replace("\n", eol));
            Codec.Decoded file = Codec.decode(raw);
            check(file.format.label.equals(label), label + " detected");
            check(file.text.equals(text), label + " normalized text");
            check(Arrays.equals(file.format.encode(file.text), raw), label + " exact bytes");
            byte[] edited = fixture(bom, charset, (text + "补充\n").replace("\n", eol));
            check(Arrays.equals(file.format.encode(file.text + "补充\n"), edited), label + " edited bytes");
        }
        rejects(label + " NUL input", () -> Codec.decode(fixture(bom, charset, "a\0b")));
        rejects(label + " NUL save", () -> empty.format.encode("a\0b"));
        rejects(label + " high surrogate", () -> empty.format.encode("损坏\ud800"));
        rejects(label + " low surrogate", () -> empty.format.encode("\udc00损坏"));
    }

    private static void invalidFiles() {
        rejects("overlong UTF-8", () -> Codec.decode(bytes(0xc0, 0xaf)));
        rejects("UTF-8 surrogate", () -> Codec.decode(bytes(0xed, 0xa0, 0x80)));
        rejects("truncated UTF-8 BOM", () -> Codec.decode(bytes(0xef, 0xbb)));
        rejects("bad UTF-8 after BOM", () -> Codec.decode(bytes(0xef, 0xbb, 0xbf, 0xff)));
        rejects("odd UTF-16 length", () -> Codec.decode(bytes(0xff, 0xfe, 0x01)));
        rejects("UTF-16 LE high surrogate", () -> Codec.decode(bytes(0xff, 0xfe, 0x00, 0xd8)));
        rejects("UTF-16 BE low surrogate", () -> Codec.decode(bytes(0xfe, 0xff, 0xdc, 0x00)));
    }

    private static void streams() throws IOException {
        byte[] data = new byte[32771];
        for (int i = 0; i < data.length; ++i) data[i] = (byte)i;
        InputStream partial = new ByteArrayInputStream(data) {
            @Override public int read(byte[] b, int off, int len) {
                return super.read(b, off, Math.min(97, len));
            }
        };
        check(Arrays.equals(Codec.read(partial, data.length), data), "short reads at limit");
        check(Codec.read(new ByteArrayInputStream(new byte[0]), 0).length == 0, "empty stream");
        rejects("one byte over limit", () -> Codec.read(new ByteArrayInputStream(data), data.length - 1));
        rejects("missing provider stream", () -> Codec.read(null, Codec.MAX));
        InputStream broken = new InputStream() {
            int left = 16;
            @Override public int read() throws IOException {
                if (left-- > 0) return 'x';
                throw new IOException("provider read failed");
            }
        };
        rejects("partial provider failure", () -> Codec.read(broken, Codec.MAX));
    }

    private static void sizes() throws IOException {
        int max = 8 * 1024 * 1024;
        check(Codec.MAX == max, "mobile size limit");
        rejects("oversize decode", () -> Codec.decode(new byte[max + 1]));
        Codec.Format plain = Codec.decode(new byte[0]).format;
        byte[] atLimit = plain.encode("a".repeat(max));
        check(atLimit.length == max && Codec.decode(atLimit).text.length() == max, "exact 8 MiB");
        rejects("oversize save", () -> plain.encode("a".repeat(max + 1)));
        rejects("UTF-8 byte expansion", () -> plain.encode("月".repeat(max / 3 + 1)));
        Codec.Format utf16 = Codec.decode(bytes(0xff, 0xfe)).format;
        rejects("UTF-16 BOM counts", () -> utf16.encode("x".repeat(max / 2)));
        Codec.Format crlf = Codec.decode(bytes(13, 10)).format;
        rejects("CRLF expansion", () -> crlf.encode("\n".repeat(max / 2 + 1)));
    }

    public static void main(String[] args) throws IOException {
        roundTrip("UTF-8", UTF_8, new byte[0]);
        roundTrip("UTF-8 BOM", UTF_8, bytes(0xef, 0xbb, 0xbf));
        roundTrip("UTF-16 LE", UTF_16LE, bytes(0xff, 0xfe));
        roundTrip("UTF-16 BE", UTF_16BE, bytes(0xfe, 0xff));
        invalidFiles();
        streams();
        sizes();
        System.out.println("Android codec passed: 4 encodings x 3 line endings, invalid data, streams and 8 MiB limits.");
    }
}
