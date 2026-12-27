using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;
using System.Runtime.CompilerServices;

[assembly:AssemblyTitle("页澜 QuireTide")]
[assembly:AssemblyDescription("页澜 · 离线 Markdown 编辑器")]
[assembly:AssemblyProduct("页澜 QuireTide")]
[assembly:AssemblyVersion("1.0.0.0")]
[assembly:AssemblyFileVersion("1.0.0.0")]
[assembly:AssemblyCompany("cxzgwing")]
[assembly:AssemblyCopyright("Copyright (c) 2026 cxzgwing and QuireTide contributors")]

namespace QuireTide {
    internal static class Program {
        internal const string Title = "页澜 QuireTide v1.0.0";
#if TEST_NATIVE
        static readonly string DataRoot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"test-data");
#else
        static readonly string DataRoot = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
#endif
        internal static readonly string Home = ResolveHome(DataRoot);

        // WebView2 localStorage depends on both the profile directory and the exact origin.
        // Keep the two together on upgrades, without moving, copying or clearing user files.
        internal static string ResolveHome(string root) {
            string current=Path.Combine(root,"QuireTide");
            string legacy=Path.Combine(root,"FolioInk");
            if(!Directory.Exists(current) && (Directory.Exists(Path.Combine(legacy,"profile")) ||
                File.Exists(Path.Combine(legacy,"recent.txt"))))return legacy;
            return current;
        }
        internal static string OriginFor(string home) {
            return Path.GetFileName(home)=="FolioInk" ? "https://folioink.invalid/" : "https://quiretide.invalid/";
        }
        internal static Stream OpenAsset(string name) {
            var stream=typeof(Program).Assembly.GetManifestResourceStream(name);
            if(stream==null)throw new InvalidDataException(name);
            return stream;
        }
        internal static byte[] Resource(string name) {
            using(var reader=new BinaryReader(OpenAsset(name)))
                return reader.ReadBytes((int)reader.BaseStream.Length);
        }
        static Assembly Resolve(object sender, ResolveEventArgs e) {
            string name = new AssemblyName(e.Name).Name;
            if(name=="Microsoft.Web.WebView2.Core")return Assembly.Load(Resource("Core.dll"));
            if(name=="Microsoft.Web.WebView2.WinForms")return Assembly.Load(Resource("WinForms.dll"));
            return null;
        }
        static string Loader() {
            string dir=Path.Combine(Home,"runtime","1.0.3800.47-x64");
            Directory.CreateDirectory(dir);
            string path=Path.Combine(dir,"WebView2Loader.dll");
            byte[] raw=Resource("WebView2Loader.dll");
            if(!File.Exists(path)||!File.ReadAllBytes(path).SequenceEqual(raw))
                Files.Write(path,raw);
            return dir;
        }
        [STAThread]
        static void Main(string[] args) {
            AppDomain.CurrentDomain.AssemblyResolve+=Resolve;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
#if TEST_NATIVE
                Directory.CreateDirectory(Home);
                string sample=Path.Combine(Home,"integration.md");
#if MEASURE_MEMORY
                File.WriteAllText(sample,NativeTest.Data());
                args=new string[]{sample};
#else
                File.WriteAllText(sample,"# 实机验证\n\n中文 **Markdown**\n\n- [ ] 任务\n\n## 测试标题\n");
                args=NativeTest.StartupFiles(sample);
#endif
#endif
                Run(Loader(),args);
            } catch(Exception ex) { Error(ex); }
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static void Run(string loader,string[] args) {
            Microsoft.Web.WebView2.Core.CoreWebView2Environment.SetLoaderDllFolderPath(loader);
            using(EditorWindow w=new EditorWindow(args)) Application.Run(w);
        }
        internal static void Error(Exception ex) {
            Environment.ExitCode=1;
#if TEST_NATIVE
            NativeTest.Fail(ex);
#else
            MessageBox.Show("启动失败。请检查系统是否有 Microsoft Edge WebView2 运行时，以及本地应用数据目录是否可写。\n\n"+ex.Message,
                Title,MessageBoxButtons.OK,MessageBoxIcon.Error);
#endif
        }
    }
}
