using System.Diagnostics;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;

namespace Attendly.LaptopHelper;

/// <summary>Keeps the beacon on the session's current room code until the session ends or the professor stops it.</summary>
public sealed class Broadcaster(AttendlyServer server, string token)
{
    private static readonly TimeSpan Retry = TimeSpan.FromSeconds(2);
    /// <summary>The server stops accepting a code 40 s after making it, so sending it longer is pointless.</summary>
    private static readonly TimeSpan CodeLife = TimeSpan.FromSeconds(40);

    /// <summary>Null = sending; otherwise what is wrong. It keeps trying either way. Any thread.</summary>
    public event Action<string?>? ProblemChanged;

    /// <exception cref="RefusedException">the session was closed, or another laptop was paired</exception>
    /// <exception cref="OperationCanceledException">the professor stopped it</exception>
    public async Task RunAsync(CancellationToken cancel)
    {
        using var beacon = new RoomCodeBeacon();
        beacon.StatusChanged += (status, error) =>
        {
            if (status == BluetoothLEAdvertisementPublisherStatus.Started) ProblemChanged?.Invoke(null);
            else if (status == BluetoothLEAdvertisementPublisherStatus.Aborted) ProblemChanged?.Invoke(Explain(error));
        };
        var sinceCode = new Stopwatch();
        while (true)
        {
            TimeSpan wait;
            try
            {
                var room = await server.GetRoomCodeAsync(token, cancel);
                beacon.Show(room.Code);
                sinceCode.Restart();
                // A moment later than the change, so the answer is surely the new code.
                wait = TimeSpan.FromMilliseconds(Math.Min(Math.Max(room.ChangesInMs, 0), 60_000) + 50);
            }
            catch (UnreachableException e)
            {
                if (sinceCode.Elapsed > CodeLife) beacon.Stop();
                ProblemChanged?.Invoke($"{e.Message} Po provoj përsëri…");
                wait = Retry;
            }
            await Task.Delay(wait, cancel);
        }
    }

    private static string Explain(BluetoothError error) => error switch
    {
        BluetoothError.RadioNotAvailable => "Bluetooth është i fikur. Ndizeni te cilësimet e Windows.",
        BluetoothError.ResourceInUse => "Një program tjetër po e përdor Bluetooth-in.",
        _ => "Bluetooth-i nuk po dërgon. Po provoj përsëri…",
    };
}
