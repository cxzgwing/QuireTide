package io.github.cxzgwing.quiretide;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import android.content.*;
import android.content.ContentResolver.Fault;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

public class Check {
  static final int RW=67, R=65;
  interface Op {void run()throws Exception;}
  static void fail(String msg, Op op)throws Exception{
    try{op.run();throw new AssertionError("Expected failure: "+msg);}
    catch(IOException e){assert e.getMessage().contains(msg):e;}
  }
  static void pass(String s){System.out.println("PASS "+s);}
  static WebResourceRequest request(String path){
    return new WebResourceRequest(Uri.parse("https://local/"+path));
  }
  static void checkLinks(Documents docs,ContentResolver p)throws Exception{
    Uri tree=Uri.parse("content://mock/tree/book");
    Uri root=DocumentsContract.buildChildDocumentsUriUsingTree(tree,"book");
    Uri sub=DocumentsContract.buildChildDocumentsUriUsingTree(tree,"section-id");
    Uri assets=DocumentsContract.buildChildDocumentsUriUsingTree(tree,"asset-dir");
    Uri readme=Uri.parse("content://mock/document/readme-id");
    Uri guide=DocumentsContract.buildDocumentUriUsingTree(tree,"guide-id");
    Uri nested=DocumentsContract.buildDocumentUriUsingTree(tree,"other-id");
    Uri large=DocumentsContract.buildDocumentUriUsingTree(tree,"large-id");
    p.names.put(readme,"README.md");
    p.names.put(guide,"Theme-Guide.zh-CN.md");
    p.names.put(nested,"更多 说明 #1.TXT");
    p.names.put(large,"large.md");
    p.files.put(readme,"# 页澜".getBytes(UTF_8));
    p.files.put(guide,"# 主题开发手册".getBytes(UTF_8));
    p.files.put(nested,"# 附录".getBytes(UTF_8));
    p.files.put(large,new byte[Codec.MAX+1]);
    p.files.put(DocumentsContract.buildDocumentUriUsingTree(tree,"logo-id"),new byte[]{7});
    p.files.put(DocumentsContract.buildDocumentUriUsingTree(tree,"asset-id"),new byte[]{8});
    p.list(root,new String[]{"docs","section-id",DocumentsContract.Document.MIME_TYPE_DIR},
                new String[]{"assets","asset-dir",DocumentsContract.Document.MIME_TYPE_DIR},
                new String[]{"inner","d1",DocumentsContract.Document.MIME_TYPE_DIR},
                new String[]{"root.svg","asset-id","image/svg+xml"},
                new String[]{"README.md","readme-id","text/markdown"},
                new String[]{"large.md","large-id","text/markdown"});
    p.list(assets,new String[]{"图 #1.svg","asset-id","image/svg+xml"});
    p.list(sub,new String[]{"Theme-Guide.zh-CN.md","guide-id","text/markdown"},
               new String[]{"更多 说明 #1.TXT","other-id","text/plain"},
               new String[]{"logo.svg","logo-id","image/svg+xml"},
               new String[]{"副本.md","copy-id","text/markdown"},
               new String[]{"duplicate.md","first","text/plain"},
               new String[]{"duplicate.md","second","text/plain"});

    JSONObject initial=docs.open(new Documents.Source(readme,false,RW));
    assert initial.getInt("parentDepth")==0;
    String key=initial.getString("key");
    String path="docs/Theme-Guide.zh-CN.md";
    assert docs.openLink(key,path).getBoolean("needsFolder");
    for(String bad:new String[]{"/outside.md","content://provider/x.md","https://example.org/x.md",
                                "C:\\file.md","docs\\a.md","x.md?test","a\u0000.md"})
      fail("相对路径",()->docs.openLink(key,bad));
    fail("Markdown",()->docs.openLink(key,"program.exe"));
    assert docs.authorize(key,tree);
    JSONObject opened=docs.openLink(key,path);
    String linked=opened.getString("key");
    assert opened.getInt("parentDepth")==1;
    assert opened.getString("text").equals("# 主题开发手册");
    assert opened.getString("name").equals("Theme-Guide.zh-CN.md");
    assert docs.needsName(linked);
    fail("只读",()->docs.save(linked,"不可覆盖",null,0));
    fail("重新选择",()->docs.recent(guide.toString()));
    JSONObject again=docs.openLink(key,"./"+path);
    assert again.getString("key").equals(linked) && again.getInt("parentDepth")==1;
    assert !again.getBoolean("locationChanged");
    JSONObject back=docs.openLink(linked,"../README.md");
    assert back.getString("key").equals(key) && back.getInt("parentDepth")==0;
    assert !docs.needsName(key);
    assert docs.openLink(linked,"../"+path).getBoolean("existing");
    String next=docs.openLink(linked,"更多 说明 #1.TXT").getString("key");
    assert docs.openLink(next,"Theme-Guide.zh-CN.md").getString("key").equals(linked);
    WebResourceRequest logo=new WebResourceRequest(Uri.parse("https://local/image/"+linked+"/logo.svg"));
    assert docs.image(logo).stream().read()==7;
    fail("超出",()->docs.openLink(linked,"../../README.md"));
    fail("超出",()->docs.openLink(key,"../README.md"));
    fail("未找到",()->docs.openLink(key,"missing.md"));
    fail("重名",()->docs.openLink(key,"docs/duplicate.md"));
    fail("上限",()->docs.openLink(key,"large.md"));
    fail("类型",()->docs.openLink(key,"README.md/other.md"));
    fail("无效",()->docs.openLink(key,"docs//guide.md"));
    pass("relative Markdown links, nested sibling and parent links, images, read-only grant and root boundary");

    String suffix="assets/%E5%9B%BE%20%231.svg", route="parent-image/"+linked+"/";
    WebResourceRequest shared=request(route+"1/"+suffix);
    WebResourceResponse result=docs.image(shared);
    assert result.type().equals("image/svg+xml") && result.stream().read()==8;
    assert result.headers().get("Content-Security-Policy").contains("sandbox");
    assert docs.image(request("image/"+key+"/"+suffix))!=null;
    assert docs.image(request("parent-image/"+key+"/1/"+suffix))==null;
    assert docs.image(request("image/"+linked+"/%2E%2E/"+suffix))==null;
    for(String count:new String[]{"","0","2","01","-1","+1","1.0","%31","32","9999999999"})
      assert docs.image(request(route+count+"/"+suffix))==null:count;
    for(String bad:new String[]{"/"+suffix,"../"+suffix,"%2E%2E/"+suffix,suffix+"/",
                                suffix.replace("/","%2F"),suffix.replace("%23","%2523")})
      assert docs.image(request(route+"1/"+bad))==null:bad;
    for(int i=1;i<31;i++)
      p.list(DocumentsContract.buildChildDocumentsUriUsingTree(tree,"d"+i),
             new String[]{"inner","d"+(i+1),DocumentsContract.Document.MIME_TYPE_DIR});
    p.list(DocumentsContract.buildChildDocumentsUriUsingTree(tree,"d31"),
           new String[]{"deep.md","doc-deep","text/markdown"});
    Uri deepUri=DocumentsContract.buildDocumentUriUsingTree(tree,"doc-deep");
    p.names.put(deepUri,"deep.md");
    p.files.put(deepUri,"深层".getBytes(UTF_8));
    JSONObject deep=docs.openLink(key,"inner/".repeat(31)+"deep.md");
    String deepRoute="parent-image/"+deep.getString("key")+"/";
    assert deep.getInt("parentDepth")==31;
    assert docs.image(request(deepRoute+"31/root.svg")).stream().read()==8;
    assert docs.image(request(deepRoute+"32/root.svg"))==null;
    assert docs.image(request(deepRoute+"31/"+suffix))==null;
    docs.release(deep.getString("key"),false);
    assert docs.image(request(deepRoute+"31/root.svg"))==null;
    pass("parent image route, encoded hash, malformed counts, traversal and root boundary");

    Uri copy=Uri.parse("content://mock/document/copy-id");
    Uri moved=Uri.parse("content://mock/document/different-id");
    p.names.put(copy,"副本.md"); p.names.put(moved,"副本.md");
    p.files.put(copy,new byte[0]); p.files.put(moved,new byte[0]);
    WebResourceRequest otherImage=request("parent-image/"+next+"/1/"+suffix);
    fail("已有内容",()->docs.save(next,"副本",large,RW));
    assert docs.image(otherImage)!=null;
    JSONObject saved=docs.save(next,"副本",copy,RW);
    assert saved.getInt("parentDepth")==1;
    assert docs.image(otherImage)!=null;
    JSONObject relocated=docs.save(next,"其他文件夹",moved,RW);
    assert relocated.getInt("parentDepth")==0 && relocated.getBoolean("locationChanged");
    assert relocated.getString("path").equals(saved.getString("path"));
    assert docs.image(otherImage)==null;
    assert docs.openLink(next,"Theme-Guide.zh-CN.md").getBoolean("needsFolder");
    pass("Save As keeps verified sibling access and drops inherited access on different SAF ID");

    Uri picker=Uri.parse("content://mock/document/guide-id");
    p.files.put(picker,p.files.get(guide));
    p.names.put(picker,"Theme-Guide.zh-CN.md");
    JSONObject upgrade=docs.open(new Documents.Source(picker,false,RW));
    assert upgrade.getString("key").equals(linked) && upgrade.getInt("parentDepth")==1;
    assert !docs.needsName(linked);
    assert docs.save(linked,"明确授权后保存",null,0).getInt("parentDepth")==1;
    assert new String(p.files.get(picker),UTF_8).equals("明确授权后保存");
    p.revoked.add(sub);
    assert docs.image(logo)==null;
    assert docs.openLink(linked,"更多 说明 #1.TXT").getBoolean("needsFolder");
    p.revoked.remove(sub);
    assert docs.image(logo)==null && docs.image(shared)==null;
    JSONObject rebound=docs.openLink(key,path);
    assert rebound.getInt("parentDepth")==1 && rebound.getBoolean("locationChanged");
    assert docs.image(shared)!=null;
    assert docs.authorize(linked,tree);
    assert docs.image(shared)==null;
    assert docs.openLink(key,path).getInt("parentDepth")==0;
    assert docs.image(request("image/"+linked+"/"+suffix))!=null;
    pass("revoked provider grant, rebinding via existing tab and explicit replacement");
    docs.release(key,false);
    assert docs.image(request("image/"+linked+"/"+suffix))!=null;
    docs.release(linked,false);
    assert docs.image(request("image/"+linked+"/"+suffix))==null;
    fail("已关闭",()->docs.openLink(linked,"更多 说明 #1.TXT"));
    docs.release(next,false);
    pass("picker/tree URI deduplication, explicit writable upgrade and per-tab grant lifetime");
  }
  static void checkSvg(Documents docs,ContentResolver p,String other)throws Exception{
    String key=docs.blank().getString("key");
    Uri tree=Uri.parse("content://mock/tree/project");
    Uri root=DocumentsContract.buildChildDocumentsUriUsingTree(tree,"project");
    Uri icons=DocumentsContract.buildChildDocumentsUriUsingTree(tree,"folder-id");
    Uri file=DocumentsContract.buildDocumentUriUsingTree(tree,"svg-id");
    byte[] content="<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"36\" height=\"36\"/>".getBytes(UTF_8);
    p.list(root,new String[]{"assets","folder-id",DocumentsContract.Document.MIME_TYPE_DIR});
    p.list(icons,new String[]{"quiretide.svg","svg-id","application/octet-stream"});
    p.files.put(file,content);
    String base="https://local/image/"+key+"/";
    Uri url=Uri.parse(base+"assets/quiretide.svg?rev=1");
    WebResourceRequest image=new WebResourceRequest(url);
    assert docs.image(image)==null;
    assert docs.authorize(key,tree);
    WebResourceResponse result=docs.image(image);
    assert result!=null && result.status()==200 && result.type().equals("image/svg+xml");
    assert Arrays.equals(result.stream().readAllBytes(),content);
    assert result.headers().get("Content-Security-Policy").contains("default-src 'none'");
    assert result.headers().get("Content-Security-Policy").contains("sandbox");
    assert result.headers().get("X-Content-Type-Options").equals("nosniff");
    assert result.headers().get("Cache-Control").equals("no-store");
    assert docs.image(new WebResourceRequest(url,false,"GET",Map.of()))!=null;
    assert docs.image(new WebResourceRequest(url,true,"GET",Map.of()))==null;
    assert docs.image(new WebResourceRequest(url,false,"POST",Map.of()))==null;
    assert docs.image(new WebResourceRequest(url,false,"GET",Map.of("sec-fetch-dest","script")))==null;
    assert docs.image(new WebResourceRequest(Uri.parse("https://local/image/"+other+"/assets/quiretide.svg")))==null;
    assert docs.image(new WebResourceRequest(Uri.parse(base+"../assets/quiretide.svg")))==null;
    p.list(icons,new String[]{"标志 1.SVG","svg-id","image/svg+xml"});
    WebResourceRequest unicode=new WebResourceRequest(Uri.parse(base+"assets/%E6%A0%87%E5%BF%97%201.SVG"));
    assert docs.image(unicode)!=null;
    p.files.put(file,new byte[16*1024*1024+1]);
    assert docs.image(unicode)==null;
    p.files.put(file,content);
    docs.release(key,false);
    assert docs.image(unicode)==null;
    pass("SVG subfolder grant, MIME, response isolation, Unicode, size limit and revocation");
  }
  public static void main(String[]args)throws Exception{
    File temp=Files.createTempDirectory(Path.of("."),"run-").toFile();
    Context context=new Context(temp);
    ContentResolver p=context.provider;
    Documents docs=new Documents(context);
    Uri a=Uri.parse("content://mock/a.md"), b=Uri.parse("content://mock/b.md"), c=Uri.parse("content://mock/c.md");
    p.files.put(a,"\uFEFF甲\r\n乙".getBytes(UTF_8));
    p.files.put(b,"原稿".getBytes(UTF_8));
    p.files.put(c,new byte[0]);
    JSONObject opened=docs.open(new Documents.Source(a,false,RW));
    String key=opened.getString("key");
    assert opened.getString("text").equals("甲\n乙") && !docs.needsName(key);
    assert docs.open(new Documents.Source(a,false,RW)).getString("key").equals(key);
    String changed="短\n文";
    docs.save(key,changed,null,0);
    assert Arrays.equals(p.files.get(a),"\uFEFF短\r\n文".getBytes(UTF_8));
    docs.save(key,changed,null,0);
    assert p.writes==1 && docs.recoveries().isEmpty();
    pass("save, existing tab, UTF8 BOM/CRLF preserved, unchanged no-op");
    byte[] external="external change".getBytes(UTF_8);
    p.files.put(a,external);
    fail("改动",()->docs.save(key,"mine",null,0));
    fail("已有内容",()->docs.save(key,"mine",b,RW));
    assert p.writes==1 && Arrays.equals(p.files.get(a),external);
    pass("external modification and nonempty Save As blocked before write");
    docs.release(key,false);
    fail("已关闭",()->docs.name(key));
    Documents reopened=new Documents(context);
    String k=reopened.open(reopened.recent(a.toString())).getString("key");
    assert !reopened.needsName(k);
    p.fault=Fault.DENIED;
    fail("保存未完成",()->reopened.save(k,"denied",null,0));
    assert reopened.recoveries().isEmpty() && Arrays.equals(p.files.get(a),external);
    pass("closed tab rejected, persisted grant on reopen, denied write preserves original");
    for (Fault mode:new Fault[]{Fault.PARTIAL,Fault.CORRUPT}){
      p.fault=mode;
      fail("已留存",()->reopened.save(k,"abcde",null,0));
      assert !Arrays.equals(p.files.get(a),external);
      Documents restart=new Documents(context);
      assert restart.recoveries().size()==1;
      JSONObject recovery=restart.open(restart.recoveries().get(0));
      assert recovery.getBoolean("beforeSave") && recovery.getBoolean("imported");
      String old=recovery.getString("key");
      assert restart.needsName(old) && recovery.getString("text").equals("external change");
      p.fault=Fault.OK;
      if(mode==Fault.PARTIAL){
        restart.save(old,recovery.getString("text"),c,RW);
        assert Arrays.equals(p.files.get(c),external);
      } else restart.release(old,false);
      assert restart.recoveries().isEmpty();
      p.files.put(a,external.clone());
      pass(mode+" detected, byte-exact checkpoint recovered on restart and cleared");
    }
    String readonly=docs.open(new Documents.Source(b,false,R)).getString("key");
    assert docs.needsName(readonly);
    fail("只读",()->docs.save(readonly,"x",null,0));
    docs.release(readonly,false);
    p.readonly.add(b);
    String immutable=docs.open(new Documents.Source(b,false,RW)).getString("key");
    assert docs.needsName(immutable);
    Uri tree=Uri.parse("content://mock/tree/images");
    p.list(DocumentsContract.buildChildDocumentsUriUsingTree(tree,"images"),
                   new String[]{"pic.png","pic.png","image/png"});
    p.files.put(DocumentsContract.buildDocumentUriUsingTree(tree,"pic.png"),new byte[]{10});
    WebResourceRequest image=new WebResourceRequest(Uri.parse("https://local/image/"+immutable+"/pic.png?rev=2"));
    assert docs.image(image)==null;
    assert docs.authorize(immutable,tree);
    p.files.put(c,new byte[0]);
    docs.save(immutable,"副本",c,RW);
    assert docs.image(image)!=null;
    assert !docs.needsName(immutable);
    assert new String(p.files.get(c),UTF_8).equals("副本") && new String(p.files.get(b),UTF_8).equals("原稿");
    pass("read-only grant and read-only provider both route to Save As, tab image root retained");
    String other=docs.blank().getString("key");
    checkLinks(docs,p);
    checkSvg(docs,p,other);
    fail("其他标签页",()->docs.save(other,"oops",c,RW));
    docs.release(immutable,true);
    fail("已关闭",()->docs.name(other));
    assert docs.name(immutable).equals("c.md");
    docs.release(immutable,false);
    assert docs.image(image)==null;
    fail("已关闭",()->docs.save(immutable,"oops",null,0));
    pass("open destination protected, close others and close invalidate keys and revoke image root");
    Files.deleteIfExists(temp.toPath().resolve("before-save"));
    Files.delete(temp.toPath());
  }
}
