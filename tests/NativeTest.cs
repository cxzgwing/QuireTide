using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
namespace QuireTide {
    internal static class NativeTest {
        static string Result=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"test-result.txt");
        static string Second=Path.Combine(Program.Home,"second","integration.md");
        static string Third=Path.Combine(Program.Home,"large.md");
        // A literal U+FEFF follows the UTF-8 BOM. Also exercise surrogate pairs
        // around the host writer's chunk boundary, JSON punctuation and CRLF.
        static string LargeText="\uFEFF{\"op\":\"quit\",\"id\":0}\r\n"+String.Concat(Enumerable.Repeat("页澜📝 \"中文\" \\ 123\r\n",6500));
        const string SecondText="# 第二篇\r\n\r\n- [ ] 标签测试\r\n\r\n![图](figure.png)\r\n\r\n"+
            "# <img src=\"assets/quiretide.svg\" width=\"36\" alt=\"\"> 页澜\r\n\r\n"+
            "<img src=\"./figure.png\" width=\"28\" alt=\"插图\" />\r\n\r\n"+
            "![示意图](assets/chart.SVG)\r\n\r\n<mark>保留原文</mark>\r\n\r\n"+
            "| 功能 | 使用方式 |\r\n| --- | --- |\r\n| 个性化 | 查看[主题开发手册](docs/Theme-Guide.zh-CN.md) |\r\n";
        static string Guide=Path.Combine(Path.GetDirectoryName(Second),"docs","Theme-Guide.zh-CN.md");
        public static string[] StartupFiles(string sample) {
            string assets=Path.Combine(Path.GetDirectoryName(Second),"assets");
            Directory.CreateDirectory(assets);
            File.WriteAllBytes(Path.Combine(assets,"quiretide.svg"),Program.Resource("quiretide.svg"));
            File.WriteAllText(Path.Combine(assets,"chart.SVG"),
                "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"19\" height=\"12\"><circle cx=\"6\" cy=\"6\" r=\"6\"/></svg>");
            File.Copy(Path.Combine(assets,"chart.SVG"),Path.Combine(assets,"插图 #1.svg"),true);
            File.WriteAllText(Second,SecondText,Encoding.Unicode);
            Directory.CreateDirectory(Path.GetDirectoryName(Guide));
            File.WriteAllText(Guide,"# 主题开发手册\n\n- [ ] 保留未保存的更改\n\n[返回](../integration.md)\n\n"+
                "![图标](../assets/quiretide.svg)\n\n<img src=\"../assets/插图%20%231.svg\" alt=\"插图\" />\n",new UTF8Encoding(false));
            using(var bmp=new Bitmap(7,5))
                bmp.Save(Path.Combine(Path.GetDirectoryName(Second),"figure.png"),System.Drawing.Imaging.ImageFormat.Png);
            File.WriteAllText(Third,LargeText,new UTF8Encoding(true,true));
            return new[]{sample,Second,sample,Third};
        }
        static async Task TestLargeTab(CoreWebView2 core) {
            const string select="document.querySelectorAll('#documents [role=tab]')";
            await Expect(core,select+".length===3");
            await core.ExecuteScriptAsync(select+"[2].click()");
            await Expect(core,"document.querySelector('#counter').title.startsWith('6502 行')");
            await core.ExecuteScriptAsync(select+"[0].click();"+select+"[2].click()");
            await Expect(core,"document.querySelector('#counter').title.startsWith('6502 行') && document.querySelector('.cm-line').textContent.startsWith('\\uFEFF{')");
            await core.ExecuteScriptAsync("(()=>{const e=document.querySelector('.cm-content');e.focus();getSelection().collapse(e.firstChild,0);document.execCommand('insertText',false,'增')})()");
            await Expect(core,"!!document.querySelector('.docTab.active.modified')");
            await core.ExecuteScriptAsync("document.querySelector('header [data-action=save]').click()");
            await Expect(core,"!document.querySelector('.docTab.active.modified')");
            var expected=Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes("增"+LargeText));
            Check(File.ReadAllBytes(Third).SequenceEqual(expected),"Large document round trip changed the text or BOM");
            await core.ExecuteScriptAsync("document.querySelector('.docTab.active .closeTab').click()");
            await Expect(core,select+".length===2");
            await core.ExecuteScriptAsync(select+"[0].click()");
        }
        static async Task Expect(CoreWebView2 core,string expression) {
            for(int i=0;i<60;i++) {
                if(await core.ExecuteScriptAsync(expression)=="true")return;
                await Task.Delay(70);
            }
            throw new Exception("Failed: "+expression+" "+await core.ExecuteScriptAsync(
                "({text:document.body.innerText.slice(0,550),images:[...document.querySelectorAll('main img[src]')].slice(0,8).map(i=>[i.getAttribute('src'),i.alt,i.width,i.naturalWidth])})"));
        }
        static async Task TestFonts(CoreWebView2 core) {
            // A previous run may have left the imported sample theme active.
            await core.ExecuteScriptAsync("document.querySelector('[data-menu=themes]').click();document.querySelector('.theme button').click()");
            await Expect(core,"JSON.parse(localStorage.active)==='lagoon'");
            const string open="document.querySelector('[data-menu=themes]').click();[...document.querySelectorAll('#popup button')].find(b=>b.innerText.includes('字体设置')).click()";
            const string ready="document.querySelector('#fontDialog').open && document.querySelector('#fontBody').options.length>1 && !document.querySelector('#fontBody').disabled";
            await core.ExecuteScriptAsync(open);
            await Expect(core,ready);
            await Expect(core,"!document.querySelector('#fontMore').open && document.querySelector('#fontReset').textContent==='恢复字体默认值' && !document.querySelector('#fontCode').checkVisibility()");
            await core.ExecuteScriptAsync("document.querySelector('#fontMore summary').click()");
            await Expect(core,"document.querySelector('#fontMore').open && document.querySelector('#fontCode').checkVisibility()");
            await core.ExecuteScriptAsync("(()=>{const f=document.querySelector('#fontBody');f.selectedIndex=1;window.chosenFamily=f.value;document.querySelector('#fontBodySize').value='21';document.querySelector('#fontApply').click()})()");
            await Expect(core,"getComputedStyle(document.querySelector('.cm-scroller')).fontSize==='21px' && JSON.parse(localStorage.documentFonts).font===window.chosenFamily && document.documentElement.style.getPropertyValue('--font').includes(window.chosenFamily)");
            await core.ExecuteScriptAsync(open);
            await Expect(core,ready+" && !document.querySelector('#fontMore').open && document.querySelector('#fontBody').value===window.chosenFamily");
            await core.ExecuteScriptAsync("document.querySelector('#fontReset').click();document.querySelector('#fontApply').click()");
            await Expect(core,"localStorage.documentFonts==='{}' && getComputedStyle(document.querySelector('.cm-scroller')).fontSize!=='21px'");
            await Expect(core,"['--font','--monoFont'].every(k=>document.documentElement.style.getPropertyValue(k).startsWith('\"SimSun\"'))");
        }
        static async Task TestBackground(CoreWebView2 core) {
            const string open="document.querySelector('[data-menu=themes]').click();[...document.querySelectorAll('#popup button')].find(b=>b.innerText.includes('背景图片')).click()";
            const string shown="document.querySelector('#backgroundDialog').open";
            const string closed="!document.querySelector('#backgroundDialog').open";
            string png=Convert.ToBase64String(File.ReadAllBytes(Path.Combine(Path.GetDirectoryName(Second),"figure.png")));
            await core.ExecuteScriptAsync(open);
            await Expect(core,shown);
            await core.ExecuteScriptAsync("(()=>{const t=new DataTransfer(),f=document.querySelector('#bgFile');t.items.add(new File([Uint8Array.from(atob('"+png+"'),c=>c.charCodeAt(0))],'背景.png',{type:'image/png'}));f.files=t.files;f.dispatchEvent(new Event('change'))})()");
            await Expect(core,"document.querySelector('#bgPreview').naturalWidth===7 && !document.querySelector('#bgApply').disabled");
            await core.ExecuteScriptAsync("document.querySelector('[data-fit=tile]').click(); document.querySelector('#bgApply').click()");
            await Expect(core,closed+" && !document.querySelector('#wallpaper').hidden");
            await core.ExecuteScriptAsync(open);
            await Expect(core,shown+" && document.querySelector('#bgName').textContent==='背景.png'");
            await core.ExecuteScriptAsync("document.querySelector('#bgRemove').click();document.querySelector('#bgCancel').click()");
            await Expect(core,closed+" && !document.querySelector('#wallpaper').hidden");
            await core.ExecuteScriptAsync(open);
            await Expect(core,shown);
            await core.ExecuteScriptAsync("document.querySelector('#bgRemove').click();document.querySelector('#bgApply').click()");
            await Expect(core,closed+" && document.querySelector('#wallpaper').hidden");
        }
        static async Task TestImages(CoreWebView2 core) {
            string mime;
            var direct=Files.Load(Guide);
            Check(direct.ParentDepth==0 && Files.Image(direct,"1/assets/quiretide.svg",out mime,true)==null,
                "An independently opened document inherited access to its parent");
            var linked=Files.Load(Guide,Path.GetDirectoryName(Second));
            Check(Files.CanInheritRoot(direct.PathName,direct.LinkRoot,linked.LinkRoot) &&
                !Files.CanInheritRoot(direct.PathName,direct.LinkRoot,Path.Combine(linked.LinkRoot,"assets")) &&
                !Files.CanInheritRoot(linked.PathName,linked.LinkRoot,Path.GetDirectoryName(Guide)),
                "Reused tab must only inherit an authorized containing directory");
            Check(linked.ParentDepth==1 && Files.Image(linked,"1/assets/quiretide.svg",out mime,true)!=null &&
                mime=="image/svg+xml","A linked document could not use the original assets");
            Check(Files.Image(linked,"%2e%2e/assets/quiretide.svg",out mime)==null,"Image path left the document folder");
            foreach(var bad in new[]{"0/assets/chart.SVG","01/assets/chart.SVG","%31/assets/chart.SVG","2/assets/chart.SVG",
                                     "32/assets/chart.SVG","1//chart.SVG","1/%2e%2e/chart.SVG","1/assets%2Fchart.SVG",
                                     "1/assets%5Cchart.SVG","1/NUL.svg","1/assets/chart.SVG:stream.svg","1/integration.md"})
                Check(Files.Image(linked,bad,out mime,true)==null,"Unexpected parent image path: "+bad);
            // The first heading owns the caret, so the heading with the icon is inactive.
            const string images=@"(parent=>{
                const imgs=[...parent.querySelectorAll('img[src]')];
                return imgs.length===4 && imgs.every(i=>i.complete && i.naturalWidth>0)
                    && imgs[0].naturalWidth===7 && imgs[1].width===36 && imgs[1].alt===''
                    && imgs[1].src.endsWith('/assets/quiretide.svg')
                    && imgs[2].width===28 && imgs[2].alt==='插图'
                    && imgs[3].naturalWidth===19 && !parent.querySelector('mark');
            })";
            await Expect(core,images+"(document.querySelector('.cm-content'))");
            await core.ExecuteScriptAsync("document.querySelector('[data-action=read]').click()");
            await Expect(core,images+"(document.querySelector('#reader article'))");
            await Expect(core,"document.querySelector('#reader h1 img')?.width===36");
            using(var stream=File.Create(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"native-images.png")))
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            await core.ExecuteScriptAsync("fetch(document.querySelector('#reader h1 img').src).then(r=>window.imageFetchStatus=r.status)");
            await Expect(core,"window.imageFetchStatus===404");
            await core.ExecuteScriptAsync("document.querySelector('[data-action=live]').click()");
            await Expect(core,"!document.querySelector('#editor').hidden && !!document.querySelector('.g-task')");
        }
        static async Task TestLinks(CoreWebView2 core) {
            string root=Path.GetDirectoryName(Second);
            Check(Files.LinkPath(Second,root,"./docs/Theme-Guide.zh-CN.md")==Guide,"Relative document path");
            Check(Files.LinkPath(Guide,root,"../integration.md")==Second,"Back link inside the original directory");
            Check(Files.LinkPath(Second,root,"说明 100%20.md")==Path.Combine(root,"说明 100%20.md"),"Unexpected second decode");
            foreach(var bad in new[]{"../integration.md","docs/../../outside.md","C:/a.md","//host/share/a.md",
                                     @"\\host\share\a.md","/a.md","docs/x.exe","CON.txt","a.md:stream.txt","docs./test.md"}) {
                try { Files.LinkPath(Second,root,bad);throw new Exception("Unexpected link path: "+bad); }
                catch(InvalidDataException) {}
            }
            const string read="document.querySelector('[data-action=read]').click()";
            const string live="document.querySelector('[data-action=live]').click()";
            const string link="document.querySelector('#reader td a')";
            const string tabs="document.querySelectorAll('.docTab').length";
            const string title="document.querySelector('.docTab.active [role=tab] span').textContent";
            const string tick="document.querySelector('.g-task')";
            await core.ExecuteScriptAsync(read);
            await Expect(core,link+"?.textContent==='主题开发手册'");
            await core.ExecuteScriptAsync(link+".click()");
            await Expect(core,tabs+"===3 && "+title+"==='Theme-Guide.zh-CN.md'");
            await core.ExecuteScriptAsync(read);
            await Expect(core,"document.querySelector('#reader h1')?.textContent==='主题开发手册'");
            const string guideImages=@"(parent=>{
                const imgs=[...parent.querySelectorAll('img[src]')];
                return imgs.length===2 && imgs.every(i=>i.complete && i.naturalWidth>0 &&
                    /^\/parent-image\/[a-f0-9]{32}\/1\/assets\//.test(new URL(i.src).pathname))
                    && imgs[1].naturalWidth===19 && imgs[1].src.includes('%231.svg');
            })";
            await Expect(core,guideImages+"(document.querySelector('#reader article'))");
            await core.ExecuteScriptAsync(@"(()=>{
                const src=document.querySelectorAll('#reader article img')[1].src;
                fetch(src).then(r=>window.parentFetchStatus=r.status);
                const revised=new Image();
                revised.onload=()=>window.parentWidth=revised.naturalWidth;
                revised.src=src.split('?')[0]+'?rev=2#fragment';
            })()");
            await Expect(core,"window.parentFetchStatus===404 && window.parentWidth===19");
            await core.ExecuteScriptAsync(live);
            await Expect(core,guideImages+"(document.querySelector('.cm-content'))");
            await Expect(core,tick+" && !"+tick+".checked");
            await core.ExecuteScriptAsync(tick+".click()");
            await Expect(core,"!!document.querySelector('.docTab.active.modified')");
            await core.ExecuteScriptAsync(read);
            await Expect(core,"document.querySelector('#reader a')?.textContent==='返回'");
            await core.ExecuteScriptAsync("document.querySelector('#reader a').click()");
            await Expect(core,tabs+"===3 && "+title+".includes('integration.md') && "+link+"?.textContent==='主题开发手册'");
            await core.ExecuteScriptAsync(link+".click()");
            await Expect(core,tabs+"===3 && "+title+"==='Theme-Guide.zh-CN.md' && !!document.querySelector('.docTab.active.modified')");
            await core.ExecuteScriptAsync(live);
            await Expect(core,tick+"?.checked");
            Check(File.ReadAllText(Guide).Contains("[ ]"),"Reopening a link wrote the unsaved target to disk");
            await core.ExecuteScriptAsync(tick+".click()");
            await Expect(core,"!document.querySelector('.docTab.modified')");
            await core.ExecuteScriptAsync("document.querySelector('.docTab.active .closeTab').click()");
            await Expect(core,tabs+"===2 && "+title+".includes('integration.md')");
            await core.ExecuteScriptAsync(live);
            await Expect(core,"!document.querySelector('#editor').hidden && !!document.querySelector('.g-task')");
        }
        static async Task TestTabs(CoreWebView2 core,string first) {
            var firstBytes=File.ReadAllBytes(first);
            await Expect(core,"document.querySelectorAll('#documents [role=tab]').length===2");
            const string paperTop="document.querySelector('#paper').getBoundingClientRect().top";
            string position=await core.ExecuteScriptAsync(paperTop);
            const string context=".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:290,clientY:75}))";
            const string buttons="[...document.querySelectorAll('#popup [role=menuitem]')]";
            await core.ExecuteScriptAsync("document.querySelectorAll('#documents [role=tab]')[1].click()");
            await Expect(core,"document.querySelector('#encoding').textContent==='UTF-16 LE' && document.querySelector('.g-image img')?.naturalWidth===7");
            await TestImages(core);
            await TestLinks(core);
            await core.ExecuteScriptAsync("document.querySelector('.g-task').click();document.querySelector('#documents [role=tab]').click()");
            await Expect(core,"document.querySelectorAll('.docTab.modified').length===1 && document.querySelector('#encoding').textContent==='UTF-8'");
            await core.ExecuteScriptAsync("document.querySelector('.docTab.modified [role=tab]')"+context);
            await Expect(core,buttons+".length===8");
            await core.ExecuteScriptAsync(buttons+".find(b=>b.querySelector('span').textContent==='保存').click()");
            await Expect(core,"document.querySelectorAll('.docTab.modified').length===0");
            Check(File.ReadAllBytes(first).SequenceEqual(firstBytes),"Wrong tab saved");
            var expected=Encoding.Unicode.GetPreamble().Concat(Encoding.Unicode.GetBytes(SecondText.Replace("[ ]","[x]")));
            Check(File.ReadAllBytes(Second).SequenceEqual(expected),"Second tab lost UTF-16 or line endings");
            await core.ExecuteScriptAsync("document.querySelector('#documents [role=tab]')"+context);
            await core.ExecuteScriptAsync(buttons+".find(b=>b.textContent==='关闭其他标签页').click()");
            await Expect(core,"document.querySelectorAll('.docTab').length===1 && !document.querySelector('#tabbar').hidden && document.querySelector('#encoding').textContent==='UTF-8'");
            Check(await core.ExecuteScriptAsync(paperTop)==position,"Header height changed for one tab");
            await core.ExecuteScriptAsync("document.querySelector('#documents [role=tab]')"+context);
            await Expect(core,buttons+".some(b=>b.textContent==='关闭其他标签页' && b.disabled)");
            await core.ExecuteScriptAsync("document.querySelector('body').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
            await core.ExecuteScriptAsync("document.querySelector('[data-action=recent]').click();[...document.querySelectorAll('#nav button')].find(b=>b.title.includes('second')).click()");
            await Expect(core,"document.querySelectorAll('.docTab').length===2 && document.querySelector('.g-task')?.checked");
            Check(await core.ExecuteScriptAsync(paperTop)==position,"Header height changed after reopening");
            await core.ExecuteScriptAsync("document.querySelector('#documents [role=tab]').click()");
        }
        public static void Fail(Exception ex) {
            Environment.ExitCode=1;
            File.WriteAllText(Result,ex.ToString());
        }
        static void Check(bool yes,string message) {
            if(!yes)throw new Exception(message);
        }
        static void CheckProfiles() {
            string root=Path.Combine(Program.Home,"check-"+Guid.NewGuid().ToString("N"));
            string current=Path.Combine(root,"QuireTide"), legacy=Path.Combine(root,"FolioInk");
            Check(Program.ResolveHome(root)==current && Program.OriginFor(current)=="https://quiretide.invalid/","New profile");
            Directory.CreateDirectory(Path.Combine(legacy,"profile"));
            Check(Program.ResolveHome(root)==legacy && Program.OriginFor(legacy)=="https://folioink.invalid/","Upgrade profile");
            Directory.CreateDirectory(current);
            Check(Program.ResolveHome(root)==current,"Current profile must win");
            Directory.Delete(current);
            Directory.Delete(Path.Combine(legacy,"profile"));
            File.WriteAllText(Path.Combine(legacy,"recent.txt"),"example.md");
            Check(Program.ResolveHome(root)==legacy,"Recent documents from upgrade");
            File.Delete(Path.Combine(legacy,"recent.txt"));
            Directory.Delete(legacy);
            Directory.Delete(root);
        }
        static string CheckStartupPosition() {
            var window=Application.OpenForms.OfType<EditorWindow>().Single();
            var area=Screen.FromControl(window).WorkingArea;
            var bounds=window.Bounds;
            Check(area.Contains(bounds),"Window outside work area: "+bounds+" in "+area);
            Check(Math.Abs((bounds.Left-area.Left)-(area.Right-bounds.Right))<=1 &&
                  Math.Abs((bounds.Top-area.Top)-(area.Bottom-bounds.Bottom))<=1,
                  "Uncentered window: "+bounds+" in "+area);
            // Secondary monitors may start at negative coordinates or below a taskbar.
            Check(EditorWindow.CenteredLocation(new Rectangle(-1920,40,1920,1040),new Size(1290,880))
                ==new Point(-1605,120),"Secondary monitor origin");
            Check(EditorWindow.CenteredLocation(new Rectangle(48,-1080,1871,1080),new Size(1600,951))
                ==new Point(183,-1016),"Odd work area and left taskbar");
            Check(EditorWindow.CenteredLocation(area,area.Size)==area.Location,"Small screen");
            return "Centered "+bounds+" in "+area;
        }
        public static async Task Run(CoreWebView2 core) {
            try {
                string placement=CheckStartupPosition();
                CheckProfiles();
                Check(core.DocumentTitle==Program.Title,"Unexpected application title: "+core.DocumentTitle);
                Check(await core.ExecuteScriptAsync("document.querySelector('.brand img').naturalWidth>0")=="true","Missing brand icon");
                string path=Path.Combine(Program.Home,"example.md");
                var encodings=new Encoding[] {new UTF8Encoding(false,true),new UTF8Encoding(true,true),
                    new UnicodeEncoding(false,true,true),new UnicodeEncoding(true,true,true)};
                foreach(var enc in encodings) {
                    foreach(var eol in new string[]{"\n","\r\n","\r"}) {
                        string text="# 页澜"+eol+"🚀 **test**"+eol;
                        File.WriteAllText(path,text,enc);
                        byte[] before=File.ReadAllBytes(path);
                        var d=Files.Load(path);
                        Check(!d.FileChanged(),"False conflict detected");
                        Files.Write(path,d.Encode(d.Body));
                        Check(File.ReadAllBytes(path).SequenceEqual(before),"Round trip failed");
                        File.AppendAllText(path,"changed",enc);
                        Check(d.FileChanged(),"Failed external change detection");
                    }
                }
                Files.Write(path,new byte[]{0xff,0xaa,0xfe});
                try{Files.Load(path);throw new Exception("Accepted binary text");}catch(InvalidDataException){}
                File.WriteAllText(path,"# 测试\n\n正文\n\n- [x] 任务\n\n## 标题二\n",new UTF8Encoding(false));
                await core.ExecuteScriptAsync("document.querySelector('[data-action=live]').click()");
                await Task.Delay(600);
                string check=await core.ExecuteScriptAsync("JSON.stringify([document.querySelector('.docTab.active [role=tab] span').textContent,document.querySelector('#counter').textContent,document.querySelectorAll('.cm-line').length,document.querySelectorAll('nav button').length])");
                Check(check.Contains("字")&&!check.Contains("统计中"),"Analysis not ready: "+check);
                await core.ExecuteScriptAsync("document.querySelector('.g-task').click();document.querySelector('header [data-action=save]').click()");
                string saved=Path.Combine(Program.Home,"integration.md");
                for(int i=0;i<50&&!File.ReadAllText(saved).Contains("[x]");i++)await Task.Delay(100);
                Check(File.ReadAllText(saved)=="# 实机验证\n\n中文 **Markdown**\n\n- [x] 任务\n\n## 测试标题\n","Native save round trip failed");
                await Task.Delay(200);
                Check(await core.ExecuteScriptAsync("!document.querySelector('.docTab.active.modified')")=="true","Save not acknowledged");
                await TestLargeTab(core);
                await TestTabs(core,saved);
                await TestFonts(core);
                await TestBackground(core);
                await core.ExecuteScriptAsync("document.querySelector('[data-menu=themes]').click();document.querySelectorAll('.theme button')[1].click();document.querySelector('[data-action=source]').click()");
                string mode=await core.ExecuteScriptAsync("document.querySelector('.cm-editor').classList.contains('source')&&getComputedStyle(document.body).backgroundColor==='rgb(27, 34, 43)'");
                Check(mode=="true","Theme or source mode failed");
                await core.ExecuteScriptAsync("document.querySelector('[data-action=read]').click()");
                string visible=await core.ExecuteScriptAsync("!document.querySelector('#reader').hidden");
                Check(visible=="true","Reading mode failed");
                await core.ExecuteScriptAsync("localStorage.removeItem('themes');document.querySelector('[data-menu=themes]').click();[...document.querySelectorAll('#popup button')].find(b=>b.innerText.includes('导入主题')).click()");
                for(int i=0;i<40;i++){
                    string ok=await core.ExecuteScriptAsync("(()=>{const dlg=document.querySelector('dialog[open]');if(dlg)dlg.querySelector('.primary').click();return JSON.parse(localStorage.active)==='iris-evening'&&getComputedStyle(document.body).backgroundColor==='rgb(33, 30, 48)'})()");
                    if(ok=="true")break;
                    await Task.Delay(100);
                }
                Check(await core.ExecuteScriptAsync("JSON.parse(localStorage.active)==='iris-evening'")=="true","Sample file did not import");
                await core.ExecuteScriptAsync("document.querySelector('[data-menu=more]').click();[...document.querySelectorAll('#popup button')].find(b=>b.innerText.includes('公式与流程图')).click()");
                for(int i=0;i<75;i++){
                    if(await core.ExecuteScriptAsync("document.querySelector('.docTab.active [role=tab] span').textContent.includes('公式')")== "true")break;
                    await Task.Delay(100);
                }
                await core.ExecuteScriptAsync("document.querySelector('[data-action=live]').click()");
                const string previews="!!(document.querySelector('.cm-content .preview.inline math')&&document.querySelector('.cm-content .preview.display math')&&document.querySelector('.cm-content .flow svg'))";
                for(int i=0;i<80;i++){
                    if(await core.ExecuteScriptAsync(previews)=="true")break;
                    await Task.Delay(100);
                }
                Check(await core.ExecuteScriptAsync(previews)=="true","Missing desktop math/flowchart: "+await core.ExecuteScriptAsync("document.body.innerText.slice(0,700)"));
                using(var stream=File.Create(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"native.png")))
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
                File.WriteAllText(Result,placement+"\nNative WebView2, branding and profile compatibility passed. "+check+"\nLocal Markdown table link, parent link, unsaved target reuse and path restrictions passed.\nTab context menu, close others, multi-open, duplicate paths, local images, tab switching, independent saves and recent reopen passed.\nInstalled font list, selection, storage and reset passed.\nBackground preview, local storage, cancellation and removal passed.\nLarge document UTF-8 BOM, emoji and CRLF save verified. 12 encoding and EOL round trips passed. File save, conflict, non-text input, MathML, SVG, imported theme and modes passed.");
            } catch(Exception ex){Fail(ex);}
        }
    }
}
