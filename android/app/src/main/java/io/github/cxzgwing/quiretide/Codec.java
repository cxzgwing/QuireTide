package io.github.cxzgwing.quiretide;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.*;
import java.util.Arrays;
import static java.nio.charset.StandardCharsets.*;

// Kept independent of Android APIs so the byte-level format is testable on a JDK.
final class Codec {
    static final int MAX = 8 * 1024 * 1024;
    static final byte[] UTF8_MARK = {(byte)0xef,(byte)0xbb,(byte)0xbf};
    static final byte[] LE_MARK = {(byte)0xff,(byte)0xfe};
    static final byte[] BE_MARK = {(byte)0xfe,(byte)0xff};

    static byte[] read(InputStream input, int max) throws IOException {
        if (input == null) throw new IOException("文档提供方未返回数据。");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] chunk = new byte[16384];
        for (int n; (n = input.read(chunk)) != -1;) {
            if (n > max - output.size()) throw new IOException("文件超过大小上限（" + max/1024 + " KiB）。");
            output.write(chunk, 0, n);
        }
        return output.toByteArray();
    }

    static final class Format {
        final Charset charset;
        final byte[] mark;
        final String label, eol;
        Format() { this(UTF_8, new byte[0], "UTF-8", "\n"); }
        Format(Charset charset, byte[] mark, String label, String eol) {
            this.charset = charset;
            this.mark = mark;
            this.label = label;
            this.eol = eol;
        }
        byte[] encode(String text) throws IOException {
            if (text.indexOf('\0') != -1) throw new IOException("文档包含空字符。");
            if (text.length() > MAX) throw new IOException("文件超过 8 MiB。");
            if (!eol.equals("\n")) text = text.replace("\n", eol);
            ByteBuffer body = charset.newEncoder().encode(CharBuffer.wrap(text));
            if (body.remaining() > MAX - mark.length) throw new IOException("编码后文件超过 8 MiB。");
            byte[] data = Arrays.copyOf(mark, mark.length + body.remaining());
            body.get(data, mark.length, body.remaining());
            return data;
        }
    }

    static final class Decoded {
        final String text;
        final Format format;
        Decoded(String text, Format format) { this.text = text; this.format = format; }
    }

    private static boolean starts(byte[] bytes, byte[] mark) {
        if (bytes.length < mark.length) return false;
        for (int i = 0; i < mark.length; i++) if (bytes[i] != mark[i]) return false;
        return true;
    }
    static Decoded decode(byte[] raw) throws IOException {
        if (raw.length > MAX) throw new IOException("文件超过 8 MiB。");
        Charset cs = UTF_8;
        byte[] mark = new byte[0];
        String label = "UTF-8";
        if (starts(raw, UTF8_MARK)) { mark = UTF8_MARK; label = "UTF-8 BOM"; }
        else if (starts(raw, LE_MARK)) { cs = UTF_16LE; mark = LE_MARK; label = "UTF-16 LE"; }
        else if (starts(raw, BE_MARK)) { cs = UTF_16BE; mark = BE_MARK; label = "UTF-16 BE"; }
        String text;
        try {
            text = cs.newDecoder().decode(ByteBuffer.wrap(raw, mark.length, raw.length - mark.length)).toString();
        } catch (CharacterCodingException e) {
            throw new IOException("请选择 UTF-8 或带 BOM 的 UTF-16 文档。", e);
        }
        if (text.indexOf('\0') >= 0) throw new IOException("无法编辑包含空字符的文件。");
        String eol = text.contains("\r\n") ? "\r\n" :
            text.indexOf('\n') < 0 && text.indexOf('\r') >= 0 ? "\r" : "\n";
        return new Decoded(text.replace("\r\n","\n").replace('\r','\n'), new Format(cs,mark,label,eol));
    }
}
