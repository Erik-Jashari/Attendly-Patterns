namespace Attendly.LaptopHelper;

/// <summary>The only window: the address, the pairing code and what is happening now.</summary>
public sealed class HelperForm : Form
{
    public const string Title = "Attendly – programi ndihmës";
    private const string DefaultAddress = "https://attendly.tail50e101.ts.net";
    private static readonly string AddressFile =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Attendly", "adresa.txt");
    /// <summary>Long enough to read, then out of the way of the slides.</summary>
    private const int MinimizeAfterMs = 4_000;

    private readonly TextBox _address = new() { Dock = DockStyle.Fill, AccessibleName = "Adresa e Attendly-t" };
    private readonly TextBox _code = new()
    {
        Dock = DockStyle.Fill,
        AccessibleName = "Kodi nga faqja e seancës",
        CharacterCasing = CharacterCasing.Upper,
        MaxLength = 12,
        Font = new Font("Consolas", 20),
        TextAlign = HorizontalAlignment.Center,
    };
    private readonly Button _button = new() { Dock = DockStyle.Fill, Height = 42, Text = "Lidhu" };
    private readonly Label _status = new() { Dock = DockStyle.Fill, AutoSize = false, Height = 84, Padding = new Padding(0, 10, 0, 0) };

    /// <summary>Set while the helper is pairing or broadcasting.</summary>
    private CancellationTokenSource? _running;

    /// <summary>Opened by the page: nobody typed anything, so the window also goes away by itself.</summary>
    private readonly bool _automatic;

    public HelperForm(Launch launch)
    {
        _automatic = launch.Code is not null;
        Text = Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Segoe UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(420, 330);
        AcceptButton = _button;

        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(18), ColumnCount = 1 };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        Control[] rows = [Caption("Adresa e Attendly-t"), _address, Caption("Kodi nga faqja e seancës"), _code, _button, _status];
        foreach (var row in rows)
        {
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.Controls.Add(row);
        }
        Controls.Add(layout);

        _address.Text = LoadAddress();
        _code.Text = launch.Code ?? "";
        _button.Click += async (_, _) => await ToggleAsync();
        Shown += async (_, _) =>
        {
            _code.Focus();
            if (_automatic && AcceptsAddress(launch.Address)) await ToggleAsync();
        };
        FormClosing += (_, _) => _running?.Cancel();
        Show("Gati. Te faqja e seancës klikoni “Lidh laptopin”, ose shkruani këtu kodin.", SystemColors.ControlText);
    }

    /// <summary>
    /// Any website can open an attendly:// link, so a link with another address than the known one needs a yes.
    /// </summary>
    private bool AcceptsAddress(string? address)
    {
        if (address is null || address == _address.Text) return true;
        var yes = MessageBox.Show(this, $"Të lidhet programi me këtë adresë?\n\n{address}", Title, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
        if (yes != DialogResult.Yes) return false;
        _address.Text = address;
        return true;
    }

    private static Label Caption(string text) => new() { Text = text, AutoSize = true, Margin = new Padding(3, 8, 3, 2) };

    private async Task ToggleAsync()
    {
        if (_running is not null)
        {
            _running.Cancel();
            return;
        }
        using var running = _running = new CancellationTokenSource();
        SetBusy(true);
        try
        {
            await PairAndBroadcastAsync(running.Token);
        }
        catch (OperationCanceledException)
        {
            Show("U ndal. Sinjali nuk po dërgohet më.", SystemColors.ControlText);
        }
        catch (SessionOverException) when (_automatic)
        {
            Close();
        }
        catch (Exception e) when (e is RefusedException or UnreachableException or SessionOverException)
        {
            Show(e.Message, Color.Firebrick);
            WindowState = FormWindowState.Normal;
        }
        finally
        {
            _running = null;
            SetBusy(false);
        }
    }

    private async Task PairAndBroadcastAsync(CancellationToken cancel)
    {
        Show("Duke u lidhur…", SystemColors.ControlText);
        using var server = new AttendlyServer(_address.Text);
        // Before pairing, because the code works only once.
        if (await RoomCodeBeacon.PrepareAsync() is { } problem) throw new RefusedException(problem);
        var pairing = await server.PairAsync(_code.Text, cancel);
        SaveAddress(_address.Text.Trim());
        _code.Clear();

        var session = string.Join(" · ", new string?[] { pairing.Course, pairing.Room is null ? null : $"Salla {pairing.Room}" }.Where(part => part is not null));
        var broadcaster = new Broadcaster(server, pairing.Token);
        broadcaster.ProblemChanged += (trouble) =>
        {
            if (cancel.IsCancellationRequested || !IsHandleCreated) return;
            BeginInvoke(() =>
            {
                if (cancel.IsCancellationRequested || _running is null) return;
                if (trouble is null) Show($"Po dërgon sinjal për {session}.\nLëreni këtë dritare hapur deri në fund të orës.", Color.ForestGreen);
                else Show(trouble, Color.Firebrick);
                // Later trouble does not bring the window back: it would cover the slides, and it retries anyway.
                if (trouble is null) MinimizeOnce(cancel);
            });
        };
        try
        {
            await broadcaster.RunAsync(cancel);
        }
        catch (RefusedException e)
        {
            throw new SessionOverException(e.Message);
        }
    }

    private bool _minimized;

    private async void MinimizeOnce(CancellationToken cancel)
    {
        if (!_automatic || _minimized) return;
        _minimized = true;
        await Task.Delay(MinimizeAfterMs);
        if (!cancel.IsCancellationRequested && !IsDisposed) WindowState = FormWindowState.Minimized;
    }

    /// <summary>It was sending, and the session ended or another laptop took over.</summary>
    private sealed class SessionOverException(string message) : Exception(message);

    private void SetBusy(bool busy)
    {
        if (IsDisposed) return;
        _address.Enabled = _code.Enabled = !busy;
        _button.Text = busy ? "Ndalo" : "Lidhu";
        if (!busy) _code.Focus();
    }

    private void Show(string text, Color color)
    {
        if (IsDisposed) return;
        _status.Text = text;
        _status.ForeColor = color;
    }

    private static string LoadAddress()
    {
        try
        {
            return File.ReadAllText(AddressFile).Trim() is { Length: > 0 } saved ? saved : DefaultAddress;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return DefaultAddress;
        }
    }

    private static void SaveAddress(string address)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(AddressFile)!);
            File.WriteAllText(AddressFile, address);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Not saved: the professor types it again next time.
        }
    }
}
