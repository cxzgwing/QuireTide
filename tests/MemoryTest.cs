using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace QuireTide {
    // Separate test build, isolated WebView profile, same document for every run.
    internal static class NativeTest {
        static string Result=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"test-result.txt");
        public static void Fail(Exception ex) {
            Environment.ExitCode=1;
            File.WriteAllText(Result,ex.ToString());
        }
        public static string Data() {
            var text=new StringBuilder();
            for(int i=0;i<10000;i++){
                if(i>0)text.Append("\n\n");
                text.Append("第 "+i+" 段 **Markdown** 文字，测试编辑器长文滚动与输入的响应。");
            }
            return text.ToString();
        }
        public static async Task Run(CoreWebView2 core) {
            try {
                for(int i=0;i<200;i++) {
                    if(await core.ExecuteScriptAsync("document.querySelector('#counter').textContent.includes('字')")=="true")break;
                    await Task.Delay(100);
                }
                var ready=await core.ExecuteScriptAsync("document.querySelector('#counter').title.includes('19999 行')");
                if(ready!="true")throw new Exception("Document counts are not ready");
                await Task.Delay(2800);
                long processBytes=0,rendererBytes=0;
                var all=core.Environment.GetProcessInfos();
                foreach(var info in all){
                    using(var p=Process.GetProcessById(info.ProcessId)){
                        long bytes=p.PrivateMemorySize64;
                        processBytes+=bytes;
                        if(info.Kind==CoreWebView2ProcessKind.Renderer)rendererBytes+=bytes;
                    }
                }
                using(var p=Process.GetCurrentProcess()){
                    processBytes+=p.PrivateMemorySize64;
                }
                var result=String.Format(System.Globalization.CultureInfo.InvariantCulture,
                    "Private MiB: app+WebView2 {0:F2}; renderer {1:F2}; WebView2 processes {2}",
                    processBytes/1048576.0,rendererBytes/1048576.0,all.Count);
                File.WriteAllText(Result,result);
            } catch(Exception e){Fail(e);}
        }
    }
}
