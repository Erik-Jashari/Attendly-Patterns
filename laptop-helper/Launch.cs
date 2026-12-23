using System.Text.RegularExpressions;

namespace Attendly.LaptopHelper;

/// <summary>What the program was started with, so the professor does not have to type anything.</summary>
/// <param name="Code">the pairing code, or null when it was simply opened</param>
/// <param name="Address">the server named in the link, or null</param>
public sealed class Launch(string? code, string? address)
{
    private const string CodePattern = "[A-HJKMNP-Z2-9]{6}";

    public string? Code { get; } = code;
    public string? Address { get; } = address;

    /// <summary>
    /// From the page's link, attendly://pair?code=K7M4QX&amp;server=https%3A%2F%2F..., or, the first time, from the
    /// name of the downloaded file: Attendly-K7M4QX.exe (browsers may add " (1)").
    /// </summary>
    public static Launch From(string[] args, string exePath)
    {
        if (args.Length > 0 && Uri.TryCreate(args[0], UriKind.Absolute, out var link) && link.Scheme == Installer.Scheme)
        {
            var code = Regex.Match(link.Query, $"[?&]code=({CodePattern})(&|$)");
            var server = Regex.Match(link.Query, "[?&]server=([^&]+)");
            return new Launch(
                code.Success ? code.Groups[1].Value : null,
                server.Success ? Uri.UnescapeDataString(server.Groups[1].Value) : null);
        }
        var name = Regex.Match(Path.GetFileNameWithoutExtension(exePath), $"^Attendly-({CodePattern})\\b");
        return new Launch(name.Success ? name.Groups[1].Value : null, null);
    }
}
