using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace QuireTide {
    internal sealed class EditorWindow : Form {
        static readonly string Origin=Program.OriginFor(Program.Home);
        const string Filter="Markdown / 文本|*.md;*.markdown;*.mdown;*.mkd;*.mdx;*.txt";
        readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=256*1024*1024};
        readonly WebView2 view=new WebView2 {Dock=DockStyle.Fill};
        readonly List<string> recent=Files.ReadRecent();
        Task recentWrite=Task.FromResult(0);
        volatile int recentVersion;
        readonly Dictionary<string,Document> documents=new Dictionary<string,Document>();
        readonly Queue<string> opening;
        string[] dropped;
        bool loaded, allowClose, acceptsBuffers;
        CoreWebView2 core;
        CoreWebView2Environment env;
        public EditorWindow(string[] args) {
            opening=new Queue<string>(args);
            Text=Program.Title;
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            AutoScaleMode=AutoScaleMode.Dpi;
            AutoScaleDimensions=new SizeF(96,96);
            // Place the handle on the launch monitor so Windows supplies its DPI.
            StartPosition=FormStartPosition.Manual;
            Location=CenteredLocation(Screen.FromPoint(Cursor.Position).WorkingArea,Size);
            BackColor=Color.White;
            Controls.Add(view);
#if TEST_NATIVE
            ShowInTaskbar=false;
            Opacity=0;
#endif
            Shown+=Start;
            FormClosing+=ClosingWindow;
        }
        internal static Point CenteredLocation(Rectangle area,Size size) {
            return new Point(area.Left+Math.Max(0,(area.Width-size.Width)/2),
                             area.Top+Math.Max(0,(area.Height-size.Height)/2));
        }
        protected override void OnLoad(EventArgs e) {
            base.OnLoad(e);
            // Run once after WinForms scaling, before the first visible frame.
            var area=Screen.FromHandle(Handle).WorkingArea;
            using(var g=CreateGraphics()){
                double scale=g.DpiX/96.0;
                MinimumSize=new Size(Math.Min((int)(750*scale),area.Width),Math.Min((int)(510*scale),area.Height));
                Size=new Size(Math.Min((int)(1290*scale),(int)(area.Width*.90)),
                    Math.Min((int)(880*scale),(int)(area.Height*.91)));
            }
            Location=CenteredLocation(area,Size);
        }
        async void Start(object sender,EventArgs args) {
            try {
                // Keep V8's size preference optional. A running older window
                // may own this profile with its default browser arguments.
                string profile=Path.Combine(Program.Home,"profile");
                try {
                    var options=new CoreWebView2EnvironmentOptions("--js-flags=--optimize-for-size");
                    env=await CoreWebView2Environment.CreateAsync(null,profile,options);
                } catch(System.Runtime.InteropServices.COMException){env=null;}
                if(env==null)env=await CoreWebView2Environment.CreateAsync(null,profile);
                await view.EnsureCoreWebView2Async(env);
                core=view.CoreWebView2;
                AdjustMemory();
                var s=core.Settings;
                s.AreDevToolsEnabled=false;
                s.IsStatusBarEnabled=false;
                s.IsZoomControlEnabled=false;
                s.AreBrowserAcceleratorKeysEnabled=false;
                s.IsGeneralAutofillEnabled=false;
                s.IsPasswordAutosaveEnabled=false;
                s.AreHostObjectsAllowed=false;
                s.IsBuiltInErrorPageEnabled=false;
                s.AreDefaultContextMenusEnabled=false;
                core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
                core.WebResourceRequested+=Serve;
                core.NavigationStarting+=(o,e)=>{e.Cancel=loaded||e.Uri!=Origin;};
                core.NewWindowRequested+=(o,e)=>{e.Handled=true;};
                core.PermissionRequested+=(o,e)=>{e.State=CoreWebView2PermissionState.Deny;};
                core.DownloadStarting+=(o,e)=>{e.Cancel=true;};
                core.WebMessageReceived+=Message;
                core.ProcessFailed+=(o,e)=>{
                    if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                       e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited) {
                        loaded=false;
                        Program.Error(new Exception("WebView2 进程意外退出。"));
                        Close();
                    }
                };
                core.Navigate(Origin);
            } catch(Exception ex) { Program.Error(ex);Close(); }
        }
        void AdjustMemory() {
            if(core==null||IsDisposed||Disposing)return;
            try {
                core.MemoryUsageTargetLevel=CoreWebView2MemoryUsageTargetLevel.Low;
            } catch(NotImplementedException){} catch(NotSupportedException){}
        }
        void Serve(object sender,CoreWebView2WebResourceRequestedEventArgs e) {
            string url=e.Request.Uri, mime="text/plain";
            Stream content=null;
            if(url.StartsWith(Origin,StringComparison.Ordinal)) {
                var part=url.Substring(Origin.Length);
                if(part=="")part="index.html";
                switch(part) {
                    case "index.html":mime="text/html; charset=utf-8";content=Program.OpenAsset(part);break;
                    case "quiretide.svg":mime="image/svg+xml";content=Program.OpenAsset(part);break;
                    case "app.css":mime="text/css; charset=utf-8";content=Program.OpenAsset(part);break;
                    case "app.js":
                    case "flow-worker.js":
                    case "math-worker.js":
                    case "read-worker.js":mime="text/javascript; charset=utf-8";content=Program.OpenAsset(part);break;
                    case "licenses.txt":mime="text/plain; charset=utf-8";content=Program.OpenAsset(part);break;
                    default:
                        // Document images are display-only, never scripts, frames or fetch responses.
                        bool parentImage=part.StartsWith("parent-image/",StringComparison.Ordinal);
                        if((parentImage || part.StartsWith("image/",StringComparison.Ordinal)) &&
                           e.ResourceContext==CoreWebView2WebResourceContext.Image) {
                            try {
                                // Remove cache revisions and fragments before decoding
                                // file names, so a literal %23 stays part of the name.
                                int suffix=part.IndexOfAny(new[]{'?','#'});
                                if(suffix>=0)part=part.Substring(0,suffix);
                                int start=parentImage?"parent-image/".Length:"image/".Length;
                                int end=part.IndexOf('/',start);
                                Document owner;
                                if(end>start && documents.TryGetValue(part.Substring(start,end-start),out owner)) {
                                    var image=Files.Image(owner,part.Substring(end+1),out mime,parentImage);
                                    if(image!=null)content=new MemoryStream(image,false);
                                }
                            } catch(Exception){content=null;}
                        }
                        break;
                }
            }
            string headers="Content-Type: "+(mime??"text/plain")+"\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store";
            if(mime=="image/svg+xml")
                headers+="\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox";
            e.Response=env.CreateWebResourceResponse(content??Stream.Null,
                content==null?404:200,content==null?"Not Found":"OK",headers);
        }
        void Send(object message) {
            if(!IsDisposed)core.PostWebMessageAsJson(json.Serialize(message));
        }
        void ClosingWindow(object sender,FormClosingEventArgs e) {
            if(!loaded||allowClose)return;
            e.Cancel=true;
            Send(new {@event="close"});
        }
        object Recent() {return recent.Select(path=>new {name=Path.GetFileName(path),path=path}).ToArray();}
        void Remember(Document doc) {
            if(doc.PathName==null)return;
            if(recent.Count>0 && String.Equals(recent[0],doc.PathName,StringComparison.Ordinal))return;
            recent.RemoveAll(p=>String.Equals(p,doc.PathName,StringComparison.OrdinalIgnoreCase));
            recent.Insert(0,doc.PathName);
            if(recent.Count>16)recent.RemoveRange(16,recent.Count-16);
            // The document has its own durable commit. Coalesce only history
            // snapshots and serialize them so an old list cannot win a race.
            int version=++recentVersion;
            var list=new List<string>(recent);
            recentWrite=recentWrite.ContinueWith(previous=>{
                if(version!=recentVersion)return;
                try{Files.SetRecent(list);}catch(IOException){}catch(UnauthorizedAccessException){}
            },TaskScheduler.Default);
        }
        sealed class DocumentInfo {
            public string key,path,name,text,encoding;
            public object recent;
            public int remaining,parentDepth;
        }
        object Info(Document doc,int remaining=0) {
            string body=doc.Body;doc.Body="";
            return new DocumentInfo {key=doc.Key,path=doc.PathName,name=Path.GetFileName(doc.PathName)??"未命名.md",text=body,
                encoding=doc.EncodingName,recent=Recent(),remaining=remaining,parentDepth=doc.ParentDepth};
        }
        void Reply(object id,object result) {
            if(IsDisposed)return;
            var file=result as DocumentInfo;
            if(acceptsBuffers && file!=null && file.text.Length>=65536) {
                // Send the normalized text outside the JSON envelope. The page owns
                // a read-only reference until releaseBuffer, even after Dispose.
                string body=file.text;
                try {
                    using(var buffer=env.CreateSharedBuffer((ulong)body.Length*2)) {
                        using(var writer=new StreamWriter(buffer.OpenStream(),new UnicodeEncoding(false,false,true),8192))
                            writer.Write(body);
                        file.text=null;
                        core.PostSharedBufferToScript(buffer,CoreWebView2SharedBufferAccess.ReadOnly,
                            json.Serialize(new {id=id,result=file}));
                    }
                    return;
                } catch(NotImplementedException){acceptsBuffers=false;}
                  catch(NotSupportedException){acceptsBuffers=false;}
                  catch(System.Runtime.InteropServices.COMException){}
                file.text=body;
            }
            Send(new {id=id,result=result});
        }
        Document FindOpenDocument(string path) {
            return documents.Values.FirstOrDefault(d=>string.Equals(path,d.PathName,StringComparison.OrdinalIgnoreCase));
        }
        Document Requested(Dictionary<string,object> req) {
            Document doc;
            if(!documents.TryGetValue((string)req["key"],out doc))throw new InvalidOperationException("文档已关闭。");
            return doc;
        }
        object NewDocument() {
            var doc=new Document();
            documents.Add(doc.Key,doc);
            return Info(doc);
        }
        async Task<object> Reuse(Document doc,int remaining,string linkRoot) {
            if(linkRoot!=null) {
                var path=doc.PathName;
                var previous=doc.LinkRoot;
                if(await Task.Run(()=>Files.CanInheritRoot(path,previous,linkRoot)) &&
                   doc.PathName==path && doc.LinkRoot==previous)
                    doc.LinkRoot=linkRoot;
            }
            return new {key=doc.Key,existing=true,remaining,parentDepth=doc.ParentDepth};
        }
        async Task<object> OpenPath(string path,int remaining,string linkRoot=null) {
            var doc=FindOpenDocument(path);
            if(doc!=null)return await Reuse(doc,remaining,linkRoot);
            doc=await Task.Run(()=>Files.Load(path,linkRoot));
            var existing=FindOpenDocument(path);
            if(existing!=null)return await Reuse(existing,remaining,linkRoot);
            documents.Add(doc.Key,doc);
            Remember(doc);
            return Info(doc,remaining);
        }
        async Task<object> OpenLink(Document source,string relative) {
            string root=source.LinkRoot??Path.GetDirectoryName(source.PathName);
            try {
                string path=Files.LinkPath(source.PathName,root,relative);
                return await OpenPath(path,0,root);
            } catch(FileNotFoundException) {throw new IOException("找不到链接的文档："+relative);}
              catch(DirectoryNotFoundException) {throw new IOException("找不到链接的目录："+relative);}
              catch(UnauthorizedAccessException) {throw new IOException("无法读取链接的文档，请检查访问权限。");}
        }
        // Only the Windows picker, startup, verified recent list and WebView file drops
        // can populate this queue. Send one body per message, even for large selections.
        async Task<object> NextDocument() {
            if(opening.Count==0)return null;
            string path=opening.Dequeue();
            try {
                return await OpenPath(Path.GetFullPath(path),opening.Count);
            } catch(Exception ex) {
                return new {warning=path+"\n"+ex.Message,remaining=opening.Count};
            }
        }
        string[] PickOpen(bool theme) {
#if TEST_NATIVE
            if(theme)return new[]{Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..","examples","iris.folio.json"))};
#endif
            using(var f=new OpenFileDialog()){
                f.Multiselect=!theme;
                f.Title=theme?"导入主题":"打开文档（可多选）";
                f.Filter=theme?"页澜主题 (*.folio.json)|*.folio.json|JSON|*.json":Filter;
                f.RestoreDirectory=true;
                return f.ShowDialog(this)==DialogResult.OK?f.FileNames:new string[0];
            }
        }
        string PickSave(Document doc,string filter,string name,string ext) {
            using(var f=new SaveFileDialog()){
                f.FileName=name;f.Filter=filter;f.DefaultExt=ext;
                f.AddExtension=true;f.RestoreDirectory=true;f.OverwritePrompt=true;
                if(doc.PathName!=null)f.InitialDirectory=Path.GetDirectoryName(doc.PathName);
                return f.ShowDialog(this)==DialogResult.OK?f.FileName:null;
            }
        }
        async Task<object> Save(Document doc,bool asNew,string text) {
            string path=doc.PathName;
            if(asNew||path==null) {
                path=PickSave(doc,"Markdown|*.md|纯文本|*.txt|其他 Markdown|*.markdown;*.mdown;*.mkd;*.mdx",
                    Path.GetFileName(path)??"未命名.md","md");
                if(path==null)return null;
            }
            if(!Files.Allowed(path))throw new InvalidDataException("请保存为 .md、.markdown 或 .txt 等文档。");
            var owner=FindOpenDocument(path);
            if(owner!=null && owner!=doc)throw new IOException("该文件已在另一个标签页中打开。请选择其他文件名。");
            if(string.Equals(path,doc.PathName,StringComparison.OrdinalIgnoreCase)&&await Task.Run(()=>doc.FileChanged())) {
                if(MessageBox.Show(this,"磁盘上的文件已被修改或移除。确定用编辑器中的内容覆盖吗？\n选择“否”可返回并另存为。",
                    "文件已变化",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return null;
            }
            byte[] hash=await Task.Run(()=>{
                var bytes=doc.Encode(text);
                if(bytes.Length>Files.Limit)throw new InvalidDataException("编码后文件超过 32 MiB，请拆分文档后保存。");
                Files.Write(path,bytes);
                return Files.Hash(bytes);
            });
            if(!String.Equals(path,doc.PathName,StringComparison.OrdinalIgnoreCase))doc.LinkRoot=null;
            doc.PathName=path;doc.Stamp=hash;Remember(doc);
            return Info(doc);
        }
        // Enumerate on demand, off the UI thread. Return names only, never files or paths.
        static List<string[]> FontNames() {
            var names=new List<string[]>();
            foreach(var family in FontFamily.Families) {
                using(family) {
                    try {
                        string local=family.GetName(0x0804), english=family.GetName(0x0409);
                        if(!String.IsNullOrWhiteSpace(local) && !local.StartsWith("@"))
                            names.Add(new[]{local,english});
                    } catch(ArgumentException) { /* Skip individual unreadable families. */ }
                }
            }
            return names;
        }
        async Task<object> Dispatch(string op,Dictionary<string,object> req) {
            string path;
            switch(op) {
                case "ready":
                    acceptsBuffers=req.ContainsKey("buffers") && true.Equals(req["buffers"]);
                    if(opening.Count==0)return NewDocument();
                    return await NextDocument();
                case "next":return await NextDocument();
                case "openLink":return await OpenLink(Requested(req),(string)req["path"]);
                case "fontNames":return await Task.Run(()=>FontNames());
                case "new":return NewDocument();
                case "release":return documents.Remove(Requested(req).Key);
                case "releaseOthers":
                    // The editor has already resolved every unsaved tab. Keep the selected
                    // document's encoding, path and last-known disk state intact.
                    var keep=Requested(req);
                    documents.Clear();
                    documents.Add(keep.Key,keep);
                    return true;
                case "clearRecent":
                    await recentWrite;
                    Files.SetRecent(new List<string>());
                    recent.Clear();
                    return Recent();
                case "open":
                case "openRecent":
                case "drop":
                    opening.Clear();
                    if(op=="open") {
                        foreach(var file in PickOpen(false))opening.Enqueue(file);
                    } else if(op=="drop") {
                        if(dropped!=null)foreach(var file in dropped)opening.Enqueue(file);
                        dropped=null;
                    }
                    else {
                        path=(string)req["path"];
                        if(!recent.Contains(path))throw new InvalidDataException("此文档不在最近记录中。");
                        opening.Enqueue(path);
                    }
                    return await NextDocument();
                case "save":return await Save(Requested(req),(bool)req["as"],(string)req["text"]);
                case "importTheme":
                    path=PickOpen(true).FirstOrDefault();
                    if(path==null)return null;
                    if(new FileInfo(path).Length>65536)throw new InvalidDataException("主题文件不得超过 64 KiB。");
                    string value=File.ReadAllText(path,new UTF8Encoding(false,true));
                    if(String.IsNullOrWhiteSpace(value))throw new InvalidDataException("主题文件为空。");
                    return value;
                case "exportTheme":
                case "html":
                    bool theme=op=="exportTheme";
                    var doc=Requested(req);
                    path=theme?PickSave(doc,"页澜主题|*.folio.json","my-theme.folio.json","folio.json"):
                        PickSave(doc,"HTML|*.html",(Path.GetFileNameWithoutExtension(doc.PathName)??"未命名")+".html","html");
                    if(path==null)return false;
                    if(!path.EndsWith(theme?".json":".html",StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("文件扩展名与导出格式不符。");
                    await Task.Run(()=>Files.Write(path,Encoding.UTF8.GetBytes((string)req["text"])));
                    return true;
                case "print":core.ShowPrintUI(CoreWebView2PrintDialogKind.Browser);return true;
                case "external":
                    Uri url;
                    if(Uri.TryCreate((string)req["url"],UriKind.Absolute,out url)&&
                       (url.Scheme==Uri.UriSchemeHttp||url.Scheme==Uri.UriSchemeHttps))
                        Process.Start(new ProcessStartInfo(url.AbsoluteUri){UseShellExecute=true});
                    return true;
                default:throw new InvalidOperationException("未知命令。");
            }
        }
        void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e) {
            if(e.Source!=Origin)return;
            string message;
            try {message=e.TryGetWebMessageAsString();}
            catch(ArgumentException){return;}
            if(String.IsNullOrEmpty(message))return;
            int divider=message.IndexOf('\n');
            var req=json.Deserialize<Dictionary<string,object>>(divider<0?message:message.Substring(0,divider));
            var op=(string)req["op"];
            if(op=="save") {
                // Never write a truncated body, and never parse document text as
                // fields (including paths or a second command) in the envelope.
                object units;
                if(divider<0 || !req.TryGetValue("units",out units) || !(units is int) || (int)units!=message.Length-divider-1) {
                    Send(new {id=req["id"],error="文档传输不完整，未写入磁盘。"});
                    return;
                }
                req["text"]=message.Substring(divider+1);
            }
            switch(op) {
                case "status":
                    Text=((bool)req["dirty"]?"● ":"")+(string)req["name"]+"  ·  "+Program.Title;
                    return;
                case "loaded":
                    loaded=true;
#if TEST_NATIVE
                    BeginInvoke(new Action(async ()=>{await NativeTest.Run(core);allowClose=true;Close();}));
#endif
                    return;
                case "quit":
                    BeginInvoke(new Action(async ()=>{await recentWrite;allowClose=true;Close();}));
                    return;
                case "acceptDrop":
                    dropped=e.AdditionalObjects.OfType<CoreWebView2File>().Select(f=>f.Path).ToArray();
                    if(dropped.Length>0)Send(new {@event="drop"});
                    return;
            }
            // Leave the WebView2 callback before opening any modal system dialog.
            BeginInvoke(new Action(async ()=>{
                try{Reply(req["id"],await Dispatch(op,req));}
                catch(Exception ex){Send(new {id=req["id"],error=ex.Message});}
            }));
        }
    }
}
