using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Radios;

namespace Attendly.LaptopHelper;

/// <summary>
/// Broadcasts one room code over Bluetooth LE, as manufacturer data: company 0xFFFF (the number for tests
/// and internal use), then "AT", then the 12 bytes of the code. The Android app looks for exactly this.
/// </summary>
public sealed class RoomCodeBeacon : IDisposable
{
    public const ushort CompanyId = 0xFFFF;
    private static readonly byte[] Prefix = [(byte)'A', (byte)'T'];
    private const int CodeBytes = 12;

    private BluetoothLEAdvertisementPublisher? _publisher;

    /// <summary>Windows started or stopped sending; the error is Success when all is well. Any thread.</summary>
    public event Action<BluetoothLEAdvertisementPublisherStatus, BluetoothError>? StatusChanged;

    /// <summary>
    /// Turns Bluetooth on if it is off: the professor asked for the signal by connecting the program.
    /// Null when this laptop can broadcast, otherwise the reason, for the professor.
    /// </summary>
    public static async Task<string?> PrepareAsync()
    {
        var adapter = await BluetoothAdapter.GetDefaultAsync();
        if (adapter is null) return "Ky laptop nuk ka Bluetooth.";
        if (!adapter.IsPeripheralRoleSupported) return "Bluetooth-i i këtij laptopi nuk mund të dërgojë sinjal.";
        var radio = await adapter.GetRadioAsync();
        if (radio.State == RadioState.On) return null;
        if (await Radio.RequestAccessAsync() == RadioAccessStatus.Allowed) await radio.SetStateAsync(RadioState.On);
        return radio.State == RadioState.On ? null : "Bluetooth është i fikur. Ndizeni te cilësimet e Windows dhe provoni përsëri.";
    }

    /// <summary>Replaces the code that is being sent.</summary>
    /// <param name="code">base64url, as the server gives it</param>
    public void Show(string code)
    {
        var payload = Payload(code);
        Stop();
        var publisher = new BluetoothLEAdvertisementPublisher();
        publisher.Advertisement.ManufacturerData.Add(new BluetoothLEManufacturerData(CompanyId, payload.AsBuffer()));
        publisher.StatusChanged += (sender, change) =>
        {
            // A publisher that was replaced says "stopped" a little later: that is not news.
            if (ReferenceEquals(sender, _publisher)) StatusChanged?.Invoke(change.Status, change.Error);
        };
        _publisher = publisher;
        publisher.Start();
    }

    public void Stop()
    {
        var old = _publisher;
        _publisher = null;
        old?.Stop();
    }

    public void Dispose() => Stop();

    private static byte[] Payload(string code)
    {
        var bytes = Convert.FromBase64String(code.Replace('-', '+').Replace('_', '/'));
        if (bytes.Length != CodeBytes) throw new FormatException("A room code has 12 bytes.");
        return [.. Prefix, .. bytes];
    }
}
