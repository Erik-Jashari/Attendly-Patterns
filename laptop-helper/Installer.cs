using Microsoft.Win32;

namespace Attendly.LaptopHelper;

/// <summary>
/// Lets the page's "Lidh laptopin" button open the program: keeps a copy in the user's own folder and registers
/// attendly:// links for it. Only for this Windows user, so no administrator is needed.
/// </summary>
public static class Installer
{
    public const string Scheme = "attendly";

    public static readonly string Folder =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Attendly");
    private static readonly string InstalledExe = Path.Combine(Folder, "AttendlyNdihmesi.exe");

    /// <summary>Safe to run at every start. A failure is not serious: typing the code still works.</summary>
    public static void Install(string exePath)
    {
        try
        {
            Directory.CreateDirectory(Folder);
            // A newer download replaces the copy; the Downloads folder may be emptied any time.
            if (!string.Equals(exePath, InstalledExe, StringComparison.OrdinalIgnoreCase)) File.Copy(exePath, InstalledExe, overwrite: true);
            using var key = Registry.CurrentUser.CreateSubKey($@"Software\Classes\{Scheme}");
            key.SetValue("", "URL:Attendly");
            key.SetValue("URL Protocol", "");
            using var command = key.CreateSubKey(@"shell\open\command");
            command.SetValue("", $"\"{InstalledExe}\" \"%1\"");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
        }
    }
}
