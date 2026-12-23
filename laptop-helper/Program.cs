using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Attendly.LaptopHelper;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        var exePath = Application.ExecutablePath;
        var launch = Launch.From(args, exePath);
        if (!MakeRoom(keepOther: launch.Code is null)) return;
        Installer.Install(exePath);

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new HelperForm(launch));
    }

    /// <summary>
    /// One window at a time. Opened again by hand: shows the one that is running. Opened with a new code: replaces it.
    /// </summary>
    /// <returns>false when this program should end</returns>
    private static bool MakeRoom(bool keepOther)
    {
        using var self = Process.GetCurrentProcess();
        foreach (var other in Process.GetProcesses())
        {
            using (other)
            {
                if (other.Id == self.Id || other.SessionId != self.SessionId || other.MainWindowTitle != HelperForm.Title) continue;
                if (keepOther)
                {
                    ShowWindow(other.MainWindowHandle, ShowRestore);
                    SetForegroundWindow(other.MainWindowHandle);
                    return false;
                }
                other.CloseMainWindow();
                other.WaitForExit(3_000);
            }
        }
        return true;
    }

    private const int ShowRestore = 9;

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);
}
