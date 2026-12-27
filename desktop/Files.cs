using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Security.Cryptography;
using System.Collections.Generic;

namespace QuireTide {
    internal sealed class Document {
        public readonly string Key=Guid.NewGuid().ToString("N");
        public string PathName, LinkRoot, Body="", Eol="\r\n", EncodingName="UTF-8";
        public Encoding EncodingType = new UTF8Encoding(false,true);
        public byte[] Stamp;
        // Only documents reached by a link inherit an ancestor directory.
        public int ParentDepth {
            get {
                if(String.IsNullOrEmpty(LinkRoot) || String.IsNullOrEmpty(PathName))return 0;
                string prefix=LinkRoot.TrimEnd('\\')+"\\";
                if(!PathName.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))return 0;
                int depth=0;
                for(int i=prefix.Length;i<PathName.Length && depth<31;i++)
                    if(PathName[i]=='\\')depth++;
                return depth;
            }
        }
        public byte[] Encode(string value) {
            byte[] data=EncodingType.GetBytes(Eol=="\n"?value:value.Replace("\n",Eol));
            byte[] bom=EncodingType.GetPreamble();
            if(bom.Length==0)return data;
            byte[] result=new byte[bom.Length+data.Length];
            Buffer.BlockCopy(bom,0,result,0,bom.Length);
            Buffer.BlockCopy(data,0,result,bom.Length,data.Length);
            return result;
        }
        public bool FileChanged() {
            if(PathName==null)return false;
            if(!File.Exists(PathName))return true;
            using(var stream=File.OpenRead(PathName))
            using(var h=SHA256.Create())return !h.ComputeHash(stream).SequenceEqual(Stamp);
        }
    }

    internal static class Files {
        public const int Limit=32*1024*1024;
        static readonly string RecentFile=Path.Combine(Program.Home,"recent.txt");
        static readonly Dictionary<string,string> ImageTypes=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
            {".jpg","image/jpeg"},{".jpeg","image/jpeg"},{".png","image/png"},
            {".gif","image/gif"},{".bmp","image/bmp"},{".webp","image/webp"},{".svg","image/svg+xml"}
        };
        public static readonly string[] Extensions={".md",".markdown",".mdown",".mkd",".txt",".mdx"};
        public static bool Allowed(string path) {
            return Extensions.Contains(Path.GetExtension(path),StringComparer.OrdinalIgnoreCase);
        }
        public static byte[] Hash(byte[] bytes) {
            using(var h=SHA256.Create())return h.ComputeHash(bytes);
        }
        static readonly char[] InvalidNameChars=Path.GetInvalidFileNameChars();
        static bool ValidPart(string part) {
            return part.Length>0 && part.TrimEnd(' ','.')==part && part.IndexOfAny(InvalidNameChars)<0 &&
                !System.Text.RegularExpressions.Regex.IsMatch(part,@"^(?i:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)");
        }
        // Check every component from the original directory down to the file,
        // including intermediate directories when a linked document is nested.
        static bool SafePath(string root,string path) {
            string prefix=root.TrimEnd('\\')+"\\";
            if(!path.StartsWith(prefix,StringComparison.OrdinalIgnoreCase) ||
               (File.GetAttributes(root)&FileAttributes.ReparsePoint)!=0)return false;
            string candidate=root;
            foreach(string part in path.Substring(prefix.Length).Split('\\')) {
                candidate=Path.Combine(candidate,part);
                if((File.GetAttributes(candidate)&FileAttributes.ReparsePoint)!=0)return false;
            }
            return true;
        }
        // Opening a guide directly, then following a link to the same tab
        // from its project README, should resolve the same project images.
        public static bool CanInheritRoot(string path,string previous,string root) {
            if(String.IsNullOrEmpty(root) || String.IsNullOrEmpty(path))return false;
            string current=(previous??Path.GetDirectoryName(path)).TrimEnd('\\')+"\\";
            string prefix=root.TrimEnd('\\')+"\\";
            return current.Length>prefix.Length && current.StartsWith(prefix,StringComparison.OrdinalIgnoreCase) &&
                SafePath(root,path);
        }
        // Only the host owns the base path. The link is already URL-decoded by
        // the reader; decoding twice would change legitimate literal % names.
        public static string LinkPath(string source,string root,string relative) {
            if(String.IsNullOrEmpty(source))throw new InvalidDataException("请先保存当前文档，再打开相对链接。");
            if(String.IsNullOrWhiteSpace(relative) || String.IsNullOrEmpty(root) || root.StartsWith(@"\",StringComparison.Ordinal))
                throw new InvalidDataException("仅支持本地文档的相对链接。");
            if(relative.Length>32767)throw new InvalidDataException("链接路径过长。");
            string path=Path.GetDirectoryName(source);
            foreach(string part in relative.Split('/')) {
                if(part==".")continue;
                if(part=="..") {
                    if(String.Equals(path,root,StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("链接超出最初打开的文档目录，请通过“打开文档”选择目标文件。");
                    path=Path.GetDirectoryName(path);
                    continue;
                }
                if(!ValidPart(part))
                    throw new InvalidDataException("链接包含无效的文件名，请检查相对路径。");
                path=Path.Combine(path,part);
            }
            if(!Allowed(relative))throw new InvalidDataException("仅支持 Markdown 或 TXT 文档链接。");
            path=Path.GetFullPath(path);
            if(!path.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("链接超出当前文档目录。");
            return path;
        }
        public static Document Load(string path,string linkRoot=null) {
            path=Path.GetFullPath(path);
            if(!Allowed(path))throw new InvalidDataException("请选择 Markdown 或 TXT 文档。");
            if(linkRoot!=null && !SafePath(linkRoot,path))
                throw new InvalidDataException("文档链接不可经过符号链接或目录联接。");
            if(new FileInfo(path).Length>Limit)throw new InvalidDataException("文档超过 32 MiB 打开上限。");
            byte[] bytes=File.ReadAllBytes(path);
            var d=new Document{PathName=path,LinkRoot=linkRoot,Stamp=Hash(bytes)};
            int pos=0;
            if(bytes.Length>=3 && bytes[0]==239 && bytes[1]==187 && bytes[2]==191) {
                pos=3;d.EncodingName="UTF-8 BOM";d.EncodingType=new UTF8Encoding(true,true);
            } else if(bytes.Length>=2 && bytes[0]==255 && bytes[1]==254) {
                pos=2;d.EncodingName="UTF-16 LE";d.EncodingType=new UnicodeEncoding(false,true,true);
            } else if(bytes.Length>=2 && bytes[0]==254 && bytes[1]==255) {
                pos=2;d.EncodingName="UTF-16 BE";d.EncodingType=new UnicodeEncoding(true,true,true);
            }
            string text;
            try { text=d.EncodingType.GetString(bytes,pos,bytes.Length-pos); }
            catch(DecoderFallbackException) {throw new InvalidDataException("无法识别编码。请先转为 UTF-8 或带 BOM 的 UTF-16，再重新打开。");}
            if(text.IndexOf('\0')>=0)throw new InvalidDataException("文档包含二进制内容，无法安全编辑。");
            d.Eol=text.Contains("\r\n")?"\r\n":text.Contains("\n")?"\n":text.Contains("\r")?"\r":"\r\n";
            d.Body=text.Replace("\r\n","\n").Replace('\r','\n');
            return d;
        }
        // Flush in the target directory, then atomically replace. Never truncate the user's file on failure.
        public static void Write(string target,byte[] data) {
            var tmp=Path.Combine(Path.GetDirectoryName(target),".folio-"+Guid.NewGuid().ToString("N")+".tmp");
            try {
                using(var s=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    s.Write(data,0,data.Length);s.Flush(true);
                }
                if(File.Exists(target))File.Replace(tmp,target,null);
                else File.Move(tmp,target);
            } finally {
                if(File.Exists(tmp))File.Delete(tmp);
            }
        }
        public static List<string> ReadRecent() {
            try {
                if(File.Exists(RecentFile))return File.ReadAllLines(RecentFile).Where(Allowed).Take(16).ToList();
            } catch(IOException){} catch(UnauthorizedAccessException){}
            return new List<string>();
        }
        public static void SetRecent(List<string> items) {
            Write(RecentFile,Encoding.UTF8.GetBytes(String.Join("\n",items)));
        }
        public static byte[] Image(Document owner,string relative,out string mime,bool parent=false) {
            mime=null;
            if(String.IsNullOrEmpty(owner.PathName) || String.IsNullOrEmpty(relative) || relative.Length>32767)return null;
            string candidate=Path.GetDirectoryName(owner.PathName);
            string root=owner.LinkRoot??candidate;
            if(parent) {
                // Only /parent-image/ carries a canonical ASCII count. Never
                // interpret path components (including encoded dots) as traversal.
                int end=relative.IndexOf('/');
                if(end<1 || end>2 || relative[0]<'1' || relative[0]>'9')return null;
                int levels=relative[0]-'0';
                if(end==2) {
                    if(relative[1]<'0' || relative[1]>'9')return null;
                    levels=levels*10+relative[1]-'0';
                }
                if(levels>owner.ParentDepth)return null;
                for(int i=0;i<levels;i++)candidate=Path.GetDirectoryName(candidate);
                relative=relative.Substring(end+1);
            }
            foreach(string raw in relative.Split('/')) {
                string part=Uri.UnescapeDataString(raw);
                if(!ValidPart(part))return null;
                candidate=Path.Combine(candidate,part);
            }
            if(!ImageTypes.TryGetValue(Path.GetExtension(candidate),out mime) || !SafePath(root,candidate))return null;
            return new FileInfo(candidate).Length<=16*1024*1024 ? File.ReadAllBytes(candidate):null;
        }
    }
}
