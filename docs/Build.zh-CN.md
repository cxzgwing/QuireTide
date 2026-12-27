# 页澜 QuireTide v1.0.0 构建指南

在项目根目录中运行构建命令。需要 Node.js 22.12.0 或更高版本和 npm，推荐 Node.js 24。首次安装依赖需要联网。

```sh
npm ci
npm test
```

生成的程序放在 `output/`。该目录已由 `.gitignore` 排除。发布时，将需要分发的程序单独附到 GitHub Release。

## Windows

在 Windows 10 或 11 x64 上使用 Windows PowerShell 5.1 和 .NET Framework 4.8。首次构建会下载并校验 WebView2 SDK。

```powershell
npm run build
```

运行 `output\页澜-1.0.0.exe` 即可启动。这个单文件程序无需安装，运行环境需要 .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。

构建后可运行桌面界面和原生文件操作测试。浏览器测试默认使用 Chrome，若使用 Edge，先在 PowerShell 中执行 `$env:CHANNEL = 'msedge'`。

```powershell
node tests/browser.mjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 -TestNative
```

## Android

使用 JDK 17、Android SDK Platform 36 和 Build Tools 36.0.0。将 `JAVA_HOME` 指向 JDK 根目录，`ANDROID_HOME` 指向 Android SDK 根目录。

```sh
npm run test:android-files
npm run build:android
npm run test:android-web
```

生成的 `output/页澜-1.0.0-Android.apk` 适用于 Android 9 及以上版本，建议使用最新的系统 WebView。触屏测试在电脑上的 Chrome 中运行，文件选择、输入法和系统分享还需在设备上确认。

### 签名和更新

SDK 构建脚本首次运行时默认在 `.build/android-preview-signing/` 下生成本地签名密钥与口令文件。后续构建会重复使用该目录。请将整个签名目录备份到仓库外的安全位置，不要将其加入 Git 或发布附件。

如需在另一台电脑沿用该脚本之前生成的密钥，在运行构建命令前，将环境变量 `QUIRETIDE_SIGNING_DIR` 指向同时包含 `preview.p12` 和 `password` 的签名目录。公开源码不包含项目维护者的私钥。GitHub Actions 使用临时签名，构建产物用于测试。

发布更新时，保持应用 ID 和签名证书一致，并递增 `android/gradle.properties` 中的 `qtVersionCode`。APK 的显示版本号取自 `package.json` 的 `version`。

也可在安装 npm 依赖后，用 Android Studio 打开 `android/`。工程使用 Gradle 8.13 和 Android Gradle Plugin 8.13.2，未附带 Gradle Wrapper。Android Studio 的调试构建使用独立的输出目录和调试签名。

## 许可与署名

项目采用 [MIT 许可](../LICENSE)。应用图标「月下落笔」改编自 Lucide 的 Moon、BookOpen 和 PenTool。分发时请保留 [Lucide 许可与署名](../assets/Lucide-LICENSE.txt)和[第三方声明](../THIRD_PARTY_NOTICES.txt)。
