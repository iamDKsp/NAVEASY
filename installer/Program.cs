using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("NavEasy Setup")]
[assembly: AssemblyDescription("NavEasy by Teltech — Instalador Oficial")]
[assembly: AssemblyCompany("Teltech")]
[assembly: AssemblyProduct("NavEasy")]
[assembly: AssemblyCopyright("Copyright (c) 2026 Teltech — NavEasy")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace NavEasySetup
{
    internal static class NativeMethods
    {
        public const int WM_NCLBUTTONDOWN = 0xA1;
        public const int HTCAPTION = 0x2;
        public const int WM_DPICHANGED = 0x02E0;
        public const int CS_DROPSHADOW = 0x00020000;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWCP_ROUND = 2;

        [DllImport("user32.dll")]
        public static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("dwmapi.dll", PreserveSig = true)]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool SetDllDirectory(string lpPathName);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr LoadLibrary(string lpFileName);
    }

    internal static class VistaFolderPicker
    {
        private const uint FOS_PICKFOLDERS = 0x00000020;
        private const uint FOS_FORCEFILESYSTEM = 0x00000040;
        private const uint FOS_PATHMUSTEXIST = 0x00000800;
        private const uint SIGDN_FILESYSPATH = 0x80058000;

        [ComImport]
        [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
        private class FileOpenDialogClass { }

        [ComImport]
        [Guid("42f85136-db7e-439c-85f1-e4075d135fc8")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IFileOpenDialog
        {
            [PreserveSig] int Show(IntPtr parent);
            void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
            void SetFileTypeIndex(uint iFileType);
            void GetFileTypeIndex(out uint piFileType);
            void Advise(IntPtr pfde, out uint pdwCookie);
            void Unadvise(uint dwCookie);
            void SetOptions(uint fos);
            void GetOptions(out uint pfos);
            void SetDefaultFolder(IShellItem psi);
            void SetFolder(IShellItem psi);
            void GetFolder(out IShellItem ppsi);
            void GetCurrentSelection(out IShellItem ppsi);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
            void GetResult(out IShellItem ppsi);
        }

        [ComImport]
        [Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem
        {
            void BindToHandler(IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
            void GetParent(out IShellItem ppsi);
            void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
            void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            void Compare(IShellItem psi, uint hint, out int piOrder);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        private static extern int SHCreateItemFromParsingName(
            [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            IntPtr pbc,
            [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            out IShellItem ppv);

        public static string PickFolder(IntPtr ownerHwnd, string initialPath)
        {
            try
            {
                IFileOpenDialog dialog = (IFileOpenDialog)new FileOpenDialogClass();
                try
                {
                    uint opts;
                    dialog.GetOptions(out opts);
                    dialog.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
                    dialog.SetTitle("Selecionar pasta de instalação — NavEasy");
                    dialog.SetOkButtonLabel("Selecionar pasta");

                    string probe = initialPath;
                    while (!string.IsNullOrEmpty(probe) && !Directory.Exists(probe))
                    {
                        probe = Path.GetDirectoryName(probe);
                    }
                    if (!string.IsNullOrEmpty(probe) && Directory.Exists(probe))
                    {
                        IShellItem folderItem;
                        Guid iid = typeof(IShellItem).GUID;
                        if (SHCreateItemFromParsingName(probe, IntPtr.Zero, iid, out folderItem) == 0 && folderItem != null)
                        {
                            dialog.SetFolder(folderItem);
                            Marshal.ReleaseComObject(folderItem);
                        }
                    }

                    int hr = dialog.Show(ownerHwnd);
                    if (hr == 0)
                    {
                        IShellItem result;
                        dialog.GetResult(out result);
                        if (result != null)
                        {
                            try
                            {
                                string path;
                                result.GetDisplayName(SIGDN_FILESYSPATH, out path);
                                return path;
                            }
                            finally
                            {
                                Marshal.ReleaseComObject(result);
                            }
                        }
                    }
                    return null;
                }
                finally
                {
                    Marshal.ReleaseComObject(dialog);
                }
            }
            catch
            {
                using (FolderBrowserDialog fallback = new FolderBrowserDialog())
                {
                    fallback.Description = "Selecionar pasta de instalação do NavEasy";
                    fallback.ShowNewFolderButton = true;
                    if (!string.IsNullOrEmpty(initialPath) && Directory.Exists(initialPath))
                    {
                        fallback.SelectedPath = initialPath;
                    }
                    return fallback.ShowDialog() == DialogResult.OK ? fallback.SelectedPath : null;
                }
            }
        }
    }

    internal sealed class ReleaseManifest
    {
        public string Version;
        public string FileName;
        public string Sha512Base64;
        public long SizeBytes;
        public string DownloadUrl;
    }

    internal static class ReleaseClient
    {
        public const string RepoOwner = "iamDKsp";
        public const string RepoName = "NAVEASY";
        public const string LatestBaseUrl = "https://github.com/iamDKsp/NAVEASY/releases/latest/download/";
        private static readonly Regex SafeExeNameRegex = new Regex(@"^NavEasy-[0-9A-Za-z._-]+\.exe$", RegexOptions.Compiled);

        public static HttpClient CreateHttpClient()
        {
            HttpClientHandler handler = new HttpClientHandler();
            handler.AllowAutoRedirect = true;
            handler.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            HttpClient client = new HttpClient(handler);
            client.Timeout = TimeSpan.FromMinutes(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("NavEasy-Setup/1.0 (Teltech Windows x64)");
            return client;
        }

        public static async Task<ReleaseManifest> FetchLatestManifestAsync(HttpClient client, CancellationToken ct)
        {
            string ymlUrl = LatestBaseUrl + "latest.yml";
            using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, ymlUrl))
            using (HttpResponseMessage res = await client.SendAsync(req, HttpCompletionOption.ResponseContentRead, ct))
            {
                if (!res.IsSuccessStatusCode)
                {
                    throw new InvalidOperationException(
                        string.Format("GitHub Releases retornou HTTP {0} ao consultar latest.yml.", (int)res.StatusCode));
                }

                string yaml = await res.Content.ReadAsStringAsync();
                return ParseLatestYml(yaml);
            }
        }

        public static ReleaseManifest ParseLatestYml(string yaml)
        {
            if (string.IsNullOrWhiteSpace(yaml))
            {
                throw new InvalidOperationException("Manifesto latest.yml vazio.");
            }

            string version = null;
            string topPath = null;
            string topSha512 = null;
            string firstFileUrl = null;
            string firstFileSha = null;
            long firstFileSize = 0;
            bool inFiles = false;

            string[] lines = yaml.Replace("\r\n", "\n").Split('\n');
            for (int i = 0; i < lines.Length; i++)
            {
                string raw = lines[i];
                if (string.IsNullOrWhiteSpace(raw)) continue;
                string trimmed = raw.Trim();
                if (trimmed.StartsWith("#")) continue;

                bool isIndented = raw.Length > 0 && (raw[0] == ' ' || raw[0] == '\t');
                if (!isIndented)
                {
                    inFiles = trimmed == "files:";
                    if (trimmed.StartsWith("version:"))
                    {
                        version = UnquoteYaml(trimmed.Substring("version:".Length));
                    }
                    else if (trimmed.StartsWith("path:"))
                    {
                        topPath = UnquoteYaml(trimmed.Substring("path:".Length));
                    }
                    else if (trimmed.StartsWith("sha512:"))
                    {
                        topSha512 = UnquoteYaml(trimmed.Substring("sha512:".Length));
                    }
                }
                else if (inFiles)
                {
                    string item = trimmed.StartsWith("- ") ? trimmed.Substring(2).Trim() : trimmed;
                    if (item.StartsWith("url:") && string.IsNullOrEmpty(firstFileUrl))
                    {
                        firstFileUrl = UnquoteYaml(item.Substring("url:".Length));
                    }
                    else if (item.StartsWith("sha512:") && string.IsNullOrEmpty(firstFileSha))
                    {
                        firstFileSha = UnquoteYaml(item.Substring("sha512:".Length));
                    }
                    else if (item.StartsWith("size:") && firstFileSize == 0)
                    {
                        long parsed;
                        if (long.TryParse(UnquoteYaml(item.Substring("size:".Length)), NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed) && parsed > 0)
                        {
                            firstFileSize = parsed;
                        }
                    }
                }
            }

            string fileName = !string.IsNullOrEmpty(topPath) ? topPath : firstFileUrl;
            string sha512 = !string.IsNullOrEmpty(topSha512) ? topSha512 : firstFileSha;

            if (string.IsNullOrEmpty(version) || string.IsNullOrEmpty(fileName) || string.IsNullOrEmpty(sha512))
            {
                throw new InvalidOperationException("Manifesto latest.yml incompleto (version/path/sha512 ausentes).");
            }

            if (!SafeExeNameRegex.IsMatch(fileName))
            {
                throw new InvalidOperationException("Nome de instalador inválido no manifesto latest.yml.");
            }

            byte[] decodedSha;
            try
            {
                decodedSha = Convert.FromBase64String(sha512);
            }
            catch
            {
                throw new InvalidOperationException("Hash SHA-512 inválido no manifesto latest.yml.");
            }
            if (decodedSha.Length != 64)
            {
                throw new InvalidOperationException("Comprimento do hash SHA-512 inesperado no manifesto latest.yml.");
            }

            ReleaseManifest manifest = new ReleaseManifest();
            manifest.Version = version;
            manifest.FileName = fileName;
            manifest.Sha512Base64 = sha512;
            manifest.SizeBytes = firstFileSize;
            manifest.DownloadUrl = LatestBaseUrl + Uri.EscapeDataString(fileName);
            return manifest;
        }

        private static string UnquoteYaml(string raw)
        {
            string s = raw.Trim();
            if (s.Length >= 2 && ((s[0] == '\'' && s[s.Length - 1] == '\'') || (s[0] == '"' && s[s.Length - 1] == '"')))
            {
                return s.Substring(1, s.Length - 2).Trim();
            }
            return s;
        }

        public static bool FixedTimeEquals(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++)
            {
                diff |= a[i] ^ b[i];
            }
            return diff == 0;
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes <= 0) return "—";
            double mb = bytes / (1024.0 * 1024.0);
            if (mb >= 1024.0)
            {
                return string.Format(CultureInfo.GetCultureInfo("pt-BR"), "{0:0.0} GB", mb / 1024.0);
            }
            return string.Format(CultureInfo.GetCultureInfo("pt-BR"), "{0:0.0} MB", mb);
        }
    }

    internal sealed class SetupForm : Form
    {
        private const int LogicalWidth = 724;
        private const int LogicalHeight = 444;

        private readonly WebView2 _webView;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly HttpClient _http = ReleaseClient.CreateHttpClient();
        private readonly string _webViewUserDataDir;

        private ReleaseManifest _manifest;
        private CancellationTokenSource _installCts;
        private bool _isInstalling;
        private bool _launchedApp;
        private string _installDir;
        private float _dpiScale = 1.0f;

        public SetupForm(string webViewUserDataDir)
        {
            _webViewUserDataDir = webViewUserDataDir;
            _installDir = GetDefaultInstallDir();

            Text = "NavEasy Setup — by Teltech";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.None;
            _dpiScale = MeasureInitialDpiScale();
            ApplyLogicalSize(_dpiScale);
            BackColor = Color.FromArgb(5, 5, 5);
            ShowInTaskbar = true;

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                // Keep default if icon extraction unavailable
            }

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(5, 5, 5);
            Controls.Add(_webView);

            Load += OnFormLoad;
            FormClosed += OnFormClosed;
        }

        private float MeasureInitialDpiScale()
        {
            try
            {
                using (Graphics g = CreateGraphics())
                {
                    float scale = g.DpiX / 96.0f;
                    if (scale >= 1.0f && scale <= 4.0f) return scale;
                }
            }
            catch
            {
                // Fallback to 1.0x
            }
            return 1.0f;
        }

        private void ApplyLogicalSize(float dpiScale)
        {
            float clamped = dpiScale < 1.0f ? 1.0f : (dpiScale > 4.0f ? 4.0f : dpiScale);
            _dpiScale = clamped;
            Size scaled = new Size(
                (int)Math.Round(LogicalWidth * clamped),
                (int)Math.Round(LogicalHeight * clamped));
            MinimumSize = Size.Empty;
            MaximumSize = Size.Empty;
            ClientSize = scaled;
            MinimumSize = scaled;
            MaximumSize = scaled;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ClassStyle |= NativeMethods.CS_DROPSHADOW;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                uint winDpi = NativeMethods.GetDpiForWindow(Handle);
                if (winDpi >= 96 && winDpi <= 384)
                {
                    float actualScale = winDpi / 96.0f;
                    if (Math.Abs(actualScale - _dpiScale) > 0.01f)
                    {
                        ApplyLogicalSize(actualScale);
                        CenterToScreen();
                    }
                }
            }
            catch
            {
                // Pre-Win10 1607 falls back cleanly to Graphics.DpiX
            }

            try
            {
                int pref = NativeMethods.DWMWCP_ROUND;
                NativeMethods.DwmSetWindowAttribute(Handle, NativeMethods.DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
            }
            catch
            {
                // Windows 10 ignores rounded corner DWM attribute safely
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_DPICHANGED)
            {
                int newDpi = (int)(m.WParam.ToInt64() & 0xFFFF);
                if (newDpi >= 96 && newDpi <= 384)
                {
                    ApplyLogicalSize(newDpi / 96.0f);
                }
            }
            base.WndProc(ref m);
        }

        private static string GetDefaultInstallDir()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "Programs", "NavEasy");
        }

        private static string GetFreeSpaceText(string targetDir)
        {
            try
            {
                string root = Path.GetPathRoot(targetDir);
                if (string.IsNullOrEmpty(root)) return "—";
                DriveInfo drive = new DriveInfo(root);
                if (!drive.IsReady) return "—";
                return ReleaseClient.FormatBytes(drive.AvailableFreeSpace);
            }
            catch
            {
                return "—";
            }
        }

        private async void OnFormLoad(object sender, EventArgs e)
        {
            try
            {
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _webViewUserDataDir);
                await _webView.EnsureCoreWebView2Async(env);

                _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                _webView.CoreWebView2.Settings.IsZoomControlEnabled = false;
                _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                _webView.CoreWebView2.Settings.AreBrowserAcceleratorKeysEnabled = false;
                _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;

                string html = Program.ReadEmbeddedText("NavEasySetup.ui.html");
                _webView.NavigateToString(html);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "O Microsoft Edge WebView2 Runtime é necessário para abrir o instalador moderno do NavEasy.\n\nDetalhes: " + ex.Message,
                    "NavEasy Setup — Teltech",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
                Close();
            }
        }

        private void OnFormClosed(object sender, FormClosedEventArgs e)
        {
            if (_installCts != null)
            {
                try { _installCts.Cancel(); } catch { }
                _installCts.Dispose();
                _installCts = null;
            }
            try { _http.Dispose(); } catch { }
            try
            {
                if (!string.IsNullOrEmpty(_webViewUserDataDir) && Directory.Exists(_webViewUserDataDir))
                {
                    Directory.Delete(_webViewUserDataDir, true);
                }
            }
            catch
            {
                // Ignore locked WebView2 temp files on exit
            }
        }

        private void SendToUi(Dictionary<string, object> payload)
        {
            if (IsDisposed || _webView == null || _webView.CoreWebView2 == null) return;
            string serialized = _json.Serialize(payload);
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        if (!IsDisposed && _webView.CoreWebView2 != null)
                        {
                            _webView.CoreWebView2.PostWebMessageAsString(serialized);
                        }
                    }));
                }
                catch { }
            }
            else
            {
                _webView.CoreWebView2.PostWebMessageAsString(serialized);
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> msg;
            try
            {
                string raw = e.TryGetWebMessageAsString();
                msg = _json.Deserialize<Dictionary<string, object>>(raw);
            }
            catch
            {
                return;
            }

            if (msg == null || !msg.ContainsKey("type")) return;
            string type = Convert.ToString(msg["type"]);

            switch (type)
            {
                case "ready":
                    Dictionary<string, object> initMsg = new Dictionary<string, object>();
                    initMsg["type"] = "init";
                    initMsg["installDir"] = _installDir;
                    initMsg["freeSpaceText"] = GetFreeSpaceText(_installDir);
                    initMsg["theme"] = "dark";
                    SendToUi(initMsg);
                    FetchReleaseInfoAsync();
                    break;

                case "refreshRelease":
                    FetchReleaseInfoAsync();
                    break;

                case "drag":
                    NativeMethods.ReleaseCapture();
                    NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, (IntPtr)NativeMethods.HTCAPTION, IntPtr.Zero);
                    break;

                case "minimize":
                    WindowState = FormWindowState.Minimized;
                    break;

                case "close":
                    if (_isInstalling)
                    {
                        DialogResult ans = MessageBox.Show(
                            "A instalação do NavEasy está em andamento. Deseja cancelar e sair?",
                            "NavEasy Setup",
                            MessageBoxButtons.YesNo,
                            MessageBoxIcon.Question);
                        if (ans != DialogResult.Yes) return;
                        CancelInstall();
                    }
                    Close();
                    break;

                case "themeChanged":
                    string theme = msg.ContainsKey("theme") ? Convert.ToString(msg["theme"]) : "dark";
                    Color bg = theme == "light" ? Color.FromArgb(246, 246, 249) : Color.FromArgb(5, 5, 5);
                    BackColor = bg;
                    _webView.DefaultBackgroundColor = bg;
                    break;

                case "browseFolder":
                    string cur = msg.ContainsKey("currentPath") ? Convert.ToString(msg["currentPath"]) : _installDir;
                    string picked = VistaFolderPicker.PickFolder(Handle, cur);
                    if (!string.IsNullOrEmpty(picked))
                    {
                        string normalized = NormalizeInstallDir(picked);
                        _installDir = normalized;
                        Dictionary<string, object> folderMsg = new Dictionary<string, object>();
                        folderMsg["type"] = "folderSelected";
                        folderMsg["installDir"] = _installDir;
                        folderMsg["freeSpaceText"] = GetFreeSpaceText(_installDir);
                        SendToUi(folderMsg);
                    }
                    break;

                case "startInstall":
                    if (_isInstalling) return;
                    string chosenDir = msg.ContainsKey("installDir") ? Convert.ToString(msg["installDir"]) : _installDir;
                    bool desktopShortcut = !msg.ContainsKey("desktopShortcut") || Convert.ToBoolean(msg["desktopShortcut"]);
                    bool startMenuShortcut = !msg.ContainsKey("startMenuShortcut") || Convert.ToBoolean(msg["startMenuShortcut"]);
                    bool launchAfter = !msg.ContainsKey("launchAfter") || Convert.ToBoolean(msg["launchAfter"]);
                    if (!string.IsNullOrWhiteSpace(chosenDir))
                    {
                        _installDir = chosenDir.Trim().TrimEnd('\\');
                    }
                    RunInstallationAsync(_installDir, desktopShortcut, startMenuShortcut, launchAfter);
                    break;

                case "cancelInstall":
                    CancelInstall();
                    break;

                case "launchApp":
                    string exePath = msg.ContainsKey("exePath") ? Convert.ToString(msg["exePath"]) : Path.Combine(_installDir, "NavEasy.exe");
                    if (!_launchedApp)
                    {
                        _launchedApp = true;
                        LaunchInstalledApp(exePath);
                    }
                    Close();
                    break;
            }
        }

        private static string NormalizeInstallDir(string picked)
        {
            string trimmed = picked.Trim().TrimEnd('\\');
            string leaf = Path.GetFileName(trimmed);
            if (!string.Equals(leaf, "NavEasy", StringComparison.OrdinalIgnoreCase))
            {
                return Path.Combine(trimmed, "NavEasy");
            }
            return trimmed;
        }

        private void CancelInstall()
        {
            if (_installCts != null)
            {
                try { _installCts.Cancel(); } catch { }
            }
        }

        private async void FetchReleaseInfoAsync()
        {
            try
            {
                using (CancellationTokenSource cts = new CancellationTokenSource(TimeSpan.FromSeconds(25)))
                {
                    _manifest = await ReleaseClient.FetchLatestManifestAsync(_http, cts.Token);
                }

                Dictionary<string, object> info = new Dictionary<string, object>();
                info["type"] = "releaseInfo";
                info["version"] = _manifest.Version;
                info["sizeText"] = _manifest.SizeBytes > 0 ? ReleaseClient.FormatBytes(_manifest.SizeBytes) : "~117 MB";
                SendToUi(info);
            }
            catch (Exception ex)
            {
                Dictionary<string, object> err = new Dictionary<string, object>();
                err["type"] = "releaseError";
                err["message"] = "Não foi possível consultar a última versão no GitHub Releases. Verifique sua conexão.\n(" + ex.Message + ")";
                SendToUi(err);
            }
        }

        private void EmitProgress(int percent, string title, string detail, string log)
        {
            Dictionary<string, object> p = new Dictionary<string, object>();
            p["type"] = "progress";
            p["percent"] = percent;
            if (title != null) p["title"] = title;
            if (detail != null) p["detail"] = detail;
            if (log != null) p["log"] = log;
            SendToUi(p);
        }

        private async void RunInstallationAsync(string installDir, bool desktopShortcut, bool startMenuShortcut, bool launchAfter)
        {
            _isInstalling = true;
            _installCts = new CancellationTokenSource();
            CancellationToken ct = _installCts.Token;
            string workDir = Path.Combine(Path.GetTempPath(), "NavEasySetup-" + Guid.NewGuid().ToString("N").Substring(0, 10));

            try
            {
                Directory.CreateDirectory(workDir);

                if (_manifest == null)
                {
                    EmitProgress(3, "Consultando GitHub Releases...", "Obtendo latest.yml...", "> GET github.com/iamDKsp/NAVEASY/releases/latest/download/latest.yml");
                    _manifest = await ReleaseClient.FetchLatestManifestAsync(_http, ct);
                }

                EmitProgress(
                    5,
                    "Baixando NavEasy v" + _manifest.Version + "...",
                    "Conectando ao servidor de download...",
                    string.Format("> Versão oficial: v{0} ({1})", _manifest.Version, _manifest.FileName));

                string downloadedPath = Path.Combine(workDir, _manifest.FileName);

                // 1. Streamed HTTPS download with live speed & progress (5% -> 66%)
                using (HttpResponseMessage res = await _http.GetAsync(_manifest.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, ct))
                {
                    if (!res.IsSuccessStatusCode)
                    {
                        throw new InvalidOperationException(string.Format("Falha no download do pacote (HTTP {0}).", (int)res.StatusCode));
                    }

                    long totalBytes = res.Content.Headers.ContentLength ?? _manifest.SizeBytes;
                    byte[] buffer = new byte[65536];
                    long received = 0;
                    Stopwatch sw = Stopwatch.StartNew();
                    long lastEmitMs = -200;

                    using (Stream netStream = await res.Content.ReadAsStreamAsync())
                    using (FileStream fileStream = new FileStream(downloadedPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536, true))
                    {
                        while (true)
                        {
                            int read = await netStream.ReadAsync(buffer, 0, buffer.Length, ct);
                            if (read == 0) break;
                            await fileStream.WriteAsync(buffer, 0, read, ct);
                            received += read;

                            long nowMs = sw.ElapsedMilliseconds;
                            if (nowMs - lastEmitMs >= 130 || (totalBytes > 0 && received >= totalBytes))
                            {
                                lastEmitMs = nowMs;
                                double secs = Math.Max(0.15, nowMs / 1000.0);
                                double mbPerSec = (received / (1024.0 * 1024.0)) / secs;
                                int pct = totalBytes > 0
                                    ? 5 + (int)Math.Round(61.0 * Math.Min(1.0, (double)received / totalBytes))
                                    : 35;
                                string detail = totalBytes > 0
                                    ? string.Format(
                                        CultureInfo.GetCultureInfo("pt-BR"),
                                        "{0} / {1} · {2:0.0} MB/s",
                                        ReleaseClient.FormatBytes(received),
                                        ReleaseClient.FormatBytes(totalBytes),
                                        mbPerSec)
                                    : string.Format(
                                        CultureInfo.GetCultureInfo("pt-BR"),
                                        "{0} baixados · {1:0.0} MB/s",
                                        ReleaseClient.FormatBytes(received),
                                        mbPerSec);
                                EmitProgress(pct, "Baixando NavEasy v" + _manifest.Version + "...", detail, null);
                            }
                        }
                    }
                }

                // 2. Cryptographic SHA-512 Verification (66% -> 76%)
                EmitProgress(
                    68,
                    "Validando assinatura SHA-512...",
                    "Verificando integridade criptográfica do instalador...",
                    "> Download concluído · computando digest SHA-512...");

                byte[] actualHash = await Task.Run(delegate
                {
                    using (FileStream fs = File.OpenRead(downloadedPath))
                    using (SHA512 sha = SHA512.Create())
                    {
                        return sha.ComputeHash(fs);
                    }
                }, ct);

                byte[] expectedHash = Convert.FromBase64String(_manifest.Sha512Base64);
                if (!ReleaseClient.FixedTimeEquals(actualHash, expectedHash))
                {
                    try { File.Delete(downloadedPath); } catch { }
                    throw new InvalidOperationException("Falha na verificação SHA-512: o arquivo baixado não confere com latest.yml. Instalação abortada por segurança.");
                }

                EmitProgress(
                    76,
                    "Instalando NavEasy...",
                    "Verificando instâncias abertas do NavEasy...",
                    "> SHA-512 confirmado com latest.yml [OK]");

                // Close any running NavEasy instances (from install dir or other folders) so NSIS
                // can cleanly replace binaries and the newly installed app is never blocked by the
                // single-instance lockfile on first launch.
                int stoppedCount = await Task.Run(delegate { return StopRunningNavEasyInstances(); }, ct);
                if (stoppedCount > 0)
                {
                    EmitProgress(
                        77,
                        "Instalando NavEasy...",
                        "Instâncias anteriores encerradas.",
                        string.Format("> {0} processo(s) anterior(es) do NavEasy encerrado(s) [OK]", stoppedCount));
                }

                // 3. Silent Official NSIS Execution (/S /D=<installDir>) (78% -> 95%)
                bool needsElevation = NeedsElevationForDir(installDir);
                EmitProgress(
                    78,
                    "Instalando NavEasy...",
                    needsElevation ? "Aguardando permissão do Windows (UAC)..." : "Extraindo arquivos em " + installDir,
                    "> Executando instalador oficial (/S /D=" + installDir + ")");

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = downloadedPath;
                // NSIS specification: /D= must be the last parameter and MUST NOT contain quotes even with spaces.
                psi.Arguments = "/S /D=" + installDir;
                psi.UseShellExecute = needsElevation;
                if (needsElevation)
                {
                    psi.Verb = "runas";
                }
                else
                {
                    psi.CreateNoWindow = true;
                }

                using (Process proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        throw new InvalidOperationException("Não foi possível iniciar o processo de instalação.");
                    }

                    int syntheticPct = 80;
                    while (!proc.HasExited)
                    {
                        await Task.Delay(240, ct);
                        if (syntheticPct < 94)
                        {
                            syntheticPct += 1;
                            EmitProgress(syntheticPct, "Instalando NavEasy...", "Copiando binários, fontes offline e auto-updater...", null);
                        }
                    }

                    if (proc.ExitCode != 0)
                    {
                        throw new InvalidOperationException(string.Format("O instalador encerrou com código {0}. Feche instâncias abertas do NavEasy e tente novamente.", proc.ExitCode));
                    }
                }

                // 4. Reconcile Shortcuts (95% -> 99%)
                EmitProgress(96, "Finalizando configuração...", "Ajustando atalhos do Windows...", "> Instalação silenciosa concluída [OK]");
                string exePath = ResolveInstalledExe(installDir);
                ReconcileShortcuts(desktopShortcut, startMenuShortcut, exePath);

                EmitProgress(100, "Concluído!", "NavEasy v" + _manifest.Version + " pronto.", "> NavEasy instalado com sucesso [OK]");

                Dictionary<string, object> done = new Dictionary<string, object>();
                done["type"] = "complete";
                done["exePath"] = exePath;
                SendToUi(done);

                if (launchAfter && !string.IsNullOrEmpty(exePath))
                {
                    await Task.Delay(950);
                    if (!IsDisposed && !_launchedApp)
                    {
                        _launchedApp = true;
                        LaunchInstalledApp(exePath);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                Dictionary<string, object> cancelled = new Dictionary<string, object>();
                cancelled["type"] = "cancelled";
                SendToUi(cancelled);
            }
            catch (Exception ex)
            {
                Dictionary<string, object> err = new Dictionary<string, object>();
                err["type"] = "error";
                err["message"] = ex.Message;
                SendToUi(err);
            }
            finally
            {
                _isInstalling = false;
                if (_installCts != null)
                {
                    _installCts.Dispose();
                    _installCts = null;
                }
                try
                {
                    if (Directory.Exists(workDir))
                    {
                        Directory.Delete(workDir, true);
                    }
                }
                catch
                {
                    // Ignore temp cleanup races
                }
            }
        }

        private static bool NeedsElevationForDir(string targetDir)
        {
            try
            {
                string checkDir = targetDir;
                while (!string.IsNullOrEmpty(checkDir) && !Directory.Exists(checkDir))
                {
                    checkDir = Path.GetDirectoryName(checkDir);
                }
                if (string.IsNullOrEmpty(checkDir)) return true;

                string probe = Path.Combine(checkDir, ".naveasy-write-probe-" + Guid.NewGuid().ToString("N"));
                using (FileStream fs = File.Create(probe))
                {
                    fs.WriteByte(0);
                }
                File.Delete(probe);
                return false;
            }
            catch
            {
                return true;
            }
        }

        private static int StopRunningNavEasyInstances()
        {
            int selfPid = Process.GetCurrentProcess().Id;
            int stopped = 0;

            try
            {
                Process[] existing = Process.GetProcessesByName("NavEasy");
                if (existing == null || existing.Length == 0)
                {
                    return 0;
                }

                List<Process> targets = new List<Process>();
                for (int i = 0; i < existing.Length; i++)
                {
                    Process proc = existing[i];
                    try
                    {
                        if (proc.Id == selfPid || proc.HasExited)
                        {
                            proc.Dispose();
                            continue;
                        }
                        targets.Add(proc);
                    }
                    catch
                    {
                        try { proc.Dispose(); } catch { }
                    }
                }

                if (targets.Count == 0)
                {
                    return 0;
                }

                // 1. Ask processes with a top-level window to close gracefully first
                for (int i = 0; i < targets.Count; i++)
                {
                    try
                    {
                        if (!targets[i].HasExited && targets[i].MainWindowHandle != IntPtr.Zero)
                        {
                            targets[i].CloseMainWindow();
                        }
                    }
                    catch { }
                }

                Stopwatch gracefulWait = Stopwatch.StartNew();
                while (gracefulWait.ElapsedMilliseconds < 2200)
                {
                    bool anyAlive = false;
                    for (int i = 0; i < targets.Count; i++)
                    {
                        try
                        {
                            if (!targets[i].HasExited)
                            {
                                anyAlive = true;
                                break;
                            }
                        }
                        catch { }
                    }
                    if (!anyAlive) break;
                    Thread.Sleep(150);
                }

                // 2. Force-close any remaining background/headless NavEasy processes holding lockfile
                for (int i = 0; i < targets.Count; i++)
                {
                    Process proc = targets[i];
                    try
                    {
                        if (!proc.HasExited)
                        {
                            proc.Kill();
                            proc.WaitForExit(3000);
                        }
                        stopped++;
                    }
                    catch
                    {
                        // Process may have exited concurrently or require elevation
                    }
                    finally
                    {
                        try { proc.Dispose(); } catch { }
                    }
                }

                if (stopped > 0)
                {
                    // Allow Windows to release file/lockfile handles cleanly
                    Thread.Sleep(450);
                }
            }
            catch
            {
                // Non-fatal; NSIS and launch flow proceed safely
            }

            return stopped;
        }

        private static void EnsureShortcut(string shortcutPath, string exePath)
        {
            if (string.IsNullOrEmpty(shortcutPath) || string.IsNullOrEmpty(exePath) || !File.Exists(exePath))
            {
                return;
            }
            try
            {
                string dir = Path.GetDirectoryName(shortcutPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                object shell = Activator.CreateInstance(shellType);
                try
                {
                    object shortcut = shellType.InvokeMember(
                        "CreateShortcut",
                        BindingFlags.InvokeMethod,
                        null,
                        shell,
                        new object[] { shortcutPath });
                    if (shortcut != null)
                    {
                        try
                        {
                            Type scType = shortcut.GetType();
                            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { Path.GetDirectoryName(exePath) });
                            scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { exePath + ",0" });
                            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "NavEasy — by Teltech" });
                            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                        }
                        finally
                        {
                            Marshal.ReleaseComObject(shortcut);
                        }
                    }
                }
                finally
                {
                    Marshal.ReleaseComObject(shell);
                }
            }
            catch
            {
                // Non-fatal if OS blocks shortcut creation
            }
        }

        private static void ReconcileShortcuts(bool keepDesktop, bool keepStartMenu, string exePath)
        {
            try
            {
                string userDesktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "NavEasy.lnk");
                string userPrograms = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "NavEasy.lnk");

                if (keepDesktop)
                {
                    if (!File.Exists(userDesktop))
                    {
                        EnsureShortcut(userDesktop, exePath);
                    }
                }
                else if (File.Exists(userDesktop))
                {
                    File.Delete(userDesktop);
                }

                if (keepStartMenu)
                {
                    if (!File.Exists(userPrograms))
                    {
                        EnsureShortcut(userPrograms, exePath);
                    }
                }
                else if (File.Exists(userPrograms))
                {
                    File.Delete(userPrograms);
                }
            }
            catch
            {
                // Non-fatal if OS restricts shortcut updates
            }
        }

        private static string ResolveInstalledExe(string installDir)
        {
            string direct = Path.Combine(installDir, "NavEasy.exe");
            if (File.Exists(direct)) return direct;
            string fallback = Path.Combine(GetDefaultInstallDir(), "NavEasy.exe");
            if (File.Exists(fallback)) return fallback;
            return direct;
        }

        private static void LaunchInstalledApp(string exePath)
        {
            try
            {
                if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return;
                // Ensure no stale NavEasy instance holds the single-instance lockfile before launching
                StopRunningNavEasyInstances();
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = exePath;
                psi.WorkingDirectory = Path.GetDirectoryName(exePath);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch
            {
                // Ignore launch failures
            }
        }
    }

    internal static class Program
    {
        private static readonly Dictionary<string, Assembly> LoadedAssemblies = new Dictionary<string, Assembly>(StringComparer.OrdinalIgnoreCase);

        [STAThread]
        private static void Main()
        {
            // Enforce TLS 1.2 + TLS 1.3 for GitHub Releases HTTPS
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)12288;

            string runtimeDir = ExtractNativeWebView2Loader();
            if (!string.IsNullOrEmpty(runtimeDir))
            {
                NativeMethods.SetDllDirectory(runtimeDir);
                string loaderDll = Path.Combine(runtimeDir, "WebView2Loader.dll");
                if (File.Exists(loaderDll))
                {
                    NativeMethods.LoadLibrary(loaderDll);
                }
            }

            AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            RunInstallerForm();
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RunInstallerForm()
        {
            string userDataDir = Path.Combine(Path.GetTempPath(), "NavEasySetupWV2-" + Process.GetCurrentProcess().Id);
            Application.Run(new SetupForm(userDataDir));
        }

        private static string ExtractNativeWebView2Loader()
        {
            try
            {
                byte[] dllBytes = ReadEmbeddedBytes("NavEasySetup.WebView2Loader.dll");
                if (dllBytes == null || dllBytes.Length == 0) return null;

                string hashTag;
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] h = sha.ComputeHash(dllBytes);
                    hashTag = BitConverter.ToString(h, 0, 6).Replace("-", string.Empty).ToLowerInvariant();
                }

                string dir = Path.Combine(Path.GetTempPath(), "NavEasySetupRuntime-" + hashTag);
                Directory.CreateDirectory(dir);
                string target = Path.Combine(dir, "WebView2Loader.dll");
                if (!File.Exists(target) || new FileInfo(target).Length != dllBytes.Length)
                {
                    File.WriteAllBytes(target, dllBytes);
                }
                return dir;
            }
            catch
            {
                return null;
            }
        }

        private static Assembly OnAssemblyResolve(object sender, ResolveEventArgs args)
        {
            string shortName = new AssemblyName(args.Name).Name;
            Assembly cached;
            if (LoadedAssemblies.TryGetValue(shortName, out cached))
            {
                return cached;
            }

            string resName = "NavEasySetup." + shortName + ".dll";
            byte[] raw = ReadEmbeddedBytes(resName);
            if (raw == null || raw.Length == 0) return null;

            Assembly loaded = Assembly.Load(raw);
            LoadedAssemblies[shortName] = loaded;
            return loaded;
        }

        public static byte[] ReadEmbeddedBytes(string resourceName)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(resourceName))
            {
                if (stream == null) return null;
                using (MemoryStream ms = new MemoryStream())
                {
                    stream.CopyTo(ms);
                    return ms.ToArray();
                }
            }
        }

        public static string ReadEmbeddedText(string resourceName)
        {
            byte[] bytes = ReadEmbeddedBytes(resourceName);
            if (bytes == null) return string.Empty;
            return Encoding.UTF8.GetString(bytes);
        }
    }
}
